import { useEffect, useRef } from 'react';

interface M3SquiggleProgressProps {
  progressPct: number;
  isPlaying: boolean;
}

/**
 * Material Design 3 Expressive squiggly progress bar with steady phase animation
 * (non-audio-reactive) and vertical pill thumb.
 */
export function M3SquiggleProgress({
  progressPct,
  isPlaying,
}: M3SquiggleProgressProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const progressRef = useRef(progressPct);
  const playingRef = useRef(isPlaying);
  progressRef.current = progressPct;
  playingRef.current = isPlaying;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let phase = 0;
    let amplitudeFactor = playingRef.current ? 1 : 0;
    let lastTime = performance.now();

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

      const targetAmp = playingRef.current ? 1 : 0;
      amplitudeFactor += (targetAmp - amplitudeFactor) * (1 - Math.exp(-dt * 10));
      if (playingRef.current) {
        phase += dt * 4.2;
      }

      const cy = h / 2;
      const padX = 4;
      const usableW = Math.max(1, w - padX * 2);
      const pct = Math.max(0, Math.min(100, progressRef.current)) / 100;
      const thumbX = padX + usableW * pct;
      const gap = 5;

      // 1. Unplayed straight track
      if (thumbX + gap < w - padX) {
        ctx.beginPath();
        ctx.moveTo(thumbX + gap, cy);
        ctx.lineTo(w - padX, cy);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
        ctx.lineWidth = 2.6;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      // 2. Played squiggly line
      const playedEnd = Math.max(padX, thumbX - gap);
      if (playedEnd > padX + 1) {
        const amp = 3.2 * amplitudeFactor;
        const wavelength = 24;
        const steps = Math.max(12, Math.round((playedEnd - padX) / 2));

        ctx.beginPath();
        for (let i = 0; i <= steps; i++) {
          const x = padX + ((playedEnd - padX) * i) / steps;
          const distFromEnd = Math.min(x - padX, playedEnd - x);
          const edgeFade = Math.min(1, distFromEnd / 6);
          const y = cy + Math.sin((x / wavelength) * Math.PI * 2 - phase) * amp * edgeFade;
          if (i === 0) {
            ctx.moveTo(x, y);
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
      }

      // 3. M3 vertical pill thumb
      const thumbW = 3.6;
      const thumbH = 14;
      const tx = thumbX - thumbW / 2;
      const ty = cy - thumbH / 2;
      ctx.beginPath();
      ctx.roundRect(tx, ty, thumbW, thumbH, thumbW / 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return <canvas ref={canvasRef} className="mini-m3-wave-canvas" />;
}
