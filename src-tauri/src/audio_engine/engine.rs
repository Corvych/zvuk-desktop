use crate::api_client::ZvukApiClient;
use crate::audio_engine::decoder::{
    decode_bytes, decode_progressive_loop, open_progressive_decoder, SharedByteStream,
    SharedPcmBuffer,
};
use crate::audio_engine::hls::{
    decrypt_aes128_cbc, maybe_extract_ts_audio, parse_m3u8, pick_variant, HlsSegment, M3u8Playlist,
};
use crate::audio_engine::output::{AudioOutput, OutputShared, FADE_OUT};
use dsee_kern::{DseeStreamConfig, DseeStreamProcessor};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DseeSettings {
    pub enabled: bool,
    pub upsample_factor: u32,
    pub heq_enabled: bool,
    pub bypass_lossless: bool,
}

impl Default for DseeSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            upsample_factor: 2,
            heq_enabled: true,
            bypass_lossless: true,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeAudioStateEvent {
    pub position: f64,
    pub duration: f64,
    pub is_playing: bool,
    pub input_rate: u32,
    pub output_rate: u32,
    pub dsp_active: bool,
    pub dsee_processing: bool,
    pub f76_active: bool,
    pub f80_active: bool,
    pub energy: f32,
    pub bass: f32,
    pub mid: f32,
    pub treble: f32,
}

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeAudioLevelsEvent {
    pub energy: f32,
    pub bass: f32,
    pub mid: f32,
    pub treble: f32,
}

enum WorkerCmd {
    Seek(f64),
    Stop,
}

struct PreloadGate {
    armed: Mutex<bool>,
    cv: Condvar,
    failed: AtomicBool,
}

impl PreloadGate {
    fn new(armed: bool) -> Arc<Self> {
        Arc::new(Self {
            armed: Mutex::new(armed),
            cv: Condvar::new(),
            failed: AtomicBool::new(false),
        })
    }

    fn is_armed(&self) -> bool {
        *self.armed.lock().unwrap()
    }

    fn arm(&self) {
        let mut guard = self.armed.lock().unwrap();
        *guard = true;
        self.cv.notify_all();
    }

    fn notify(&self) {
        self.cv.notify_all();
    }

    /// Blocks until armed, cancelled, or stopped. Returns true if armed, false if cancelled/stopped.
    fn wait_until_armed(
        &self,
        gen: u64,
        gen_arc: &AtomicU64,
        rx: &mpsc::Receiver<WorkerCmd>,
    ) -> bool {
        let mut guard = self.armed.lock().unwrap();
        while !*guard {
            if is_cancelled(gen, gen_arc) {
                return false;
            }
            if let Ok(WorkerCmd::Stop) = rx.try_recv() {
                return false;
            }
            let (next_guard, _) = self
                .cv
                .wait_timeout(guard, Duration::from_millis(40))
                .unwrap();
            guard = next_guard;
        }
        true
    }
}

struct ActiveWorker {
    gen: Arc<AtomicU64>,
    shared: Arc<OutputShared>,
    tx: mpsc::Sender<WorkerCmd>,
}

struct PreloadedWorker {
    url: String,
    quality: String,
    gen_id: u64,
    gen: Arc<AtomicU64>,
    shared: Arc<OutputShared>,
    tx: mpsc::Sender<WorkerCmd>,
    gate: Arc<PreloadGate>,
}

struct EngineWorkers {
    next_gen: u64,
    active: Option<ActiveWorker>,
    outgoing: Option<ActiveWorker>,
    preloaded: Option<PreloadedWorker>,
}

pub struct NativeAudioEngine {
    workers: Arc<Mutex<EngineWorkers>>,
    dsee_settings: Arc<Mutex<DseeSettings>>,
    app_handle: Arc<Mutex<Option<AppHandle>>>,
}

impl NativeAudioEngine {
    pub fn new() -> Self {
        Self {
            workers: Arc::new(Mutex::new(EngineWorkers {
                next_gen: 0,
                active: None,
                outgoing: None,
                preloaded: None,
            })),
            dsee_settings: Arc::new(Mutex::new(DseeSettings::default())),
            app_handle: Arc::new(Mutex::new(None)),
        }
    }

    pub fn set_app_handle(&self, handle: AppHandle) {
        *self.app_handle.lock().unwrap() = Some(handle);
    }

    pub fn set_dsee_settings(&self, settings: DseeSettings) {
        *self.dsee_settings.lock().unwrap() = settings;
    }

    pub fn get_dsee_settings(&self) -> DseeSettings {
        self.dsee_settings.lock().unwrap().clone()
    }

    pub fn set_volume(&self, volume: f32, muted: bool) {
        let vol_bits = volume.clamp(0.0, 1.0).to_bits();
        let workers = self.workers.lock().unwrap();
        if let Some(active) = workers.active.as_ref() {
            active.shared.volume_bits.store(vol_bits, Ordering::Relaxed);
            active.shared.muted.store(muted, Ordering::Relaxed);
        }
        if let Some(outgoing) = workers.outgoing.as_ref() {
            outgoing.shared.volume_bits.store(vol_bits, Ordering::Relaxed);
            outgoing.shared.muted.store(muted, Ordering::Relaxed);
        }
    }

    pub fn pause(&self) {
        let workers = self.workers.lock().unwrap();
        if let Some(active) = workers.active.as_ref() {
            active.shared.paused.store(true, Ordering::Relaxed);
            active.shared.reset_levels();
        }
        if let Some(outgoing) = workers.outgoing.as_ref() {
            outgoing.shared.paused.store(true, Ordering::Relaxed);
            outgoing.shared.reset_levels();
        }
        drop(workers);
        emit_levels(
            &self.app_handle,
            &NativeAudioLevelsEvent {
                energy: 0.0,
                bass: 0.0,
                mid: 0.0,
                treble: 0.0,
            },
        );
    }

    pub fn resume(&self) {
        let workers = self.workers.lock().unwrap();
        if let Some(active) = workers.active.as_ref() {
            active.shared.paused.store(false, Ordering::Relaxed);
        }
        if let Some(outgoing) = workers.outgoing.as_ref() {
            outgoing.shared.paused.store(false, Ordering::Relaxed);
        }
    }

    pub fn seek(&self, seconds: f64) {
        let mut workers = self.workers.lock().unwrap();
        if let Some(outgoing) = workers.outgoing.take() {
            outgoing.gen.fetch_add(1, Ordering::SeqCst);
            let _ = outgoing.tx.send(WorkerCmd::Stop);
            outgoing.shared.paused.store(true, Ordering::Relaxed);
            outgoing.shared.reset_levels();
        }
        if let Some(active) = workers.active.as_ref() {
            active.shared.cancel_fade();
            let _ = active.tx.send(WorkerCmd::Seek(seconds.max(0.0)));
        }
    }

    pub fn start_fade_out(&self, duration_secs: f64) {
        let workers = self.workers.lock().unwrap();
        if let Some(active) = workers.active.as_ref() {
            active.shared.start_fade_out(duration_secs);
        }
    }

    pub fn stop(&self) {
        let mut workers = self.workers.lock().unwrap();
        if let Some(active) = workers.active.take() {
            active.gen.fetch_add(1, Ordering::SeqCst);
            let _ = active.tx.send(WorkerCmd::Stop);
            active.shared.paused.store(true, Ordering::Relaxed);
            active.shared.reset_levels();
        }
        if let Some(outgoing) = workers.outgoing.take() {
            outgoing.gen.fetch_add(1, Ordering::SeqCst);
            let _ = outgoing.tx.send(WorkerCmd::Stop);
            outgoing.shared.paused.store(true, Ordering::Relaxed);
            outgoing.shared.reset_levels();
        }
        if let Some(pre) = workers.preloaded.take() {
            pre.gen.fetch_add(1, Ordering::SeqCst);
            let _ = pre.tx.send(WorkerCmd::Stop);
            pre.gate.notify();
        }
        drop(workers);
        emit_levels(
            &self.app_handle,
            &NativeAudioLevelsEvent {
                energy: 0.0,
                bass: 0.0,
                mid: 0.0,
                treble: 0.0,
            },
        );
    }

    pub fn preload(&self, url: String, quality: String, api_client: ZvukApiClient) {
        let (gen, gen_arc, new_shared, gate, rx) = {
            let mut workers = self.workers.lock().unwrap();
            if let Some(existing) = workers.preloaded.as_ref() {
                if existing.url == url
                    && existing.quality == quality
                    && !existing.gate.failed.load(Ordering::Acquire)
                    && !is_cancelled(existing.gen_id, &existing.gen)
                {
                    return;
                }
            }

            if let Some(old_pre) = workers.preloaded.take() {
                old_pre.gen.fetch_add(1, Ordering::SeqCst);
                let _ = old_pre.tx.send(WorkerCmd::Stop);
                old_pre.gate.notify();
            }

            workers.next_gen += 1;
            let gen = workers.next_gen;
            let new_shared = OutputShared::new(1.0, false);
            let gate = PreloadGate::new(false);
            let (tx, rx) = mpsc::channel::<WorkerCmd>();
            let gen_arc = Arc::new(AtomicU64::new(gen));

            workers.preloaded = Some(PreloadedWorker {
                url: url.clone(),
                quality: quality.clone(),
                gen_id: gen,
                gen: Arc::clone(&gen_arc),
                shared: Arc::clone(&new_shared),
                tx,
                gate: Arc::clone(&gate),
            });

            (gen, gen_arc, new_shared, gate, rx)
        };

        let dsee_arc = Arc::clone(&self.dsee_settings);
        let app_arc = Arc::clone(&self.app_handle);

        thread::spawn(move || {
            let rt = match tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
            {
                Ok(rt) => rt,
                Err(e) => {
                    gate.failed.store(true, Ordering::Release);
                    if gate.is_armed() {
                        emit_error(&app_arc, format!("Failed to create tokio runtime: {e}"));
                    } else {
                        log::warn!("[NativeAudioEngine] Preload runtime error: {e}");
                    }
                    return;
                }
            };

            let http = build_http_client();

            let res = run_playback_loop(
                gen,
                &gen_arc,
                &url,
                &quality,
                &new_shared,
                &dsee_arc,
                &app_arc,
                &rx,
                &rt,
                &http,
                &api_client,
                Some(&gate),
            );

            if let Err(e) = res {
                gate.failed.store(true, Ordering::Release);
                if gate.is_armed()
                    && !new_shared.is_outgoing.load(Ordering::Relaxed)
                    && gen_arc.load(Ordering::SeqCst) == gen
                {
                    log::error!("[NativeAudioEngine] Playback error: {e}");
                    emit_error(&app_arc, e);
                } else {
                    log::warn!("[NativeAudioEngine] Preload failed (will retry on play): {e}");
                }
            }
        });
    }

