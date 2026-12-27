import { useEffect } from 'react';
import { usePlayerStore } from './playerStore';
import { sampleAudioBands } from './audioService';
import { useAppearanceSettingsStore } from '../settings/appearanceSettingsStore';
import { useWindowFreezeStore, getIsWindowFrozen } from '../../lib/windowFreezeStore';

export function useAudioReactive(targetRef?: React.RefObject<HTMLElement | null>) {
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const enableVisualEffects = useAppearanceSettingsStore((s) => s.enableVisualEffects);

  useEffect(() => {
    const lastProps: Record<string, string> = {};
    let cachedTargets: HTMLElement[] = [];
    let lastTargetScan = 0;

    const getTargets = (now: number): HTMLElement[] => {
      if (targetRef?.current) return [targetRef.current];
      if (now - lastTargetScan > 250 || cachedTargets.length === 0) {
        lastTargetScan = now;
        const nextTargets = Array.from(document.querySelectorAll<HTMLElement>('[data-audio-reactive]'));
        if (
          nextTargets.length !== cachedTargets.length ||
          nextTargets.some((el, idx) => el !== cachedTargets[idx])
        ) {
          cachedTargets = nextTargets;
          for (const [k, v] of Object.entries(lastProps)) {
            for (let i = 0; i < cachedTargets.length; i++) {
              cachedTargets[i].style.setProperty(k, v);
            }
          }
        }
      }
      return cachedTargets;
    };

    const setProps = (key: string, val: string, now = performance.now()) => {
      if (lastProps[key] === val) return;
      lastProps[key] = val;
      const targets = getTargets(now);
      for (let i = 0; i < targets.length; i++) {
        targets[i].style.setProperty(key, val);
      }
    };

    // If visual effects disabled by user, reset properties to resting static state
    if (!enableVisualEffects) {
      setProps('--audio-bass', '0');
      setProps('--audio-mid', '0');
      setProps('--audio-treble', '0');
      setProps('--audio-energy', '0');
      setProps('--audio-glow-scale', '1');
      setProps('--audio-glow-opacity', '0.5');
      return;
    }

    let animId: number;
    let isRunning = true;
    // 64 bins from fftSize=256 analyser. At 44100 Hz: each bin ≈ 344 Hz wide.
    // Bass:   bins 0–4   (~0–1.7 kHz, skipping bin 0 which may carry DC offset)
    // Mid:    bins 5–14  (~1.7–5 kHz)
    // Treble: bins 15–28 (~5–10 kHz)
    const dataArray = new Uint8Array(64);
    let smoothedBass = 0;
    let smoothedMid = 0;
    let smoothedTreble = 0;
    let smoothedEnergy = 0;
    let lastUpdate = 0;

    const tick = (now: number) => {
      // Freeze processing and DOM variable writes completely when window is minimized or hidden
      if (getIsWindowFrozen() || document.hidden) {
        isRunning = false;
        return;
      }

      // Throttle to ~60 FPS (15ms when focused for clean vsync, ~7 FPS when unfocused)
      const throttleMs = document.hasFocus() ? 15 : 150;
      if (now - lastUpdate < throttleMs) {
        animId = requestAnimationFrame(tick);
        return;
      }
      lastUpdate = now;

      if (!isPlaying) {
        // Smoothly decay to calm resting aura
        smoothedBass *= 0.85;
        smoothedMid *= 0.85;
        smoothedTreble *= 0.85;
        smoothedEnergy *= 0.85;

        if (smoothedBass < 0.005) smoothedBass = 0;
        if (smoothedMid < 0.005) smoothedMid = 0;
        if (smoothedTreble < 0.005) smoothedTreble = 0;
        if (smoothedEnergy < 0.005) smoothedEnergy = 0;

        setProps('--audio-bass', smoothedBass.toFixed(2));
        setProps('--audio-mid', smoothedMid.toFixed(2));
        setProps('--audio-treble', smoothedTreble.toFixed(2));
        setProps('--audio-energy', smoothedEnergy.toFixed(2));
        setProps('--audio-glow-scale', (1 + smoothedBass * 0.25).toFixed(2));
        setProps('--audio-glow-opacity', (0.45 + smoothedEnergy * 0.35).toFixed(2));

        // Stop rAF loop completely once decayed to rest while paused
        if (smoothedBass === 0 && smoothedMid === 0 && smoothedTreble === 0 && smoothedEnergy === 0) {
          isRunning = false;
          return;
        }
        animId = requestAnimationFrame(tick);
        return;
      }

      let hasRealAudio = false;

      const bands = sampleAudioBands(dataArray);
      if (bands) {
        hasRealAudio = true;

        // Moderate attack — responsive but not jarring; longer musical tail
        const bSpeed = bands.bass > smoothedBass ? 0.26 : 0.10;
        const mSpeed = bands.mid > smoothedMid ? 0.22 : 0.09;
        const tSpeed = bands.treble > smoothedTreble ? 0.22 : 0.10;
        const eSpeed = bands.energy > smoothedEnergy ? 0.24 : 0.09;

        smoothedBass += (bands.bass - smoothedBass) * bSpeed;
        smoothedMid += (bands.mid - smoothedMid) * mSpeed;
        smoothedTreble += (bands.treble - smoothedTreble) * tSpeed;
        smoothedEnergy += (bands.energy - smoothedEnergy) * eSpeed;
      }

      if (!hasRealAudio) {
        // True silence or quiet passages: gentle decay, not an instant drop
        // Slower multiplier = longer "breathing out" after the last beat
        smoothedBass *= 0.92;
        smoothedMid *= 0.92;
        smoothedTreble *= 0.92;
        smoothedEnergy *= 0.92;

        if (smoothedBass < 0.005) smoothedBass = 0;
        if (smoothedMid < 0.005) smoothedMid = 0;
        if (smoothedTreble < 0.005) smoothedTreble = 0;
        if (smoothedEnergy < 0.005) smoothedEnergy = 0;
      }

      // Update CSS custom properties (2 decimals is sufficient precision, saves string allocs)
      setProps('--audio-bass', smoothedBass.toFixed(2));
      setProps('--audio-mid', smoothedMid.toFixed(2));
      setProps('--audio-treble', smoothedTreble.toFixed(2));
      setProps('--audio-energy', smoothedEnergy.toFixed(2));

      // GPU hardware composite-friendly transforms (scale & opacity)
      // Wider range → more visible punch on every hit
      const scale = 1.0 + smoothedBass * 0.45;
      const opacity = 0.42 + smoothedEnergy * 0.58;

      setProps('--audio-glow-scale', scale.toFixed(2));
      setProps('--audio-glow-opacity', Math.min(1, opacity).toFixed(2));

      animId = requestAnimationFrame(tick);
    };

    animId = requestAnimationFrame(tick);

    const unsub = useWindowFreezeStore.subscribe((state, prev) => {
      if (!state.isFrozen && prev.isFrozen) {
        if (!isRunning) {
          isRunning = true;
          lastUpdate = performance.now();
          animId = requestAnimationFrame(tick);
        }
      }
    });

    return () => {
      unsub();
      cancelAnimationFrame(animId);
    };
  }, [isPlaying, targetRef, enableVisualEffects]);
}
