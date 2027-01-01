import { useEffect, useRef } from 'react';
import type { MiniPlayerAudioPayload } from './types';

interface OneUiWaveProgressProps {
  progressPct: number;
  isPlaying: boolean;
  audioRef: React.MutableRefObject<MiniPlayerAudioPayload>;
  accentColor?: string;
}

/**
 * Audio-reactive filled wave progress bar inspired by OneUI 9.
 */
export function OneUiWaveProgress({
  progressPct,
  isPlaying,
  audioRef,
  accentColor = '#e0dbff',
}: OneUiWaveProgressProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const progressRef = useRef(progressPct);
  const playingRef = useRef(isPlaying);
  const accentRef = useRef(accentColor);
  progressRef.current = progressPct;
  playingRef.current = isPlaying;
  accentRef.current = accentColor;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let phase = 0;
    let lastTime = performance.now();
    let smoothBass = 0;
    let smoothMid = 0;
    let smoothTreble = 0;
    let smoothEnergy = 0;

    const render = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));

      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const raw = audioRef.current;
      const playing = playingRef.current;
      const targetBass = playing ? raw.bass : 0;
      const targetMid = playing ? raw.mid : 0;
      const targetTreble = playing ? raw.treble : 0;
      const targetEnergy = playing ? raw.energy : 0;

      const attack = 1 - Math.exp(-dt * 16);
      const decay = 1 - Math.exp(-dt * 7);
      smoothBass += (targetBass - smoothBass) * (targetBass > smoothBass ? attack : decay);
      smoothMid += (targetMid - smoothMid) * (targetMid > smoothMid ? attack : decay);
      smoothTreble += (targetTreble - smoothTreble) * (targetTreble > smoothTreble ? attack : decay);
      smoothEnergy += (targetEnergy - smoothEnergy) * (targetEnergy > smoothEnergy ? attack : decay);

      if (playing) {
        phase += dt * (2.6 + smoothEnergy * 4.2);
      }

      const cy = h / 2;
      const thumbR = 6.2;
      const padX = thumbR;
      const usableW = Math.max(1, w - padX * 2);
      const pct = Math.max(0, Math.min(100, progressRef.current)) / 100;
      const thumbX = padX + usableW * pct;

      // 1. Unplayed track line
      if (thumbX < w - padX) {
        ctx.beginPath();
        ctx.moveTo(thumbX, cy);
        ctx.lineTo(w - padX, cy);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
        ctx.lineWidth = 2.6;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      // 2. Played audio-reactive filled wave
      const playedLen = thumbX - padX;
      if (playedLen > 1) {
        const baseHalf = 2.1;
        const maxExtra = Math.max(2.5, h * 0.42 - baseHalf);
        const ampScale = playing
          ? 0.18 + Math.min(1, smoothBass * 0.6 + smoothMid * 0.3 + smoothEnergy * 0.35) * 0.82
          : 0.05;

        const steps = Math.max(18, Math.min(96, Math.round(playedLen / 3)));
        const topPts: Array<[number, number]> = [];
        const botPts: Array<[number, number]> = [];

        for (let i = 0; i <= steps; i++) {
          const u = i / steps;
          const x = padX + playedLen * u;
          // Smooth edge taper so wave meets start & thumb cleanly
          const edgeEnv = Math.sin(Math.PI * Math.min(1, Math.max(0, u)));
          const taper = Math.pow(edgeEnv, 0.45);

          const w1 = 0.5 + 0.5 * Math.sin(u * 10.5 - phase);
          const w2 = 0.5 + 0.5 * Math.sin(u * 19.0 + phase * 1.35 + 1.1);
          const w3 = 0.5 + 0.5 * Math.cos(u * 6.0 - phase * 0.7);

          const organic =
            w1 * (0.45 + smoothBass * 0.55) +
            w2 * (0.25 + smoothTreble * 0.5) +
            w3 * (0.3 + smoothMid * 0.45);

          const halfThickness = baseHalf + maxExtra * ampScale * taper * (organic / 1.45);
          // Subtle centerline sway
          const sway = playing
            ? Math.sin(u * 7.5 - phase * 0.9) * (1.4 * smoothMid * taper)
            : 0;

          topPts.push([x, cy + sway - halfThickness]);
          botPts.push([x, cy + sway + halfThickness]);
        }

        ctx.beginPath();
        ctx.moveTo(padX, cy);
        for (let i = 0; i < topPts.length; i++) {
          ctx.lineTo(topPts[i][0], topPts[i][1]);
        }
        ctx.lineTo(thumbX, cy);
        for (let i = botPts.length - 1; i >= 0; i--) {
          ctx.lineTo(botPts[i][0], botPts[i][1]);
        }
        ctx.closePath();

        ctx.fillStyle = accentRef.current;
        ctx.globalAlpha = 0.92;
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      // 3. Circular thumb
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.arc(thumbX, cy, thumbR, 0, Math.PI * 2);
      ctx.fillStyle = accentRef.current;
      ctx.fill();
      ctx.restore();

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [audioRef]);

  return <canvas ref={canvasRef} className="mini-oneui-wave-canvas" />;
}