    #[allow(clippy::too_many_arguments)]
    pub fn play(
        &self,
        url: String,
        quality: String,
        volume: f32,
        muted: bool,
        start_paused: bool,
        crossfade_secs: Option<f64>,
        api_client: ZvukApiClient,
    ) {
        let promoted_or_spawn = {
            let mut workers = self.workers.lock().unwrap();
            workers.next_gen += 1;
            let gen = workers.next_gen;

            let crossfade = crossfade_secs.filter(|&s| s > 0.05 && !start_paused);
            if let Some(fade_secs) = crossfade {
                if let Some(old_out) = workers.outgoing.take() {
                    old_out.gen.fetch_add(1, Ordering::SeqCst);
                    let _ = old_out.tx.send(WorkerCmd::Stop);
                    old_out.shared.paused.store(true, Ordering::Relaxed);
                    old_out.shared.reset_levels();
                }
                if let Some(prev_active) = workers.active.take() {
                    prev_active.shared.is_outgoing.store(true, Ordering::Release);
                    if prev_active.shared.fade_mode.load(Ordering::Acquire) != FADE_OUT {
                        prev_active.shared.start_fade_out(fade_secs);
                    }
                    workers.outgoing = Some(prev_active);
                }
            } else {
                if let Some(active) = workers.active.take() {
                    active.gen.fetch_add(1, Ordering::SeqCst);
                    let _ = active.tx.send(WorkerCmd::Stop);
                    active.shared.paused.store(true, Ordering::Relaxed);
                    active.shared.reset_levels();
                }
                if let Some(outgoing) = workers.outgoing.take() {
                    outgoing.gen.fetch_add(1, Ordering::SeqCst);
                    let _ = outgoing.tx.send(WorkerCmd::Stop);
                    outgoing.shared.paused.store(true, Ordering::Relaxed);
                    outgoing.shared.reset_levels();
                }
            }

            let promoted = if let Some(pre) = workers.preloaded.take() {
                if pre.url == url
                    && pre.quality == quality
                    && !pre.gate.failed.load(Ordering::Acquire)
                    && !is_cancelled(pre.gen_id, &pre.gen)
                {
                    Some(pre)
                } else {
                    pre.gen.fetch_add(1, Ordering::SeqCst);
                    let _ = pre.tx.send(WorkerCmd::Stop);
                    pre.gate.notify();
                    None
                }
            } else {
                None
            };

            if let Some(pre) = promoted {
                pre.shared
                    .volume_bits
                    .store(volume.clamp(0.0, 1.0).to_bits(), Ordering::Relaxed);
                pre.shared.muted.store(muted, Ordering::Relaxed);
                pre.shared.paused.store(start_paused, Ordering::Relaxed);
                if let Some(fade_secs) = crossfade {
                    pre.shared.start_fade_in(fade_secs);
                } else {
                    pre.shared.cancel_fade();
                }
                pre.gate.arm();
                workers.active = Some(ActiveWorker {
                    gen: pre.gen,
                    shared: pre.shared,
                    tx: pre.tx,
                });
                None
            } else {
                let new_shared = OutputShared::new(volume.clamp(0.0, 1.0), muted);
                new_shared.paused.store(start_paused, Ordering::Relaxed);
                if let Some(fade_secs) = crossfade {
                    new_shared.start_fade_in(fade_secs);
                }

                let (tx, rx) = mpsc::channel::<WorkerCmd>();
                let gen_arc = Arc::new(AtomicU64::new(gen));
                workers.active = Some(ActiveWorker {
                    gen: Arc::clone(&gen_arc),
                    shared: Arc::clone(&new_shared),
                    tx,
                });

                Some((gen, gen_arc, new_shared, rx))
            }
        };

        let Some((gen, gen_arc, new_shared, rx)) = promoted_or_spawn else {
            return;
        };

        let dsee_arc = Arc::clone(&self.dsee_settings);
        let app_arc = Arc::clone(&self.app_handle);

        thread::spawn(move || {
            let rt = match tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
            {
                Ok(rt) => rt,
                Err(e) => {
                    emit_error(&app_arc, format!("Failed to create tokio runtime: {e}"));
                    return;
                }
            };

            let http = build_http_client();

            let res = run_playback_loop(
                gen,
                &gen_arc,
                &url,
                &quality,
                &new_shared,
                &dsee_arc,
                &app_arc,
                &rx,
                &rt,
                &http,
                &api_client,
                None,
            );

            if let Err(e) = res {
                if !new_shared.is_outgoing.load(Ordering::Relaxed)
                    && gen_arc.load(Ordering::SeqCst) == gen
                {
                    log::error!("[NativeAudioEngine] Playback error: {e}");
                    emit_error(&app_arc, e);
                }
            }
        });
    }
}

fn dsee_log(msg: &str) {
    log::info!("[DSEE_HX] {msg}");
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open("stream_debug.log")
    {
        use std::io::Write;
        let _ = writeln!(f, "[DSEE_HX] {msg}");
    }
}

fn emit_error(app_arc: &Arc<Mutex<Option<AppHandle>>>, message: String) {
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open("stream_debug.log")
    {
        use std::io::Write;
        let _ = writeln!(f, "[NativeAudioEngine] ERROR: {}", message);
    }
    if let Some(app) = app_arc.lock().unwrap().as_ref() {
        let _ = app.emit("native-audio-error", serde_json::json!({ "message": message }));
    }
}

fn emit_ended(app_arc: &Arc<Mutex<Option<AppHandle>>>) {
    if let Some(app) = app_arc.lock().unwrap().as_ref() {
        let _ = app.emit("native-audio-ended", serde_json::json!({}));
    }
}

fn emit_state(app_arc: &Arc<Mutex<Option<AppHandle>>>, ev: &NativeAudioStateEvent) {
    if let Some(app) = app_arc.lock().unwrap().as_ref() {
        let _ = app.emit("native-audio-state", ev);
    }
}

fn emit_levels(app_arc: &Arc<Mutex<Option<AppHandle>>>, ev: &NativeAudioLevelsEvent) {
    if let Some(app) = app_arc.lock().unwrap().as_ref() {
        let _ = app.emit("native-audio-levels", ev);
    }
}

#[allow(clippy::too_many_arguments)]
fn maybe_emit_telemetry(
    app_arc: &Arc<Mutex<Option<AppHandle>>>,
    shared: &OutputShared,
    device_rate: u32,
    seek_base_secs: f64,
    total_duration: f64,
    input_rate: u32,
    dsp_rate: u32,
    dsp_active: bool,
    dsee_processing: bool,
    f76: bool,
    f80: bool,
    dsee_active_at_frame: Option<u64>,
    last_emit: &mut Instant,
    last_levels_emit: &mut Instant,
) {
    if shared.is_outgoing.load(Ordering::Relaxed) {
        return;
    }
    let is_playing = !shared.paused.load(Ordering::Relaxed);
    let energy = f32::from_bits(shared.energy_bits.load(Ordering::Relaxed));
    let bass = f32::from_bits(shared.bass_bits.load(Ordering::Relaxed));
    let mid = f32::from_bits(shared.mid_bits.load(Ordering::Relaxed));
    let treble = f32::from_bits(shared.treble_bits.load(Ordering::Relaxed));

    if is_playing && last_levels_emit.elapsed() >= Duration::from_millis(24) {
        *last_levels_emit = Instant::now();
        emit_levels(
            app_arc,
            &NativeAudioLevelsEvent {
                energy,
                bass,
                mid,
                treble,
            },
        );
    }

    if last_emit.elapsed() >= Duration::from_millis(100) {
        *last_emit = Instant::now();
        let frames_played = shared.frames_played.load(Ordering::Relaxed);
        let played_secs = frames_played as f64 / device_rate as f64;
        let (eff_dsp_active, eff_dsee_processing, eff_output_rate, eff_f76, eff_f80) =
            if let Some(target_frame) = dsee_active_at_frame {
                if frames_played < target_frame {
                    (false, true, input_rate, false, false)
                } else {
                    (true, false, dsp_rate, f76, f80)
                }
            } else {
                (dsp_active, dsee_processing, dsp_rate, f76, f80)
            };
        emit_state(
            app_arc,
            &NativeAudioStateEvent {
                position: (seek_base_secs + played_secs).min(total_duration),
                duration: total_duration,
                is_playing,
                input_rate,
                output_rate: eff_output_rate,
                dsp_active: eff_dsp_active,
                dsee_processing: eff_dsee_processing,
                f76_active: eff_f76,
                f80_active: eff_f80,
                energy,
                bass,
                mid,
                treble,
            },
        );
    }
}

fn is_cancelled(gen: u64, gen_arc: &AtomicU64) -> bool {
    gen_arc.load(Ordering::SeqCst) != gen
}

