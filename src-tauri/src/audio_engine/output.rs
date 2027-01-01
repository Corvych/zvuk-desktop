use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{SampleFormat, Stream, StreamConfig};
use ringbuf::traits::{Consumer, Observer, Producer, Split};
use ringbuf::{HeapCons, HeapProd, HeapRb};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicU8, Ordering};
#[cfg(not(windows))]
use std::sync::Mutex;
use std::sync::Arc;
#[cfg(windows)]
use std::sync::Once;
use std::time::Duration;
#[cfg(not(windows))]
use std::time::Instant;

static DEVICE_EPOCH: AtomicU64 = AtomicU64::new(0);
#[cfg(windows)]
static WATCHER_INIT: Once = Once::new();

#[cfg(windows)]
fn ensure_device_watcher() {
    WATCHER_INIT.call_once(|| {
        std::thread::Builder::new()
            .name("wasapi-device-watcher".to_string())
            .spawn(|| {
                use windows::core::{implement, PCWSTR};
                use windows::Win32::Foundation::PROPERTYKEY;
                use windows::Win32::Media::Audio::{
                    eConsole, eMultimedia, eRender, EDataFlow, ERole, IMMDeviceEnumerator,
                    IMMNotificationClient, IMMNotificationClient_Impl, MMDeviceEnumerator,
                    DEVICE_STATE,
                };
                use windows::Win32::System::Com::{
                    CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED,
                };

                #[implement(IMMNotificationClient)]
                struct DeviceChangeNotifier;

                impl IMMNotificationClient_Impl for DeviceChangeNotifier_Impl {
                    fn OnDeviceStateChanged(
                        &self,
                        _pwstrdeviceid: &PCWSTR,
                        _dwnewstate: DEVICE_STATE,
                    ) -> windows::core::Result<()> {
                        Ok(())
                    }

                    fn OnDeviceAdded(&self, _pwstrdeviceid: &PCWSTR) -> windows::core::Result<()> {
                        Ok(())
                    }

                    fn OnDeviceRemoved(
                        &self,
                        _pwstrdeviceid: &PCWSTR,
                    ) -> windows::core::Result<()> {
                        Ok(())
                    }

                    fn OnDefaultDeviceChanged(
                        &self,
                        flow: EDataFlow,
                        role: ERole,
                        _pwstrdefaultdeviceid: &PCWSTR,
                    ) -> windows::core::Result<()> {
                        if flow == eRender && (role == eConsole || role == eMultimedia) {
                            let next = DEVICE_EPOCH.fetch_add(1, Ordering::SeqCst) + 1;
                            log::info!(
                                "[AudioOutput] System default render device changed (epoch={next})"
                            );
                        }
                        Ok(())
                    }

                    fn OnPropertyValueChanged(
                        &self,
                        _pwstrdeviceid: &PCWSTR,
                        _key: &PROPERTYKEY,
                    ) -> windows::core::Result<()> {
                        Ok(())
                    }
                }

                unsafe {
                    if let Err(e) = CoInitializeEx(None, COINIT_MULTITHREADED).ok() {
                        log::warn!("[AudioOutput] CoInitializeEx failed for device watcher: {e}");
                        return;
                    }
                    let enumerator: IMMDeviceEnumerator =
                        match CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) {
                            Ok(e) => e,
                            Err(e) => {
                                log::warn!(
                                    "[AudioOutput] Failed to create MMDeviceEnumerator: {e}"
                                );
                                return;
                            }
                        };
                    let client: IMMNotificationClient = DeviceChangeNotifier.into();
                    if let Err(e) = enumerator.RegisterEndpointNotificationCallback(&client) {
                        log::warn!(
                            "[AudioOutput] RegisterEndpointNotificationCallback failed: {e}"
                        );
                        return;
                    }
                    log::info!("[AudioOutput] WASAPI default device watcher started");
                    loop {
                        std::thread::park();
                    }
                }
            })
            .ok();
    });
}

#[cfg(not(windows))]
fn ensure_device_watcher() {}

pub const FADE_NONE: u8 = 0;
pub const FADE_IN: u8 = 1;
pub const FADE_OUT: u8 = 2;

