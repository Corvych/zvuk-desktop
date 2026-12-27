import { useState, useRef, useEffect } from 'react';
import { beginPlayIntent, isPlayIntentCurrent, usePlayerStore } from '../../player/playerStore';
import { useShallow } from 'zustand/react/shallow';
import { showToast } from '../../../components/Toast';
import { getPersonalWave, getArtistRadio, getTrackRadio, type PersonalWaveOptions } from '../../../api';
import { useAudioReactive } from '../../player/useAudioReactive';
import { WaveTunerModal, type WaveTunerState } from './WaveTunerModal';
import { computeWaveMood } from '../utils/waveMood';
import { extractMonetThemeFromPalette, extractMonetFromImage, type MonetTheme } from '../../../lib/monetPalette';
import '../../../lib/liquidglass/components.js';
import { createGlass } from '../../../lib/liquidglass/liquid-glass.js';

function StreamStageBars({ isPlaying, color }: { isPlaying: boolean; color: string }) {
  return (
    <span className="stream-stage__bars" aria-hidden="true">
      <span
        className={`stream-stage__bar ${isPlaying ? 'is-playing' : ''}`}
        style={{ background: color }}
      />
      <span
        className={`stream-stage__bar ${isPlaying ? 'is-playing' : ''}`}
        style={{ background: color }}
      />
      <span
        className={`stream-stage__bar ${isPlaying ? 'is-playing' : ''}`}
        style={{ background: color }}
      />
    </span>
  );
}

