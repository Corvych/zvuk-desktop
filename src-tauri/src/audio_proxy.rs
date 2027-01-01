use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::RwLock;

const APP_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

#[derive(Clone)]
pub struct AudioProxy {
    port: u16,
    secret: String,
    http: reqwest::Client,
    allowed_hosts: Arc<RwLock<HashSet<String>>>,
    pending_listener: Arc<Mutex<Option<std::net::TcpListener>>>,
}

impl AudioProxy {
    pub fn new(http: reqwest::Client) -> Self {
        let secret = uuid::Uuid::new_v4().simple().to_string();
        let (port, pending_listener) = match std::net::TcpListener::bind("127.0.0.1:0") {
            Ok(l) => {
                let port = l.local_addr().map(|a| a.port()).unwrap_or(0);
                let _ = l.set_nonblocking(true);
                (port, Some(l))
            }
            Err(e) => {
                log::warn!("[AudioProxy] Failed to bind loopback port: {}", e);
                (0, None)
            }
        };

        Self {
            port,
            secret,
            http,
            allowed_hosts: Arc::new(RwLock::new(HashSet::new())),
            pending_listener: Arc::new(Mutex::new(pending_listener)),
        }
    }

    pub fn start(&self) {
        let std_listener = match self.pending_listener.lock().unwrap().take() {
            Some(l) => l,
            None => return,
        };

        let proxy = self.clone();
        tauri::async_runtime::spawn(async move {
            let listener = match tokio::net::TcpListener::from_std(std_listener) {
                Ok(l) => l,
                Err(e) => {
                    log::warn!("[AudioProxy] Failed to convert listener: {}", e);
                    return;
                }
            };
            log::info!("[AudioProxy] Listening on http://127.0.0.1:{}", proxy.port);

            while let Ok((socket, _)) = listener.accept().await {
                let p = proxy.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(e) = p.handle_connection(socket).await {
                        log::debug!("[AudioProxy] Connection closed: {}", e);
                    }
                });
            }
        });
    }

    pub async fn register_and_wrap_url(&self, target_url: &str) -> String {
        if self.port == 0 {
            return target_url.to_string();
        }
        if let Ok(parsed) = reqwest::Url::parse(target_url) {
            if let Some(host) = parsed.host_str() {
                let mut guard = self.allowed_hosts.write().await;
                guard.insert(host.to_ascii_lowercase());
            }
        }
        self.format_wrapped_url(target_url)
    }

    fn format_wrapped_url(&self, target_url: &str) -> String {
        let lower = target_url.to_ascii_lowercase();
        let path_part = lower.split('?').next().unwrap_or("");
        let suffix = if path_part.contains(".m3u8") || lower.contains(".m3u8") {
            "/stream.m3u8"
        } else if path_part.contains("/stream") && !path_part.contains(".mp4") && !path_part.contains(".m4s") {
            "/media.mp3"
        } else {
            "/media"
        };
        format!(
            "http://127.0.0.1:{}/s/{}{}?url={}",
            self.port,
            self.secret,
            suffix,
            percent_encode_component(target_url)
        )
    }

    async fn is_allowed_target(&self, parsed: &reqwest::Url) -> bool {
        let scheme = parsed.scheme();
        if scheme != "https" && scheme != "http" {
            return false;
        }
        let Some(host) = parsed.host_str() else {
            return false;
        };
        let host_lower = host.to_ascii_lowercase();
        if host_lower == "localhost" || host_lower == "127.0.0.1" || host_lower == "::1" {
            return false;
        }
        if host_lower.ends_with(".zvuk.com")
            || host_lower == "zvuk.com"
            || host_lower.ends_with(".zvq.me")
            || host_lower.ends_with(".sbercloud.ru")
            || host_lower.ends_with(".sberzvuk.ru")
        {
            return true;
        }
        let guard = self.allowed_hosts.read().await;
        guard.contains(&host_lower)
    }

    async fn handle_connection(&self, mut socket: tokio::net::TcpStream) -> std::io::Result<()> {
        let mut buf = Vec::with_capacity(4096);
        let mut temp = [0u8; 2048];
        let header_read = tokio::time::timeout(std::time::Duration::from_secs(5), async {
            loop {
                let n = socket.read(&mut temp).await?;
                if n == 0 {
                    return Ok::<bool, std::io::Error>(false);
                }
                buf.extend_from_slice(&temp[..n]);
                if buf.windows(4).any(|w| w == b"\r\n\r\n") || buf.len() > 16384 {
                    return Ok(true);
                }
            }
        })
        .await;

        match header_read {
            Ok(Ok(true)) => {}
            Ok(Ok(false)) => return Ok(()),
            Ok(Err(e)) => return Err(e),
            Err(_) => return Ok(()),
        }

        let req_str = String::from_utf8_lossy(&buf);
        let mut lines = req_str.lines();
        let Some(request_line) = lines.next() else {
            return Ok(());
        };
        let mut parts = request_line.split_whitespace();
        let method = parts.next().unwrap_or("");
        let target = parts.next().unwrap_or("");

        if method.eq_ignore_ascii_case("OPTIONS") {
            let resp = "HTTP/1.1 204 No Content\r\n\
Access-Control-Allow-Origin: *\r\n\
Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n\
Access-Control-Allow-Headers: Range, Content-Type, Accept, Origin, Authorization, X-Requested-With\r\n\
Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n\
Connection: close\r\n\r\n";
            socket.write_all(resp.as_bytes()).await?;
            return Ok(());
        }

        if !method.eq_ignore_ascii_case("GET") && !method.eq_ignore_ascii_case("HEAD") {
            return write_simple_error(&mut socket, "405 Method Not Allowed", "Method Not Allowed").await;
        }

        let expected_prefix = format!("/s/{}/", self.secret);
        if !target.starts_with(&expected_prefix) {
            return write_simple_error(&mut socket, "403 Forbidden", "Forbidden").await;
        }

        let full_local = format!("http://127.0.0.1{}", target);
        let Ok(local_url) = reqwest::Url::parse(&full_local) else {
            return write_simple_error(&mut socket, "400 Bad Request", "Invalid URL").await;
        };

        let upstream_url_str = local_url
            .query_pairs()
            .find(|(k, _)| k == "url")
            .map(|(_, v)| v.into_owned())
            .unwrap_or_default();

        let Ok(upstream_url) = reqwest::Url::parse(&upstream_url_str) else {
            return write_simple_error(&mut socket, "400 Bad Request", "Missing url").await;
        };

        if !self.is_allowed_target(&upstream_url).await {
            return write_simple_error(&mut socket, "403 Forbidden", "Host not allowed").await;
        }

        let mut range_header: Option<String> = None;
        for line in lines {
            if line.trim().is_empty() {
                break;
            }
            if let Some((k, v)) = line.split_once(':') {
                if k.trim().eq_ignore_ascii_case("range") {
                    range_header = Some(v.trim().to_string());
                }
            }
        }

        let req_method = if method.eq_ignore_ascii_case("HEAD") {
            reqwest::Method::HEAD
        } else {
            reqwest::Method::GET
        };

        let mut upstream_resp_opt = None;
        let mut last_err = None;
        for attempt in 0..2 {
            let mut req_builder = self
                .http
                .request(req_method.clone(), upstream_url.clone())
                .header(reqwest::header::USER_AGENT, APP_USER_AGENT)
                .header(reqwest::header::REFERER, "https://zvuk.com/")
                .header(reqwest::header::ORIGIN, "https://zvuk.com");

            if let Some(ref rng) = range_header {
                req_builder = req_builder.header(reqwest::header::RANGE, rng);
            }

            match req_builder.send().await {
                Ok(r) => {
                    upstream_resp_opt = Some(r);
                    break;
                }
                Err(e) => {
                    last_err = Some(e);
                    if attempt == 0 {
                        continue;
                    }
                }
            }
        }

        let mut upstream_resp = match upstream_resp_opt {
            Some(r) => r,
            None => {
                if let Some(e) = last_err {
                    crate::api_client::ZvukApiClient::stream_debug_log(&format!(
                        "[AudioProxy] Upstream fetch error for {}: {}",
                        upstream_url, e
                    ));
                }
                return write_simple_error(&mut socket, "502 Bad Gateway", "Upstream error").await;
            }
        };

        let status = upstream_resp.status();
        let final_url = upstream_resp.url().clone();
        if let Some(host) = final_url.host_str() {
            let mut guard = self.allowed_hosts.write().await;
            guard.insert(host.to_ascii_lowercase());
        }

        let raw_content_type = upstream_resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("application/octet-stream")
            .to_string();

        let content_range = upstream_resp
            .headers()
            .get(reqwest::header::CONTENT_RANGE)
            .and_then(|v| v.to_str().ok())
            .map(|s| s.to_string());

        let content_length = upstream_resp.content_length();

        let is_m3u8 = final_url.as_str().contains(".m3u8")
            || upstream_url.as_str().contains(".m3u8")
            || raw_content_type.to_ascii_lowercase().contains("mpegurl");

        let content_type = if !is_m3u8
            && (raw_content_type.eq_ignore_ascii_case("application/octet-stream")
                || raw_content_type.eq_ignore_ascii_case("binary/octet-stream"))
            && (local_url.path().ends_with(".mp3")
                || (upstream_url.path().contains("/stream") && !upstream_url.path().contains(".m4s") && !upstream_url.path().contains(".mp4")))
        {
            "audio/mpeg".to_string()
        } else {
            raw_content_type
        };

        if status.is_success() && is_m3u8 && req_method == reqwest::Method::GET {
            let body_bytes = match upstream_resp.bytes().await {
                Ok(b) => b,
                Err(e) => {
                    crate::api_client::ZvukApiClient::stream_debug_log(&format!(
                        "[AudioProxy] Playlist read error: {}",
                        e
                    ));
                    return write_simple_error(&mut socket, "502 Bad Gateway", "Read error").await;
                }
            };

            let playlist_text = String::from_utf8_lossy(&body_bytes);
            let rewritten = self.rewrite_m3u8(&playlist_text, &final_url).await;
            let out_bytes = rewritten.as_bytes();

            let header = format!(
                "HTTP/1.1 200 OK\r\n\
Content-Type: application/vnd.apple.mpegurl\r\n\
Content-Length: {}\r\n\
Access-Control-Allow-Origin: *\r\n\
Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n\
Cache-Control: no-store\r\n\
Connection: close\r\n\r\n",
                out_bytes.len()
            );
            socket.write_all(header.as_bytes()).await?;
            socket.write_all(out_bytes).await?;
            return Ok(());
        }

        let status_code = status.as_u16();
        let reason = status.canonical_reason().unwrap_or("OK");
        let mut header = format!(
            "HTTP/1.1 {} {}\r\n\
Content-Type: {}\r\n\
Accept-Ranges: bytes\r\n\
Access-Control-Allow-Origin: *\r\n\
Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n\
Connection: close\r\n",
            status_code, reason, content_type
        );
        if let Some(ref cr) = content_range {
            header.push_str(&format!("Content-Range: {}\r\n", cr));
        }
        if let Some(cl) = content_length {
            header.push_str(&format!("Content-Length: {}\r\n", cl));
        }
        header.push_str("\r\n");
        socket.write_all(header.as_bytes()).await?;

        if req_method == reqwest::Method::HEAD {
            return Ok(());
        }

        loop {
            match upstream_resp.chunk().await {
                Ok(Some(chunk)) => {
                    if socket.write_all(&chunk).await.is_err() {
                        break;
                    }
                }
                Ok(None) => break,
                Err(e) => {
                    crate::api_client::ZvukApiClient::stream_debug_log(&format!(
                        "[AudioProxy] Stream chunk error for {}: {}",
                        upstream_url, e
                    ));
                    break;
                }
            }
        }
        Ok(())
    }

    async fn rewrite_m3u8(&self, text: &str, base_url: &reqwest::Url) -> String {
        let mut out = String::with_capacity(text.len() * 2);
        let mut discovered_hosts = Vec::new();

        for raw_line in text.lines() {
            let line = raw_line.trim_end_matches('\r');
            let trimmed = line.trim();

            if trimmed.is_empty() {
                out.push_str(line);
                out.push('\n');
                continue;
            }

            if trimmed.starts_with('#') {
                if trimmed.starts_with("#EXT-X-KEY") || trimmed.starts_with("#EXT-X-SESSION-KEY") {
                    // Resolve key URI to absolute URL without wrapping, so CustomHlsLoader fetches it via fetch_audio_key
                    let updated = rewrite_uri_attribute(trimmed, base_url, |abs| abs.to_string());
                    out.push_str(&updated);
                    out.push('\n');
                } else if trimmed.contains("URI=\"") {
                    let updated = rewrite_uri_attribute(trimmed, base_url, |abs| {
                        if let Ok(u) = reqwest::Url::parse(abs) {
                            if let Some(h) = u.host_str() {
                                discovered_hosts.push(h.to_ascii_lowercase());
                            }
                        }
                        self.format_wrapped_url(abs)
                    });
                    out.push_str(&updated);
                    out.push('\n');
                } else {
                    out.push_str(line);
                    out.push('\n');
                }
            } else {
                let abs = base_url
                    .join(trimmed)
                    .map(|u| u.to_string())
                    .unwrap_or_else(|_| trimmed.to_string());
                if let Ok(u) = reqwest::Url::parse(&abs) {
                    if let Some(h) = u.host_str() {
                        discovered_hosts.push(h.to_ascii_lowercase());
                    }
                }
                out.push_str(&self.format_wrapped_url(&abs));
                out.push('\n');
            }
        }

        if !discovered_hosts.is_empty() {
            let mut guard = self.allowed_hosts.write().await;
            for h in discovered_hosts {
                guard.insert(h);
            }
        }

        out
    }
}

