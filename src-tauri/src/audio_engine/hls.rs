use aes::cipher::{block_padding::Pkcs7, BlockDecryptMut, KeyIvInit};
use std::collections::HashMap;

type Aes128CbcDec = cbc::Decryptor<aes::Aes128>;

#[derive(Clone, Debug)]
pub struct HlsKey {
    pub uri: String,
    pub iv: [u8; 16],
}

#[derive(Clone, Debug)]
pub struct HlsSegment {
    pub url: String,
    pub duration: f64,
    pub key: Option<HlsKey>,
}

#[derive(Clone, Debug)]
pub struct HlsVariant {
    pub url: String,
    pub bandwidth: u64,
    pub codecs: String,
}

#[derive(Clone, Debug)]
pub enum M3u8Playlist {
    Master(Vec<HlsVariant>),
    Media {
        init_map_url: Option<String>,
        init_map_key: Option<HlsKey>,
        segments: Vec<HlsSegment>,
        total_duration: f64,
        has_drm: bool,
    },
}

pub fn resolve_url(base: &str, rel: &str) -> String {
    if rel.starts_with("http://") || rel.starts_with("https://") {
        return rel.to_string();
    }
    if rel.starts_with("//") {
        let scheme = base.split("://").next().unwrap_or("https");
        return format!("{scheme}:{rel}");
    }
    if let Some(scheme_end) = base.find("://") {
        let after_scheme = &base[scheme_end + 3..];
        let host_end = after_scheme.find('/').map(|i| scheme_end + 3 + i).unwrap_or(base.len());
        let origin = &base[..host_end];
        if rel.starts_with('/') {
            return format!("{origin}{rel}");
        }
        let dir_end = base.split('?').next().unwrap_or(base).rfind('/').unwrap_or(host_end);
        let dir = &base[..=dir_end];
        return format!("{dir}{rel}");
    }
    rel.to_string()
}

fn parse_attr_map(line: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let mut rest = line.trim();
    while !rest.is_empty() {
        let Some(eq) = rest.find('=') else { break };
        let key = rest[..eq].trim().to_string();
        rest = rest[eq + 1..].trim_start();
        let val = if let Some(after_q) = rest.strip_prefix('"') {
            if let Some(end_q) = after_q.find('"') {
                let v = after_q[..end_q].to_string();
                rest = after_q[end_q + 1..].trim_start_matches(|c| c == ',' || c == ' ');
                v
            } else {
                rest = "";
                after_q.to_string()
            }
        } else if let Some(comma) = rest.find(',') {
            let v = rest[..comma].trim().to_string();
            rest = rest[comma + 1..].trim_start();
            v
        } else {
            let v = rest.trim().to_string();
            rest = "";
            v
        };
        map.insert(key, val);
    }
    map
}

fn parse_hex_iv(hex_str: &str) -> Option<[u8; 16]> {
    let s = hex_str.trim().strip_prefix("0x").or_else(|| hex_str.trim().strip_prefix("0X")).unwrap_or(hex_str.trim());
    if s.len() > 32 {
        return None;
    }
    let padded = format!("{s:0>32}");
    let mut out = [0u8; 16];
    for i in 0..16 {
        out[i] = u8::from_str_radix(&padded[i * 2..i * 2 + 2], 16).ok()?;
    }
    Some(out)
}

pub fn parse_m3u8(base_url: &str, body: &str) -> M3u8Playlist {
    let lines: Vec<&str> = body.lines().map(|l| l.trim()).filter(|l| !l.is_empty()).collect();

    if lines.iter().any(|l| l.starts_with("#EXT-X-STREAM-INF:")) {
        let mut variants = Vec::new();
        let mut i = 0;
        while i < lines.len() {
            if let Some(attrs_str) = lines[i].strip_prefix("#EXT-X-STREAM-INF:") {
                let attrs = parse_attr_map(attrs_str);
                let bandwidth = attrs
                    .get("BANDWIDTH")
                    .and_then(|v| v.parse::<u64>().ok())
                    .unwrap_or(0);
                let codecs = attrs.get("CODECS").cloned().unwrap_or_default();
                if i + 1 < lines.len() && !lines[i + 1].starts_with('#') {
                    variants.push(HlsVariant {
                        url: resolve_url(base_url, lines[i + 1]),
                        bandwidth,
                        codecs,
                    });
                    i += 2;
                    continue;
                }
            }
            i += 1;
        }
        return M3u8Playlist::Master(variants);
    }

    let mut media_seq: u64 = 0;
    let mut current_key_uri: Option<String> = None;
    let mut current_key_iv: Option<[u8; 16]> = None;
    let mut init_map_url: Option<String> = None;
    let mut init_map_key: Option<HlsKey> = None;
    let mut next_dur: f64 = 0.0;
    let mut segments = Vec::new();
    let mut total_duration = 0.0;
    let mut has_drm = false;

    for line in lines {
        if let Some(val) = line.strip_prefix("#EXT-X-MEDIA-SEQUENCE:") {
            media_seq = val.trim().parse::<u64>().unwrap_or(0);
        } else if let Some(attrs_str) = line.strip_prefix("#EXT-X-KEY:") {
            let attrs = parse_attr_map(attrs_str);
            let method = attrs.get("METHOD").map(|s| s.as_str()).unwrap_or("NONE");
            if method == "AES-128" {
                current_key_uri = attrs.get("URI").map(|u| resolve_url(base_url, u));
                current_key_iv = attrs.get("IV").and_then(|iv| parse_hex_iv(iv));
            } else if method != "NONE" {
                has_drm = true;
                current_key_uri = None;
                current_key_iv = None;
            } else {
                current_key_uri = None;
                current_key_iv = None;
            }
        } else if let Some(attrs_str) = line.strip_prefix("#EXT-X-MAP:") {
            let attrs = parse_attr_map(attrs_str);
            if let Some(uri) = attrs.get("URI") {
                init_map_url = Some(resolve_url(base_url, uri));
                init_map_key = current_key_uri.as_ref().map(|k_uri| HlsKey {
                    uri: k_uri.clone(),
                    iv: current_key_iv.unwrap_or([0u8; 16]),
                });
            }
        } else if let Some(extinf) = line.strip_prefix("#EXTINF:") {
            let dur_str = extinf.split(',').next().unwrap_or("0").trim();
            next_dur = dur_str.parse::<f64>().unwrap_or(0.0);
        } else if !line.starts_with('#') {
            let seq = media_seq + segments.len() as u64;
            let key = current_key_uri.as_ref().map(|uri| {
                let iv = current_key_iv.unwrap_or_else(|| {
                    let mut buf = [0u8; 16];
                    buf[8..16].copy_from_slice(&seq.to_be_bytes());
                    buf
                });
                HlsKey {
                    uri: uri.clone(),
                    iv,
                }
            });
            total_duration += next_dur;
            segments.push(HlsSegment {
                url: resolve_url(base_url, line),
                duration: next_dur,
                key,
            });
            next_dur = 0.0;
        }
    }

    M3u8Playlist::Media {
        init_map_url,
        init_map_key,
        segments,
        total_duration,
        has_drm,
    }
}

