use crate::ffi::{
    dsee_fill_source, dsee_heq, dsee_heq_delays, dsee_heq_gain, dsee_mem_size, dsee_open_source,
    dsee_process_i32, dsee_set_f80_override, dsee_set_heq_enabled, dsee_set_level_override,
    DseeCfg, DseeMediaFacts, DseeSource,
};
use std::os::raw::c_int;

const RING: usize = 1589;
const HIST: usize = 42;

#[derive(Clone, Debug)]
pub struct DseeStreamConfig {
    pub input_rate: u32,
    pub output_rate: u32,
    pub channels: u16,
    pub bits: u16,
    pub bit_rate: i32,
    pub codec_name: String,
    pub enable: bool,
    pub heq_enabled: bool,
    pub level_override: i32,
    pub f80_override: i32,
}

impl Default for DseeStreamConfig {
    fn default() -> Self {
        Self {
            input_rate: 44100,
            output_rate: 88200,
            channels: 2,
            bits: 16,
            bit_rate: 320_000,
            codec_name: "aac".to_string(),
            enable: true,
            heq_enabled: true,
            level_override: 0,
            f80_override: 0,
        }
    }
}

pub struct DseeStreamProcessor {
    mem: Vec<u8>,
    cfg: DseeCfg,
    delay: [i32; 7],
    gain: f64,
    ring0: Vec<f32>,
    ring1: Vec<f32>,
    hist0: Vec<f32>,
    hist1: Vec<f32>,
    lag: i32,
    hidx: i32,
    n_in: usize,
    n_out: usize,
    pending_i32: Vec<i32>,
    scratch_out_f: Vec<f32>,
    scratch_out_q: Vec<i32>,
}

unsafe impl Send for DseeStreamProcessor {}

impl DseeStreamProcessor {
    pub fn new(config: &DseeStreamConfig) -> Result<Self, String> {
        unsafe {
            dsee_set_heq_enabled(if config.heq_enabled { 1 } else { 0 });
            dsee_set_level_override(config.level_override as c_int);
            dsee_set_f80_override(config.f80_override as c_int);
        }

        let mut codec_name = [0u8; 64];
        let bytes = config.codec_name.as_bytes();
        let copy_len = bytes.len().min(63);
        codec_name[..copy_len].copy_from_slice(&bytes[..copy_len]);

        let facts = DseeMediaFacts {
            rate: config.input_rate as c_int,
            channels: config.channels as c_int,
            bits: config.bits as c_int,
            bit_rate: config.bit_rate as c_int,
            codec_name,
            path_has_cbr: 0,
        };

        let mut source = DseeSource {
            mode: 0,
            channels: 0,
            codec: 0,
            input_fs: 0,
            output_fs: 0,
            input_bits: 0,
            output_bits: 0,
            vbr: 0,
            abr: 0,
            sb: 0,
            head: 0,
            dcr: 0,
            gain: 0,
            offset: 0,
        };

        let rc = unsafe {
            dsee_fill_source(
                &facts,
                config.output_rate as c_int,
                24,
                if config.enable { 1 } else { 0 },
                &mut source,
            )
        };
        if rc != 0 {
            return Err(format!("dsee_fill_source failed with rc={rc}"));
        }

        let mem_size = unsafe { dsee_mem_size() } as usize;
        let mut mem = vec![0u8; mem_size];
        let mut cfg = DseeCfg::default();
        let rc = unsafe { dsee_open_source(mem.as_mut_ptr(), mem_size as i32, &source, &mut cfg) };
        if rc != 0 {
            return Err(format!("dsee_open_source failed with rc={rc}"));
        }

        let mut delay = [0i32; 7];
        if unsafe { dsee_heq_delays(cfg.src, delay.as_mut_ptr()) } != 0 {
            return Err(format!("no HEQ delay for {} Hz", cfg.src));
        }

        let heq_bits = if matches!(config.bits, 8 | 16 | 20 | 24 | 32) {
            config.bits as c_int
        } else {
            16
        };
        let mut gain_f = 0f32;
        if unsafe { dsee_heq_gain(heq_bits, &mut gain_f) } != 0 {
            return Err(format!("no HEQ gain for {heq_bits}-bit"));
        }

        let n_in = (cfg.rs_in * 2) as usize;
        let n_out = (cfg.rs_out * 2) as usize;
        if n_in == 0 || n_out == 0 {
            return Err(format!("invalid hop dimensions: n_in={n_in}, n_out={n_out}"));
        }

        Ok(Self {
            mem,
            cfg,
            delay,
            gain: gain_f as f64,
            ring0: vec![0f32; RING * 2],
            ring1: vec![0f32; RING * 2],
            hist0: vec![0f32; HIST],
            hist1: vec![0f32; HIST],
            lag: 0,
            hidx: 0,
            n_in,
            n_out,
            pending_i32: Vec::with_capacity(n_in * 8),
            scratch_out_f: Vec::new(),
            scratch_out_q: Vec::new(),
        })
    }