fn rewrite_uri_attribute<F>(line: &str, base_url: &reqwest::Url, mut transform: F) -> String
where
    F: FnMut(&str) -> String,
{
    let Some(start_idx) = line.find("URI=\"") else {
        return line.to_string();
    };
    let uri_start = start_idx + 5;
    let Some(rel_end) = line[uri_start..].find('"') else {
        return line.to_string();
    };
    let uri_end = uri_start + rel_end;
    let raw_uri = &line[uri_start..uri_end];
    let abs = base_url
        .join(raw_uri)
        .map(|u| u.to_string())
        .unwrap_or_else(|_| raw_uri.to_string());
    let replaced = transform(&abs);

    let mut result = String::with_capacity(line.len() + replaced.len());
    result.push_str(&line[..uri_start]);
    result.push_str(&replaced);
    result.push_str(&line[uri_end..]);
    result
}

async fn write_simple_error(
    socket: &mut tokio::net::TcpStream,
    status: &str,
    body: &str,
) -> std::io::Result<()> {
    let resp = format!(
        "HTTP/1.1 {}\r\n\
Content-Type: text/plain; charset=utf-8\r\n\
Content-Length: {}\r\n\
Access-Control-Allow-Origin: *\r\n\
Connection: close\r\n\r\n{}",
        status,
        body.len(),
        body
    );
    socket.write_all(resp.as_bytes()).await
}