pub struct OutputShared {
    pub volume_bits: AtomicU32,
    pub fade_gain_bits: AtomicU32,
    pub muted: AtomicBool,
    pub paused: AtomicBool,
    pub telemetry_active: AtomicBool,
    pub eof_pushed: AtomicBool,
    pub playback_ended: AtomicBool,
    pub frames_played: AtomicU64,
    pub energy_bits: AtomicU32,
    pub bass_bits: AtomicU32,
    pub mid_bits: AtomicU32,
    pub treble_bits: AtomicU32,
    pub is_outgoing: AtomicBool,
    pub fade_finished: AtomicBool,
    pub fade_mode: AtomicU8,
    pub fade_start_frame: AtomicU64,
    pub fade_secs_bits: AtomicU32,
    pub fade_start_gain_bits: AtomicU32,
    pub last_fade_gain_bits: AtomicU32,
}

impl OutputShared {
    pub fn new(volume: f32, muted: bool) -> Arc<Self> {
        Arc::new(Self {
            volume_bits: AtomicU32::new(volume.to_bits()),
            fade_gain_bits: AtomicU32::new(1.0f32.to_bits()),
            muted: AtomicBool::new(muted),
            paused: AtomicBool::new(false),
            telemetry_active: AtomicBool::new(true),
            eof_pushed: AtomicBool::new(false),
            playback_ended: AtomicBool::new(false),
            frames_played: AtomicU64::new(0),
            energy_bits: AtomicU32::new(0.0f32.to_bits()),
            bass_bits: AtomicU32::new(0.0f32.to_bits()),
            mid_bits: AtomicU32::new(0.0f32.to_bits()),
            treble_bits: AtomicU32::new(0.0f32.to_bits()),
            is_outgoing: AtomicBool::new(false),
            fade_finished: AtomicBool::new(false),
            fade_mode: AtomicU8::new(FADE_NONE),
            fade_start_frame: AtomicU64::new(0),
            fade_secs_bits: AtomicU32::new(0.0f32.to_bits()),
            fade_start_gain_bits: AtomicU32::new(1.0f32.to_bits()),
            last_fade_gain_bits: AtomicU32::new(1.0f32.to_bits()),
        })
    }

    pub fn start_fade_in(&self, duration_secs: f64) {
        let secs = (duration_secs as f32).max(0.05);
        self.fade_finished.store(false, Ordering::Relaxed);
        self.fade_start_frame.store(0, Ordering::Relaxed);
        self.fade_secs_bits.store(secs.to_bits(), Ordering::Relaxed);
        self.fade_start_gain_bits
            .store(0.0f32.to_bits(), Ordering::Relaxed);
        self.last_fade_gain_bits
            .store(0.0f32.to_bits(), Ordering::Relaxed);
        self.fade_mode.store(FADE_IN, Ordering::Release);
    }

    pub fn start_fade_out(&self, duration_secs: f64) {
        let secs = (duration_secs as f32).max(0.05);
        let cur_mode = self.fade_mode.load(Ordering::Acquire);
        let start_gain = if cur_mode == FADE_NONE {
            1.0f32
        } else {
            f32::from_bits(self.last_fade_gain_bits.load(Ordering::Relaxed)).clamp(0.0, 1.0)
        };
        let cur_frame = self.frames_played.load(Ordering::Relaxed);
        self.fade_finished.store(false, Ordering::Relaxed);
        self.fade_start_frame.store(cur_frame, Ordering::Relaxed);
        self.fade_secs_bits.store(secs.to_bits(), Ordering::Relaxed);
        self.fade_start_gain_bits
            .store(start_gain.to_bits(), Ordering::Relaxed);
        self.fade_mode.store(FADE_OUT, Ordering::Release);
    }

    pub fn cancel_fade(&self) {
        self.fade_mode.store(FADE_NONE, Ordering::Release);
        self.fade_finished.store(false, Ordering::Relaxed);
        self.last_fade_gain_bits
            .store(1.0f32.to_bits(), Ordering::Relaxed);
    }

