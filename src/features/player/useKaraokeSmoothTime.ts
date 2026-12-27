import { useState, useEffect, useRef } from 'react';
import { useWindowFreezeStore, getIsWindowFrozen } from '../../lib/windowFreezeStore';
import { getOrCreateAudio } from './audioService';
import { useSberCastStore } from '../sbercast/sbercastStore';
import { usePlayerStore } from './playerStore';
import { useNativeAudioSettingsStore } from '../settings/nativeAudioSettingsStore';

interface UseKaraokeSmoothTimeProps {
  isActive: boolean;
  isPlaying: boolean;
  progress: number;
}

/**
 * Hook providing a high-precision, monotonic 60fps clock for synced lyrics and word-by-word karaoke.
 * Seamlessly handles local HTMLAudio playback, Rust native audio engine, and SberCast remote speaker
 * playback with gentle clock drift correction and zero backward jitter.
 */
export function useKaraokeSmoothTime({
  isActive,
  isPlaying,
  progress,
}: UseKaraokeSmoothTimeProps): [number, (targetTime: number) => void] {
  const [smoothTime, setSmoothTime] = useState(progress);
  const smoothTimeRef = useRef(progress);
  const lastPerfRef = useRef(performance.now());
  const lastProgressValRef = useRef(progress);
  const lastProgressPerfRef = useRef(performance.now());

  // Manual seek setter (e.g. when user clicks a specific lyric line)
  const setManualTime = (targetTime: number) => {
    smoothTimeRef.current = targetTime;
    lastProgressValRef.current = targetTime;
    setSmoothTime(targetTime);
    const now = performance.now();
    lastPerfRef.current = now;
    lastProgressPerfRef.current = now;
  };

  // Track latest progress timestamp and snap immediately on pause, inactive, track switch, or large seek
  useEffect(() => {
    lastProgressValRef.current = progress;
    lastProgressPerfRef.current = performance.now();

    const diff = progress - smoothTimeRef.current;
    if (!isActive || !isPlaying || progress === 0 || diff > 1.5 || diff < -1.5) {
      smoothTimeRef.current = progress;
      setSmoothTime(progress);
    }
  }, [progress, isActive, isPlaying]);

  useEffect(() => {
    if (!isActive || !isPlaying) {
      smoothTimeRef.current = lastProgressValRef.current;
      setSmoothTime(lastProgressValRef.current);
      return;
    }

    let animId: number;
    let isRunning = true;
    lastPerfRef.current = performance.now();

    const tick = (now: number) => {
      if (getIsWindowFrozen() || document.hidden) {
        isRunning = false;
        return;
      }

      const sberState = useSberCastStore.getState();
      if (sberState.isConnected) {
        // --- SberCast Follow Simulation (Имитация следования) ---
        const dt = Math.min(0.1, Math.max(0, (now - lastPerfRef.current) / 1000));
        lastPerfRef.current = now;

        const speakerTrack = sberState.speakerTrack;
        if (speakerTrack && speakerTrack.playing) {
          const duration = speakerTrack.duration ?? usePlayerStore.getState().duration ?? Infinity;
          const current = smoothTimeRef.current;

          // Follow simulation: autonomous continuous clock advancement every frame
          let nextTime = current + dt;

          if (speakerTrack.position !== undefined && speakerTrack.position !== null) {
            const refTime = speakerTrack.received_at_ms || Date.now();
            const speakerElapsed = (Date.now() - refTime) / 1000;
            const speakerExpectedPos = speakerTrack.position + speakerElapsed;

            // Only snap on huge jumps (seek)
            if (speakerExpectedPos > current + 3.0) {
              nextTime = speakerExpectedPos;
            } else if (speakerExpectedPos < current - 5.0) {
              nextTime = speakerExpectedPos;
            } else if (speakerExpectedPos > current) {
              // Gentle forward convergence if slightly behind speaker
              nextTime += (speakerExpectedPos - current) * 0.03;
            }
            // If speakerExpectedPos is slightly behind current:
            // NEVER jump backwards! Autonomous follow simulation continues cleanly forward.
          }

          nextTime = Math.min(duration, Math.max(current, nextTime));
          smoothTimeRef.current = nextTime;
          setSmoothTime(nextTime);
        } else if (speakerTrack?.position !== undefined && speakerTrack.position !== null) {
          smoothTimeRef.current = speakerTrack.position;
          setSmoothTime(speakerTrack.position);
        }
      } else if (useNativeAudioSettingsStore.getState().useNativeAudio) {
        // --- Rust Native Audio Smooth Clock ---
        // Backend emits native-audio-state every ~100ms; interpolate smoothly at 60fps in between.
        const dt = Math.min(0.1, Math.max(0, (now - lastPerfRef.current) / 1000));
        lastPerfRef.current = now;

        const basePos = lastProgressValRef.current;
        if (basePos > 0) {
          const duration = usePlayerStore.getState().duration || Infinity;
          const current = smoothTimeRef.current;
          const elapsedSinceProgress = Math.min(0.25, Math.max(0, (now - lastProgressPerfRef.current) / 1000));
          const expectedPos = basePos + elapsedSinceProgress;

          let nextTime = current + dt;
          if (expectedPos > current + 1.5 || expectedPos < current - 1.5) {
            nextTime = expectedPos;
          } else if (expectedPos > current) {
            nextTime += (expectedPos - current) * 0.15;
          } else if (current - expectedPos > 0.25) {
            // Engine stalled/buffering: hold position instead of drifting ahead
            nextTime = current;
          }

          nextTime = Math.min(duration, Math.max(current, nextTime));
          smoothTimeRef.current = nextTime;
          setSmoothTime(nextTime);
        }
      } else {
        // --- Local HTMLAudio Smooth Clock ---
        const audio = getOrCreateAudio();
        if (audio && !audio.paused && !isNaN(audio.currentTime)) {
          smoothTimeRef.current = audio.currentTime;
          setSmoothTime(audio.currentTime);
        }
      }

      animId = requestAnimationFrame(tick);
    };

    animId = requestAnimationFrame(tick);

    const unsub = useWindowFreezeStore.subscribe((state, prev) => {
      if (!state.isFrozen && prev.isFrozen) {
        if (!isRunning) {
          isRunning = true;
          lastPerfRef.current = performance.now();
          animId = requestAnimationFrame(tick);
        }
      }
    });

    return () => {
      unsub();
      cancelAnimationFrame(animId);
    };
  }, [isActive, isPlaying]);

  return [smoothTime, setManualTime];
}
