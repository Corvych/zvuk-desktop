use std::io::{self, Cursor, Read, Seek, SeekFrom};
use std::sync::{Arc, Condvar, Mutex};
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{
    Decoder, DecoderOptions, CODEC_TYPE_AAC, CODEC_TYPE_ALAC, CODEC_TYPE_FLAC, CODEC_TYPE_MP3,
    CODEC_TYPE_VORBIS,
};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::{FormatOptions, FormatReader};
use symphonia::core::io::{MediaSource, MediaSourceStream};
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

#[derive(Clone, Debug)]
pub struct DecodedAudio {
    pub samples_stereo: Vec<f32>,
    pub sample_rate: u32,
    pub bits_per_sample: u16,
    pub codec_name: String,
    pub duration_secs: f64,
}

fn codec_type_to_name(codec: symphonia::core::codecs::CodecType) -> &'static str {
    match codec {
        CODEC_TYPE_AAC => "aac",
        CODEC_TYPE_MP3 => "mp3",
        CODEC_TYPE_FLAC => "flac",
        CODEC_TYPE_ALAC => "alac",
        CODEC_TYPE_VORBIS => "vorbis",
        _ => "pcm_s16le",
    }
}

pub fn decode_bytes(bytes: Vec<u8>, ext_hint: Option<&str>) -> Result<DecodedAudio, String> {
    if bytes.is_empty() {
        return Err("symphonia probe failed: empty payload (0 bytes)".to_string());
    }
    let header_hex: Vec<String> = bytes.iter().take(16).map(|b| format!("{b:02X}")).collect();
    let header_str = header_hex.join(" ");

    let mut hints_to_try: Vec<Option<&str>> = Vec::new();
    if let Some(ext) = ext_hint {
        hints_to_try.push(Some(ext));
    }
    hints_to_try.push(None);
    for fallback in ["aac", "mp3", "flac", "mp4"] {
        if ext_hint != Some(fallback) {
            hints_to_try.push(Some(fallback));
        }
    }

    let mut last_err = String::new();
    let mut probed_opt = None;
    for hint_ext in hints_to_try {
        let mss = MediaSourceStream::new(Box::new(Cursor::new(bytes.clone())), Default::default());
        let mut hint = Hint::new();
        if let Some(ext) = hint_ext {
            hint.with_extension(ext);
        }
        match symphonia::default::get_probe().format(
            &hint,
            mss,
            &FormatOptions {
                enable_gapless: true,
                ..Default::default()
            },
            &MetadataOptions::default(),
        ) {
            Ok(p) => {
                probed_opt = Some(p);
                break;
            }
            Err(e) => {
                last_err = format!("{e}");
            }
        }
    }

    let probed = probed_opt.ok_or_else(|| {
        format!(
            "symphonia probe failed: {last_err} (len={}, hint={:?}, head=[{}])",
            bytes.len(),
            ext_hint,
            header_str
        )
    })?;

    let mut format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != symphonia::core::codecs::CODEC_TYPE_NULL)
        .ok_or_else(|| "no audio track found".to_string())?;

    let track_id = track.id;
    let sample_rate = track.codec_params.sample_rate.unwrap_or(44100);
    let bits_per_sample = track.codec_params.bits_per_sample.unwrap_or(16) as u16;
    let codec_name = codec_type_to_name(track.codec_params.codec).to_string();
    let n_frames_est = track.codec_params.n_frames;

    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| format!("symphonia decoder init failed: {e}"))?;

    let mut samples_stereo = Vec::new();
    let mut sample_buf: Option<SampleBuffer<f32>> = None;
    let mut total_frames: u64 = 0;

    loop {
        let packet = match format.next_packet() {
            Ok(p) => p,
            Err(SymphoniaError::IoError(ref e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => {
                break;
            }
            Err(SymphoniaError::ResetRequired) => {
                decoder.reset();
                continue;
            }
            Err(e) => return Err(format!("symphonia packet error: {e}")),
        };

        if packet.track_id() != track_id {
            continue;
        }

        match decoder.decode(&packet) {
            Ok(decoded) => {
                let spec = *decoded.spec();
                let ch = spec.channels.count();
                let frames = decoded.frames();
                total_frames += frames as u64;

                let buf = sample_buf.get_or_insert_with(|| {
                    SampleBuffer::<f32>::new(decoded.capacity() as u64, spec)
                });
                if buf.capacity() < frames * ch {
                    *buf = SampleBuffer::<f32>::new(decoded.capacity() as u64, spec);
                }
                buf.copy_interleaved_ref(decoded);
                let data = buf.samples();

                if ch == 2 {
                    samples_stereo.extend_from_slice(data);
                } else if ch == 1 {
                    samples_stereo.reserve(data.len() * 2);
                    for &s in data {
                        samples_stereo.push(s);
                        samples_stereo.push(s);
                    }
                } else if ch > 2 {
                    samples_stereo.reserve(frames * 2);
                    for frame in data.chunks_exact(ch) {
                        samples_stereo.push(frame[0]);
                        samples_stereo.push(frame[1]);
                    }
                }
            }
            Err(SymphoniaError::DecodeError(_)) => continue,
            Err(e) => return Err(format!("symphonia decode error: {e}")),
        }
    }

    let duration_secs = if total_frames > 0 {
        total_frames as f64 / sample_rate as f64
    } else if let Some(n) = n_frames_est {
        n as f64 / sample_rate as f64
    } else {
        0.0
    };

    Ok(DecodedAudio {
        samples_stereo,
        sample_rate,
        bits_per_sample,
        codec_name,
        duration_secs,
    })
}

pub struct StreamBufState {
    pub data: Vec<u8>,
    pub eof: bool,
    pub err: Option<String>,
    pub aborted: bool,
}

pub struct SharedByteStream {
    pub buf: Mutex<StreamBufState>,
    pub cv: Condvar,
}

impl SharedByteStream {
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            buf: Mutex::new(StreamBufState {
                data: Vec::new(),
                eof: false,
                err: None,
                aborted: false,
            }),
            cv: Condvar::new(),
        })
    }

    pub fn push_bytes(&self, chunk: &[u8]) {
        let mut st = self.buf.lock().unwrap();
        st.data.extend_from_slice(chunk);
        self.cv.notify_all();
    }

    pub fn finish(&self) {
        let mut st = self.buf.lock().unwrap();
        st.eof = true;
        self.cv.notify_all();
    }

    pub fn fail(&self, err: String) {
        let mut st = self.buf.lock().unwrap();
        st.err = Some(err);
        self.cv.notify_all();
    }

    pub fn abort(&self) {
        let mut st = self.buf.lock().unwrap();
        st.aborted = true;
        self.cv.notify_all();
    }

    pub fn wait_for_initial(&self, min_bytes: usize) -> Result<(), String> {
        let mut st = self.buf.lock().unwrap();
        while st.data.len() < min_bytes && !st.eof && !st.aborted && st.err.is_none() {
            st = self.cv.wait(st).unwrap();
        }
        if st.aborted {
            return Err("Playback cancelled".to_string());
        }
        if let Some(ref e) = st.err {
            return Err(e.clone());
        }
        if st.data.is_empty() {
            return Err("Empty audio stream".to_string());
        }
        Ok(())
    }
}