    pub fn reset_levels(&self) {
        let zero = 0.0f32.to_bits();
        self.energy_bits.store(zero, Ordering::Relaxed);
        self.bass_bits.store(zero, Ordering::Relaxed);
        self.mid_bits.store(zero, Ordering::Relaxed);
        self.treble_bits.store(zero, Ordering::Relaxed);
    }
}

/// Stateful, sample-rate-independent 3-band IIR + asymmetric envelope analyzer
/// running inside the audio callback so transients are never lost between UI ticks.
struct AudioAnalyzer {
    sample_rate: f32,
    alpha_bass: f32,
    alpha_mid: f32,
    lp_bass: f32,
    lp_mid: f32,
    env_bass: f32,
    env_mid: f32,
    env_treble: f32,
    env_energy: f32,
}

impl AudioAnalyzer {
    fn new(sample_rate: u32) -> Self {
        let sr = (sample_rate as f32).max(8000.0);
        let alpha_bass = 1.0 - (-2.0 * std::f32::consts::PI * 250.0 / sr).exp();
        let alpha_mid = 1.0 - (-2.0 * std::f32::consts::PI * 3500.0 / sr).exp();
        Self {
            sample_rate: sr,
            alpha_bass,
            alpha_mid,
            lp_bass: 0.0,
            lp_mid: 0.0,
            env_bass: 0.0,
            env_mid: 0.0,
            env_treble: 0.0,
            env_energy: 0.0,
        }
    }

    #[inline]
    fn process_sample(&mut self, mono: f32) -> (f32, f32, f32) {
        self.lp_bass += self.alpha_bass * (mono - self.lp_bass);
        self.lp_mid += self.alpha_mid * (mono - self.lp_mid);
        let bass = self.lp_bass;
        let mid = self.lp_mid - self.lp_bass;
        let treble = mono - self.lp_mid;
        (bass, mid, treble)
    }

    fn update_envelopes(
        &mut self,
        frames: usize,
        raw_bass: f32,
        raw_mid: f32,
        raw_treble: f32,
        raw_energy: f32,
    ) {
        let dt = (frames as f32 / self.sample_rate).clamp(0.0005, 0.2);
        let attack = 1.0 - (-dt / 0.015).exp();
        let decay = 1.0 - (-dt / 0.140).exp();

        let step = |cur: &mut f32, target: f32| {
            let coeff = if target > *cur { attack } else { decay };
            *cur += (target - *cur) * coeff;
            if *cur < 0.001 {
                *cur = 0.0;
            }
        };

        step(&mut self.env_bass, raw_bass);
        step(&mut self.env_mid, raw_mid);
        step(&mut self.env_treble, raw_treble);
        step(&mut self.env_energy, raw_energy);
    }

    fn reset(&mut self) {
        self.lp_bass = 0.0;
        self.lp_mid = 0.0;
        self.env_bass = 0.0;
        self.env_mid = 0.0;
        self.env_treble = 0.0;
        self.env_energy = 0.0;
    }
}

pub struct AudioOutput {
    _stream: Stream,
    pub device_rate: u32,
    producer: HeapProd<f32>,
    device_epoch: u64,
    stream_error: Arc<AtomicBool>,
    #[cfg(not(windows))]
    initial_device_name: Option<String>,
    #[cfg(not(windows))]
    last_device_check: Mutex<Instant>,
}

impl AudioOutput {
    pub fn open_with_retry(desired_rate: u32, shared: Arc<OutputShared>) -> Result<Self, String> {
        let mut last_err = String::new();
        for attempt in 0..5 {
            match Self::open(desired_rate, Arc::clone(&shared)) {
                Ok(out) => return Ok(out),
                Err(e) => {
                    last_err = e;
                    if attempt < 4 {
                        std::thread::sleep(Duration::from_millis(120));
                    }
                }
            }
        }
        Err(last_err)
    }

