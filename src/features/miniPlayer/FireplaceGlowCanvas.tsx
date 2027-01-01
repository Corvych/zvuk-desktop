import { useEffect, useRef } from 'react';
import { extractMonetFromImage } from '../../lib/monetPalette';
import type { MiniPlayerAudioPayload } from './types';

interface FireplaceGlowCanvasProps {
  coverUrl?: string | null;
  palette?: string | null;
  isPlaying: boolean;
  audioRef: React.MutableRefObject<MiniPlayerAudioPayload>;
}

function parseRgb(rgbStr: string, fallback: [number, number, number]): [number, number, number] {
  const parts = rgbStr.split(',').map((s) => Number(s.trim()));
  if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
    return [parts[0], parts[1], parts[2]];
  }
  return fallback;
}

/**
 * Renders a very smooth, audio-reactive fireplace-like bottom glow
 * with two soft wave crests that flow and transition between each other,
 * driven by the 3-color Monet gradient extracted from the track's cover art.
 */
export function FireplaceGlowCanvas({ coverUrl, palette, isPlaying, audioRef }: FireplaceGlowCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  const targetColorsRef = useRef<{
    c1: [number, number, number];
    c2: [number, number, number];
    c3: [number, number, number];
  }>({
    c1: [0, 185, 105],
    c2: [24, 145, 95],
    c3: [40, 210, 130],
  });

  useEffect(() => {
    let cancelled = false;
    if (!coverUrl && !palette) {
      targetColorsRef.current = {
        c1: [0, 185, 105],
        c2: [24, 145, 95],
        c3: [40, 210, 130],
      };
      return;
    }

    void extractMonetFromImage(coverUrl, palette).then((theme) => {
      if (cancelled) return;
      targetColorsRef.current = {
        c1: parseRgb(theme.glowRgb, [112, 220, 85]),
        c2: parseRgb(theme.secondaryRgb, [85, 180, 140]),
        c3: parseRgb(theme.tertiaryRgb, [140, 200, 110]),
      };
    });

    return () => {
      cancelled = true;
    };
  }, [coverUrl, palette]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Low-res offscreen buffer for silky, band-free GPU-upscaled wave gradients
    const offW = 84;
    const offH = 42;
    const offscreen = document.createElement('canvas');
    offscreen.width = offW;
    offscreen.height = offH;
    const offCtx = offscreen.getContext('2d');
    if (!offCtx) return;
    const imgData = offCtx.createImageData(offW, offH);
    const pixels = imgData.data;

    let rafId = 0;
    let lastTime = performance.now();
    let phase = 0;

    // Heavily smoothed audio envelope (gentle rise, slow ember decay)
    let smoothBass = 0;
    let smoothMid = 0;
    let smoothEnergy = 0;

    const cur1: [number, number, number] = [...targetColorsRef.current.c1];
    const cur2: [number, number, number] = [...targetColorsRef.current.c2];
    const cur3: [number, number, number] = [...targetColorsRef.current.c3];

    const lerpColor = (cur: [number, number, number], target: [number, number, number], t: number) => {
      cur[0] += (target[0] - cur[0]) * t;
      cur[1] += (target[1] - cur[1]) * t;
      cur[2] += (target[2] - cur[2]) * t;
    };

    const draw = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const targetW = Math.max(1, Math.round(rect.width * dpr));
      const targetH = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const raw = isPlayingRef.current
        ? audioRef.current
        : { bass: 0, mid: 0, treble: 0, energy: 0 };

      const frameScale = dt * 60;
      smoothBass += (raw.bass - smoothBass) * Math.min(1, (raw.bass > smoothBass ? 0.065 : 0.022) * frameScale);
      smoothMid += (raw.mid - smoothMid) * Math.min(1, (raw.mid > smoothMid ? 0.055 : 0.02) * frameScale);
      smoothEnergy += (raw.energy - smoothEnergy) * Math.min(1, (raw.energy > smoothEnergy ? 0.06 : 0.018) * frameScale);

      const colorRate = Math.min(1, 0.045 * frameScale);
      lerpColor(cur1, targetColorsRef.current.c1, colorRate);
      lerpColor(cur2, targetColorsRef.current.c2, colorRate);
      lerpColor(cur3, targetColorsRef.current.c3, colorRate);

      phase += dt * (0.55 + smoothEnergy * 0.55);

      // Smooth transfer of energy between the 2 wave crests
      const transfer = 0.5 + 0.5 * Math.sin(phase * 0.72);

      // Two wave crests drifting gently along the bottom
      const x1 = 0.28 + 0.14 * Math.sin(phase * 0.48);
      const x2 = 0.72 - 0.14 * Math.sin(phase * 0.39 + 0.8);
      const inv2W1Sq = 1 / (2 * 0.28 * 0.28);
      const inv2W2Sq = 1 / (2 * 0.28 * 0.28);

      const baseReach = isPlayingRef.current ? 0.34 : 0.27;
      const h1 = baseReach + 0.18 * transfer + smoothBass * 0.26 + smoothEnergy * 0.10;
      const h2 = baseReach + 0.18 * (1 - transfer) + smoothMid * 0.22 + smoothBass * 0.14;
      const globalGain = isPlayingRef.current
        ? 0.48 + smoothEnergy * 0.34 + smoothBass * 0.20
        : 0.32;

      for (let px = 0; px < offW; px++) {
        const u = px / (offW - 1);
        const dx1 = u - x1;
        const dx2 = u - x2;
        const g1 = Math.exp(-dx1 * dx1 * inv2W1Sq);
        const g2 = Math.exp(-dx2 * dx2 * inv2W2Sq);

        const w1 = g1 * h1;
        const w2 = g2 * h2;
        const crestH = Math.max(0.08, Math.max(w1, w2) * 0.68 + (w1 + w2) * 0.32);

        // Horizontal Monet gradient across the 2 crests (c1 -> c2)
        const mix = w2 / Math.max(0.0001, w1 + w2);
        const baseR = cur1[0] * (1 - mix) + cur2[0] * mix;
        const baseG = cur1[1] * (1 - mix) + cur2[1] * mix;
        const baseB = cur1[2] * (1 - mix) + cur2[2] * mix;

        // Overlap zone between the two crests weaves in the 3rd Monet color (c3)
        const overlap = Math.min(1, 2 * Math.min(mix, 1 - mix));

        for (let py = 0; py < offH; py++) {
          // v = 0 at bottom, 1 at top
          const v = 1 - py / (offH - 1);
          const normY = v / crestH;
          const alpha = Math.exp(-normY * normY * 2.15) * globalGain;
          const a = Math.min(255, Math.max(0, Math.round(alpha * 255)));

          // Blend tertiary Monet color in the warm overlap & mid-height gradient
          const c3Weight = Math.min(0.55, overlap * 0.38 + Math.max(0, 1 - normY) * 0.18);
          const r = Math.round(baseR * (1 - c3Weight) + cur3[0] * c3Weight);
          const g = Math.round(baseG * (1 - c3Weight) + cur3[1] * c3Weight);
          const b = Math.round(baseB * (1 - c3Weight) + cur3[2] * c3Weight);

          const idx = (py * offW + px) * 4;
          pixels[idx] = r;
          pixels[idx + 1] = g;
          pixels[idx + 2] = b;
          pixels[idx + 3] = a;
        }
      }

      offCtx.putImageData(imgData, 0, 0);

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(offscreen, 0, 0, canvas.width, canvas.height);

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [audioRef]);

  return <canvas ref={canvasRef} className="mini-originos-glow-canvas" aria-hidden="true" />;
}