pub struct ProgressiveMediaSource {
    shared: Arc<SharedByteStream>,
    pos: usize,
    content_len: Option<u64>,
}

impl ProgressiveMediaSource {
    pub fn new(shared: Arc<SharedByteStream>, content_len: Option<u64>) -> Self {
        Self {
            shared,
            pos: 0,
            content_len,
        }
    }
}

impl Read for ProgressiveMediaSource {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        let mut st = self.shared.buf.lock().unwrap();
        while self.pos >= st.data.len() && !st.eof && !st.aborted && st.err.is_none() {
            st = self.shared.cv.wait(st).unwrap();
        }
        if st.aborted {
            return Err(io::Error::new(io::ErrorKind::Interrupted, "aborted"));
        }
        if self.pos < st.data.len() {
            let avail = st.data.len() - self.pos;
            let n = out.len().min(avail);
            out[..n].copy_from_slice(&st.data[self.pos..self.pos + n]);
            self.pos += n;
            return Ok(n);
        }
        if let Some(ref e) = st.err {
            return Err(io::Error::new(io::ErrorKind::Other, e.clone()));
        }
        Ok(0)
    }
}

impl Seek for ProgressiveMediaSource {
    fn seek(&mut self, pos: SeekFrom) -> io::Result<u64> {
        let st = self.shared.buf.lock().unwrap();
        let target: i64 = match pos {
            SeekFrom::Start(p) => p as i64,
            SeekFrom::Current(d) => self.pos as i64 + d,
            SeekFrom::End(d) => {
                if !st.eof {
                    return Err(io::Error::new(
                        io::ErrorKind::Unsupported,
                        "cannot seek from end while streaming",
                    ));
                }
                st.data.len() as i64 + d
            }
        };
        if target < 0 {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "negative seek"));
        }
        self.pos = (target as usize).min(st.data.len());
        Ok(self.pos as u64)
    }
}