    pub fn open(desired_rate: u32, shared: Arc<OutputShared>) -> Result<Self, String> {
        ensure_device_watcher();
        let device_epoch = DEVICE_EPOCH.load(Ordering::SeqCst);
        let stream_error = Arc::new(AtomicBool::new(false));

        let host = cpal::default_host();
        let device = host
            .default_output_device()
            .ok_or_else(|| "No default audio output device found".to_string())?;

        #[cfg(not(windows))]
        let initial_device_name = device.name().ok();

        let default_cfg = device
            .default_output_config()
            .map_err(|e| format!("Failed to get default output config: {e}"))?;

        let mut chosen_rate = default_cfg.sample_rate().0;
        let channels = default_cfg.channels().max(2);

        if let Ok(ranges) = device.supported_output_configs() {
            for r in ranges {
                if r.channels() >= 2
                    && r.sample_format() == SampleFormat::F32
                    && desired_rate >= r.min_sample_rate().0
                    && desired_rate <= r.max_sample_rate().0
                {
                    chosen_rate = desired_rate;
                    break;
                }
            }
        }

        let config = StreamConfig {
            channels,
            sample_rate: cpal::SampleRate(chosen_rate),
            buffer_size: cpal::BufferSize::Default,
        };

        let rb_cap = (chosen_rate as usize) * 2 * 3; // 3 seconds stereo
        let rb = HeapRb::<f32>::new(rb_cap);
        let (producer, mut consumer) = rb.split();

        let shared_cb = Arc::clone(&shared);
        let stream_error_cb = Arc::clone(&stream_error);
        let out_channels = channels as usize;
        let mut analyzer = AudioAnalyzer::new(chosen_rate);

        let stream = device
            .build_output_stream(
                &config,
                move |data: &mut [f32], _: &cpal::OutputCallbackInfo| {
                    fill_audio_callback(
                        data,
                        out_channels,
                        &mut consumer,
                        &shared_cb,
                        &mut analyzer,
                    );
                },
                move |err| {
                    log::error!("[AudioOutput] cpal stream error: {err}");
                    stream_error_cb.store(true, Ordering::Release);
                },
                None,
            )
            .map_err(|e| format!("Failed to build cpal output stream: {e}"))?;

        stream
            .play()
            .map_err(|e| format!("Failed to start cpal output stream: {e}"))?;

        Ok(Self {
            _stream: stream,
            device_rate: chosen_rate,
            producer,
            device_epoch,
            stream_error,
            #[cfg(not(windows))]
            initial_device_name,
            #[cfg(not(windows))]
            last_device_check: Mutex::new(Instant::now()),
        })
    }

    pub fn device_changed(&self) -> bool {
        if DEVICE_EPOCH.load(Ordering::SeqCst) != self.device_epoch
            || self.stream_error.load(Ordering::Acquire)
        {
            return true;
        }
        #[cfg(not(windows))]
        if let Ok(mut last) = self.last_device_check.try_lock() {
            if last.elapsed() >= Duration::from_millis(500) {
                *last = Instant::now();
                let current_name = cpal::default_host()
                    .default_output_device()
                    .and_then(|d| d.name().ok());
                if current_name != self.initial_device_name {
                    return true;
                }
            }
        }
        false
    }

    pub fn available_space(&self) -> usize {
        self.producer.vacant_len()
    }

    pub fn push_stereo_samples(&mut self, samples: &[f32]) -> usize {
        self.producer.push_slice(samples)
    }
}