    pub fn src_rate(&self) -> u32 {
        self.cfg.src.max(0) as u32
    }

    pub fn dst_rate(&self) -> u32 {
        self.cfg.dst.max(0) as u32
    }

    pub fn is_f76_active(&self) -> bool {
        self.cfg.f76 != 0
    }

    pub fn is_f80_active(&self) -> bool {
        self.cfg.f80 != 0
    }

    pub fn reset_buffers(&mut self) {
        self.pending_i32.clear();
        self.ring0.fill(0.0);
        self.ring1.fill(0.0);
        self.hist0.fill(0.0);
        self.hist1.fill(0.0);
        self.lag = 0;
        self.hidx = 0;
    }

    /// Process interleaved stereo f32 samples in [-1.0, 1.0] at `src_rate()`,
    /// appending processed interleaved stereo f32 samples at `dst_rate()` to `out`.
    pub fn process_f32(&mut self, input_stereo: &[f32], out: &mut Vec<f32>) -> Result<(), String> {
        self.pending_i32.reserve(input_stereo.len());
        for &s in input_stereo {
            let clamped = s.clamp(-1.0, 1.0) as f64;
            let q31 = if clamped >= 1.0 {
                i32::MAX
            } else if clamped < -1.0 {
                i32::MIN
            } else {
                (clamped * 2147483648.0) as i32
            };
            self.pending_i32.push(q31);
        }

        let hops = self.pending_i32.len() / self.n_in;
        if hops == 0 {
            return Ok(());
        }

        let pcm_n = hops * self.n_in;
        let out_n = hops * self.n_out;
        let heq_only = self.cfg.f76 == 0 && self.cfg.f80 == 0;

        if heq_only {
            self.scratch_out_q.resize(out_n, 0);
            let nframe = (self.n_in / 2) as i32;
            for h in 0..hops {
                let in_off = h * self.n_in;
                let out_off = h * self.n_out;
                unsafe {
                    dsee_heq(
                        self.ring0.as_mut_ptr(),
                        self.ring1.as_mut_ptr(),
                        self.hist0.as_mut_ptr(),
                        self.hist1.as_mut_ptr(),
                        &mut self.lag,
                        &mut self.hidx,
                        self.delay.as_ptr(),
                        self.gain,
                        self.pending_i32[in_off..].as_ptr(),
                        self.scratch_out_q[out_off..].as_mut_ptr(),
                        nframe,
                    );
                }
            }
            out.reserve(out_n);
            for &q in &self.scratch_out_q[..out_n] {
                out.push((q as f64 / 2147483648.0) as f32);
            }
        } else {
            self.scratch_out_f.resize(out_n, 0.0);
            let rc = unsafe {
                dsee_process_i32(
                    self.mem.as_mut_ptr(),
                    self.ring0.as_mut_ptr(),
                    self.ring1.as_mut_ptr(),
                    self.hist0.as_mut_ptr(),
                    self.hist1.as_mut_ptr(),
                    &mut self.lag,
                    &mut self.hidx,
                    self.delay.as_ptr(),
                    self.gain,
                    self.pending_i32.as_ptr(),
                    hops as i32,
                    self.n_in as i32,
                    self.n_out as i32,
                    self.cfg.rs_in,
                    self.cfg.rs_out,
                    self.scratch_out_f.as_mut_ptr(),
                )
            };
            if rc != 0 {
                return Err(format!("dsee_process_i32 failed with rc={rc}"));
            }
            out.extend_from_slice(&self.scratch_out_f[..out_n]);
        }

        self.pending_i32.drain(..pcm_n);
        Ok(())
    }
}