impl MediaSource for ProgressiveMediaSource {
    fn is_seekable(&self) -> bool {
        false
    }

    fn byte_len(&self) -> Option<u64> {
        self.content_len
    }
}

pub struct PcmBufState {
    pub samples: Vec<f32>,
    pub eof: bool,
    pub err: Option<String>,
    pub aborted: bool,
}

pub struct SharedPcmBuffer {
    pub state: Mutex<PcmBufState>,
    pub cv: Condvar,
}

impl SharedPcmBuffer {
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            state: Mutex::new(PcmBufState {
                samples: Vec::new(),
                eof: false,
                err: None,
                aborted: false,
            }),
            cv: Condvar::new(),
        })
    }

    pub fn abort(&self) {
        let mut st = self.state.lock().unwrap();
        st.aborted = true;
        self.cv.notify_all();
    }

    /// Copies `[start_sample..end_sample]` into `out` if available (or waits for `start_sample + 2`).
    pub fn read_slice_blocking(
        &self,
        start_sample: usize,
        max_samples: usize,
        out: &mut Vec<f32>,
    ) -> Result<bool, String> {
        out.clear();
        let mut st = self.state.lock().unwrap();
        while st.samples.len() <= start_sample && !st.eof && !st.aborted && st.err.is_none() {
            st = self.cv.wait(st).unwrap();
        }
        if st.aborted {
            return Err("Playback cancelled".to_string());
        }
        if let Some(ref e) = st.err {
            return Err(e.clone());
        }
        if start_sample >= st.samples.len() {
            return Ok(false); // EOF
        }
        let end = (start_sample + max_samples).min(st.samples.len());
        let end = end - ((end - start_sample) % 2);
        if end > start_sample {
            out.extend_from_slice(&st.samples[start_sample..end]);
            Ok(true)
        } else {
            Ok(!st.eof)
        }
    }
}

pub struct ProgressiveDecoder {
    format: Box<dyn FormatReader>,
    decoder: Box<dyn Decoder>,
    track_id: u32,
    pub sample_rate: u32,
    pub bits_per_sample: u16,
    pub codec_name: String,
    pub duration_secs: f64,
}