fn fill_audio_callback(
    data: &mut [f32],
    out_channels: usize,
    consumer: &mut HeapCons<f32>,
    shared: &OutputShared,
    analyzer: &mut AudioAnalyzer,
) {
    if shared.paused.load(Ordering::Relaxed) {
        data.fill(0.0);
        analyzer.reset();
        shared.reset_levels();
        return;
    }

    let fade_gain = f32::from_bits(shared.fade_gain_bits.load(Ordering::Relaxed)).clamp(0.0, 1.0);
    let vol = if shared.muted.load(Ordering::Relaxed) {
        0.0
    } else {
        f32::from_bits(shared.volume_bits.load(Ordering::Relaxed)) * fade_gain
    };

    let fade_mode = shared.fade_mode.load(Ordering::Acquire);
    let fade_start_frame = shared.fade_start_frame.load(Ordering::Relaxed);
    let fade_secs = f32::from_bits(shared.fade_secs_bits.load(Ordering::Relaxed)).max(0.05);
    let fade_total_frames = ((fade_secs as f64) * (analyzer.sample_rate as f64)).round().max(1.0);
    let fade_start_gain = f32::from_bits(shared.fade_start_gain_bits.load(Ordering::Relaxed));
    let base_frames_played = shared.frames_played.load(Ordering::Relaxed);
    let mut last_fade_gain = if fade_mode == FADE_NONE {
        1.0
    } else {
        f32::from_bits(shared.last_fade_gain_bits.load(Ordering::Relaxed))
    };

    let frames = data.len() / out_channels;
    let mut frames_consumed = 0u64;
    let mut sum_bass_sq = 0.0f32;
    let mut sum_mid_sq = 0.0f32;
    let mut sum_treble_sq = 0.0f32;

    for f in 0..frames {
        let l_opt = consumer.try_pop();
        let r_opt = if l_opt.is_some() {
            consumer.try_pop()
        } else {
            None
        };

        let (l, r, has_sample) = match (l_opt, r_opt) {
            (Some(l), Some(r)) => (l, r, true),
            _ => (0.0, 0.0, false),
        };

        let fade_gain = if has_sample {
            let cur_frame = base_frames_played + frames_consumed;
            frames_consumed += 1;
            let g = match fade_mode {
                FADE_IN => {
                    let elapsed = cur_frame.saturating_sub(fade_start_frame) as f64;
                    let progress = (elapsed / fade_total_frames).clamp(0.0, 1.0) as f32;
                    let gain = 0.5 * (1.0 - (std::f32::consts::PI * progress).cos());
                    if progress >= 1.0 {
                        let _ = shared.fade_mode.compare_exchange(
                            FADE_IN,
                            FADE_NONE,
                            Ordering::Release,
                            Ordering::Relaxed,
                        );
                    }
                    gain
                }
                FADE_OUT => {
                    let elapsed = cur_frame.saturating_sub(fade_start_frame) as f64;
                    let progress = (elapsed / fade_total_frames).clamp(0.0, 1.0) as f32;
                    let gain = fade_start_gain * 0.5 * (1.0 + (std::f32::consts::PI * progress).cos());
                    if progress >= 1.0 {
                        shared.fade_finished.store(true, Ordering::Release);
                    }
                    gain
                }
                _ => 1.0,
            };
            last_fade_gain = g;
            g
        } else {
            0.0
        };

        let l_faded = l * fade_gain;
        let r_faded = r * fade_gain;
        let mono = 0.5 * (l_faded + r_faded);
        let (b, m, t) = analyzer.process_sample(mono);
        sum_bass_sq += b * b;
        sum_mid_sq += m * m;
        sum_treble_sq += t * t;

        let base = f * out_channels;
        data[base] = l_faded * vol;
        if out_channels > 1 {
            data[base + 1] = r_faded * vol;
        }
        for ch in 2..out_channels {
            data[base + ch] = 0.0;
        }
    }

    if frames_consumed > 0 {
        shared.frames_played.fetch_add(frames_consumed, Ordering::Relaxed);
        shared
            .last_fade_gain_bits
            .store(last_fade_gain.to_bits(), Ordering::Relaxed);
        let n = frames_consumed as f32;
        let raw_bass = ((sum_bass_sq / n).sqrt() * 2.2).min(1.0);
        let raw_mid = ((sum_mid_sq / n).sqrt() * 2.8).min(1.0);
        let raw_treble = ((sum_treble_sq / n).sqrt() * 4.0).min(1.0);
        let raw_energy = (raw_bass * 0.5 + raw_mid * 0.35 + raw_treble * 0.15).min(1.0);

        analyzer.update_envelopes(frames_consumed as usize, raw_bass, raw_mid, raw_treble, raw_energy);

        shared.energy_bits.store(analyzer.env_energy.to_bits(), Ordering::Relaxed);
        shared.bass_bits.store(analyzer.env_bass.to_bits(), Ordering::Relaxed);
        shared.mid_bits.store(analyzer.env_mid.to_bits(), Ordering::Relaxed);
        shared.treble_bits.store(analyzer.env_treble.to_bits(), Ordering::Relaxed);
    } else {
        analyzer.reset();
        shared.reset_levels();
        if shared.eof_pushed.load(Ordering::Relaxed) && consumer.is_empty() {
            shared.playback_ended.store(true, Ordering::Release);
        }
    }
}