pub fn pick_variant<'a>(variants: &'a [HlsVariant], quality: &str) -> Option<&'a HlsVariant> {
    if variants.is_empty() {
        return None;
    }
    if quality.eq_ignore_ascii_case("flac") {
        if let Some(v) = variants.iter().find(|v| {
            let c = v.codecs.to_ascii_lowercase();
            let u = v.url.to_ascii_lowercase();
            c.contains("flac") || u.contains("flac") || u.contains("lossless")
        }) {
            return Some(v);
        }
    }
    variants.iter().max_by_key(|v| v.bandwidth)
}

pub fn decrypt_aes128_cbc(data: &[u8], key: &[u8], iv: &[u8; 16]) -> Result<Vec<u8>, String> {
    if key.len() != 16 {
        return Err(format!("invalid AES-128 key length: {}", key.len()));
    }
    let mut buf = data.to_vec();
    let dec = Aes128CbcDec::new_from_slices(key, iv)
        .map_err(|e| format!("AES init failed: {e}"))?;
    let decrypted = dec
        .decrypt_padded_mut::<Pkcs7>(&mut buf)
        .map_err(|e| format!("AES decrypt failed: {e}"))?;
    Ok(decrypted.to_vec())
}

/// Checks if buffer looks like an MPEG-TS stream (sync byte 0x47 every 188 bytes)
/// and extracts elementary audio PES payload (AAC ADTS / MPEG audio).
pub fn maybe_extract_ts_audio(data: &[u8]) -> Vec<u8> {
    if data.len() < 376 || data[0] != 0x47 || data[188] != 0x47 {
        return data.to_vec();
    }

    let mut audio_out = Vec::with_capacity(data.len());
    let mut pes_buf: Vec<u8> = Vec::new();
    let mut active_audio_pid: Option<u16> = None;

    for pkt in data.chunks_exact(188) {
        if pkt[0] != 0x47 {
            continue;
        }
        let pusi = (pkt[1] & 0x40) != 0;
        let pid = (((pkt[1] & 0x1F) as u16) << 8) | (pkt[2] as u16);
        let afc = (pkt[3] >> 4) & 0x03;

        if pid == 0x0000 || pid == 0x1FFF {
            continue;
        }

        let mut offset = 4usize;
        if afc == 2 {
            continue; // adaptation field only
        } else if afc == 3 {
            let af_len = pkt[4] as usize;
            offset = 5 + af_len;
        }
        if offset >= 188 {
            continue;
        }
        let payload = &pkt[offset..];

        if pusi {
            if !pes_buf.is_empty() {
                flush_pes_audio(&pes_buf, &mut audio_out);
                pes_buf.clear();
            }
            // Check for PES start code 0x00 0x00 0x01 and audio stream_id 0xC0..=0xDF
            if payload.len() >= 9
                && payload[0] == 0x00
                && payload[1] == 0x00
                && payload[2] == 0x01
                && (0xC0..=0xDF).contains(&payload[3])
            {
                active_audio_pid = Some(pid);
                pes_buf.extend_from_slice(payload);
            }
        } else if active_audio_pid == Some(pid) {
            pes_buf.extend_from_slice(payload);
        }
    }

    if !pes_buf.is_empty() {
        flush_pes_audio(&pes_buf, &mut audio_out);
    }

    if audio_out.is_empty() {
        data.to_vec()
    } else {
        audio_out
    }
}

fn flush_pes_audio(pes: &[u8], out: &mut Vec<u8>) {
    if pes.len() < 9 || pes[0] != 0x00 || pes[1] != 0x00 || pes[2] != 0x01 {
        return;
    }
    let pes_header_len = pes[8] as usize;
    let start = 9 + pes_header_len;
    if start < pes.len() {
        out.extend_from_slice(&pes[start..]);
    }
}