#[allow(clippy::too_many_arguments)]
#[allow(clippy::too_many_arguments)]
fn run_playback_loop(
    gen: u64,
    gen_arc: &Arc<AtomicU64>,
    url: &str,
    quality: &str,
    shared: &Arc<OutputShared>,
    dsee_arc: &Arc<Mutex<DseeSettings>>,
    app_arc: &Arc<Mutex<Option<AppHandle>>>,
    rx: &mpsc::Receiver<WorkerCmd>,
    rt: &tokio::runtime::Runtime,
    http: &reqwest::Client,
    api_client: &ZvukApiClient,
    gate: Option<&Arc<PreloadGate>>,
) -> Result<(), String> {
    if is_cancelled(gen, gen_arc) {
        return Ok(());
    }

    if url.contains(".m3u8") {
        let (init_bytes, segments, total_duration, key_cache) =
            load_hls_playlist(url, quality, rt, http, api_client)?;
        log::info!(
            "[NativeAudioEngine] HLS loaded: {} segments, init_map={}, total_dur={:.1}s",
            segments.len(),
            init_bytes.as_ref().map(|b| b.len()).unwrap_or(0),
            total_duration
        );
        let is_flac_request = quality.eq_ignore_ascii_case("flac");
        run_hls_playback(
            gen,
            gen_arc,
            init_bytes,
            segments,
            total_duration,
            key_cache,
            is_flac_request,
            shared,
            dsee_arc,
            app_arc,
            rx,
            rt,
            api_client,
            gate,
        )
    } else {
        let ext = url
            .split('?')
            .next()
            .and_then(|p| p.rsplit('.').next())
            .filter(|e| e.len() <= 5)
            .map(|s| s.to_string());

        let (shared_bytes, content_len) =
            start_progressive_download(url, gen, Arc::clone(gen_arc))?;

        shared_bytes.wait_for_initial(24 * 1024)?;

        let pcm = SharedPcmBuffer::new();
        let (sample_rate, bits_per_sample, codec_name, duration_secs) =
            match open_progressive_decoder(Arc::clone(&shared_bytes), content_len, ext.as_deref()) {
                Ok(prog) => {
                    let sr = prog.sample_rate;
                    let bits = prog.bits_per_sample;
                    let codec = prog.codec_name.clone();
                    let dur = prog.duration_secs;
                    let pcm_clone = Arc::clone(&pcm);
                    thread::spawn(move || {
                        decode_progressive_loop(prog, pcm_clone);
                    });
                    (sr, bits, codec, dur)
                }
                Err(e) => {
                    log::warn!(
                        "[NativeAudioEngine] Progressive probe failed ({e}), waiting for full stream..."
                    );
                    shared_bytes.wait_for_initial(usize::MAX).or_else(|err| {
                        if shared_bytes.buf.lock().unwrap().eof {
                            Ok(())
                        } else {
                            Err(err)
                        }
                    })?;
                    let full_bytes = std::mem::take(&mut shared_bytes.buf.lock().unwrap().data);
                    let decoded = decode_bytes(full_bytes, ext.as_deref())?;
                    let sr = decoded.sample_rate;
                    let bits = decoded.bits_per_sample;
                    let codec = decoded.codec_name;
                    let dur = decoded.duration_secs;
                    {
                        let mut st = pcm.state.lock().unwrap();
                        st.samples = decoded.samples_stereo;
                        st.eof = true;
                        pcm.cv.notify_all();
                    }
                    (sr, bits, codec, dur)
                }
            };

        let _stream_guard = StreamAbortGuard {
            bytes: Arc::clone(&shared_bytes),
            pcm: Arc::clone(&pcm),
        };

        run_direct_playback(
            gen,
            gen_arc,
            pcm,
            sample_rate,
            bits_per_sample,
            codec_name,
            duration_secs,
            shared,
            dsee_arc,
            app_arc,
            rx,
            gate,
        )
    }
}

struct StreamAbortGuard {
    bytes: Arc<SharedByteStream>,
    pcm: Arc<SharedPcmBuffer>,
}

impl Drop for StreamAbortGuard {
    fn drop(&mut self) {
        self.bytes.abort();
        self.pcm.abort();
    }
}

fn start_progressive_download(
    url: &str,
    gen: u64,
    gen_arc: Arc<AtomicU64>,
) -> Result<(Arc<SharedByteStream>, Option<u64>), String> {
    let shared_bytes = SharedByteStream::new();
    let bg_bytes = Arc::clone(&shared_bytes);
    let url_owned = url.to_string();

    let (meta_tx, meta_rx) = mpsc::channel::<Result<Option<u64>, String>>();

    thread::spawn(move || {
        let rt = match tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
        {
            Ok(rt) => rt,
            Err(e) => {
                let msg = format!("Failed to create download runtime: {e}");
                let _ = meta_tx.send(Err(msg.clone()));
                bg_bytes.fail(msg);
                return;
            }
        };
        let http = build_http_client();

        rt.block_on(async move {
            let mut resp_opt = None;
            let mut last_err = String::new();
            for attempt in 0..3 {
                if is_cancelled(gen, &gen_arc) || bg_bytes.buf.lock().unwrap().aborted {
                    let _ = meta_tx.send(Err("Playback cancelled".to_string()));
                    bg_bytes.abort();
                    return;
                }
                match http.get(&url_owned).send().await {
                    Ok(resp) if resp.status().is_success() => {
                        resp_opt = Some(resp);
                        break;
                    }
                    Ok(resp) => {
                        let status = resp.status();
                        last_err = format!("HTTP {status} fetching stream");
                        if !status.is_server_error() && status.as_u16() != 429 {
                            break;
                        }
                    }
                    Err(e) => {
                        last_err = e.to_string();
                    }
                }
                if attempt < 2 {
                    tokio::time::sleep(Duration::from_millis(if attempt == 0 { 150 } else { 400 })).await;
                }
            }

            let Some(mut resp) = resp_opt else {
                let _ = meta_tx.send(Err(last_err.clone()));
                bg_bytes.fail(last_err);
                return;
            };

            let content_len = resp.content_length();
            let _ = meta_tx.send(Ok(content_len));

            loop {
                if is_cancelled(gen, &gen_arc) || bg_bytes.buf.lock().unwrap().aborted {
                    bg_bytes.abort();
                    return;
                }
                match resp.chunk().await {
                    Ok(Some(chunk)) => {
                        bg_bytes.push_bytes(&chunk);
                    }
                    Ok(None) => {
                        bg_bytes.finish();
                        return;
                    }
                    Err(e) => {
                        bg_bytes.fail(format!("Stream read error: {e}"));
                        return;
                    }
                }
            }
        });
    });

    let content_len = meta_rx
        .recv()
        .map_err(|_| "Download thread terminated unexpectedly".to_string())??;
    Ok((shared_bytes, content_len))
}

fn build_http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent(crate::api_client::APP_USER_AGENT)
        .http1_only()
        .pool_max_idle_per_host(0)
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(20))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

fn fetch_bytes_with_retry<F>(
    http: &reqwest::Client,
    rt: &tokio::runtime::Runtime,
    url: &str,
    label: &str,
    is_aborted: F,
) -> Result<Vec<u8>, String>
where
    F: Fn() -> bool,
{
    const MAX_ATTEMPTS: usize = 3;
    let mut last_err = String::new();
    for attempt in 0..MAX_ATTEMPTS {
        if is_aborted() {
            return Err("Playback cancelled".to_string());
        }
        let res: Result<(reqwest::StatusCode, Vec<u8>), String> = rt.block_on(async {
            let resp = http.get(url).send().await.map_err(|e| e.to_string())?;
            let status = resp.status();
            if !status.is_success() {
                return Ok((status, Vec::new()));
            }
            let bytes = resp.bytes().await.map(|b| b.to_vec()).map_err(|e| e.to_string())?;
            Ok((status, bytes))
        });

        match res {
            Ok((status, bytes)) if status.is_success() => return Ok(bytes),
            Ok((status, _)) => {
                last_err = format!("HTTP {status} fetching {label}");
                if !status.is_server_error() && status.as_u16() != 429 {
                    return Err(last_err);
                }
            }
            Err(e) => {
                last_err = e;
            }
        }

        if attempt + 1 < MAX_ATTEMPTS {
            let delay_ms = if attempt == 0 { 150 } else { 400 };
            thread::sleep(Duration::from_millis(delay_ms));
        }
    }
    Err(last_err)
}

fn fetch_text_with_retry<F>(
    http: &reqwest::Client,
    rt: &tokio::runtime::Runtime,
    url: &str,
    label: &str,
    is_aborted: F,
) -> Result<String, String>
where
    F: Fn() -> bool,
{
    let bytes = fetch_bytes_with_retry(http, rt, url, label, is_aborted)?;
    String::from_utf8(bytes).map_err(|e| format!("Invalid UTF-8 in {label}: {e}"))
}

fn is_mp4_init_header(bytes: &[u8]) -> bool {
    bytes.len() >= 8
        && (&bytes[4..8] == b"ftyp" || &bytes[4..8] == b"styp" || &bytes[4..8] == b"moov")
}

fn load_hls_playlist(
    url: &str,
    quality: &str,
    rt: &tokio::runtime::Runtime,
    http: &reqwest::Client,
    api_client: &ZvukApiClient,
) -> Result<(Option<Vec<u8>>, Vec<HlsSegment>, f64, HashMap<String, Vec<u8>>), String> {
    let mut key_cache: HashMap<String, Vec<u8>> = HashMap::new();
    let mut current_url = url.to_string();
    for _ in 0..3 {
        let body = fetch_text_with_retry(http, rt, &current_url, "m3u8", || false)?;

        match parse_m3u8(&current_url, &body) {
            M3u8Playlist::Master(variants) => {
                let picked = pick_variant(&variants, quality)
                    .ok_or_else(|| "No variants in master m3u8".to_string())?;
                current_url = picked.url.clone();
            }
            M3u8Playlist::Media {
                init_map_url,
                init_map_key,
                segments,
                total_duration,
                has_drm,
            } => {
                if has_drm {
                    return Err("HLS stream uses DRM (SAMPLE-AES/Widevine), falling back to HQ".to_string());
                }
                let init_bytes = if let Some(map_url) = init_map_url {
                    let mut b = fetch_bytes_with_retry(http, rt, &map_url, "init map", || false)?;
                    if !is_mp4_init_header(&b) {
                        let effective_key = init_map_key
                            .as_ref()
                            .or_else(|| segments.first().and_then(|s| s.key.as_ref()));
                        if let Some(key_info) = effective_key {
                            let key_bytes = if let Some(cached) = key_cache.get(&key_info.uri) {
                                cached.clone()
                            } else {
                                let fetched = rt
                                    .block_on(api_client.fetch_audio_key(&key_info.uri, None))
                                    .map_err(|e| format!("Init key fetch failed: {e}"))?;
                                key_cache.insert(key_info.uri.clone(), fetched.clone());
                                fetched
                            };

                            let mut iv_candidates: Vec<[u8; 16]> = vec![key_info.iv, [0u8; 16]];
                            if let Some(first_seg_key) = segments.first().and_then(|s| s.key.as_ref()) {
                                iv_candidates.push(first_seg_key.iv);
                            }
                            iv_candidates.push(1u128.to_be_bytes());

                            let mut decrypted_ok = None;
                            let mut last_dec_err = None;
                            for iv in iv_candidates {
                                match decrypt_aes128_cbc(&b, &key_bytes, &iv) {
                                    Ok(dec) if is_mp4_init_header(&dec) => {
                                        decrypted_ok = Some(dec);
                                        break;
                                    }
                                    Ok(_) => {}
                                    Err(e) => last_dec_err = Some(e),
                                }
                            }

                            b = match decrypted_ok {
                                Some(dec) => dec,
                                None => {
                                    return Err(last_dec_err.unwrap_or_else(|| {
                                        "HLS init segment decryption failed (invalid MP4 header)".to_string()
                                    }));
                                }
                            };
                        }
                    }
                    if b.windows(4).any(|w| w == b"enca" || w == b"sinf" || w == b"pssh") {
                        return Err("HLS fMP4 init segment uses DRM encryption, falling back to HQ".to_string());
                    }
                    Some(b)
                } else {
                    None
                };
                return Ok((init_bytes, segments, total_duration, key_cache));
            }
        }
    }
    Err("Too many master m3u8 redirects".to_string())
}

