// Dual-deck HTMLAudioElement and Web Audio API Analyser/GainNode singleton
// Supports smooth equal-power crossfades and shared FFT sampling for visualizations.
import { isMacOS } from '../../lib/platform';
import { useNativeAudioSettingsStore } from '../settings/nativeAudioSettingsStore';

export type DeckId = 0 | 1;

interface DeckEntry {
  audio: HTMLAudioElement;
  sourceNode: MediaElementAudioSourceNode | null;
  gainNode: GainNode | null;
  gainValue: number;
}

const decks: [DeckEntry | null, DeckEntry | null] = [null, null];
let audioContext: AudioContext | null = null;
let analyserNode: AnalyserNode | null = null;
let analyserConnected = false;
let masterVolume = 1;

function createDeckAudio(): HTMLAudioElement {
  const audio = new Audio();
  // On macOS WKWebView, routing <audio> through WebAudio createMediaElementSource + crossOrigin
  // can output silence after sleep, device changes, or source reloads. Native AVFoundation playback
  // handles volume, crossfades, and device switches directly via HTMLAudioElement.volume.
  if (!isMacOS) {
    // Enable cross-origin so Web Audio Analyser can read frequency data
    audio.crossOrigin = 'anonymous';
  }
  // Use metadata preload to avoid aggressive in-memory over-buffering
  audio.preload = 'metadata';
  return audio;
}

export function getDeckAudio(deckId: DeckId): HTMLAudioElement {
  let entry = decks[deckId];
  if (!entry) {
    entry = {
      audio: createDeckAudio(),
      sourceNode: null,
      gainNode: null,
      gainValue: deckId === 0 ? 1 : 0,
    };
    decks[deckId] = entry;
  }
  return entry.audio;
}

export function getOrCreateAudio(): HTMLAudioElement {
  return getDeckAudio(0);
}

export function clearAudioSource(audio: HTMLAudioElement) {
  try {
    audio.pause();
    audio.removeAttribute('src');
    while (audio.firstChild) {
      audio.removeChild(audio.firstChild);
    }
    audio.load();
  } catch (err) {
    console.warn('[AudioService] Failed to clear audio source:', err);
  }
}

export function setupAudioContext(audio?: HTMLAudioElement): AnalyserNode | null {
  if (isMacOS) {
    return null;
  }

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!audioContext) {
      audioContext = new AudioCtx();
    }

    if (!analyserNode) {
      analyserNode = audioContext.createAnalyser();
      // fftSize=256 → 128 bins, better frequency resolution without heavy CPU cost.
      // smoothingTimeConstant=0 means NO built-in FFT smoothing — we do our own
      // asymmetric attack/decay smoothing in the consumers, which gives cleaner,
      // more natural live reaction without phantom frequency artifacts.
      analyserNode.fftSize = 256;
      analyserNode.smoothingTimeConstant = 0;
    }

    if (!analyserConnected && analyserNode) {
      analyserNode.connect(audioContext.destination);
      analyserConnected = true;
    }

    // Ensure both initialized decks (plus any explicitly passed audio) are wired through GainNodes
    const targetIds: DeckId[] = [0, 1];
    for (const id of targetIds) {
      const entry = decks[id];
      if (!entry) continue;
      wireDeckToContext(entry);
    }

    if (audio && !decks.some((d) => d?.audio === audio)) {
      // Compatibility fallback if called with an external element
      try {
        const src = audioContext.createMediaElementSource(audio);
        if (analyserNode) src.connect(analyserNode);
      } catch {
        // ignore if already connected
      }
    }
  } catch (err) {
    console.warn('[AudioService] AudioContext initialization failed:', err);
  }

  return analyserNode;
}

function wireDeckToContext(entry: DeckEntry) {
  if (!audioContext || !analyserNode) return;

  if (!entry.gainNode) {
    entry.gainNode = audioContext.createGain();
    entry.gainNode.gain.value = entry.gainValue;
    entry.gainNode.connect(analyserNode);
  }

  if (!entry.sourceNode) {
    try {
      entry.sourceNode = audioContext.createMediaElementSource(entry.audio);
      entry.sourceNode.connect(entry.gainNode);
    } catch (err) {
      console.warn('[AudioService] createMediaElementSource failed, trying captureStream:', err);
    }
  }

  if (!entry.sourceNode) {
    const captureStream =
      (entry.audio as unknown as { captureStream?: () => MediaStream; mozCaptureStream?: () => MediaStream })
        .captureStream ||
      (entry.audio as unknown as { mozCaptureStream?: () => MediaStream }).mozCaptureStream;

    if (typeof captureStream === 'function') {
      try {
        const stream = captureStream.call(entry.audio);
        const source = audioContext.createMediaStreamSource(stream);
        source.connect(entry.gainNode);
      } catch (err) {
        console.warn('[AudioService] captureStream connection failed:', err);
      }
    }
  }
}

