import { useMemo } from 'react';

/**
 * Generates an exact convex rounded-rectangle / pill lens displacement map PNG
 * using a 2D Signed Distance Field (SDF).
 */
function createLensDisplacementMap(
  width: number,
  height: number,
  cornerRadius: number,
  bezelRatio: number
): string {
  if (typeof document === 'undefined') return '';

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const img = ctx.createImageData(width, height);
  const data = img.data;

  const halfW = width / 2;
  const halfH = height / 2;
  const r = Math.min(cornerRadius, halfW, halfH);
  const bx = halfW - r;
  const by = halfH - r;
  const bezelPx = Math.min(halfW, halfH) * bezelRatio;

  for (let y = 0; y < height; y++) {
    const py = y + 0.5 - halfH;
    const ay = Math.abs(py);
    const qy = ay - by;

    for (let x = 0; x < width; x++) {
      const px = x + 0.5 - halfW;
      const ax = Math.abs(px);
      const qx = ax - bx;

      const ox = Math.max(qx, 0);
      const oy = Math.max(qy, 0);
      const outLen = Math.hypot(ox, oy);
      const insideMax = Math.min(Math.max(qx, qy), 0);
      const sdf = outLen + insideMax - r;

      const distFromEdge = Math.max(0, -sdf);
      const idx = (y * width + x) * 4;

      if (distFromEdge >= bezelPx) {
        data[idx] = 128;
        data[idx + 1] = 128;
        data[idx + 2] = 128;
        data[idx + 3] = 255;
        continue;
      }

      let nx = 0;
      let ny = 0;
      if (outLen > 0.0001) {
        nx = (ox / outLen) * Math.sign(px);
        ny = (oy / outLen) * Math.sign(py);
      } else if (qx > qy) {
        nx = Math.sign(px) || 1;
      } else {
        ny = Math.sign(py) || 1;
      }

      const t = 1 - distFromEdge / bezelPx;
      const strength = Math.pow(t, 1.85);

      data[idx] = Math.round(128 + nx * strength * 127);
      data[idx + 1] = Math.round(128 + ny * strength * 127);
      data[idx + 2] = 128;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

/**
 * Generates an exact convex lens displacement map for the 260x260 Play triangle
 * (vertices in 260x260: A=(34,15), B=(233,130), C=(34,245)).
 */
function createTriangleLensDisplacementMap(size: number, bezelPx: number): string {
  if (typeof document === 'undefined') return '';

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const img = ctx.createImageData(size, size);
  const data = img.data;

  const s = size / 260;
  // Slightly inset vertices to match the rounded triangle boundary
  const ax = 36 * s;
  const ay = 20 * s;
  const bx = 226 * s;
  const by = 130 * s;
  const cx = 36 * s;
  const cy = 240 * s;

  const edges = [
    { x1: ax, y1: ay, x2: bx, y2: by },
    { x1: bx, y1: by, x2: cx, y2: cy },
    { x1: cx, y1: cy, x2: ax, y2: ay },
  ].map((e) => {
    const dx = e.x2 - e.x1;
    const dy = e.y2 - e.y1;
    const len = Math.hypot(dx, dy);
    // Outward normal for clockwise vertices (A -> B -> C -> A in screen Y-down coords)
    return { ...e, dx, dy, lenSq: len * len, nx: dy / len, ny: -dx / len };
  });

  for (let y = 0; y < size; y++) {
    const py = y + 0.5;
    for (let x = 0; x < size; x++) {
      const px = x + 0.5;

      let minDist = Infinity;
      let bestNx = 0;
      let bestNy = 0;

      for (const e of edges) {
        const t = Math.max(0, Math.min(1, ((px - e.x1) * e.dx + (py - e.y1) * e.dy) / e.lenSq));
        const projX = e.x1 + t * e.dx;
        const projY = e.y1 + t * e.dy;
        const dist = Math.hypot(px - projX, py - projY);
        if (dist < minDist) {
          minDist = dist;
          bestNx = e.nx;
          bestNy = e.ny;
        }
      }

      const idx = (y * size + x) * 4;
      if (minDist >= bezelPx) {
        data[idx] = 128;
        data[idx + 1] = 128;
        data[idx + 2] = 128;
        data[idx + 3] = 255;
        continue;
      }

      const t = 1 - minDist / bezelPx;
      const strength = Math.pow(t, 1.85);

      data[idx] = Math.round(128 + bestNx * strength * 127);
      data[idx + 1] = Math.round(128 + bestNy * strength * 127);
      data[idx + 2] = 128;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

function RefractionFilter({
  id,
  mapUri,
  scaleR,
  scaleG,
  scaleB,
  blur,
}: {
  id: string;
  mapUri: string;
  scaleR: number;
  scaleG: number;
  scaleB: number;
  blur: number;
}) {
  if (!mapUri) return null;

  return (
    <filter id={id} x="-15%" y="-15%" width="130%" height="130%" colorInterpolationFilters="sRGB">
      <feImage href={mapUri} result="map" preserveAspectRatio="none" />

      <feDisplacementMap
        in="SourceGraphic"
        in2="map"
        scale={scaleR}
        xChannelSelector="R"
        yChannelSelector="G"
        result="dispR"
      />
      <feColorMatrix
        in="dispR"
        type="matrix"
        values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"
        result="r"
      />

      <feDisplacementMap
        in="SourceGraphic"
        in2="map"
        scale={scaleG}
        xChannelSelector="R"
        yChannelSelector="G"
        result="dispG"
      />
      <feColorMatrix
        in="dispG"
        type="matrix"
        values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0"
        result="g"
      />

      <feDisplacementMap
        in="SourceGraphic"
        in2="map"
        scale={scaleB}
        xChannelSelector="R"
        yChannelSelector="G"
        result="dispB"
      />
      <feColorMatrix
        in="dispB"
        type="matrix"
        values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0"
        result="b"
      />

      <feBlend in="r" in2="g" mode="screen" result="rg" />
      <feBlend in="rg" in2="b" mode="screen" result="rgb" />
      {blur > 0 && <feGaussianBlur in="rgb" stdDeviation={blur} />}
    </filter>
  );
}

export function LiquidGlassFilters() {
  const pillMap = useMemo(() => createLensDisplacementMap(160, 64, 32, 0.52), []);
  const playMap = useMemo(() => createTriangleLensDisplacementMap(160, 28), []);
  const pauseBarMap = useMemo(() => createLensDisplacementMap(64, 196, 31, 0.55), []);

  return (
    <svg
      width="0"
      height="0"
      aria-hidden="true"
      style={{ position: 'absolute', width: 0, height: 0, pointerEvents: 'none' }}
    >
      <defs>
        <RefractionFilter
          id="lg-refract-pill"
          mapUri={pillMap}
          scaleR={44}
          scaleG={38}
          scaleB={32}
          blur={0.4}
        />
        <RefractionFilter
          id="lg-refract-play"
          mapUri={playMap}
          scaleR={76}
          scaleG={66}
          scaleB={56}
          blur={0.5}
        />
        <RefractionFilter
          id="lg-refract-pause-bar"
          mapUri={pauseBarMap}
          scaleR={50}
          scaleG={42}
          scaleB={34}
          blur={0.4}
        />
      </defs>
    </svg>
  );
}