fn build_dsee_processor(
    input_rate: u32,
    bits: u16,
    codec_name: &str,
    settings: &DseeSettings,
) -> Option<DseeStreamProcessor> {
    if !settings.enabled {
        return None;
    }
    let is_lossless = codec_name.eq_ignore_ascii_case("flac")
        || codec_name.eq_ignore_ascii_case("alac");
    if is_lossless && settings.bypass_lossless {
        dsee_log(&format!("Bypassing DSEE HX for lossless codec={codec_name}"));
        return None;
    }
    let factor = settings.upsample_factor.clamp(1, 4);
    let target_rate = if factor == 4 {
        input_rate * 4
    } else if factor == 2 {
        input_rate * 2
    } else {
        input_rate
    };
    let cfg = DseeStreamConfig {
        input_rate,
        output_rate: target_rate,
        channels: 2,
        bits,
        bit_rate: 320_000,
        codec_name: codec_name.to_string(),
        enable: true,
        heq_enabled: settings.heq_enabled,
        level_override: 0,
        f80_override: 0,
    };
    match DseeStreamProcessor::new(&cfg) {
        Ok(proc) => {
            dsee_log(&format!(
                "Processor initialized: codec={codec_name}, {input_rate}Hz -> {}Hz, f76={}, f80={}, heq={}",
                proc.dst_rate(),
                proc.is_f76_active(),
                proc.is_f80_active(),
                settings.heq_enabled
            ));
            Some(proc)
        }
        Err(e) => {
            dsee_log(&format!("DSEE init failed ({e}), falling back to bypass"));
            None
        }
    }
}

fn resample_stereo_linear(input: &[f32], in_rate: u32, out_rate: u32, out: &mut Vec<f32>) {
    out.clear();
    if in_rate == out_rate || input.len() < 4 {
        out.extend_from_slice(input);
        return;
    }
    let in_frames = input.len() / 2;
    let out_frames = ((in_frames as f64) * (out_rate as f64) / (in_rate as f64)).round() as usize;
    out.reserve(out_frames * 2);
    let step = (in_frames - 1) as f64 / (out_frames.max(1) as f64);
    for i in 0..out_frames {
        let pos = i as f64 * step;
        let idx = (pos as usize).min(in_frames - 2);
        let frac = (pos - idx as f64) as f32;
        let l0 = input[idx * 2];
        let r0 = input[idx * 2 + 1];
        let l1 = input[(idx + 1) * 2];
        let r1 = input[(idx + 1) * 2 + 1];
        out.push(l0 + (l1 - l0) * frac);
        out.push(r0 + (r1 - r0) * frac);
    }
}

enum PushInterrupt {
    Cmd(WorkerCmd),
    DeviceChanged,
}

#[allow(clippy::too_many_arguments)]
fn push_with_backpressure(
    output: &mut AudioOutput,
    samples: &[f32],
    gen: u64,
    gen_arc: &AtomicU64,
    rx: &mpsc::Receiver<WorkerCmd>,
    shared: &Arc<OutputShared>,
    app_arc: &Arc<Mutex<Option<AppHandle>>>,
    seek_base_secs: f64,
    total_duration: f64,
    input_rate: u32,
    dsp_rate: u32,
    dsp_active: bool,
    dsee_processing: bool,
    f76: bool,
    f80: bool,
    dsee_active_at_frame: Option<u64>,
    last_emit: &mut Instant,
    last_levels_emit: &mut Instant,
) -> Option<PushInterrupt> {
    let mut offset = 0usize;
    while offset < samples.len() {
        if is_cancelled(gen, gen_arc)
            || (shared.is_outgoing.load(Ordering::Relaxed)
                && shared.fade_finished.load(Ordering::Acquire))
        {
            return Some(PushInterrupt::Cmd(WorkerCmd::Stop));
        }
        if let Ok(cmd) = rx.try_recv() {
            return Some(PushInterrupt::Cmd(cmd));
        }
        if output.device_changed() {
            return Some(PushInterrupt::DeviceChanged);
        }
        let avail = output.available_space();
        if avail >= 256 {
            let chunk = (samples.len() - offset).min(avail);
            // Keep stereo pair alignment
            let chunk = chunk - (chunk % 2);
            if chunk > 0 {
                let pushed = output.push_stereo_samples(&samples[offset..offset + chunk]);
                offset += pushed;
            }
        } else {
            thread::sleep(Duration::from_millis(12));
        }

        maybe_emit_telemetry(
            app_arc,
            shared,
            output.device_rate,
            seek_base_secs,
            total_duration,
            input_rate,
            dsp_rate,
            dsp_active,
            dsee_processing,
            f76,
            f80,
            dsee_active_at_frame,
            last_emit,
            last_levels_emit,
        );
    }
    None
}

const PREFETCH_DECODED_AHEAD: usize = 3;
const PREPROCESSED_AHEAD: usize = 3;

struct ProcessedSegment {
    samples: Vec<f32>,
    input_rate: u32,
    dsp_rate: u32,
    dsp_active: bool,
    f76: bool,
    f80: bool,
}

struct HlsLookahead {
    rx: mpsc::Receiver<Result<ProcessedSegment, String>>,
    epoch: Arc<AtomicU64>,
}

impl HlsLookahead {
    fn cancel(self) {
        self.epoch.fetch_add(1, Ordering::SeqCst);
        drop(self.rx);
    }
}

fn fetch_and_decode_segment<F>(
    seg: &HlsSegment,
    init_bytes: Option<&[u8]>,
    key_cache: &Arc<Mutex<HashMap<String, Vec<u8>>>>,
    rt: &tokio::runtime::Runtime,
    http: &reqwest::Client,
    api_client: &ZvukApiClient,
    is_aborted: F,
) -> Result<crate::audio_engine::decoder::DecodedAudio, String>
where
    F: Fn() -> bool,
{
    let raw = fetch_bytes_with_retry(http, rt, &seg.url, "segment", is_aborted)?;

    let decrypted = if let Some(ref key_info) = seg.key {
        let cached_opt = key_cache.lock().unwrap().get(&key_info.uri).cloned();
        let key_bytes = if let Some(cached) = cached_opt {
            cached
        } else {
            let mut fetched_opt = None;
            let mut last_err = String::new();
            for attempt in 0..2 {
                match rt.block_on(api_client.fetch_audio_key(&key_info.uri, None)) {
                    Ok(k) => {
                        fetched_opt = Some(k);
                        break;
                    }
                    Err(e) => {
                        last_err = format!("Key fetch failed: {e}");
                        if attempt == 0 {
                            thread::sleep(Duration::from_millis(150));
                        }
                    }
                }
            }
            let fetched = fetched_opt.ok_or(last_err)?;
            key_cache
                .lock()
                .unwrap()
                .insert(key_info.uri.clone(), fetched.clone());
            fetched
        };
        decrypt_aes128_cbc(&raw, &key_bytes, &key_info.iv)?
    } else {
        raw
    };

    let seg_ext = seg
        .url
        .split('?')
        .next()
        .and_then(|p| p.rsplit('.').next())
        .filter(|e| e.len() <= 5);

    let (payload, probe_hint) = if let Some(init) = init_bytes {
        let mut combined = Vec::with_capacity(init.len() + decrypted.len());
        combined.extend_from_slice(init);
        combined.extend_from_slice(&decrypted);
        (combined, Some("mp4"))
    } else {
        let extracted = maybe_extract_ts_audio(&decrypted);
        let hint = if seg_ext == Some("ts") {
            Some("aac")
        } else {
            seg_ext
        };
        (extracted, hint)
    };

    decode_bytes(payload, probe_hint)
}