export function setMasterVolume(volume: number) {
  masterVolume = Math.max(0, Math.min(1, volume));
  for (const id of [0, 1] as DeckId[]) {
    const entry = decks[id];
    if (!entry) continue;
    entry.audio.volume = entry.gainNode ? masterVolume : masterVolume * entry.gainValue;
  }
}

export function setDeckGain(deckId: DeckId, gain: number) {
  const clamped = Math.max(0, Math.min(1, gain));
  const entry = decks[deckId];
  if (!entry) return;
  entry.gainValue = clamped;
  if (entry.gainNode) {
    entry.gainNode.gain.value = clamped;
    entry.audio.volume = masterVolume;
  } else {
    entry.audio.volume = masterVolume * clamped;
  }
}

export function getAnalyser(): AnalyserNode | null {
  return analyserNode;
}

// fftSize=256 → 128 bins. We only expose 64 to consumers (covers up to ~10 kHz
// at 44100 Hz sample rate), which is plenty for bass/mid/treble decomposition.
const sharedFreqData = new Uint8Array(64);
let lastFreqSampleTime = 0;

/**
 * Samples byte frequency data into outArray, sharing a single FFT calculation
 * across all visualizer and reactive consumers within a single frame (~12ms window).
 */
export function sampleByteFrequencyData(outArray: Uint8Array): boolean {
  if (!analyserNode) return false;
  const now = performance.now();
  if (now - lastFreqSampleTime >= 12) {
    analyserNode.getByteFrequencyData(sharedFreqData);
    lastFreqSampleTime = now;
  }
  outArray.set(sharedFreqData.subarray(0, Math.min(outArray.length, sharedFreqData.length)));
  return true;
}

let gestureResumeInstalled = false;

export function installAudioGestureResume() {
  if (gestureResumeInstalled || typeof window === 'undefined') return;
  gestureResumeInstalled = true;
  const resumeOnGesture = () => {
    resumeAudioContext();
  };
  window.addEventListener('pointerdown', resumeOnGesture, { capture: true, passive: true });
  window.addEventListener('keydown', resumeOnGesture, { capture: true, passive: true });
}

export function resumeAudioContext() {
  if (audioContext && audioContext.state !== 'running') {
    audioContext.resume().catch(() => {});
  }
}

export interface AudioBandLevels {
  bass: number;
  mid: number;
  treble: number;
  energy: number;
}

const nativeLevels: AudioBandLevels & { updatedAt: number } = {
  bass: 0,
  mid: 0,
  treble: 0,
  energy: 0,
  updatedAt: 0,
};

export function setNativeAudioLevels(levels: AudioBandLevels) {
  nativeLevels.bass = levels.bass;
  nativeLevels.mid = levels.mid;
  nativeLevels.treble = levels.treble;
  nativeLevels.energy = levels.energy;
  nativeLevels.updatedAt = performance.now();
}

export function resetNativeAudioLevels() {
  nativeLevels.bass = 0;
  nativeLevels.mid = 0;
  nativeLevels.treble = 0;
  nativeLevels.energy = 0;
  nativeLevels.updatedAt = 0;
}

/**
 * Unified 3-band + energy sampler for both Web Audio and Rust Native Audio pipelines.
 * Returns null during silence or when no active signal is present.
 */
export function sampleAudioBands(freqArray: Uint8Array): AudioBandLevels | null {
  if (useNativeAudioSettingsStore.getState().useNativeAudio) {
    if (performance.now() - nativeLevels.updatedAt > 350) {
      return null;
    }
    if (
      nativeLevels.bass <= 0.002 &&
      nativeLevels.mid <= 0.002 &&
      nativeLevels.treble <= 0.002 &&
      nativeLevels.energy <= 0.002
    ) {
      return null;
    }
    return {
      bass: nativeLevels.bass,
      mid: nativeLevels.mid,
      treble: nativeLevels.treble,
      energy: nativeLevels.energy,
    };
  }

  if (!sampleByteFrequencyData(freqArray)) {
    return null;
  }

  let sum = 0;
  for (let i = 1; i < 28; i++) {
    sum += freqArray[i];
  }
  if (sum <= 80) {
    return null;
  }

  const bass = (freqArray[1] + freqArray[2] + freqArray[3] + freqArray[4]) / (4 * 255);
  const mid =
    (freqArray[5] + freqArray[6] + freqArray[7] + freqArray[8] + freqArray[9] +
     freqArray[10] + freqArray[11] + freqArray[12] + freqArray[13] + freqArray[14]) /
    (10 * 255);
  const treble =
    (freqArray[15] + freqArray[16] + freqArray[17] + freqArray[18] + freqArray[19] +
     freqArray[20] + freqArray[21] + freqArray[22] + freqArray[23] + freqArray[24] +
     freqArray[25] + freqArray[26] + freqArray[27] + freqArray[28]) /
    (14 * 255);
  const energy = bass * 0.5 + mid * 0.35 + treble * 0.15;

  return { bass, mid, treble, energy };
}