pub fn open_progressive_decoder(
    shared_bytes: Arc<SharedByteStream>,
    content_len: Option<u64>,
    ext_hint: Option<&str>,
) -> Result<ProgressiveDecoder, String> {
    let source = ProgressiveMediaSource::new(shared_bytes, content_len);
    let mss = MediaSourceStream::new(Box::new(source), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = ext_hint {
        hint.with_extension(ext);
    }

    let probed = symphonia::default::get_probe()
        .format(
            &hint,
            mss,
            &FormatOptions {
                enable_gapless: true,
                ..Default::default()
            },
            &MetadataOptions::default(),
        )
        .map_err(|e| format!("symphonia progressive probe failed: {e}"))?;

    let format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != symphonia::core::codecs::CODEC_TYPE_NULL)
        .ok_or_else(|| "no audio track found".to_string())?;

    let track_id = track.id;
    let sample_rate = track.codec_params.sample_rate.unwrap_or(44100);
    let bits_per_sample = track.codec_params.bits_per_sample.unwrap_or(16) as u16;
    let codec_name = codec_type_to_name(track.codec_params.codec).to_string();
    let duration_secs = track
        .codec_params
        .n_frames
        .map(|n| n as f64 / sample_rate as f64)
        .unwrap_or(0.0);

    let decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| format!("symphonia decoder init failed: {e}"))?;

    Ok(ProgressiveDecoder {
        format,
        decoder,
        track_id,
        sample_rate,
        bits_per_sample,
        codec_name,
        duration_secs,
    })
}

pub fn decode_progressive_loop(mut prog: ProgressiveDecoder, pcm: Arc<SharedPcmBuffer>) {
    let mut sample_buf: Option<SampleBuffer<f32>> = None;
    let mut pending: Vec<f32> = Vec::with_capacity(16384);

    loop {
        if pcm.state.lock().unwrap().aborted {
            return;
        }
        let packet = match prog.format.next_packet() {
            Ok(p) => p,
            Err(SymphoniaError::IoError(ref e))
                if e.kind() == std::io::ErrorKind::UnexpectedEof =>
            {
                break;
            }
            Err(SymphoniaError::ResetRequired) => {
                prog.decoder.reset();
                continue;
            }
            Err(e) => {
                let mut st = pcm.state.lock().unwrap();
                if !pending.is_empty() {
                    st.samples.extend_from_slice(&pending);
                }
                st.err = Some(format!("symphonia packet error: {e}"));
                pcm.cv.notify_all();
                return;
            }
        };

        if packet.track_id() != prog.track_id {
            continue;
        }

        match prog.decoder.decode(&packet) {
            Ok(decoded) => {
                let spec = *decoded.spec();
                let ch = spec.channels.count();
                let frames = decoded.frames();

                let buf = sample_buf.get_or_insert_with(|| {
                    SampleBuffer::<f32>::new(decoded.capacity() as u64, spec)
                });
                if buf.capacity() < frames * ch {
                    *buf = SampleBuffer::<f32>::new(decoded.capacity() as u64, spec);
                }
                buf.copy_interleaved_ref(decoded);
                let data = buf.samples();

                if ch == 2 {
                    pending.extend_from_slice(data);
                } else if ch == 1 {
                    pending.reserve(data.len() * 2);
                    for &s in data {
                        pending.push(s);
                        pending.push(s);
                    }
                } else if ch > 2 {
                    pending.reserve(frames * 2);
                    for frame in data.chunks_exact(ch) {
                        pending.push(frame[0]);
                        pending.push(frame[1]);
                    }
                }

                if pending.len() >= 8192 {
                    let mut st = pcm.state.lock().unwrap();
                    if st.aborted {
                        return;
                    }
                    st.samples.extend_from_slice(&pending);
                    pending.clear();
                    pcm.cv.notify_all();
                }
            }
            Err(SymphoniaError::DecodeError(_)) => continue,
            Err(e) => {
                let mut st = pcm.state.lock().unwrap();
                if !pending.is_empty() {
                    st.samples.extend_from_slice(&pending);
                }
                st.err = Some(format!("symphonia decode error: {e}"));
                pcm.cv.notify_all();
                return;
            }
        }
    }

    let mut st = pcm.state.lock().unwrap();
    if !pending.is_empty() {
        st.samples.extend_from_slice(&pending);
    }
    st.eof = true;
    pcm.cv.notify_all();
}