#[allow(clippy::too_many_arguments)]
fn start_hls_lookahead(
    start_idx: usize,
    gen: u64,
    gen_arc: Arc<AtomicU64>,
    init_bytes: Arc<Option<Vec<u8>>>,
    segments: Arc<Vec<HlsSegment>>,
    key_cache: Arc<Mutex<HashMap<String, Vec<u8>>>>,
    is_flac_request: bool,
    dsee_arc: Arc<Mutex<DseeSettings>>,
    api_client: ZvukApiClient,
) -> HlsLookahead {
    let epoch = Arc::new(AtomicU64::new(0));
    let (decoded_tx, decoded_rx) =
        mpsc::sync_channel::<Result<crate::audio_engine::decoder::DecodedAudio, String>>(
            PREFETCH_DECODED_AHEAD,
        );
    let (processed_tx, processed_rx) =
        mpsc::sync_channel::<Result<ProcessedSegment, String>>(PREPROCESSED_AHEAD);

    let fetch_epoch = Arc::clone(&epoch);
    let fetch_gen_arc = Arc::clone(&gen_arc);
    thread::spawn(move || {
        let rt = match tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
        {
            Ok(rt) => rt,
            Err(e) => {
                let _ = decoded_tx.send(Err(format!("Failed to create tokio runtime: {e}")));
                return;
            }
        };
        let http = build_http_client();

        for idx in start_idx..segments.len() {
            if is_cancelled(gen, &fetch_gen_arc) || fetch_epoch.load(Ordering::SeqCst) != 0 {
                return;
            }
            let res = fetch_and_decode_segment(
                &segments[idx],
                init_bytes.as_ref().as_deref(),
                &key_cache,
                &rt,
                &http,
                &api_client,
                || is_cancelled(gen, &fetch_gen_arc) || fetch_epoch.load(Ordering::SeqCst) != 0,
            );
            if is_cancelled(gen, &fetch_gen_arc) || fetch_epoch.load(Ordering::SeqCst) != 0 {
                return;
            }
            let is_err = res.is_err();
            if decoded_tx.send(res).is_err() || is_err {
                return;
            }
        }
    });

    let dsp_epoch = Arc::clone(&epoch);
    let dsp_gen_arc = Arc::clone(&gen_arc);
    thread::spawn(move || {
        let mut dsp_opt: Option<DseeStreamProcessor> = None;
        let mut dsp_initialized = false;
        let mut input_rate = 44100u32;
        let mut dsp_rate = 44100u32;
        let mut dsp_active = false;
        let mut f76 = false;
        let mut f80 = false;

        while let Ok(item) = decoded_rx.recv() {
            if is_cancelled(gen, &dsp_gen_arc) || dsp_epoch.load(Ordering::SeqCst) != 0 {
                return;
            }
            let decoded = match item {
                Ok(d) => d,
                Err(e) => {
                    let _ = processed_tx.send(Err(e));
                    return;
                }
            };

            if !dsp_initialized {
                dsp_initialized = true;
                input_rate = decoded.sample_rate;
                let settings = dsee_arc.lock().unwrap().clone();
                if is_flac_request && settings.enabled && decoded.codec_name.eq_ignore_ascii_case("aac") {
                    let _ = processed_tx.send(Err(
                        "HLS stream uses AAC (no HiFi), falling back to HQ MP3 for DSEE HX".to_string(),
                    ));
                    return;
                }
                dsp_opt = build_dsee_processor(
                    decoded.sample_rate,
                    decoded.bits_per_sample,
                    &decoded.codec_name,
                    &settings,
                );
                if let Some(ref dsp) = dsp_opt {
                    dsp_rate = dsp.dst_rate();
                    dsp_active = true;
                    f76 = dsp.is_f76_active();
                    f80 = dsp.is_f80_active();
                } else {
                    dsp_rate = decoded.sample_rate;
                    dsp_active = false;
                    f76 = false;
                    f80 = false;
                }
            }

            let samples = if let Some(ref mut dsp) = dsp_opt {
                let mut dsp_out = Vec::new();
                if let Err(e) = dsp.process_f32(&decoded.samples_stereo, &mut dsp_out) {
                    let _ = processed_tx.send(Err(e));
                    return;
                }
                dsp_out
            } else {
                decoded.samples_stereo
            };

            if processed_tx
                .send(Ok(ProcessedSegment {
                    samples,
                    input_rate,
                    dsp_rate,
                    dsp_active,
                    f76,
                    f80,
                }))
                .is_err()
            {
                return;
            }
        }
    });

    HlsLookahead {
        rx: processed_rx,
        epoch,
    }
}

fn current_playback_secs(
    seek_base_secs: f64,
    pending_skip_secs: f64,
    shared: &OutputShared,
    output_opt: &Option<AudioOutput>,
) -> f64 {
    let played = output_opt.as_ref().map_or(0.0, |out| {
        shared.frames_played.load(Ordering::Relaxed) as f64 / out.device_rate as f64
    });
    seek_base_secs + pending_skip_secs + played
}

#[allow(clippy::too_many_arguments)]
fn reset_for_seek(
    segments: &[HlsSegment],
    target: f64,
    desired_rate: u32,
    seek_base_secs: &mut f64,
    pending_skip_secs: &mut f64,
    shared: &Arc<OutputShared>,
    output_opt: &mut Option<AudioOutput>,
) -> Result<usize, String> {
    let (new_idx, base) = find_segment_for_time(segments, target);
    *seek_base_secs = base;
    *pending_skip_secs = (target - base).max(0.0);
    shared.frames_played.store(0, Ordering::Relaxed);
    shared.eof_pushed.store(false, Ordering::Relaxed);
    shared.playback_ended.store(false, Ordering::Relaxed);
    if let Some(out) = output_opt.take() {
        drop(out);
        *output_opt = Some(AudioOutput::open_with_retry(desired_rate, Arc::clone(shared))?);
    }
    Ok(new_idx)
}