fn percent_encode_component(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for b in input.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => {
                out.push_str(&format!("%{:02X}", b));
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wraps_mp3_and_m3u8_urls_with_expected_suffix() {
        let proxy = AudioProxy::new(reqwest::Client::new());
        if proxy.port == 0 {
            return;
        }
        let mp3 = proxy.format_wrapped_url("https://cdn68.zvuk.com/track/123/streamhq?foo=1");
        assert!(mp3.contains("/media.mp3?url="));
        let hls = proxy.format_wrapped_url("https://cdn-hls-slicer.zvuk.com/drm2/track/123/master.m3u8");
        assert!(hls.contains("/stream.m3u8?url="));
    }

    #[tokio::test]
    async fn rewrites_m3u8_segments_preserving_key_uris() {
        let proxy = AudioProxy::new(reqwest::Client::new());
        let base = reqwest::Url::parse("https://cdn-hls-slicer.zvuk.com/drm2/track/1/level.m3u8").unwrap();
        let m3u8 = "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"https://zvuk.com/keyserver/api/v1/key?id=1\"\n#EXT-X-MAP:URI=\"init.mp4\"\nseg0.m4s\n";
        let out = proxy.rewrite_m3u8(m3u8, &base).await;
        assert!(out.contains("URI=\"https://zvuk.com/keyserver/api/v1/key?id=1\""));
        assert!(out.contains("#EXT-X-MAP:URI=\"http://127.0.0.1:"));
        assert!(out.contains("seg0.m4s"));
        assert!(!out.ends_with("seg0.m4s\n") || out.contains("/media?url="));
    }

    #[tokio::test]
    async fn allowlist_blocks_loopback_and_allows_zvuk_domains() {
        let proxy = AudioProxy::new(reqwest::Client::new());
        assert!(!proxy.is_allowed_target(&reqwest::Url::parse("http://127.0.0.1/test").unwrap()).await);
        assert!(proxy.is_allowed_target(&reqwest::Url::parse("https://cdn68.zvuk.com/track/1/streamhq").unwrap()).await);
        assert!(!proxy.is_allowed_target(&reqwest::Url::parse("https://evil.example.com/a").unwrap()).await);
    }
}
