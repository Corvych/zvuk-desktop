import { useEffect, useRef } from 'react';
import { usePlayerStore } from '../features/player/playerStore';
import { useAppearanceSettingsStore } from '../features/settings/appearanceSettingsStore';
import { useWindowFreezeStore, getIsWindowFrozen } from '../lib/windowFreezeStore';
import { sampleAudioBands } from '../features/player/audioService';

interface AuroraCanvasProps {
  className?: string;
}

const VERT_SHADER_SOURCE = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const FRAG_SHADER_SOURCE = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 u_resolution;
uniform float u_time;
uniform vec3 u_color1;
uniform vec3 u_color2;
uniform float u_bass;
uniform float u_mid;
uniform float u_energy;

// Interleaved gradient noise (overflow-safe in both highp and fp16 mediump)
float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

// C2-smooth quintic step with guaranteed edge0 < edge1
float smootherstep01(float x) {
  float t = clamp(x, 0.0, 1.0);
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution.xy;
  float x = uv.x;
  float y = 1.0 - uv.y; // 0 at top, 1 at bottom

  // Diagonal flow direction (curtains with natural silk tilt)
  float diag = x * 0.88 + y * 0.22;

  // Fluid fabric wave displacements (multi-frequency silk undulation)
  float t = u_time * 0.38;
  float w1 = sin(diag * 7.5 + y * 2.8 + t * 0.75) * 0.14;
  float w2 = cos(diag * 13.5 - y * 4.2 - t * 0.55) * 0.08;
  float w3 = sin(x * 22.0 + y * 6.5 + t * 1.1) * 0.035;

  float warp = diag + w1 + w2 + w3;

  // Sharp, elegant silk curtain folds / light ribbons (guard pow base > 0 for GLSL ES 1.0 / Metal)
  float f1 = pow(max(cos(warp * 8.5 - t * 0.3) * 0.5 + 0.5, 0.0001), 2.4);
  float f2 = pow(max(sin((warp - 0.35) * 14.0 + t * 0.4) * 0.5 + 0.5, 0.0001), 3.2);
  float f3 = pow(max(cos((warp + 0.65) * 5.2 - t * 0.2) * 0.5 + 0.5, 0.0001), 1.8);
  float f4 = pow(max(sin((warp * 2.0 + y * 2.2) * 9.0 + t * 0.5) * 0.5 + 0.5, 0.0001), 2.5);

  // Micro-striations along the silk folds (subtle thread-like light lines)
  float microBase = sin(warp * 48.0 + y * 14.0 + t * 0.8) * 0.5 + 0.5;
  float micro = pow(max(microBase, 0.0001), 4.5) * 0.14;

  // Combine folds with dimensional weighting
  float folds = f1 * 0.44 + f2 * 0.32 + f3 * 0.34 + f4 * 0.18 + micro;

  // Specular sheen along the crests (soft, velvety highlight)
  float sheen = pow(max(f1 * 0.7 + f2 * 0.5, 0.0001), 2.2) * 0.32;

  // Gently dissolve fold contrast before the bottom fade so wave troughs don't carve
  // dark diagonal stripes into the transition toward #0A0A0F
  float dissolveZone = smootherstep01((y - 0.28) / 0.60);
  float foldPresence = 1.0 - dissolveZone * 0.82;

  float depthFloor = mix(0.32, 0.78, dissolveZone);
  float depth = mix(depthFloor, 1.0, smoothstep(0.04, 0.62, folds));

  // Single C2-continuous vertical falloff down to 0 well above canvas bottom (no Mach band)
  float falloff = 1.0 - smootherstep01((y - 0.08) / 0.89);

  // Continuous ambient volumetric base + gradually softened wave relief
  float ambient = exp(-y * 1.75) * 0.34;
  float waveBody = (folds * 0.78 + sheen * 0.58) * depth * foldPresence;

  // Audio-reactive intensity
  float intensity = (ambient + waveBody) * falloff;
  intensity *= (0.80 + u_bass * 0.40 + u_energy * 0.30);

  // Rich color grading: deep velvety shadow -> vibrant mid -> silky crests;
  // blend shadow floor upward in the tail so fading pixels don't darken faster than alpha
  vec3 shadowCol = u_color1 * mix(0.30, 0.56, dissolveZone);
  vec3 midCol = u_color1 * 0.92;
  vec3 crestCol = mix(u_color1 * 1.06, u_color2 * 0.96, 0.38);

  float foldMix = clamp((folds * 1.05 * foldPresence) + ambient * 0.55 + dissolveZone * 0.18, 0.0, 1.0);
  vec3 col = mix(shadowCol, midCol, foldMix);
  col = mix(col, crestCol, clamp(sheen * 1.08 * foldPresence, 0.0, 0.8));

  // Screen-space triangular dither across both RGB and alpha to eliminate 8-bit dark banding
  float dither = ign(gl_FragCoord.xy) + ign(gl_FragCoord.xy + vec2(17.0, 31.0)) - 1.0;
  float rgbGrain = (ign(gl_FragCoord.xy + vec2(37.0, 11.0)) - 0.5) * 0.020;

  float baseAlpha = clamp(intensity * 1.22, 0.0, 0.92);
  float ditherMask = smoothstep(0.0, 0.012, baseAlpha);
  float alpha = clamp(baseAlpha + dither * (1.25 / 255.0) * ditherMask, 0.0, 0.92);

  vec3 premulRgb = clamp(col + vec3(rgbGrain), 0.0, 1.0) * alpha;
  premulRgb = clamp(premulRgb + vec3(dither * (0.85 / 255.0) * smoothstep(0.0, 0.012, alpha)), 0.0, alpha);
  gl_FragColor = vec4(premulRgb, alpha);
}
`;

function createShader(gl: WebGLRenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.warn('[AuroraCanvas] Shader compile error:', gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function parseRgb(str: string, fallback: [number, number, number]): [number, number, number] {
  const parts = str.split(',').map((s) => parseFloat(s.trim()));
  if (parts.length >= 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
    return [parts[0] / 255, parts[1] / 255, parts[2] / 255];
  }
  return fallback;
}

export function AuroraCanvas({ className }: AuroraCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const enableVisualEffects = useAppearanceSettingsStore((s) => s.enableVisualEffects);
  const isPlayingRef = useRef(isPlaying);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    if (!enableVisualEffects) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let gl: WebGLRenderingContext | null = null;
    try {
      gl = canvas.getContext('webgl', {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: true,
        // Kept true so SilaZvukaHero can sample the WebGL canvas via drawImage without black/empty frames
        preserveDrawingBuffer: true,
      });
    } catch {
      gl = null;
    }

    if (!gl) {
      return fallbackRender2D(canvas, () => isPlayingRef.current);
    }

    const vertShader = createShader(gl, gl.VERTEX_SHADER, VERT_SHADER_SOURCE);
    const fragShader = createShader(gl, gl.FRAGMENT_SHADER, FRAG_SHADER_SOURCE);
    if (!vertShader || !fragShader) return;

    const program = gl.createProgram();
    if (!program) return;
    gl.attachShader(program, vertShader);
    gl.attachShader(program, fragShader);
    gl.linkProgram(program);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.warn('[AuroraCanvas] Program link error:', gl.getProgramInfoLog(program));
      return;
    }

    gl.useProgram(program);

    const positionBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW
    );

    const aPosition = gl.getAttribLocation(program, 'a_position');
    gl.enableVertexAttribArray(aPosition);
    gl.vertexAttribPointer(aPosition, 2, gl.FLOAT, false, 0, 0);

    const uResolution = gl.getUniformLocation(program, 'u_resolution');
    const uTime = gl.getUniformLocation(program, 'u_time');
    const uColor1 = gl.getUniformLocation(program, 'u_color1');
    const uColor2 = gl.getUniformLocation(program, 'u_color2');
    const uBass = gl.getUniformLocation(program, 'u_bass');
    const uMid = gl.getUniformLocation(program, 'u_mid');
    const uEnergy = gl.getUniformLocation(program, 'u_energy');

    let animId: number;
    let lastTime = performance.now();
    let lastFrameTime = 0;
    let accumulatedTime = 0;

    // Own audio analysis — independent of CSS variables, same pattern as FluidBackdropVisualizer
    const freqArray = new Uint8Array(64);
    let smoothedBass = 0;
    let smoothedMid = 0;
    let smoothedEnergy = 0;
    let baselineBass = 0;
    let baselineMid = 0;
    let baselineEnergy = 0;

    const resize = () => {
      if (!canvas || !gl) return;
      // Soft aurora curtains upscale cleanly via GPU bilinear filtering;
      // 0.5x scale keeps transitions smooth while trimming fragment shader cost ~4x.
      const scale = 0.5;
      const width = Math.max(1, Math.floor(canvas.clientWidth * scale));
      const height = Math.max(1, Math.floor(canvas.clientHeight * scale));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        gl.viewport(0, 0, width, height);
      }
    };

    const ro = new ResizeObserver(() => resize());
    ro.observe(canvas);
    window.addEventListener('resize', resize);
    resize();

    let isRunning = true;
    let cachedColor1: [number, number, number] = [112 / 255, 220 / 255, 85 / 255];
    let cachedColor2: [number, number, number] = [56 / 255, 239 / 255, 125 / 255];
    let lastColorRead = 0;

    const refreshColors = (now: number) => {
      if (now - lastColorRead < 50) return;
      lastColorRead = now;
      const style = document.documentElement.style;
      const rgb1Str = style.getPropertyValue('--wave-mood-rgb') || '112, 220, 85';
      const rgb2Str = style.getPropertyValue('--aurora-secondary-rgb') || '56, 239, 125';
      cachedColor1 = parseRgb(rgb1Str, [112 / 255, 220 / 255, 85 / 255]);
      cachedColor2 = parseRgb(rgb2Str, [56 / 255, 239 / 255, 125 / 255]);
    };

    const render = (now: number) => {
      // Freeze rendering completely when window is minimized or hidden
      if (getIsWindowFrozen() || document.hidden) {
        isRunning = false;
        return;
      }

      // Skip render if canvas is temporarily hidden in DOM
      if (!canvas.offsetParent) {
        animId = requestAnimationFrame(render);
        return;
      }

      // Throttle: ~60 FPS when playing (clean 60Hz vsync), ~30 FPS when paused
      const targetInterval = isPlayingRef.current ? 15 : 32;
      if (now - lastFrameTime < targetInterval) {
        animId = requestAnimationFrame(render);
        return;
      }
      lastFrameTime = now;

      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      accumulatedTime += dt * (isPlayingRef.current ? 1.0 : 0.45);

      // Live audio analysis — dynamic baseline so only transient excess reaches the shader
      let hasReal = false;
      const bands = sampleAudioBands(freqArray);
      if (bands) {
        hasReal = true;
        const rawBass = bands.bass;
        const rawMid = bands.mid;
        const rawEnergy = rawBass * 0.6 + rawMid * 0.4;

        const bUp = 0.004, bDown = 0.002;
        baselineBass   += (rawBass   - baselineBass)   * (rawBass   > baselineBass   ? bUp : bDown);
        baselineMid    += (rawMid    - baselineMid)    * (rawMid    > baselineMid    ? bUp : bDown);
        baselineEnergy += (rawEnergy - baselineEnergy) * (rawEnergy > baselineEnergy ? bUp : bDown);

        const REL = 4.0;
        const relBass   = Math.min(1, Math.max(0, rawBass   - baselineBass   * 0.80) * REL);
        const relMid    = Math.min(1, Math.max(0, rawMid    - baselineMid    * 0.80) * REL);
        const relEnergy = Math.min(1, Math.max(0, rawEnergy - baselineEnergy * 0.80) * REL);

        smoothedBass   += (relBass   - smoothedBass)   * (relBass   > smoothedBass   ? 0.22 : 0.10);
        smoothedMid    += (relMid    - smoothedMid)    * (relMid    > smoothedMid    ? 0.18 : 0.09);
        smoothedEnergy += (relEnergy - smoothedEnergy) * (relEnergy > smoothedEnergy ? 0.20 : 0.10);
      }
      if (!hasReal) {
        smoothedBass   *= 0.90; baselineBass   *= 0.998;
        smoothedMid    *= 0.90; baselineMid    *= 0.998;
        smoothedEnergy *= 0.90; baselineEnergy *= 0.998;
        if (smoothedBass   < 0.005) smoothedBass   = 0;
        if (smoothedMid    < 0.005) smoothedMid    = 0;
        if (smoothedEnergy < 0.005) smoothedEnergy = 0;
      }

      if (gl && canvas) {
        refreshColors(now);

        gl.uniform2f(uResolution, canvas.width, canvas.height);
        gl.uniform1f(uTime, accumulatedTime);
        gl.uniform3f(uColor1, cachedColor1[0], cachedColor1[1], cachedColor1[2]);
        gl.uniform3f(uColor2, cachedColor2[0], cachedColor2[1], cachedColor2[2]);
        gl.uniform1f(uBass, smoothedBass);
        gl.uniform1f(uMid, smoothedMid);
        gl.uniform1f(uEnergy, smoothedEnergy);

        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);

    const unsub = useWindowFreezeStore.subscribe((state, prev) => {
      if (!state.isFrozen && prev.isFrozen) {
        if (!isRunning && gl && canvas) {
          isRunning = true;
          lastTime = performance.now();
          lastFrameTime = performance.now();
          animId = requestAnimationFrame(render);
        }
      }
    });

    return () => {
      unsub();
      cancelAnimationFrame(animId);
      ro.disconnect();
      window.removeEventListener('resize', resize);
      if (gl) {
        gl.deleteProgram(program);
        gl.deleteShader(vertShader);
        gl.deleteShader(fragShader);
        gl.deleteBuffer(positionBuffer);
      }
    };
  }, [enableVisualEffects]);

  if (!enableVisualEffects) {
    return null;
  }

  return <canvas ref={canvasRef} className={className} />;
}

function fallbackRender2D(canvas: HTMLCanvasElement, getIsPlaying: () => boolean) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};

  let animId: number;
  let lastFrame = 0;
  let t = 0;
  let isRunning = true;

  const render2D = (now: number) => {
    if (getIsWindowFrozen() || document.hidden) {
      isRunning = false;
      return;
    }

    if (!canvas.offsetParent || now - lastFrame < 33) {
      animId = requestAnimationFrame(render2D);
      return;
    }
    lastFrame = now;

    t += getIsPlaying() ? 0.025 : 0.01;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const moodRgb =
      (typeof document !== 'undefined'
        ? getComputedStyle(document.documentElement).getPropertyValue('--wave-mood-rgb').trim()
        : '') || '112, 220, 85';
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, `rgba(${moodRgb}, 0.45)`);
    grad.addColorStop(0.5, `rgba(${moodRgb}, 0.18)`);
    grad.addColorStop(1, `rgba(${moodRgb}, 0)`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    animId = requestAnimationFrame(render2D);
  };

  animId = requestAnimationFrame(render2D);

  const unsub = useWindowFreezeStore.subscribe((state, prev) => {
    if (!state.isFrozen && prev.isFrozen) {
      if (!isRunning) {
        isRunning = true;
        animId = requestAnimationFrame(render2D);
      }
    }
  });

  return () => {
    unsub();
    cancelAnimationFrame(animId);
  };
}