#[allow(clippy::too_many_arguments)]
#[allow(clippy::too_many_arguments)]
fn run_hls_playback(
    gen: u64,
    gen_arc: &Arc<AtomicU64>,
    init_bytes: Option<Vec<u8>>,
    segments: Vec<HlsSegment>,
    total_duration: f64,
    key_cache: HashMap<String, Vec<u8>>,
    is_flac_request: bool,
    shared: &Arc<OutputShared>,
    dsee_arc: &Arc<Mutex<DseeSettings>>,
    app_arc: &Arc<Mutex<Option<AppHandle>>>,
    rx: &mpsc::Receiver<WorkerCmd>,
    _rt: &tokio::runtime::Runtime,
    api_client: &ZvukApiClient,
    gate: Option<&Arc<PreloadGate>>,
) -> Result<(), String> {
    if segments.is_empty() {
        return Err("Empty HLS segment list".to_string());
    }

    let init_arc = Arc::new(init_bytes);
    let segments_arc = Arc::new(segments);
    let key_cache_arc = Arc::new(Mutex::new(key_cache));

    let mut seg_idx: usize = 0;
    let mut seek_base_secs: f64 = 0.0;
    let mut pending_skip_secs: f64 = 0.0;
    let mut output_opt: Option<AudioOutput> = None;
    let mut dsp_rate = 44100u32;
    let mut input_rate = 44100u32;
    let mut dsp_active = false;
    let mut f76 = false;
    let mut f80 = false;
    let mut rs_out = Vec::new();
    let mut last_emit = Instant::now() - Duration::from_millis(100);
    let mut last_levels_emit = Instant::now() - Duration::from_millis(24);

    let spawn_lookahead = |idx: usize| {
        start_hls_lookahead(
            idx,
            gen,
            Arc::clone(gen_arc),
            Arc::clone(&init_arc),
            Arc::clone(&segments_arc),
            Arc::clone(&key_cache_arc),
            is_flac_request,
            Arc::clone(dsee_arc),
            api_client.clone(),
        )
    };

    'outer: loop {
        let lookahead = spawn_lookahead(seg_idx);

        loop {
            let processed = loop {
                if is_cancelled(gen, gen_arc)
                    || (shared.is_outgoing.load(Ordering::Relaxed)
                        && shared.fade_finished.load(Ordering::Acquire))
                {
                    lookahead.cancel();
                    return Ok(());
                }
                if let Ok(cmd) = rx.try_recv() {
                    match cmd {
                        WorkerCmd::Stop => {
                            lookahead.cancel();
                            return Ok(());
                        }
                        WorkerCmd::Seek(target) => {
                            lookahead.cancel();
                            seg_idx = reset_for_seek(
                                &segments_arc,
                                target,
                                dsp_rate,
                                &mut seek_base_secs,
                                &mut pending_skip_secs,
                                shared,
                                &mut output_opt,
                            )?;
                            continue 'outer;
                        }
                    }
                }
                if output_opt.as_ref().is_some_and(AudioOutput::device_changed) {
                    let cur = current_playback_secs(
                        seek_base_secs,
                        pending_skip_secs,
                        shared,
                        &output_opt,
                    );
                    lookahead.cancel();
                    seg_idx = reset_for_seek(
                        &segments_arc,
                        cur,
                        dsp_rate,
                        &mut seek_base_secs,
                        &mut pending_skip_secs,
                        shared,
                        &mut output_opt,
                    )?;
                    continue 'outer;
                }
                match lookahead.rx.recv_timeout(Duration::from_millis(20)) {
                    Ok(Ok(seg)) => break Some(seg),
                    Ok(Err(e)) => {
                        lookahead.cancel();
                        return Err(e);
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => {
                        if let Some(ref output) = output_opt {
                            maybe_emit_telemetry(
                                app_arc,
                                shared,
                                output.device_rate,
                                seek_base_secs + pending_skip_secs,
                                total_duration,
                                input_rate,
                                dsp_rate,
                                dsp_active,
                                false,
                                f76,
                                f80,
                                None,
                                &mut last_emit,
                                &mut last_levels_emit,
                            );
                        }
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => break None,
                }
            };

            let Some(seg) = processed else {
                break;
            };

            input_rate = seg.input_rate;
            dsp_rate = seg.dsp_rate;
            dsp_active = seg.dsp_active;
            f76 = seg.f76;
            f80 = seg.f80;

            if output_opt.is_none() {
                if let Some(g) = gate {
                    if !g.wait_until_armed(gen, gen_arc, rx) {
                        lookahead.cancel();
                        return Ok(());
                    }
                }
                output_opt = Some(AudioOutput::open_with_retry(dsp_rate, Arc::clone(shared))?);
            }

            let seg_samples: &[f32] = if pending_skip_secs > 0.0 {
                let total_frames = seg.samples.len() / 2;
                let skip_frames = ((pending_skip_secs * dsp_rate as f64).round() as usize)
                    .min(total_frames);
                seek_base_secs += skip_frames as f64 / dsp_rate as f64;
                pending_skip_secs = 0.0;
                &seg.samples[skip_frames * 2..]
            } else {
                &seg.samples
            };

            if let Some(ref mut output) = output_opt {
                let final_samples: &[f32] = if output.device_rate != dsp_rate {
                    resample_stereo_linear(seg_samples, dsp_rate, output.device_rate, &mut rs_out);
                    &rs_out
                } else {
                    seg_samples
                };

                if let Some(interrupt) = push_with_backpressure(
                    output,
                    final_samples,
                    gen,
                    gen_arc,
                    rx,
                    shared,
                    app_arc,
                    seek_base_secs,
                    total_duration,
                    input_rate,
                    dsp_rate,
                    dsp_active,
                    false,
                    f76,
                    f80,
                    None,
                    &mut last_emit,
                    &mut last_levels_emit,
                ) {
                    match interrupt {
                        PushInterrupt::Cmd(WorkerCmd::Stop) => {
                            lookahead.cancel();
                            return Ok(());
                        }
                        PushInterrupt::Cmd(WorkerCmd::Seek(target)) => {
                            lookahead.cancel();
                            seg_idx = reset_for_seek(
                                &segments_arc,
                                target,
                                dsp_rate,
                                &mut seek_base_secs,
                                &mut pending_skip_secs,
                                shared,
                                &mut output_opt,
                            )?;
                            continue 'outer;
                        }
                        PushInterrupt::DeviceChanged => {
                            let cur = current_playback_secs(
                                seek_base_secs,
                                pending_skip_secs,
                                shared,
                                &output_opt,
                            );
                            lookahead.cancel();
                            seg_idx = reset_for_seek(
                                &segments_arc,
                                cur,
                                dsp_rate,
                                &mut seek_base_secs,
                                &mut pending_skip_secs,
                                shared,
                                &mut output_opt,
                            )?;
                            continue 'outer;
                        }
                    }
                }
            }
        }

        shared.eof_pushed.store(true, Ordering::Release);
        while !shared.playback_ended.load(Ordering::Acquire) {
            if is_cancelled(gen, gen_arc)
                || (shared.is_outgoing.load(Ordering::Relaxed)
                    && shared.fade_finished.load(Ordering::Acquire))
            {
                return Ok(());
            }
            if let Ok(cmd) = rx.try_recv() {
                match cmd {
                    WorkerCmd::Stop => return Ok(()),
                    WorkerCmd::Seek(target) => {
                        seg_idx = reset_for_seek(
                            &segments_arc,
                            target,
                            dsp_rate,
                            &mut seek_base_secs,
                            &mut pending_skip_secs,
                            shared,
                            &mut output_opt,
                        )?;
                        continue 'outer;
                    }
                }
            }
            if output_opt.as_ref().is_some_and(AudioOutput::device_changed) {
                let cur = current_playback_secs(
                    seek_base_secs,
                    pending_skip_secs,
                    shared,
                    &output_opt,
                );
                seg_idx = reset_for_seek(
                    &segments_arc,
                    cur,
                    dsp_rate,
                    &mut seek_base_secs,
                    &mut pending_skip_secs,
                    shared,
                    &mut output_opt,
                )?;
                continue 'outer;
            }
            if let Some(ref output) = output_opt {
                maybe_emit_telemetry(
                    app_arc,
                    shared,
                    output.device_rate,
                    seek_base_secs,
                    total_duration,
                    input_rate,
                    dsp_rate,
                    dsp_active,
                    false,
                    f76,
                    f80,
                    None,
                    &mut last_emit,
                    &mut last_levels_emit,
                );
            }
            thread::sleep(Duration::from_millis(20));
        }

        if !shared.is_outgoing.load(Ordering::Relaxed) {
            emit_ended(app_arc);
        }
        break;
    }

    Ok(())
}

fn find_segment_for_time(segments: &[HlsSegment], target_secs: f64) -> (usize, f64) {
    let mut acc = 0.0;
    for (idx, seg) in segments.iter().enumerate() {
        if acc + seg.duration > target_secs {
            return (idx, acc);
        }
        acc += seg.duration;
    }
    let last_idx = segments.len().saturating_sub(1);
    let last_start = segments
        .get(last_idx)
        .map_or(0.0, |s| (acc - s.duration).max(0.0));
    (last_idx, last_start)
}

struct DseeChunk {
    raw_end_frame: usize,
    samples: Vec<f32>,
    dsp_rate: u32,
    f76: bool,
    f80: bool,
}

struct DseeWorkerHandle {
    rx: mpsc::Receiver<Result<DseeChunk, String>>,
    abort: Arc<AtomicBool>,
}

impl DseeWorkerHandle {
    fn cancel(&self) {
        self.abort.store(true, Ordering::Relaxed);
    }
}

impl Drop for DseeWorkerHandle {
    fn drop(&mut self) {
        self.abort.store(true, Ordering::Relaxed);
    }
}

enum DirectDseeState {
    Bypass,
    Processing {
        worker: DseeWorkerHandle,
        queue: std::collections::VecDeque<DseeChunk>,
    },
    Crossfading {
        worker: DseeWorkerHandle,
        queue: std::collections::VecDeque<DseeChunk>,
        fade_done_frames: usize,
        fade_total_frames: usize,
        dsp_rate: u32,
        f76: bool,
        f80: bool,
    },
    Active {
        worker: DseeWorkerHandle,
        queue: std::collections::VecDeque<DseeChunk>,
        dsp_rate: u32,
        f76: bool,
        f80: bool,
    },
}

fn spawn_dsee_worker(
    start_raw_frame: usize,
    raw_chunk_frames: usize,
    pcm: Arc<SharedPcmBuffer>,
    input_rate: u32,
    bits: u16,
    codec_name: String,
    settings: DseeSettings,
) -> DseeWorkerHandle {
    let (tx, rx) = mpsc::sync_channel::<Result<DseeChunk, String>>(12);
    let abort = Arc::new(AtomicBool::new(false));
    let bg_abort = Arc::clone(&abort);

    thread::spawn(move || {
        let Some(mut dsp) = build_dsee_processor(input_rate, bits, &codec_name, &settings) else {
            let _ = tx.send(Err("DSEE processor unavailable".to_string()));
            return;
        };
        let dsp_rate = dsp.dst_rate();
        let f76 = dsp.is_f76_active();
        let f80 = dsp.is_f80_active();
        let mut pos_frame = start_raw_frame;
        let mut raw_chunk = Vec::with_capacity(raw_chunk_frames * 2);

        loop {
            if bg_abort.load(Ordering::Relaxed) {
                return;
            }
            match pcm.read_slice_blocking(pos_frame * 2, raw_chunk_frames * 2, &mut raw_chunk) {
                Ok(true) => {
                    if raw_chunk.is_empty() {
                        continue;
                    }
                    let chunk_frames = raw_chunk.len() / 2;
                    let end_frame = pos_frame + chunk_frames;
                    let mut dsp_out = Vec::new();
                    if let Err(e) = dsp.process_f32(&raw_chunk, &mut dsp_out) {
                        let _ = tx.send(Err(e));
                        return;
                    }
                    if tx
                        .send(Ok(DseeChunk {
                            raw_end_frame: end_frame,
                            samples: dsp_out,
                            dsp_rate,
                            f76,
                            f80,
                        }))
                        .is_err()
                    {
                        return;
                    }
                    pos_frame = end_frame;
                }
                Ok(false) => {
                    dsee_log(&format!(
                        "Worker finished all chunks: start_frame={start_raw_frame}, end_frame={pos_frame}"
                    ));
                    return;
                }
                Err(e) => {
                    if !bg_abort.load(Ordering::Relaxed) {
                        let _ = tx.send(Err(e));
                    }
                    return;
                }
            }
        }
    });

    DseeWorkerHandle { rx, abort }
}

#[allow(clippy::too_many_arguments)]
#[allow(clippy::too_many_arguments)]
fn run_direct_playback(
    gen: u64,
    gen_arc: &AtomicU64,
    pcm: Arc<SharedPcmBuffer>,
    input_rate: u32,
    bits: u16,
    codec_name: String,
    initial_duration_secs: f64,
    shared: &Arc<OutputShared>,
    dsee_arc: &Arc<Mutex<DseeSettings>>,
    app_arc: &Arc<Mutex<Option<AppHandle>>>,
    rx: &mpsc::Receiver<WorkerCmd>,
    gate: Option<&Arc<PreloadGate>>,
) -> Result<(), String> {
    let settings = dsee_arc.lock().unwrap().clone();
    let is_lossless = codec_name.eq_ignore_ascii_case("flac")
        || codec_name.eq_ignore_ascii_case("alac");
    let wants_dsee = settings.enabled && !(is_lossless && settings.bypass_lossless);
    dsee_log(&format!(
        "Direct playback start: codec={codec_name}, input_rate={input_rate}Hz, wants_dsee={wants_dsee}, enabled={}, upsample={}x, heq={}, bypass_lossless={}",
        settings.enabled, settings.upsample_factor, settings.heq_enabled, settings.bypass_lossless
    ));

    let target_dsp_rate = if wants_dsee {
        let factor = settings.upsample_factor.clamp(1, 4);
        if factor == 4 {
            input_rate * 4
        } else if factor == 2 {
            input_rate * 2
        } else {
            input_rate
        }
    } else {
        input_rate
    };

    let raw_chunk_frames = (input_rate as usize / 4).max(1024);

    let mut dsee_state = if wants_dsee {
        DirectDseeState::Processing {
            worker: spawn_dsee_worker(
                0,
                raw_chunk_frames,
                Arc::clone(&pcm),
                input_rate,
                bits,
                codec_name.clone(),
                settings.clone(),
            ),
            queue: std::collections::VecDeque::new(),
        }
    } else {
        DirectDseeState::Bypass
    };

    if let Some(g) = gate {
        if !g.wait_until_armed(gen, gen_arc, rx) {
            return Ok(());
        }
    }

    let mut output = AudioOutput::open_with_retry(target_dsp_rate, Arc::clone(shared))?;
    let mut raw_frame_offset = 0usize;
    let mut seek_base_secs = 0.0f64;
    let mut pushed_frames_since_seek = 0u64;
    let mut dsee_active_at_frame: Option<u64> = None;
    let mut logged_dsee_audible = false;
    let mut raw_chunk_buf = Vec::with_capacity(raw_chunk_frames * 2);
    let mut rs_raw = Vec::new();
    let mut rs_dsee = Vec::new();
    let mut blend_out = Vec::new();
    let mut last_emit = Instant::now() - Duration::from_millis(100);
    let mut last_levels_emit = Instant::now() - Duration::from_millis(24);

    let current_duration = |pcm: &SharedPcmBuffer| -> f64 {
        let st = pcm.state.lock().unwrap();
        if st.eof && !st.samples.is_empty() {
            (st.samples.len() / 2) as f64 / input_rate as f64
        } else if initial_duration_secs > 0.0 {
            initial_duration_secs
        } else {
            f64::MAX
        }
    };

    let apply_seek = |target: f64,
                      dsee_state: &mut DirectDseeState,
                      raw_frame_offset: &mut usize,
                      seek_base_secs: &mut f64| {
        let avail_frames = {
            let st = pcm.state.lock().unwrap();
            st.samples.len() / 2
        };
        let frame_idx = ((target * input_rate as f64) as usize).min(avail_frames);
        *raw_frame_offset = frame_idx;
        *seek_base_secs = frame_idx as f64 / input_rate as f64;

        match dsee_state {
            DirectDseeState::Processing { worker, .. }
            | DirectDseeState::Crossfading { worker, .. }
            | DirectDseeState::Active { worker, .. } => {
                dsee_log(&format!(
                    "Seek to {target:.2}s (frame={frame_idx}), restarting DSEE worker"
                ));
                worker.cancel();
                *dsee_state = DirectDseeState::Processing {
                    worker: spawn_dsee_worker(
                        frame_idx,
                        raw_chunk_frames,
                        Arc::clone(&pcm),
                        input_rate,
                        bits,
                        codec_name.clone(),
                        settings.clone(),
                    ),
                    queue: std::collections::VecDeque::new(),
                };
            }
            DirectDseeState::Bypass => {}
        }
    };

    'outer: loop {
        loop {
            if is_cancelled(gen, gen_arc)
                || (shared.is_outgoing.load(Ordering::Relaxed)
                    && shared.fade_finished.load(Ordering::Acquire))
            {
                return Ok(());
            }

            // Drain incoming DSEE chunks while in Processing state
            if let DirectDseeState::Processing { worker, queue } = &mut dsee_state {
                let mut failed = false;
                let mut worker_done = false;
                loop {
                    match worker.rx.try_recv() {
                        Ok(Ok(chunk)) => {
                            if chunk.raw_end_frame > raw_frame_offset {
                                queue.push_back(chunk);
                            }
                        }
                        Ok(Err(e)) => {
                            dsee_log(&format!("DSEE worker error ({e}), keeping MP3 bypass"));
                            failed = true;
                            break;
                        }
                        Err(mpsc::TryRecvError::Empty) => break,
                        Err(mpsc::TryRecvError::Disconnected) => {
                            worker_done = true;
                            if queue.is_empty() {
                                failed = true;
                            }
                            break;
                        }
                    }
                }
                while let Some(front) = queue.front() {
                    if front.raw_end_frame <= raw_frame_offset {
                        queue.pop_front();
                    } else {
                        break;
                    }
                }

                if failed {
                    dsee_state = DirectDseeState::Bypass;
                } else if queue.len() >= 6 || (worker_done && !queue.is_empty()) {
                    if let Some(first) = queue.front() {
                        let dsp_rate = first.dsp_rate;
                        let f76 = first.f76;
                        let f80 = first.f80;
                        let owned = std::mem::replace(&mut dsee_state, DirectDseeState::Bypass);
                        if let DirectDseeState::Processing { worker, queue } = owned {
                            let fade_total_frames =
                                ((output.device_rate as f64) * 0.45).round().max(1.0) as usize;
                            let target_frame = pushed_frames_since_seek + fade_total_frames as u64;
                            dsee_active_at_frame = Some(target_frame);
                            logged_dsee_audible = false;
                            dsee_log(&format!(
                                "Starting MP3 -> DSEE HX crossfade: queued_chunks={}, pushed_frames={}, frames_played={}, fade_frames={}, active_at_frame={}, dsp_rate={}Hz (f76={}, f80={})",
                                queue.len(),
                                pushed_frames_since_seek,
                                shared.frames_played.load(Ordering::Relaxed),
                                fade_total_frames,
                                target_frame,
                                dsp_rate,
                                f76,
                                f80
                            ));
                            dsee_state = DirectDseeState::Crossfading {
                                worker,
                                queue,
                                fade_done_frames: 0,
                                fade_total_frames,
                                dsp_rate,
                                f76,
                                f80,
                            };
                        }
                    }
                }
            }

            // While in Processing, cap ringbuffer pre-fill to ~0.5s so MP3->DSEE
            // transition happens audibly and telemetry stays in sync with speaker output.
            if matches!(dsee_state, DirectDseeState::Processing { .. }) {
                let max_ahead = (output.device_rate as u64 / 2).max(4096);
                let played_now = shared.frames_played.load(Ordering::Relaxed);
                if pushed_frames_since_seek.saturating_sub(played_now) > max_ahead {
                    if shared.is_outgoing.load(Ordering::Relaxed)
                        && shared.fade_finished.load(Ordering::Acquire)
                    {
                        return Ok(());
                    }
                    if let Ok(cmd) = rx.try_recv() {
                        match cmd {
                            WorkerCmd::Stop => return Ok(()),
                            WorkerCmd::Seek(target) => {
                                apply_seek(
                                    target,
                                    &mut dsee_state,
                                    &mut raw_frame_offset,
                                    &mut seek_base_secs,
                                );
                                shared.frames_played.store(0, Ordering::Relaxed);
                                shared.eof_pushed.store(false, Ordering::Relaxed);
                                shared.playback_ended.store(false, Ordering::Relaxed);
                                pushed_frames_since_seek = 0;
                                dsee_active_at_frame = None;
                                drop(output);
                                output = AudioOutput::open_with_retry(
                                    target_dsp_rate,
                                    Arc::clone(shared),
                                )?;
                                continue;
                            }
                        }
                    }
                    if output.device_changed() {
                        let target = seek_base_secs
                            + (shared.frames_played.load(Ordering::Relaxed) as f64
                                / output.device_rate as f64);
                        apply_seek(
                            target,
                            &mut dsee_state,
                            &mut raw_frame_offset,
                            &mut seek_base_secs,
                        );
                        shared.frames_played.store(0, Ordering::Relaxed);
                        shared.eof_pushed.store(false, Ordering::Relaxed);
                        shared.playback_ended.store(false, Ordering::Relaxed);
                        pushed_frames_since_seek = 0;
                        dsee_active_at_frame = None;
                        drop(output);
                        output =
                            AudioOutput::open_with_retry(target_dsp_rate, Arc::clone(shared))?;
                        continue;
                    }
                    if !logged_dsee_audible {
                if let Some(target_frame) = dsee_active_at_frame {
                    let played_now = shared.frames_played.load(Ordering::Relaxed);
                    if played_now >= target_frame {
                        logged_dsee_audible = true;
                        dsee_log(&format!(
                            "DSEE HX is now audible at speakers: frames_played={played_now} >= target_frame={target_frame}"
                        ));
                    }
                }
            }

            let dur = current_duration(&pcm);
                    maybe_emit_telemetry(
                        app_arc,
                        shared,
                        output.device_rate,
                        seek_base_secs,
                        dur,
                        input_rate,
                        input_rate,
                        false,
                        true,
                        false,
                        false,
                        dsee_active_at_frame,
                        &mut last_emit,
                        &mut last_levels_emit,
                    );
                    thread::sleep(Duration::from_millis(16));
                    continue;
                }
            }

            let (has_more, tel_dsp_rate, tel_dsp_active, tel_dsee_processing, tel_f76, tel_f80) =
                match &mut dsee_state {
                    DirectDseeState::Bypass => {
                        let ok = pcm.read_slice_blocking(
                            raw_frame_offset * 2,
                            raw_chunk_frames * 2,
                            &mut raw_chunk_buf,
                        )?;
                        if !ok {
                            (false, input_rate, false, false, false, false)
                        } else {
                            let final_samples: &[f32] = if output.device_rate != input_rate {
                                resample_stereo_linear(
                                    &raw_chunk_buf,
                                    input_rate,
                                    output.device_rate,
                                    &mut rs_raw,
                                );
                                &rs_raw
                            } else {
                                &raw_chunk_buf
                            };
                            blend_out.clear();
                            blend_out.extend_from_slice(final_samples);
                            raw_frame_offset += raw_chunk_buf.len() / 2;
                            (true, input_rate, false, false, false, false)
                        }
                    }
                    DirectDseeState::Processing { .. } => {
                        let ok = pcm.read_slice_blocking(
                            raw_frame_offset * 2,
                            raw_chunk_frames * 2,
                            &mut raw_chunk_buf,
                        )?;
                        if !ok {
                            (false, input_rate, false, false, false, false)
                        } else {
                            let final_samples: &[f32] = if output.device_rate != input_rate {
                                resample_stereo_linear(
                                    &raw_chunk_buf,
                                    input_rate,
                                    output.device_rate,
                                    &mut rs_raw,
                                );
                                &rs_raw
                            } else {
                                &raw_chunk_buf
                            };
                            blend_out.clear();
                            blend_out.extend_from_slice(final_samples);
                            raw_frame_offset += raw_chunk_buf.len() / 2;
                            (true, input_rate, false, true, false, false)
                        }
                    }
                    DirectDseeState::Crossfading {
                        worker,
                        queue,
                        fade_done_frames,
                        fade_total_frames,
                        dsp_rate,
                        f76,
                        f80,
                    } => {
                        while let Ok(Ok(c)) = worker.rx.try_recv() {
                            queue.push_back(c);
                        }
                        while let Some(front) = queue.front() {
                            if front.raw_end_frame <= raw_frame_offset {
                                queue.pop_front();
                            } else {
                                break;
                            }
                        }
                        let chunk_opt = queue.pop_front().or_else(|| match worker.rx.recv() {
                            Ok(Ok(c)) => Some(c),
                            _ => None,
                        });
                        if let Some(dsee_chunk) = chunk_opt {
                            let frames_needed = dsee_chunk.raw_end_frame.saturating_sub(raw_frame_offset);
                            let ok = if frames_needed > 0 {
                                pcm.read_slice_blocking(
                                    raw_frame_offset * 2,
                                    frames_needed * 2,
                                    &mut raw_chunk_buf,
                                )?
                            } else {
                                false
                            };
                            if !ok || raw_chunk_buf.is_empty() {
                                (false, *dsp_rate, true, false, *f76, *f80)
                            } else {
                                if output.device_rate != input_rate {
                                    resample_stereo_linear(
                                        &raw_chunk_buf,
                                        input_rate,
                                        output.device_rate,
                                        &mut rs_raw,
                                    );
                                } else {
                                    rs_raw.clear();
                                    rs_raw.extend_from_slice(&raw_chunk_buf);
                                }

                                if output.device_rate != dsee_chunk.dsp_rate {
                                    resample_stereo_linear(
                                        &dsee_chunk.samples,
                                        dsee_chunk.dsp_rate,
                                        output.device_rate,
                                        &mut rs_dsee,
                                    );
                                } else {
                                    rs_dsee.clear();
                                    rs_dsee.extend_from_slice(&dsee_chunk.samples);
                                }

                                let n_frames = (rs_raw.len() / 2).min(rs_dsee.len() / 2);
                                blend_out.clear();
                                blend_out.reserve(n_frames * 2);
                                for i in 0..n_frames {
                                    let progress = ((*fade_done_frames + i) as f32
                                        / (*fade_total_frames).max(1) as f32)
                                        .clamp(0.0, 1.0);
                                    let alpha =
                                        0.5 * (1.0 - (std::f32::consts::PI * progress).cos());
                                    let inv = 1.0 - alpha;
                                    blend_out
                                        .push(rs_raw[i * 2] * inv + rs_dsee[i * 2] * alpha);
                                    blend_out.push(
                                        rs_raw[i * 2 + 1] * inv + rs_dsee[i * 2 + 1] * alpha,
                                    );
                                }
                                *fade_done_frames += n_frames;
                                raw_frame_offset = dsee_chunk.raw_end_frame;
                                (true, *dsp_rate, true, false, *f76, *f80)
                            }
                        } else {
                            let ok = pcm.read_slice_blocking(
                                raw_frame_offset * 2,
                                raw_chunk_frames * 2,
                                &mut raw_chunk_buf,
                            )?;
                            if !ok {
                                (false, input_rate, false, false, false, false)
                            } else {
                                let final_samples: &[f32] = if output.device_rate != input_rate {
                                    resample_stereo_linear(
                                        &raw_chunk_buf,
                                        input_rate,
                                        output.device_rate,
                                        &mut rs_raw,
                                    );
                                    &rs_raw
                                } else {
                                    &raw_chunk_buf
                                };
                                blend_out.clear();
                                blend_out.extend_from_slice(final_samples);
                                raw_frame_offset += raw_chunk_buf.len() / 2;
                                dsee_state = DirectDseeState::Bypass;
                                (true, input_rate, false, false, false, false)
                            }
                        }
                    }
                    DirectDseeState::Active {
                        worker,
                        queue,
                        dsp_rate,
                        f76,
                        f80,
                    } => {
                        while let Ok(Ok(c)) = worker.rx.try_recv() {
                            queue.push_back(c);
                        }
                        while let Some(front) = queue.front() {
                            if front.raw_end_frame <= raw_frame_offset {
                                queue.pop_front();
                            } else {
                                break;
                            }
                        }
                        let chunk_opt = queue.pop_front().or_else(|| match worker.rx.recv() {
                            Ok(Ok(c)) => Some(c),
                            _ => None,
                        });
                        if let Some(dsee_chunk) = chunk_opt {
                            let final_samples: &[f32] =
                                if output.device_rate != dsee_chunk.dsp_rate {
                                    resample_stereo_linear(
                                        &dsee_chunk.samples,
                                        dsee_chunk.dsp_rate,
                                        output.device_rate,
                                        &mut rs_dsee,
                                    );
                                    &rs_dsee
                                } else {
                                    &dsee_chunk.samples
                                };
                            blend_out.clear();
                            blend_out.extend_from_slice(final_samples);
                            raw_frame_offset = dsee_chunk.raw_end_frame;
                            (true, *dsp_rate, true, false, *f76, *f80)
                        } else {
                            let ok = pcm.read_slice_blocking(
                                raw_frame_offset * 2,
                                raw_chunk_frames * 2,
                                &mut raw_chunk_buf,
                            )?;
                            if !ok {
                                (false, *dsp_rate, true, false, *f76, *f80)
                            } else {
                                let final_samples: &[f32] = if output.device_rate != input_rate {
                                    resample_stereo_linear(
                                        &raw_chunk_buf,
                                        input_rate,
                                        output.device_rate,
                                        &mut rs_raw,
                                    );
                                    &rs_raw
                                } else {
                                    &raw_chunk_buf
                                };
                                blend_out.clear();
                                blend_out.extend_from_slice(final_samples);
                                raw_frame_offset += raw_chunk_buf.len() / 2;
                                dsee_state = DirectDseeState::Bypass;
                                (true, input_rate, false, false, false, false)
                            }
                        }
                    }
                };

            if !has_more {
                break;
            }

            if let DirectDseeState::Crossfading {
                fade_done_frames,
                fade_total_frames,
                ..
            } = &dsee_state
            {
                if *fade_done_frames >= *fade_total_frames {
                    dsee_log(&format!(
                        "Crossfade pushed completely: fade_done_frames={}, frames_played={}, active_at_frame={:?}",
                        fade_done_frames,
                        shared.frames_played.load(Ordering::Relaxed),
                        dsee_active_at_frame
                    ));
                    let owned = std::mem::replace(&mut dsee_state, DirectDseeState::Bypass);
                    if let DirectDseeState::Crossfading {
                        worker,
                        queue,
                        dsp_rate,
                        f76,
                        f80,
                        ..
                    } = owned
                    {
                        dsee_state = DirectDseeState::Active {
                            worker,
                            queue,
                            dsp_rate,
                            f76,
                            f80,
                        };
                    }
                }
            }

            if !logged_dsee_audible {
                if let Some(target_frame) = dsee_active_at_frame {
                    let played_now = shared.frames_played.load(Ordering::Relaxed);
                    if played_now >= target_frame {
                        logged_dsee_audible = true;
                        dsee_log(&format!(
                            "DSEE HX is now audible at speakers: frames_played={played_now} >= target_frame={target_frame}"
                        ));
                    }
                }
            }

            let dur = current_duration(&pcm);
            if let Some(interrupt) = push_with_backpressure(
                &mut output,
                &blend_out,
                gen,
                gen_arc,
                rx,
                shared,
                app_arc,
                seek_base_secs,
                dur,
                input_rate,
                tel_dsp_rate,
                tel_dsp_active,
                tel_dsee_processing,
                tel_f76,
                tel_f80,
                dsee_active_at_frame,
                &mut last_emit,
                &mut last_levels_emit,
            ) {
                let target = match interrupt {
                    PushInterrupt::Cmd(WorkerCmd::Stop) => return Ok(()),
                    PushInterrupt::Cmd(WorkerCmd::Seek(target)) => target,
                    PushInterrupt::DeviceChanged => {
                        seek_base_secs
                            + (shared.frames_played.load(Ordering::Relaxed) as f64
                                / output.device_rate as f64)
                    }
                };
                apply_seek(target, &mut dsee_state, &mut raw_frame_offset, &mut seek_base_secs);
                shared.frames_played.store(0, Ordering::Relaxed);
                shared.eof_pushed.store(false, Ordering::Relaxed);
                shared.playback_ended.store(false, Ordering::Relaxed);
                pushed_frames_since_seek = 0;
                dsee_active_at_frame = None;
                drop(output);
                output = AudioOutput::open_with_retry(target_dsp_rate, Arc::clone(shared))?;
                continue;
            }
            pushed_frames_since_seek += (blend_out.len() / 2) as u64;
        }

        shared.eof_pushed.store(true, Ordering::Release);
        while !shared.playback_ended.load(Ordering::Acquire) {
            if is_cancelled(gen, gen_arc)
                || (shared.is_outgoing.load(Ordering::Relaxed)
                    && shared.fade_finished.load(Ordering::Acquire))
            {
                return Ok(());
            }
            if let Ok(cmd) = rx.try_recv() {
                match cmd {
                    WorkerCmd::Stop => return Ok(()),
                    WorkerCmd::Seek(target) => {
                        apply_seek(target, &mut dsee_state, &mut raw_frame_offset, &mut seek_base_secs);
                        shared.frames_played.store(0, Ordering::Relaxed);
                        shared.eof_pushed.store(false, Ordering::Relaxed);
                        shared.playback_ended.store(false, Ordering::Relaxed);
                        pushed_frames_since_seek = 0;
                        dsee_active_at_frame = None;
                        drop(output);
                        output = AudioOutput::open_with_retry(target_dsp_rate, Arc::clone(shared))?;
                        continue 'outer;
                    }
                }
            }
            if output.device_changed() {
                let target = seek_base_secs
                    + (shared.frames_played.load(Ordering::Relaxed) as f64
                        / output.device_rate as f64);
                apply_seek(target, &mut dsee_state, &mut raw_frame_offset, &mut seek_base_secs);
                shared.frames_played.store(0, Ordering::Relaxed);
                shared.eof_pushed.store(false, Ordering::Relaxed);
                shared.playback_ended.store(false, Ordering::Relaxed);
                pushed_frames_since_seek = 0;
                dsee_active_at_frame = None;
                drop(output);
                output = AudioOutput::open_with_retry(target_dsp_rate, Arc::clone(shared))?;
                continue 'outer;
            }
            let (tel_dsp_rate, tel_dsp_active, tel_dsee_processing, tel_f76, tel_f80) =
                match &dsee_state {
                    DirectDseeState::Bypass => (input_rate, false, false, false, false),
                    DirectDseeState::Processing { .. } => (input_rate, false, true, false, false),
                    DirectDseeState::Crossfading {
                        dsp_rate, f76, f80, ..
                    }
                    | DirectDseeState::Active {
                        dsp_rate, f76, f80, ..
                    } => (*dsp_rate, true, false, *f76, *f80),
                };
            if !logged_dsee_audible {
                if let Some(target_frame) = dsee_active_at_frame {
                    let played_now = shared.frames_played.load(Ordering::Relaxed);
                    if played_now >= target_frame {
                        logged_dsee_audible = true;
                        dsee_log(&format!(
                            "DSEE HX is now audible at speakers: frames_played={played_now} >= target_frame={target_frame}"
                        ));
                    }
                }
            }

            let dur = current_duration(&pcm);
            maybe_emit_telemetry(
                app_arc,
                shared,
                output.device_rate,
                seek_base_secs,
                dur,
                input_rate,
                tel_dsp_rate,
                tel_dsp_active,
                tel_dsee_processing,
                tel_f76,
                tel_f80,
                dsee_active_at_frame,
                &mut last_emit,
                &mut last_levels_emit,
            );
            thread::sleep(Duration::from_millis(20));
        }

        if !shared.is_outgoing.load(Ordering::Relaxed) {
            emit_ended(app_arc);
        }
        break;
    }

    Ok(())
}