export function SilaZvukaHero() {
  const {
    currentTrack,
    isPlaying,
    isWaveMode,
    waveType,
    waveArtist,
    waveTrack,
    waveMood,
    waveOptions,
    setWaveMood,
    togglePlay,
    startWave,
    startArtistWave,
    startTrackWave,
    setWaveOptions,
    nextTrack,
  } = usePlayerStore(
    useShallow((s) => ({
      currentTrack: s.currentTrack,
      isPlaying: s.isPlaying,
      isWaveMode: s.isWaveMode,
      waveType: s.waveType,
      waveArtist: s.waveArtist,
      waveTrack: s.waveTrack,
      waveMood: s.waveMood,
      waveOptions: s.waveOptions,
      setWaveMood: s.setWaveMood,
      togglePlay: s.togglePlay,
      startWave: s.startWave,
      startArtistWave: s.startArtistWave,
      startTrackWave: s.startTrackWave,
      setWaveOptions: s.setWaveOptions,
      nextTrack: s.nextTrack,
    }))
  );

  const [loading, setLoading] = useState(false);
  const [showTuner, setShowTuner] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [isPinned, setIsPinned] = useState(false);
  const [monetTheme, setMonetTheme] = useState<MonetTheme | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const playFillRef = useRef<HTMLSpanElement>(null);
  const pauseBar1Ref = useRef<HTMLSpanElement>(null);
  const pauseBar2Ref = useRef<HTMLSpanElement>(null);
  const playCanvasRef = useRef<HTMLCanvasElement>(null);
  const pauseCanvas1Ref = useRef<HTMLCanvasElement>(null);
  const pauseCanvas2Ref = useRef<HTMLCanvasElement>(null);

  const isFavoriteFlow =
    isWaveMode &&
    waveType === 'personal' &&
    waveMood?.discovery === 'favorite' &&
    waveMood.dominantEmotions.length === 0;

  useEffect(() => {
    if (waveType === 'artist' && waveArtist) {
      if (waveArtist.palette) {
        setMonetTheme(extractMonetThemeFromPalette(waveArtist.palette));
      } else if (waveArtist.imageUrl) {
        extractMonetFromImage(waveArtist.imageUrl).then(setMonetTheme);
      } else {
        setMonetTheme(null);
      }
    } else if (waveType === 'track' && waveTrack) {
      if (waveTrack.palette) {
        setMonetTheme(extractMonetThemeFromPalette(waveTrack.palette));
      } else if (waveTrack.imageUrl) {
        extractMonetFromImage(waveTrack.imageUrl).then(setMonetTheme);
      } else {
        setMonetTheme(null);
      }
    } else if (isFavoriteFlow) {
      extractMonetFromImage('/favourites_album_cover.jpg').then(setMonetTheme);
    } else {
      setMonetTheme(null);
    }
  }, [waveType, waveArtist, waveTrack, isFavoriteFlow]);

  // Close more menu when clicking outside
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowMenu(false);
      }
    }
    if (showMenu) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showMenu]);

  const handleStartWave = async (customOptions?: PersonalWaveOptions, forceRestart = false) => {
    if (loading) return;
    if (!forceRestart && isWaveMode && currentTrack) {
      togglePlay();
      return;
    }

    const intent = beginPlayIntent();

    if (waveType === 'artist' && waveArtist) {
      try {
        setLoading(true);
        const res = await getArtistRadio(waveArtist.id, 0, 25);
        if (!isPlayIntentCurrent(intent)) return;
        if (res?.tracks && res.tracks.length > 0) {
          startArtistWave(waveArtist, res.tracks);
        } else {
          showToast('Не удалось загрузить радио артиста', 'error');
        }
      } catch (err) {
        if (!isPlayIntentCurrent(intent)) return;
        console.error('[SilaZvukaHero] Failed to resume artist wave:', err);
        showToast('Не удалось загрузить радио артиста', 'error');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (waveType === 'track' && waveTrack) {
      try {
        setLoading(true);
        const res = await getTrackRadio(waveTrack.id, 0, 25);
        if (!isPlayIntentCurrent(intent)) return;
        if (res?.tracks && res.tracks.length > 0) {
          startTrackWave(waveTrack, res.tracks);
        } else {
          showToast('Не удалось загрузить радио трека', 'error');
        }
      } catch (err) {
        if (!isPlayIntentCurrent(intent)) return;
        console.error('[SilaZvukaHero] Failed to resume track wave:', err);
        showToast('Не удалось загрузить радио трека', 'error');
      } finally {
        setLoading(false);
      }
      return;
    }

    try {
      setLoading(true);
      const opts = customOptions ?? waveOptions ?? null;
      const waveTypeParam = waveMood?.discovery === 'favorite' ? 'FAVTRACKS' : null;
      const tracks = await getPersonalWave(null, 15, opts || undefined, 'AMAZME', waveTypeParam);
      if (!isPlayIntentCurrent(intent)) return;
      if (tracks && tracks.length > 0) {
        startWave(tracks, opts);
      } else {
        showToast('Не удалось загрузить «Мой поток»', 'error');
      }
    } catch (err) {
      if (!isPlayIntentCurrent(intent)) return;
      console.error('[SilaZvukaHero] Failed to start wave:', err);
      showToast('Не удалось запустить «Мой поток»', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleApplyWaveTuner = async (state: WaveTunerState) => {
    // Map 2D pad coordinates to mood and energy
    // Y: 1 is энергичное, -1 is спокойное -> energy
    // X: 1 is весёлое, -1 is грустное -> mood/valence
    const energy = Math.max(0, Math.min(1, (state.pad.y + 1) / 2));
    const valence = Math.max(0, Math.min(1, (state.pad.x + 1) / 2));

    const mood = computeWaveMood(state);
    setWaveMood(mood);

    let popularVal: number | null = null;
    if (state.popularity === 'popular') popularVal = 1;
    if (state.popularity === 'rare') popularVal = 0;

    const options: PersonalWaveOptions = {
      popular: popularVal,
      mood: `energy:${energy.toFixed(2)},fun:${valence.toFixed(2)}`,
    };

    setWaveOptions(options);

    const waveType = state.discovery === 'favorite' ? 'FAVTRACKS' : null;

    if (isWaveMode) {
      const intent = beginPlayIntent();
      try {
        const tunedTracks = await getPersonalWave(null, 15, options, 'AMAZME', waveType);
        if (!isPlayIntentCurrent(intent)) return;
        if (tunedTracks && tunedTracks.length > 0) {
          startWave(tunedTracks, options);
        }
      } catch (err) {
        if (!isPlayIntentCurrent(intent)) return;
        console.error('[SilaZvukaHero] Failed to tune flow:', err);
        showToast('Не удалось обновить «Мой поток»', 'error');
      }
    }
  };

  const handleResetWave = async () => {
    setWaveMood(null);
    const defaultOptions: PersonalWaveOptions = {
      popular: null,
      mood: 'energy:0.5,fun:0.5',
    };
    setWaveOptions(defaultOptions);

    if (isWaveMode) {
      const intent = beginPlayIntent();
      try {
        setLoading(true);
        const tracks = await getPersonalWave(null, 15, defaultOptions, 'AMAZME', null);
        if (!isPlayIntentCurrent(intent)) return;
        if (tracks && tracks.length > 0) {
          startWave(tracks, defaultOptions);
        }
      } catch (err) {
        if (!isPlayIntentCurrent(intent)) return;
        console.error('[SilaZvukaHero] Failed to reset flow:', err);
        showToast('Не удалось сбросить «Мой поток»', 'error');
      } finally {
        setLoading(false);
      }
    }
  };

  const stageRef = useRef<HTMLDivElement>(null);
  useAudioReactive(stageRef);

  const isCurrentlyInWave = isWaveMode && !!currentTrack;
  const showPauseBars = !loading && isPlaying && isCurrentlyInWave;

  useEffect(() => {
    if (loading) return;

    const glassInstances: Array<{ destroy: () => void }> = [];
    const targets: Array<{ canvas: HTMLCanvasElement | null; w: number; h: number }> = [];

    if (showPauseBars) {
      for (const canvas of [pauseCanvas1Ref.current, pauseCanvas2Ref.current]) {
        if (!canvas) continue;
        glassInstances.push(
          createGlass(canvas, {
            mode: 'content',
            fit: true,
            clip: true,
            radius: 31,
            refraction: 28,
            bezel: 0.9,
            curvature: 3.5,
            ior: 1.6,
            chroma: 0.18,
            blur: 0,
            specular: 0.2,
          })
        );
      }
      targets.push(
        { canvas: pauseCanvas1Ref.current, w: 62, h: 196 },
        { canvas: pauseCanvas2Ref.current, w: 62, h: 196 }
      );
    } else if (playFillRef.current) {
      glassInstances.push(
        createGlass(playFillRef.current, {
          mode: 'content',
          fit: true,
          radius: 44,
          refraction: 60,
          bezel: 0.9,
          curvature: 3.5,
          ior: 1.6,
          chroma: 0.18,
          blur: 0,
          specular: 0,
        })
      );
      targets.push({ canvas: playCanvasRef.current, w: 260, h: 260 });
    }

    let rafId = 0;
    let lastDraw = 0;

    const syncFromAurora = (now: number) => {
      rafId = requestAnimationFrame(syncFromAurora);
      if (now - lastDraw < 33) return;
      lastDraw = now;

      const aurora = document.querySelector('.app-backdrop-aurora__canvas') as HTMLCanvasElement | null;
      if (!aurora || aurora.width === 0 || aurora.height === 0) return;
      const ar = aurora.getBoundingClientRect();
      if (ar.width <= 0 || ar.height <= 0) return;

      const scaleX = aurora.width / ar.width;
      const scaleY = aurora.height / ar.height;

      for (const { canvas, w, h } of targets) {
        if (!canvas) continue;
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;

        const br = canvas.getBoundingClientRect();
        const sx = Math.max(0, Math.min(aurora.width - 1, (br.left - ar.left) * scaleX));
        const sy = Math.max(0, Math.min(aurora.height - 1, (br.top - ar.top) * scaleY));
        const sw = Math.max(1, Math.min(aurora.width - sx, br.width * scaleX));
        const sh = Math.max(1, Math.min(aurora.height - sy, br.height * scaleY));

        // Ambient emerald base matching .app-backdrop-aurora__layer1 + .stream-stage__glow-layer1
        // so troughs in the WebGL aurora never turn pure black
        const moodRgb =
          getComputedStyle(stageRef.current || document.documentElement)
            .getPropertyValue('--wave-mood-rgb')
            .trim() || '112, 220, 85';
        const grad = ctx.createRadialGradient(w * 0.45, h * 0.4, 4, w * 0.5, h * 0.5, Math.max(w, h) * 0.85);
        grad.addColorStop(0, `rgba(${moodRgb}, 0.32)`);
        grad.addColorStop(0.55, `rgba(${moodRgb}, 0.16)`);
        grad.addColorStop(1, '#0c1810');
        ctx.fillStyle = '#0c1810';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);

        ctx.drawImage(aurora, sx, sy, sw, sh, 0, 0, w, h);

        // Smoked dark glass tint over bright aurora moments
        ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
        ctx.fillRect(0, 0, w, h);
      }
    };

    rafId = requestAnimationFrame(syncFromAurora);

    return () => {
      cancelAnimationFrame(rafId);
      for (const inst of glassInstances) inst.destroy();
    };
  }, [loading, showPauseBars]);

  return (
    <div
      ref={stageRef}
      className={`stream-stage ${isPlaying ? 'stream-stage--playing' : ''}`}
      data-lg-backdrop=".stream-stage__lg-backdrop"
      style={{
        '--wave-mood-rgb': monetTheme ? monetTheme.glowRgb : undefined,
      } as React.CSSProperties}
    >
      <div className="stream-stage__lg-backdrop" aria-hidden="true" />
      {/* Dynamic Typography:
          1. If in artist wave mode: "В стиле [артист]"
          2. If custom wave mood: "Ваша [настроение] Сила Звука"
          3. Default: "Мой персональный поток"
      */}
      {waveType === 'artist' && waveArtist ? (
        <div className="stream-stage__title-box">
          <h1 className="stream-stage__line">В стиле</h1>
          <h1
            className="stream-stage__line stream-stage__line--accent"
            style={{
              color: monetTheme ? monetTheme.accentColor : '#70dc55',
              textShadow: monetTheme
                ? `0 0 32px rgba(${monetTheme.glowRgb}, 0.65), 0 0 12px rgba(${monetTheme.glowRgb}, 0.35)`
                : `0 0 24px rgba(112, 220, 85, 0.4)`,
              transition: 'color 0.4s ease-out, text-shadow 0.4s ease-out',
            }}
          >
            {waveArtist.name}
          </h1>

          {/* Live track preview badge if streaming */}
          {isCurrentlyInWave && (
            <div
              className="stream-stage__track-info"
              style={{
                borderColor: monetTheme ? `rgba(${monetTheme.glowRgb}, 0.35)` : undefined,
                boxShadow: monetTheme ? `0 4px 20px rgba(${monetTheme.glowRgb}, 0.15)` : undefined,
                transition: 'border-color 0.4s ease-out, box-shadow 0.4s ease-out',
              }}
            >
              <StreamStageBars
                isPlaying={isPlaying}
                color={monetTheme ? monetTheme.accentColor : '#70dc55'}
              />
              <span style={{ fontWeight: 600, color: '#FFFFFF' }}>{currentTrack?.title}</span>
              <span style={{ color: 'rgba(255,255,255,0.6)' }}>•</span>
              <span
                style={{
                  color: monetTheme ? monetTheme.accentColor : '#70dc55',
                  transition: 'color 0.4s ease-out',
                }}
              >
                {currentTrack?.artist}
              </span>
            </div>
          )}
        </div>
      ) : waveType === 'track' && waveTrack ? (
        <div className="stream-stage__title-box">
          <h1 className="stream-stage__line">В стиле трека</h1>
          <h1
            className="stream-stage__line stream-stage__line--accent"
            style={{
              color: monetTheme ? monetTheme.accentColor : '#70dc55',
              textShadow: monetTheme
                ? `0 0 32px rgba(${monetTheme.glowRgb}, 0.65), 0 0 12px rgba(${monetTheme.glowRgb}, 0.35)`
                : `0 0 24px rgba(112, 220, 85, 0.4)`,
              transition: 'color 0.4s ease-out, text-shadow 0.4s ease-out',
            }}
          >
            {waveTrack.title}
          </h1>
          {waveTrack.artist && (
            <div style={{ fontSize: '15px', color: 'rgba(255,255,255,0.7)', marginTop: '2px', fontWeight: 500 }}>
              {waveTrack.artist}
            </div>
          )}

          {/* Live track preview badge if streaming */}
          {isCurrentlyInWave && (
            <div
              className="stream-stage__track-info"
              style={{
                borderColor: monetTheme ? `rgba(${monetTheme.glowRgb}, 0.35)` : undefined,
                boxShadow: monetTheme ? `0 4px 20px rgba(${monetTheme.glowRgb}, 0.15)` : undefined,
                transition: 'border-color 0.4s ease-out, box-shadow 0.4s ease-out',
              }}
            >
              <StreamStageBars
                isPlaying={isPlaying}
                color={monetTheme ? monetTheme.accentColor : '#70dc55'}
              />
              <span style={{ fontWeight: 600, color: '#FFFFFF' }}>{currentTrack?.title}</span>
              <span style={{ color: 'rgba(255,255,255,0.6)' }}>•</span>
              <span
                style={{
                  color: monetTheme ? monetTheme.accentColor : '#70dc55',
                  transition: 'color 0.4s ease-out',
                }}
              >
                {currentTrack?.artist}
              </span>
            </div>
          )}
        </div>
      ) : isFavoriteFlow ? (
        <div className="stream-stage__title-box">
          <h1 className="stream-stage__line">Поток</h1>
          <h1
            className="stream-stage__line stream-stage__line--accent"
            style={{
              color: monetTheme ? monetTheme.accentColor : '#ef4444',
              textShadow: monetTheme
                ? `0 0 32px rgba(${monetTheme.glowRgb}, 0.65), 0 0 12px rgba(${monetTheme.glowRgb}, 0.35)`
                : '0 0 24px rgba(239, 68, 68, 0.4)',
              transition: 'color 0.4s ease-out, text-shadow 0.4s ease-out',
            }}
          >
            по любимому
          </h1>

          {/* Live track preview badge if streaming */}
          {isCurrentlyInWave && (
            <div
              className="stream-stage__track-info"
              style={{
                borderColor: monetTheme ? `rgba(${monetTheme.glowRgb}, 0.35)` : undefined,
                boxShadow: monetTheme ? `0 4px 20px rgba(${monetTheme.glowRgb}, 0.15)` : undefined,
                transition: 'border-color 0.4s ease-out, box-shadow 0.4s ease-out',
              }}
            >
              <StreamStageBars
                isPlaying={isPlaying}
                color={monetTheme ? monetTheme.accentColor : '#ef4444'}
              />
              <span style={{ fontWeight: 600, color: '#FFFFFF' }}>{currentTrack?.title}</span>
              <span style={{ color: 'rgba(255,255,255,0.6)' }}>•</span>
              <span
                style={{
                  color: monetTheme ? monetTheme.accentColor : '#ef4444',
                  transition: 'color 0.4s ease-out',
                }}
              >
                {currentTrack?.artist}
              </span>
            </div>
          )}
        </div>
      ) : waveMood && waveMood.dominantEmotions.length > 0 ? (
        <div
          className="stream-stage__title-box"
          onClick={() => setShowTuner(true)}
          style={{ cursor: 'pointer' }}
          title="Настроить волну"
        >
          <h1 className="stream-stage__line">Ваша</h1>
          {waveMood.dominantEmotions.map((emo) => (
            <h1
              key={emo.id}
              className="stream-stage__line stream-stage__line--emotion"
              style={{
                color: `rgb(${waveMood.activeRgb})`,
                textShadow: `0 0 28px rgba(${waveMood.activeRgb}, 0.55)`,
              }}
            >
              {emo.label}
            </h1>
          ))}
          <h1 className="stream-stage__line">Сила Звука</h1>

          {/* Live track preview badge if streaming */}
          {isCurrentlyInWave && (
            <div className="stream-stage__track-info">
              <StreamStageBars
                isPlaying={isPlaying}
                color="rgb(var(--wave-mood-rgb, 112, 220, 85))"
              />
              <span style={{ fontWeight: 600, color: '#FFFFFF' }}>{currentTrack?.title}</span>
              <span style={{ color: 'rgba(255,255,255,0.6)' }}>•</span>
              <span style={{ color: `rgb(var(--wave-mood-rgb, 112, 220, 85))` }}>{currentTrack?.artist}</span>
            </div>
          )}
        </div>
      ) : (
        <div className="stream-stage__title-box">
          <h1 className="stream-stage__line">Мой</h1>
          <h1 className="stream-stage__line stream-stage__line--accent">персональный</h1>
          <h1 className="stream-stage__line">поток</h1>

          {/* Live track preview badge if streaming */}
          {isCurrentlyInWave && (
            <div className="stream-stage__track-info">
              <StreamStageBars
                isPlaying={isPlaying}
                color="#70dc55"
              />
              <span style={{ fontWeight: 600, color: '#FFFFFF' }}>{currentTrack?.title}</span>
              <span style={{ color: 'rgba(255,255,255,0.6)' }}>•</span>
              <span style={{ color: '#70dc55' }}>{currentTrack?.artist}</span>
            </div>
          )}
        </div>
      )}

      {/* Bottom Controls Bar */}
      <div className="stream-stage__footer">
        <div className="stream-stage__left-btns">
          {waveType === 'artist' || waveType === 'track' || isFavoriteFlow ? (
            <lg-button
              key="reset-flow"
              className="stream-stage__lg-pill"
              onClick={handleResetWave}
              title="Вернуться к персональному потоку"
              refraction="48"
              bezel="0.9"
              curvature="3.5"
              chroma="0.18"
              blur="0"
              specular="0.2"
            >
              Мой поток
            </lg-button>
          ) : waveMood ? (
            <>
              {/* Pill button: "Сбросить" */}
              <lg-button
                key="reset-mood"
                className="stream-stage__lg-pill"
                onClick={handleResetWave}
                refraction="48"
                bezel="0.9"
                curvature="3.5"
                chroma="0.18"
                blur="0"
                specular="0.2"
              >
                Сбросить
              </lg-button>

              {/* Pin button */}
              <lg-button
                key="pin-wave"
                className={`stream-stage__lg-circle ${isPinned ? 'stream-stage__lg-circle--active' : ''}`}
                onClick={() => setIsPinned(!isPinned)}
                title={isPinned ? 'Открепить волну' : 'Закрепить волну'}
                refraction="48"
                bezel="0.9"
                curvature="3.5"
                chroma="0.18"
                blur="0"
                specular="0.2"
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill={isPinned ? 'currentColor' : 'none'}
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <line x1="12" y1="17" x2="12" y2="22"></line>
                  <path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"></path>
                </svg>
              </lg-button>
            </>
          ) : (
            /* Pill button: "Настроить" */
            <lg-button
              key="tune-flow"
              className={`stream-stage__lg-pill ${showTuner ? 'stream-stage__lg-pill--active' : ''}`}
              onClick={() => setShowTuner(!showTuner)}
              refraction="48"
              bezel="0.9"
              curvature="3.5"
              chroma="0.18"
              blur="0"
              specular="0.2"
            >
              Настроить
            </lg-button>
          )}

          {/* Circle button: "•••" */}
          <div style={{ position: 'relative' }} ref={menuRef}>
            <lg-button
              key={`more-${waveType}-${waveMood?.activeRgb ?? ''}-${monetTheme?.glowRgb ?? ''}`}
              className="stream-stage__lg-circle"
              onClick={() => setShowMenu(!showMenu)}
              title="Дополнительно"
              refraction="48"
              bezel="0.9"
              curvature="3.5"
              chroma="0.18"
              blur="0"
              specular="0.2"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="5" cy="12" r="2" />
                <circle cx="12" cy="12" r="2" />
                <circle cx="19" cy="12" r="2" />
              </svg>
            </lg-button>

            {/* Dropdown Menu */}
            {showMenu && (
              <lg-panel
                key={`${isCurrentlyInWave}-${waveType}-${waveMood?.activeRgb ?? ''}-${monetTheme?.glowRgb ?? ''}`}
                className="stream-stage__lg-menu"
                radius="18"
                refraction="24"
                bezel="0.35"
                curvature="4"
                chroma="0.1"
                blur="2"
                specular="0.4"
              >
                <button
                  className="btn btn--ghost"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    justifyContent: 'flex-start',
                    fontSize: '13px',
                    padding: '8px 12px',
                    width: '100%',
                    color: 'var(--text-primary)',
                  }}
                  onClick={() => {
                    setShowMenu(false);
                    setShowTuner(true);
                  }}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, opacity: 0.85 }}>
                    <line x1="4" y1="21" x2="4" y2="14" />
                    <line x1="4" y1="10" x2="4" y2="3" />
                    <line x1="12" y1="21" x2="12" y2="12" />
                    <line x1="12" y1="8" x2="12" y2="3" />
                    <line x1="20" y1="21" x2="20" y2="16" />
                    <line x1="20" y1="12" x2="20" y2="3" />
                    <line x1="1" y1="14" x2="7" y2="14" />
                    <line x1="9" y1="8" x2="15" y2="8" />
                    <line x1="17" y1="16" x2="23" y2="16" />
                  </svg>
                  <span>Настроить волну</span>
                </button>
                {isCurrentlyInWave && (
                  <button
                    className="btn btn--ghost"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      justifyContent: 'flex-start',
                      fontSize: '13px',
                      padding: '8px 12px',
                      width: '100%',
                      color: 'var(--text-primary)',
                    }}
                    onClick={() => {
                      setShowMenu(false);
                      nextTrack(true);
                    }}
                  >
                    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" style={{ flexShrink: 0, opacity: 0.85 }}>
                      <path d="M4 3L10 8L4 13" fill="currentColor" />
                      <path d="M12 3V13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                    </svg>
                    <span>Следующий трек</span>
                  </button>
                )}
                <button
                  className="btn btn--ghost"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    justifyContent: 'flex-start',
                    fontSize: '13px',
                    padding: '8px 12px',
                    width: '100%',
                    color: 'var(--text-primary)',
                  }}
                  disabled={loading}
                  onClick={() => {
                    setShowMenu(false);
                    handleStartWave(undefined, true);
                  }}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, opacity: 0.85 }}>
                    <polyline points="23 4 23 10 17 10" />
                    <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
                  </svg>
                  <span>Перезапустить поток</span>
                </button>
                {(waveType === 'artist' || waveType === 'track') && (
                  <button
                    className="btn btn--ghost"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      justifyContent: 'flex-start',
                      fontSize: '13px',
                      padding: '8px 12px',
                      width: '100%',
                      color: 'var(--text-primary)',
                    }}
                    onClick={() => {
                      setShowMenu(false);
                      handleResetWave();
                    }}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, opacity: 0.85 }}>
                      <path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3z" />
                      <path d="M20 3v4" />
                      <path d="M22 5h-4" />
                      <path d="M4 17v2" />
                      <path d="M5 18H3" />
                    </svg>
                    <span>Обычный персональный поток</span>
                  </button>
                )}
              </lg-panel>
            )}
          </div>
        </div>
      </div>

      {/* Glass Play/Pause Button */}
      <button
        type="button"
        className="stream-stage__play-btn"
        disabled={loading}
        onClick={() => handleStartWave()}
        title={isPlaying && isCurrentlyInWave ? 'Пауза' : 'Слушать персональный поток'}
      >
        {loading ? (
          <div
            style={{
              width: '42px',
              height: '42px',
              border: '3px solid rgba(255, 255, 255, 0.2)',
              borderTopColor: '#FFFFFF',
              borderRadius: '50%',
              animation: 'spin 0.8s linear infinite',
            }}
          />
        ) : showPauseBars ? (
          <span className="stream-stage__glass-pause" aria-hidden="true">
            <span ref={pauseBar1Ref} className="stream-stage__glass-pause-bar">
              <canvas ref={pauseCanvas1Ref} className="stream-stage__lg-copy" />
            </span>
            <span ref={pauseBar2Ref} className="stream-stage__glass-pause-bar">
              <canvas ref={pauseCanvas2Ref} className="stream-stage__lg-copy" />
            </span>
          </span>
        ) : (
          <span className="stream-stage__glass-play" aria-hidden="true">
            <span ref={playFillRef} className="stream-stage__glass-play-fill">
              <canvas ref={playCanvasRef} className="stream-stage__lg-copy" />
            </span>
            <svg
              width="260"
              height="260"
              viewBox="0 0 260 260"
              fill="none"
              style={{ position: 'relative', display: 'block', pointerEvents: 'none' }}
            >
              <defs>
                <linearGradient id="stream-stage-glass-stroke" x1="12%" y1="10%" x2="88%" y2="88%">
                  <stop offset="0%" stopColor="rgba(255, 255, 255, 0.42)" />
                  <stop offset="45%" stopColor="rgba(255, 255, 255, 0.08)" />
                  <stop offset="100%" stopColor="rgba(255, 255, 255, 0.24)" />
                </linearGradient>
              </defs>
              <path
                d="M 65.17 33.01 L 201.83 111.99 Q 233 130 201.83 148.01 L 65.17 226.99 Q 34 245 34 209 L 34 51 Q 34 15 65.17 33.01 Z"
                stroke="url(#stream-stage-glass-stroke)"
                strokeWidth="1"
              />
            </svg>
          </span>
        )}
      </button>

      {/* Official Zvuk Wave Tuner Modal */}
      <WaveTunerModal
        isOpen={showTuner}
        onClose={() => setShowTuner(false)}
        onApply={handleApplyWaveTuner}
        initialState={
          waveMood
            ? {
                pad: waveMood.pad,
                discovery: waveMood.discovery,
                popularity: waveMood.popularity,
                language: waveMood.language,
              }
            : null
        }
      />
    </div>
  );
}
