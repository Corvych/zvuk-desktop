import { useEffect, useState, useRef, useCallback } from 'react';
import { emit, listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { formatTime } from '../../lib/formatters';
import { LikeButton } from '../../components/LikeButton';
import { DislikeButton } from '../../components/DislikeButton';
import { formatShortcutLabel, useMiniPlayerSettingsStore } from './miniPlayerSettingsStore';
import { extractMonetFromImage, parseHexToRgb } from '../../lib/monetPalette';
import { FireplaceGlowCanvas } from './FireplaceGlowCanvas';
import { MiniPlayerKaraokeLyrics } from './MiniPlayerKaraokeLyrics';
import { OneUiWaveProgress } from './OneUiWaveProgress';
import { M3SquiggleProgress } from './M3SquiggleProgress';
import type {
  MiniPlayerAudioPayload,
  MiniPlayerCommandPayload,
  MiniPlayerLyricsPayload,
  MiniPlayerStatePayload,
} from './types';

const INITIAL_STATE: MiniPlayerStatePayload = {
  track: null,
  isPlaying: false,
  isStreamLoading: false,
  progress: 0,
  duration: 0,
  volume: 0.7,
  isMuted: false,
  isLiked: false,
  isDisliked: false,
  shuffle: false,
};

export function MiniPlayerApp() {
  const [state, setState] = useState<MiniPlayerStatePayload>(INITIAL_STATE);
  const [liveProgress, setLiveProgress] = useState(0);
  const liveProgressRef = useRef(0);
  liveProgressRef.current = liveProgress;
  const [isSeeking, setIsSeeking] = useState(false);
  const [seekPreview, setSeekPreview] = useState(0);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [m3Accent, setM3Accent] = useState<string>('#efe6ad');
  const [m3ScrimRgb, setM3ScrimRgb] = useState<string>('28, 25, 17');
  const [selectedDrawerIndex, setSelectedDrawerIndex] = useState(0);
  const [justShared, setJustShared] = useState(false);
  const [isAdjustingVolume, setIsAdjustingVolume] = useState(false);
  const [lyricsPayload, setLyricsPayload] = useState<MiniPlayerLyricsPayload | null>(null);
  const [isWindowFocused, setIsWindowFocused] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.hasFocus() : true
  );
  const [isHovered, setIsHovered] = useState(false);
  const [isIdleLyrics, setIsIdleLyrics] = useState(false);
  const [isCardHidden, setIsCardHidden] = useState(true);
  const [revealEdge, setRevealEdge] = useState<'left' | 'right' | 'top' | 'bottom'>('bottom');
  const shortcut = useMiniPlayerSettingsStore((s) => s.shortcut);
  const storeStyle = useMiniPlayerSettingsStore((s) => s.style);
  const storeIdleLyrics = useMiniPlayerSettingsStore((s) => s.idleLyricsEnabled);
  const activeStyle = state.style ?? storeStyle;
  const idleLyricsEnabled = state.idleLyricsEnabled ?? storeIdleLyrics;
  const audioRef = useRef<MiniPlayerAudioPayload>({ bass: 0, mid: 0, treble: 0, energy: 0 });
  const progressBarRef = useRef<HTMLDivElement>(null);
  const volumeBarRef = useRef<HTMLDivElement>(null);
  const volumeRef = useRef({ volume: INITIAL_STATE.volume, isMuted: INITIAL_STATE.isMuted });
  volumeRef.current = { volume: state.volume, isMuted: state.isMuted };
  const syncAnchorRef = useRef<{ progress: number; timestamp: number }>({
    progress: 0,
    timestamp: performance.now(),
  });

  // Ensure transparent root so rounded overlay corners have no rectangular backdrop
  useEffect(() => {
    let cancelled = false;
    const coverUrl = state.track?.coverUrl;
    const palette = state.track?.palette;
    if (!coverUrl && !palette) {
      setM3Accent('#efe6ad');
      setM3ScrimRgb('28, 25, 17');
      return;
    }

    void extractMonetFromImage(coverUrl, palette).then((theme) => {
      if (cancelled) return;
      const glowParts = theme.glowRgb.split(',').map((s) => Number(s.trim()));
      if (glowParts.length === 3 && glowParts.every((n) => Number.isFinite(n))) {
        const sr = Math.max(12, Math.min(54, Math.round(glowParts[0] * 0.24)));
        const sg = Math.max(12, Math.min(54, Math.round(glowParts[1] * 0.24)));
        const sb = Math.max(12, Math.min(54, Math.round(glowParts[2] * 0.24)));
        setM3ScrimRgb(`${sr}, ${sg}, ${sb}`);
      }
      const rgb = parseHexToRgb(theme.accentHex);
      if (!rgb) {
        setM3Accent(theme.accentHex || '#efe6ad');
        return;
      }
      const [r, g, b] = rgb;
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const lift = lum < 0.72 ? Math.min(0.65, (0.76 - lum) * 1.15) : 0;
      const pr = Math.round(r + (255 - r) * lift);
      const pg = Math.round(g + (255 - g) * lift);
      const pb = Math.round(b + (255 - b) * lift);
      setM3Accent(`rgb(${pr}, ${pg}, ${pb})`);
    });

    return () => {
      cancelled = true;
    };
  }, [state.track?.coverUrl, state.track?.palette]);
  useEffect(() => {
    document.documentElement.classList.add('mini-player-root');
    document.body.classList.add('mini-player-root');
    return () => {
      document.documentElement.classList.remove('mini-player-root');
      document.body.classList.remove('mini-player-root');
    };
  }, []);

  const sendCommand = useCallback((cmd: MiniPlayerCommandPayload) => {
    void emit('mini-player:command', cmd);
  }, []);

  const hideMiniWindow = useCallback(() => {
    setIsDrawerOpen(false);
    setIsCardHidden(true);
    void emit('mini-player:visible', false);
    void invoke('toggle_mini_player');
  }, []);

  const triggerShareTrack = useCallback(() => {
    if (!state.track) return;
    void navigator.clipboard?.writeText(`https://zvuk.com/track/${state.track.id}`);
    sendCommand({ type: 'shareTrack' });
    setJustShared(true);
    window.setTimeout(() => setJustShared(false), 1400);
  }, [state.track, sendCommand]);

  const triggerDrawerAction = useCallback(
    (index: number) => {
      if (index === 0) {
        triggerShareTrack();
      } else if (index === 1) {
        sendCommand({ type: 'startPersonalWave' });
        setIsDrawerOpen(false);
      } else if (index === 2) {
        sendCommand({ type: 'playFavourites' });
        setIsDrawerOpen(false);
      }
    },
    [triggerShareTrack, sendCommand]
  );

  // Subscribe to state from main window
  useEffect(() => {
    const unlisten = listen<MiniPlayerStatePayload>('mini-player:state', (event) => {
      if (event.payload) {
        const now = performance.now();
        const predicted =
          syncAnchorRef.current.progress +
          Math.max(0, (now - syncAnchorRef.current.timestamp) / 1000);
        const drift = Math.abs(event.payload.progress - predicted);

        // Avoid micro-stutters from IPC jitter during continuous playback
        if (!event.payload.isPlaying || drift > 0.18 || event.payload.track?.id !== state.track?.id) {
          syncAnchorRef.current = {
            progress: event.payload.progress,
            timestamp: now,
          };
          setLiveProgress(event.payload.progress);
        }
        setState(event.payload);
      }
    });

    const unlistenOpened = listen<string>('mini-player:opened', (event) => {
      setIsDrawerOpen(false);
      setIsIdleLyrics(false);
      setIsWindowFocused(true);
      const edge = event.payload;
      if (edge === 'left' || edge === 'right' || edge === 'top' || edge === 'bottom') {
        setRevealEdge(edge);
      }
      // Wait 1 frame so the initial off-edge state is committed before transitioning in
      setIsCardHidden(true);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setIsCardHidden(false);
        });
      });
      void emit('mini-player:visible', true);
    });
    const unlistenHidden = listen('mini-player:hidden', () => {
      setIsDrawerOpen(false);
      setIsIdleLyrics(false);
      setIsCardHidden(true);
      void emit('mini-player:visible', false);
    });
    const unlistenAudio = listen<MiniPlayerAudioPayload>('mini-player:audio', (event) => {
      if (event.payload) {
        audioRef.current = event.payload;
      }
    });
    const unlistenLyrics = listen<MiniPlayerLyricsPayload | null>('mini-player:lyrics', (event) => {
      setLyricsPayload(event.payload ?? null);
    });

    const onWindowFocus = () => {
      setIsWindowFocused(true);
      requestSync();
    };
    const onWindowBlur = () => {
      setIsWindowFocused(false);
    };

    const requestSync = () => {
      void emit('mini-player:request-state');
      void emit('mini-player:visible', true);
    };

    requestSync();
    window.addEventListener('focus', onWindowFocus);
    window.addEventListener('blur', onWindowBlur);
    document.addEventListener('visibilitychange', requestSync);

    return () => {
      window.removeEventListener('focus', onWindowFocus);
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('visibilitychange', requestSync);
      void emit('mini-player:visible', false);
      void unlisten.then((fn) => fn());
      void unlistenOpened.then((fn) => fn());
      void unlistenHidden.then((fn) => fn());
      void unlistenAudio.then((fn) => fn());
      void unlistenLyrics.then((fn) => fn());
    };
  }, []);

  // Smooth local progress ticker while playing (keeps UI alive even if main window throttles)
  useEffect(() => {
    if (!state.isPlaying || state.isStreamLoading || !state.track || isSeeking) {
      return;
    }

    const tick = () => {
      const elapsed = (performance.now() - syncAnchorRef.current.timestamp) / 1000;
      const next = syncAnchorRef.current.progress + Math.max(0, elapsed);
      setLiveProgress(state.duration > 0 ? Math.min(state.duration, next) : next);
    };

    tick();

    if (isIdleLyrics) {
      let rafId = 0;
      const loop = () => {
        tick();
        rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);
      return () => cancelAnimationFrame(rafId);
    }

    const timer = window.setInterval(tick, 100);
    return () => window.clearInterval(timer);
  }, [state.isPlaying, state.isStreamLoading, state.track, state.duration, isSeeking, isIdleLyrics]);

  // Local keyboard shortcuts inside the overlay (active only while mini-player window has focus)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.activeElement instanceof HTMLElement && document.activeElement.tagName === 'BUTTON') {
        document.activeElement.blur();
      }

      if (e.code === 'Tab') {
        e.preventDefault();
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }

      if (e.code === 'Escape') {
        e.preventDefault();
        if (isDrawerOpen) {
          setIsDrawerOpen(false);
        } else {
          hideMiniWindow();
        }
        return;
      }

      if (e.code === 'KeyO') {
        e.preventDefault();
        setIsDrawerOpen((prev) => {
          const next = !prev;
          if (next) {
            setSelectedDrawerIndex(state.track ? 0 : 1);
          }
          return next;
        });
        return;
      }

      if (isDrawerOpen) {
        const minIndex = state.track ? 0 : 1;
        const maxIndex = 2;
        if (e.code === 'ArrowRight' && !e.shiftKey) {
          e.preventDefault();
          setSelectedDrawerIndex((prev) => (prev >= maxIndex ? minIndex : prev + 1));
          return;
        }
        if (e.code === 'ArrowLeft' && !e.shiftKey) {
          e.preventDefault();
          setSelectedDrawerIndex((prev) => (prev <= minIndex ? maxIndex : prev - 1));
          return;
        }
        if (e.code === 'Enter' || e.code === 'NumpadEnter') {
          e.preventDefault();
          triggerDrawerAction(selectedDrawerIndex);
          return;
        }
      }

      if (e.code === 'Space') {
        if (!state.track) return;
        e.preventDefault();
        sendCommand({ type: 'togglePlay' });
      } else if (e.code === 'ArrowRight' && e.shiftKey) {
        e.preventDefault();
        sendCommand({ type: 'next' });
      } else if (e.code === 'ArrowLeft' && e.shiftKey) {
        e.preventDefault();
        sendCommand({ type: 'prev' });
      } else if (e.code === 'ArrowRight' && !e.shiftKey) {
        if (!state.track || !state.duration) return;
        e.preventDefault();
        const nextTime = Math.min(state.duration, liveProgressRef.current + 5);
        syncAnchorRef.current = { progress: nextTime, timestamp: performance.now() };
        liveProgressRef.current = nextTime;
        setLiveProgress(nextTime);
        sendCommand({ type: 'seek', value: nextTime });
      } else if (e.code === 'ArrowLeft' && !e.shiftKey) {
        if (!state.track || !state.duration) return;
        e.preventDefault();
        const nextTime = Math.max(0, liveProgressRef.current - 5);
        syncAnchorRef.current = { progress: nextTime, timestamp: performance.now() };
        liveProgressRef.current = nextTime;
        setLiveProgress(nextTime);
        sendCommand({ type: 'seek', value: nextTime });
      } else if (e.code === 'KeyL') {
        if (!state.track) return;
        e.preventDefault();
        sendCommand({ type: 'toggleLike' });
      } else if (e.code === 'KeyD') {
        if (!state.track) return;
        e.preventDefault();
        sendCommand({ type: 'toggleDislike' });
      } else if (e.code === 'ArrowUp') {
        e.preventDefault();
        const nextVol = Math.min(1, Math.round((volumeRef.current.volume + 0.05) * 100) / 100);
        volumeRef.current = { volume: nextVol, isMuted: false };
        setState((prev) => ({ ...prev, volume: nextVol, isMuted: false }));
        sendCommand({ type: 'setVolume', value: nextVol });
      } else if (e.code === 'ArrowDown') {
        e.preventDefault();
        const nextVol = Math.max(0, Math.round((volumeRef.current.volume - 0.05) * 100) / 100);
        volumeRef.current = { volume: nextVol, isMuted: false };
        setState((prev) => ({ ...prev, volume: nextVol, isMuted: false }));
        sendCommand({ type: 'setVolume', value: nextVol });
      } else if (e.code === 'KeyM') {
        e.preventDefault();
        const nextMuted = !volumeRef.current.isMuted;
        volumeRef.current = { ...volumeRef.current, isMuted: nextMuted };
        setState((prev) => ({ ...prev, isMuted: nextMuted }));
        sendCommand({ type: 'toggleMute' });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    hideMiniWindow,
    sendCommand,
    isDrawerOpen,
    selectedDrawerIndex,
    triggerDrawerAction,
    state.track,
    state.duration,
  ]);

  const handleDragStart = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, input, [data-no-drag="true"]')) return;
    void getCurrentWindow().startDragging();
  };

  const calcSeekTime = (clientX: number) => {
    const bar = progressBarRef.current;
    if (!bar || !state.duration) return 0;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * state.duration;
  };

  const handleProgressMouseDown = (e: React.MouseEvent) => {
    if (!state.track || !state.duration) return;
    e.stopPropagation();
    setIsSeeking(true);
    const t = calcSeekTime(e.clientX);
    setSeekPreview(t);

    const onMove = (ev: MouseEvent) => {
      setSeekPreview(calcSeekTime(ev.clientX));
    };
    const onUp = (ev: MouseEvent) => {
      const finalTime = calcSeekTime(ev.clientX);
      setIsSeeking(false);
      sendCommand({ type: 'seek', value: finalTime });
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const calcVolume = (clientX: number) => {
    const bar = volumeBarRef.current;
    if (!bar) return state.volume;
    const rect = bar.getBoundingClientRect();
    if (rect.width <= 0) return state.volume;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const handleVolumeMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    setIsAdjustingVolume(true);

    const apply = (clientX: number) => {
      const nextVol = Math.round(calcVolume(clientX) * 100) / 100;
      volumeRef.current = { volume: nextVol, isMuted: false };
      setState((prev) => ({ ...prev, volume: nextVol, isMuted: false }));
      sendCommand({ type: 'setVolume', value: nextVol });
    };

    apply(e.clientX);

    const onMove = (ev: MouseEvent) => apply(ev.clientX);
    const onUp = (ev: MouseEvent) => {
      apply(ev.clientX);
      setIsAdjustingVolume(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleVolumeWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const delta = e.deltaY < 0 ? 0.05 : -0.05;
    const nextVol = Math.max(0, Math.min(1, Math.round((volumeRef.current.volume + delta) * 100) / 100));
    volumeRef.current = { volume: nextVol, isMuted: false };
    setState((prev) => ({ ...prev, volume: nextVol, isMuted: false }));
    sendCommand({ type: 'setVolume', value: nextVol });
  };

  const effectiveVolume = state.isMuted ? 0 : state.volume;
  const volumePct = Math.round(effectiveVolume * 100);

  const hasSyncedLyrics = Boolean(
    state.track &&
    lyricsPayload &&
    lyricsPayload.trackId === state.track.id &&
    lyricsPayload.lines.some((l) => !l.isInstrumental && l.text.length > 0)
  );

  // Switch to lyric-only view 4s after losing focus (when playing a track with synced lyrics)
  useEffect(() => {
    if (!idleLyricsEnabled || isWindowFocused || isHovered || !hasSyncedLyrics || !state.isPlaying) {
      setIsIdleLyrics(false);
      return;
    }

    const timer = window.setTimeout(() => {
      setIsDrawerOpen(false);
      setIsIdleLyrics(true);
    }, 4000);

    return () => window.clearTimeout(timer);
  }, [idleLyricsEnabled, isWindowFocused, isHovered, hasSyncedLyrics, state.isPlaying]);

  const currentProgress = isSeeking ? seekPreview : liveProgress;
  const progressPct =
    state.duration > 0 ? Math.min(100, Math.max(0, (currentProgress / state.duration) * 100)) : 0;

  const showLyricsView = idleLyricsEnabled && isIdleLyrics && hasSyncedLyrics && state.isPlaying;

  const renderDrawerToggleAndPanel = (extraChevronClass = '', showChevron = true) => (
    <>
      {showChevron && (
        <button
          type="button"
          className={`mini-overlay-chevron-btn ${extraChevronClass} ${isDrawerOpen ? 'is-open' : ''}`}
          data-no-drag="true"
          onClick={() =>
            setIsDrawerOpen((v) => {
              const next = !v;
              if (next) setSelectedDrawerIndex(state.track ? 0 : 1);
              return next;
            })
          }
          title={isDrawerOpen ? 'Свернуть панель (O / Esc)' : 'Быстрые действия (O)'}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="9 6 15 12 9 18" />
          </svg>
        </button>
      )}

      <div
        className={`mini-overlay-drawer ${isDrawerOpen ? 'is-open' : ''}`}
        data-no-drag="true"
      >
        <button
          type="button"
          className={`mini-overlay-drawer__btn ${isDrawerOpen && selectedDrawerIndex === 0 ? 'is-selected' : ''}`}
          disabled={!state.track}
          onMouseEnter={() => setSelectedDrawerIndex(0)}
          onClick={() => triggerDrawerAction(0)}
        >
          <span className="mini-overlay-drawer__icon">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="18" cy="5" r="3" />
              <circle cx="6" cy="12" r="3" />
              <circle cx="18" cy="19" r="3" />
              <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
              <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
            </svg>
          </span>
          <span>{justShared ? 'Скопировано' : 'Поделиться'}</span>
        </button>

        <button
          type="button"
          className={`mini-overlay-drawer__btn ${isDrawerOpen && selectedDrawerIndex === 1 ? 'is-selected' : ''}`}
          onMouseEnter={() => setSelectedDrawerIndex(1)}
          onClick={() => triggerDrawerAction(1)}
        >
          <span className="mini-overlay-drawer__icon">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />
              <path d="M8.5 8.5a5 5 0 0 0 0 7" />
              <path d="M15.5 8.5a5 5 0 0 1 0 7" />
              <path d="M5.5 5.5a9.2 9.2 0 0 0 0 13" />
              <path d="M18.5 5.5a9.2 9.2 0 0 1 0 13" />
            </svg>
          </span>
          <span>Мой поток</span>
        </button>

        <button
          type="button"
          className={`mini-overlay-drawer__btn ${isDrawerOpen && selectedDrawerIndex === 2 ? 'is-selected' : ''}`}
          onMouseEnter={() => setSelectedDrawerIndex(2)}
          onClick={() => triggerDrawerAction(2)}
        >
          <span className="mini-overlay-drawer__icon">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
            </svg>
          </span>
          <span>Любимое</span>
        </button>
      </div>
    </>
  );

  if (activeStyle === 'm3expressive') {
    return (
      <div
        className="mini-overlay-shell mini-overlay-shell--originos"
        onMouseDown={handleDragStart}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
      >
        <div
          className={`mini-m3-card is-edge-${revealEdge} ${isCardHidden ? 'is-card-hidden' : ''} ${showLyricsView ? 'is-lyrics-idle' : ''}`}
          style={
            {
              '--m3-accent': m3Accent,
              '--m3-scrim-rgb': m3ScrimRgb,
            } as React.CSSProperties
          }
          onWheel={handleVolumeWheel}
        >
          {/* Full-bleed cover art background */}
          {state.track?.coverUrl && (
            <img
              src={state.track.coverUrl}
              alt=""
              className="mini-m3-bg"
              draggable={false}
            />
          )}
          <div className="mini-m3-scrim" aria-hidden="true" />

          {/* Hover-only window actions (top-center) */}
          <div className="mini-oneui-window-actions" data-no-drag="true">
            <button
              type="button"
              className="mini-overlay-icon-btn"
              onClick={() => sendCommand({ type: 'showMain' })}
              title="Открыть основное окно"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="15 3 21 3 21 9" />
                <polyline points="9 21 3 21 3 15" />
                <line x1="21" y1="3" x2="14" y2="10" />
                <line x1="3" y1="21" x2="10" y2="14" />
              </svg>
            </button>
            <button
              type="button"
              className="mini-overlay-icon-btn"
              onClick={hideMiniWindow}
              title={`Скрыть (${formatShortcutLabel(shortcut)} или Esc)`}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>

          <div className={`mini-m3-content ${isDrawerOpen ? 'is-shifted' : ''} ${showLyricsView ? 'is-lyrics-hidden' : ''}`}>
            {/* Top row: Zvuk logo badge | "Опции" pill */}
            <div className="mini-m3-topbar" data-no-drag="true">
              <button
                type="button"
                className="mini-m3-brand"
                onClick={() => sendCommand({ type: 'showMain' })}
                title="Открыть Звук"
              >
                <span className="mini-m3-brand-icon" aria-label="Звук" />
              </button>

              <button
                type="button"
                className={`mini-m3-options-btn ${isDrawerOpen ? 'is-active' : ''}`}
                onClick={() =>
                  setIsDrawerOpen((v) => {
                    const next = !v;
                    if (next) setSelectedDrawerIndex(state.track ? 0 : 1);
                    return next;
                  })
                }
                title="Опции (O)"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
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
                <span>Опции</span>
              </button>
            </div>

            {/* Middle row: Title & Artist | M3 Expressive Play/Pause squircle */}
            <div className="mini-m3-middle">
              <div className="mini-m3-meta">
                <div className="mini-m3-title" title={state.track?.title || ''}>
                  {state.track ? state.track.title : 'Ничего не играет'}
                </div>
                <div className="mini-m3-artist" title={state.track?.artist || ''}>
                  {state.track
                    ? state.track.artist || 'Неизвестный исполнитель'
                    : `Нажмите ${formatShortcutLabel(shortcut)} чтобы скрыть`}
                </div>
              </div>

              <button
                type="button"
                className={`mini-m3-play-btn ${state.isPlaying ? 'is-playing' : ''}`}
                data-no-drag="true"
                onClick={() => sendCommand({ type: 'togglePlay' })}
                disabled={!state.track}
                title={state.isPlaying ? 'Пауза (Пробел)' : 'Воспроизвести (Пробел)'}
              >
                {state.isStreamLoading ? (
                  <span className="mini-m3-spinner" />
                ) : state.isPlaying ? (
                  <svg width="20" height="20" viewBox="0 0 16 16" fill="none">
                    <rect x="3.5" y="2.8" width="3" height="10.4" rx="1" fill="currentColor" />
                    <rect x="9.5" y="2.8" width="3" height="10.4" rx="1" fill="currentColor" />
                  </svg>
                ) : (
                  <svg width="20" height="20" viewBox="0 0 16 16" fill="none">
                    <path d="M4.5 2.6L13.2 8L4.5 13.4V2.6Z" fill="currentColor" />
                  </svg>
                )}
              </button>
            </div>

            {/* Bottom row: Prev | Squiggly Progress | Next | Shuffle | Like */}
            <div className="mini-m3-bottom" data-no-drag="true">
              <button
                type="button"
                className="mini-m3-ctrl-btn"
                onClick={() => sendCommand({ type: 'prev' })}
                disabled={!state.track}
                title="Предыдущий трек"
              >
                <svg width="20" height="20" viewBox="0 0 16 16" fill="none">
                  <path d="M12.5 3L6.2 8L12.5 13V3Z" fill="currentColor" />
                  <rect x="3.5" y="3" width="1.8" height="10" rx="0.6" fill="currentColor" />
                </svg>
              </button>

              <div
                ref={progressBarRef}
                className="mini-m3-playbar"
                onMouseDown={handleProgressMouseDown}
                title={`${formatTime(currentProgress)} / ${formatTime(state.duration)}`}
              >
                <M3SquiggleProgress
                  progressPct={progressPct}
                  isPlaying={state.isPlaying && !state.isStreamLoading}
                />
              </div>

              <button
                type="button"
                className="mini-m3-ctrl-btn"
                onClick={() => sendCommand({ type: 'next' })}
                disabled={!state.track}
                title="Следующий трек"
              >
                <svg width="20" height="20" viewBox="0 0 16 16" fill="none">
                  <path d="M3.5 3L9.8 8L3.5 13V3Z" fill="currentColor" />
                  <rect x="10.7" y="3" width="1.8" height="10" rx="0.6" fill="currentColor" />
                </svg>
              </button>

              <button
                type="button"
                className={`mini-m3-ctrl-btn mini-m3-shuffle-btn ${state.shuffle ? 'is-active' : ''}`}
                onClick={() => sendCommand({ type: 'toggleShuffle' })}
                title="Перемешать"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="16 3 21 3 21 8" />
                  <line x1="4" y1="20" x2="21" y2="3" />
                  <polyline points="21 16 21 21 16 21" />
                  <line x1="15" y1="15" x2="21" y2="21" />
                  <line x1="4" y1="4" x2="9" y2="9" />
                </svg>
                {state.shuffle && <span className="mini-oneui-shuffle-dot" />}
              </button>

              <button
                type="button"
                className={`mini-m3-ctrl-btn mini-m3-like-btn ${state.isLiked ? 'is-liked' : ''}`}
                onClick={() => sendCommand({ type: 'toggleLike' })}
                disabled={!state.track}
                title={state.isLiked ? 'Удалить из любимых' : 'Добавить в любимое'}
              >
                {state.isLiked ? (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                    <circle cx="12" cy="12" r="9.5" fill="currentColor" />
                    <polyline points="8.5 12.5 11 15 15.8 9.5" stroke="#221f14" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                ) : (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="9.5" />
                    <line x1="12" y1="8.5" x2="12" y2="15.5" />
                    <line x1="8.5" y1="12" x2="15.5" y2="12" />
                  </svg>
                )}
              </button>
            </div>
          </div>

          {/* Idle lyric line overlay */}
          <div className={`mini-originos-lyrics ${showLyricsView ? 'is-visible' : ''}`}>
            {showLyricsView && lyricsPayload && (
              <MiniPlayerKaraokeLyrics
                lines={lyricsPayload.lines}
                currentProgress={currentProgress}
                duration={state.duration}
                isVisible={showLyricsView}
                isOriginOS={true}
              />
            )}
          </div>

          {renderDrawerToggleAndPanel('', false)}
        </div>
      </div>
    );
  }

  if (activeStyle === 'oneui9') {
    return (
      <div
        className="mini-overlay-shell mini-overlay-shell--originos"
        onMouseDown={handleDragStart}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
      >
        <div
          className={`mini-oneui-card is-edge-${revealEdge} ${isCardHidden ? 'is-card-hidden' : ''} ${showLyricsView ? 'is-lyrics-idle' : ''}`}
          style={
            {
              '--m3-accent': m3Accent,
              '--m3-scrim-rgb': m3ScrimRgb,
            } as React.CSSProperties
          }
          onWheel={handleVolumeWheel}
        >
          {/* Full-bleed cover art background */}
          {state.track?.coverUrl && (
            <img
              src={state.track.coverUrl}
              alt=""
              className="mini-oneui-bg"
              draggable={false}
            />
          )}
          <div className="mini-oneui-scrim" aria-hidden="true" />

          {/* Subtle hover-only window actions (top-center so top-left & top-right stay clear) */}
          <div className="mini-oneui-window-actions" data-no-drag="true">
            <button
              type="button"
              className="mini-overlay-icon-btn"
              onClick={() => sendCommand({ type: 'showMain' })}
              title="Открыть основное окно"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="15 3 21 3 21 9" />
                <polyline points="9 21 3 21 3 15" />
                <line x1="21" y1="3" x2="14" y2="10" />
                <line x1="3" y1="21" x2="10" y2="14" />
              </svg>
            </button>
            <button
              type="button"
              className="mini-overlay-icon-btn"
              onClick={hideMiniWindow}
              title={`Скрыть (${formatShortcutLabel(shortcut)} или Esc)`}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>

          <div className={`mini-oneui-content ${isDrawerOpen ? 'is-shifted' : ''} ${showLyricsView ? 'is-lyrics-hidden' : ''}`}>
            {/* Top row: Zvuk logo + "Звук" | "Опции" pill */}
            <div className="mini-oneui-topbar" data-no-drag="true">
              <button
                type="button"
                className="mini-oneui-brand"
                onClick={() => sendCommand({ type: 'showMain' })}
                title="Открыть Звук"
              >
                <img src="/zvuk-icon.svg" alt="Звук" draggable={false} />
                <span>Звук</span>
              </button>

              <button
                type="button"
                className={`mini-oneui-options-btn ${isDrawerOpen ? 'is-active' : ''}`}
                onClick={() =>
                  setIsDrawerOpen((v) => {
                    const next = !v;
                    if (next) setSelectedDrawerIndex(state.track ? 0 : 1);
                    return next;
                  })
                }
                title="Опции (O)"
              >
                Опции
              </button>
            </div>

            {/* Middle: Title & Artist */}
            <div className="mini-oneui-meta">
              <div className="mini-oneui-title" title={state.track?.title || ''}>
                {state.track ? state.track.title : 'Ничего не играет'}
              </div>
              <div className="mini-oneui-artist" title={state.track?.artist || ''}>
                {state.track
                  ? state.track.artist || 'Неизвестный исполнитель'
                  : `Нажмите ${formatShortcutLabel(shortcut)} чтобы скрыть`}
              </div>
            </div>

            {/* Audio-reactive wave playbar + timestamps */}
            <div className="mini-oneui-playbar-wrap" data-no-drag="true">
              <div
                ref={progressBarRef}
                className="mini-oneui-playbar"
                onMouseDown={handleProgressMouseDown}
              >
                <OneUiWaveProgress
                  progressPct={progressPct}
                  isPlaying={state.isPlaying && !state.isStreamLoading}
                  audioRef={audioRef}
                  accentColor={m3Accent}
                />
              </div>
              <div className="mini-oneui-times">
                <span>{formatTime(currentProgress)}</span>
                <span>{formatTime(state.duration)}</span>
              </div>
            </div>

            {/* Bottom row: Shuffle | Prev, Play/Pause, Next | Like */}
            <div className="mini-oneui-controls" data-no-drag="true">
              <button
                type="button"
                className={`mini-oneui-ctrl-btn mini-oneui-shuffle-btn ${state.shuffle ? 'is-active' : ''}`}
                onClick={() => sendCommand({ type: 'toggleShuffle' })}
                title="Перемешать"
              >
                <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="16 3 21 3 21 8" />
                  <line x1="4" y1="20" x2="21" y2="3" />
                  <polyline points="21 16 21 21 16 21" />
                  <line x1="15" y1="15" x2="21" y2="21" />
                  <line x1="4" y1="4" x2="9" y2="9" />
                </svg>
                {state.shuffle && <span className="mini-oneui-shuffle-dot" />}
              </button>

              <button
                type="button"
                className="mini-oneui-ctrl-btn"
                onClick={() => sendCommand({ type: 'prev' })}
                disabled={!state.track}
                title="Предыдущий трек"
              >
                <svg width="23" height="23" viewBox="0 0 16 16" fill="none">
                  <path d="M12.5 3L6.2 8L12.5 13V3Z" fill="currentColor" />
                  <rect x="3.5" y="3" width="1.8" height="10" rx="0.6" fill="currentColor" />
                </svg>
              </button>

              <button
                type="button"
                className="mini-oneui-play-btn"
                onClick={() => sendCommand({ type: 'togglePlay' })}
                disabled={!state.track}
                title={state.isPlaying ? 'Пауза (Пробел)' : 'Воспроизвести (Пробел)'}
              >
                {state.isStreamLoading ? (
                  <span className="mini-originos-spinner" />
                ) : state.isPlaying ? (
                  <svg width="26" height="26" viewBox="0 0 16 16" fill="none">
                    <rect x="3.6" y="2.6" width="3" height="10.8" rx="0.8" fill="currentColor" />
                    <rect x="9.4" y="2.6" width="3" height="10.8" rx="0.8" fill="currentColor" />
                  </svg>
                ) : (
                  <svg width="26" height="26" viewBox="0 0 16 16" fill="none">
                    <path d="M4.5 2.6L13.2 8L4.5 13.4V2.6Z" fill="currentColor" />
                  </svg>
                )}
              </button>

              <button
                type="button"
                className="mini-oneui-ctrl-btn"
                onClick={() => sendCommand({ type: 'next' })}
                disabled={!state.track}
                title="Следующий трек"
              >
                <svg width="23" height="23" viewBox="0 0 16 16" fill="none">
                  <path d="M3.5 3L9.8 8L3.5 13V3Z" fill="currentColor" />
                  <rect x="10.7" y="3" width="1.8" height="10" rx="0.6" fill="currentColor" />
                </svg>
              </button>

              <button
                type="button"
                className={`mini-oneui-like-btn ${state.isLiked ? 'is-liked' : ''}`}
                onClick={() => sendCommand({ type: 'toggleLike' })}
                disabled={!state.track}
                title={state.isLiked ? 'Удалить из любимых' : 'Добавить в любимое'}
              >
                {state.isLiked ? (
                  <span className="mini-oneui-like-circle">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  </span>
                ) : (
                  <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
                  </svg>
                )}
              </button>
            </div>
          </div>

          {/* Idle lyric line overlay */}
          <div className={`mini-originos-lyrics ${showLyricsView ? 'is-visible' : ''}`}>
            {showLyricsView && lyricsPayload && (
              <MiniPlayerKaraokeLyrics
                lines={lyricsPayload.lines}
                currentProgress={currentProgress}
                duration={state.duration}
                isVisible={showLyricsView}
                isOriginOS={true}
              />
            )}
          </div>

          {renderDrawerToggleAndPanel('', false)}
        </div>
      </div>
    );
  }

  if (activeStyle === 'originos6') {
    return (
      <div
        className="mini-overlay-shell mini-overlay-shell--originos"
        onMouseDown={handleDragStart}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
      >
        <div
          className={`mini-originos-card is-edge-${revealEdge} ${isCardHidden ? 'is-card-hidden' : ''} ${showLyricsView ? 'is-lyrics-idle' : ''}`}
          onWheel={handleVolumeWheel}
        >
          <FireplaceGlowCanvas
            coverUrl={state.track?.coverUrl}
            palette={state.track?.palette}
            isPlaying={state.isPlaying && !state.isStreamLoading}
            audioRef={audioRef}
          />

          {/* Subtle hover-only window actions */}
          <div className="mini-originos-window-actions" data-no-drag="true">
            <button
              type="button"
              className="mini-overlay-icon-btn"
              onClick={() => sendCommand({ type: 'showMain' })}
              title="Открыть основное окно"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="15 3 21 3 21 9" />
                <polyline points="9 21 3 21 3 15" />
                <line x1="21" y1="3" x2="14" y2="10" />
                <line x1="3" y1="21" x2="10" y2="14" />
              </svg>
            </button>
            <button
              type="button"
              className="mini-overlay-icon-btn"
              onClick={hideMiniWindow}
              title={`Скрыть (${formatShortcutLabel(shortcut)} или Esc)`}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>

          <div className={`mini-originos-content ${isDrawerOpen ? 'is-shifted' : ''} ${showLyricsView ? 'is-lyrics-hidden' : ''}`}>
            {/* Top row: Cover + Title & Artist */}
            <div className="mini-originos-header">
              <div className="mini-originos-cover">
                {state.track?.coverUrl ? (
                  <img src={state.track.coverUrl} alt={state.track.title} draggable={false} />
                ) : (
                  <div className="mini-overlay-card__cover-placeholder">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <path d="M9 18V5l12-2v13" />
                      <circle cx="6" cy="18" r="3" />
                      <circle cx="18" cy="16" r="3" />
                    </svg>
                  </div>
                )}
              </div>

              <div className="mini-originos-meta">
                <div className="mini-originos-title" title={state.track?.title || ''}>
                  {state.track ? state.track.title : 'Ничего не играет'}
                </div>
                <div className="mini-originos-artist" title={state.track?.artist || ''}>
                  {state.track
                    ? state.track.artist || 'Неизвестный исполнитель'
                    : `Нажмите ${formatShortcutLabel(shortcut)} чтобы скрыть`}
                </div>
              </div>
            </div>

            {/* Middle row: Time - Progress Bar - Duration */}
            <div className="mini-originos-progress-row" data-no-drag="true">
              <span className="mini-originos-time">{formatTime(currentProgress)}</span>
              <div
                ref={progressBarRef}
                className="mini-originos-progress"
                onMouseDown={handleProgressMouseDown}
              >
                <div className="mini-originos-progress__track">
                  <div
                    className="mini-originos-progress__fill"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
              <span className="mini-originos-time">{formatTime(state.duration)}</span>
            </div>

            {/* Bottom row: Brand Icon | Prev, Play/Pause, Next | Heart */}
            <div className="mini-originos-controls" data-no-drag="true">
              <button
                type="button"
                className="mini-originos-brand-btn"
                onClick={() => sendCommand({ type: 'showMain' })}
                title="Открыть Звук"
              >
                <img src="/zvuk-icon.svg" alt="Звук" draggable={false} />
              </button>

              <div className="mini-originos-transport">
                <button
                  type="button"
                  className="mini-originos-ctrl-btn"
                  onClick={() => sendCommand({ type: 'prev' })}
                  disabled={!state.track}
                  title="Предыдущий трек"
                >
                  <svg width="24" height="24" viewBox="0 0 16 16" fill="none">
                    <path d="M12.5 3L6.2 8L12.5 13V3Z" fill="currentColor" />
                    <rect x="3.5" y="3" width="1.8" height="10" rx="0.6" fill="currentColor" />
                  </svg>
                </button>

                <button
                  type="button"
                  className="mini-originos-play-btn"
                  onClick={() => sendCommand({ type: 'togglePlay' })}
                  disabled={!state.track}
                  title={state.isPlaying ? 'Пауза (Пробел)' : 'Воспроизвести (Пробел)'}
                >
                  {state.isStreamLoading ? (
                    <span className="mini-originos-spinner" />
                  ) : state.isPlaying ? (
                    <svg width="26" height="26" viewBox="0 0 16 16" fill="none">
                      <rect x="3.6" y="2.6" width="3" height="10.8" rx="0.8" fill="currentColor" />
                      <rect x="9.4" y="2.6" width="3" height="10.8" rx="0.8" fill="currentColor" />
                    </svg>
                  ) : (
                    <svg width="26" height="26" viewBox="0 0 16 16" fill="none">
                      <path d="M4.5 2.6L13.2 8L4.5 13.4V2.6Z" fill="currentColor" />
                    </svg>
                  )}
                </button>

                <button
                  type="button"
                  className="mini-originos-ctrl-btn"
                  onClick={() => sendCommand({ type: 'next' })}
                  disabled={!state.track}
                  title="Следующий трек"
                >
                  <svg width="24" height="24" viewBox="0 0 16 16" fill="none">
                    <path d="M3.5 3L9.8 8L3.5 13V3Z" fill="currentColor" />
                    <rect x="10.7" y="3" width="1.8" height="10" rx="0.6" fill="currentColor" />
                  </svg>
                </button>
              </div>

              <div className="mini-originos-like-wrap">
                <LikeButton
                  isLiked={state.isLiked}
                  onToggle={() => sendCommand({ type: 'toggleLike' })}
                  disabled={!state.track}
                  title={state.isLiked ? 'Удалить из любимых' : 'Добавить в любимое'}
                  size={23}
                  className="mini-originos-like-btn"
                />
              </div>
            </div>
          </div>

          {/* Idle lyric line overlay */}
          <div className={`mini-originos-lyrics ${showLyricsView ? 'is-visible' : ''}`}>
            {showLyricsView && lyricsPayload && (
              <MiniPlayerKaraokeLyrics
                lines={lyricsPayload.lines}
                currentProgress={currentProgress}
                duration={state.duration}
                isVisible={showLyricsView}
                isOriginOS={true}
              />
            )}
          </div>

          {renderDrawerToggleAndPanel('mini-originos-chevron-btn')}
        </div>
      </div>
    );
  }

  return (
    <div
      className="mini-overlay-shell"
      onMouseDown={handleDragStart}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <div className={`mini-overlay-card is-edge-${revealEdge} ${isCardHidden ? 'is-card-hidden' : ''} ${showLyricsView ? 'is-lyrics-idle' : ''}`}>
        {/* Subtle ambient cover backdrop */}
        {state.track?.coverUrl && (
          <div
            className="mini-overlay-card__backdrop"
            style={{ backgroundImage: `url(${state.track.coverUrl})` }}
          />
        )}

        {/* Top-right brand icon & window actions (expand to main / hide overlay) */}
        <div className="mini-overlay-card__window-actions" data-no-drag="true">
          <img
            src="/zvuk-icon.svg"
            alt="Звук"
            className="mini-overlay-brand-icon"
            draggable={false}
          />
          <button
            type="button"
            className="mini-overlay-icon-btn"
            onClick={() => sendCommand({ type: 'showMain' })}
            title="Открыть основное окно"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 3 21 3 21 9" />
              <polyline points="9 21 3 21 3 15" />
              <line x1="21" y1="3" x2="14" y2="10" />
              <line x1="3" y1="21" x2="10" y2="14" />
            </svg>
          </button>
          <button
            type="button"
            className="mini-overlay-icon-btn"
            onClick={hideMiniWindow}
            title={`Скрыть (${formatShortcutLabel(shortcut)} или Esc)`}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Main row: Cover + Info + Controls */}
        <div className={`mini-overlay-card__main ${isDrawerOpen ? 'is-shifted' : ''}`}>
          <div className="mini-overlay-card__cover">
            {state.track?.coverUrl ? (
              <img src={state.track.coverUrl} alt={state.track.title} draggable={false} />
            ) : (
              <div className="mini-overlay-card__cover-placeholder">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M9 18V5l12-2v13" />
                  <circle cx="6" cy="18" r="3" />
                  <circle cx="18" cy="16" r="3" />
                </svg>
              </div>
            )}
          </div>

          <div className="mini-overlay-card__meta">
            <div className="mini-overlay-card__title-row">
              <div className="mini-overlay-card__title" title={state.track?.title || ''}>
                {state.track ? state.track.title : 'Ничего не играет'}
              </div>
              <span className="mini-overlay-card__time">
                {formatTime(currentProgress)} / {formatTime(state.duration)}
              </span>
            </div>
            <div className="mini-overlay-card__artist" title={state.track?.artist || ''}>
              {state.track ? state.track.artist || 'Неизвестный исполнитель' : `Нажмите ${formatShortcutLabel(shortcut)} чтобы скрыть`}
            </div>

            <div className="mini-overlay-card__controls" data-no-drag="true">
              <div className="mini-overlay-controls__left">
                <LikeButton
                  isLiked={state.isLiked}
                  onToggle={() => sendCommand({ type: 'toggleLike' })}
                  disabled={!state.track}
                  title={state.isLiked ? 'Удалить из любимых' : 'Добавить в любимое'}
                  size={18}
                  className="mini-overlay-feedback-btn"
                />

                <DislikeButton
                  isDisliked={state.isDisliked}
                  onToggle={() => sendCommand({ type: 'toggleDislike' })}
                  disabled={!state.track}
                  title={state.isDisliked ? 'Снять отметку «Не нравится»' : 'Не нравится / Скрыть'}
                  size={18}
                  className="mini-overlay-feedback-btn"
                />
              </div>

              <div className="mini-overlay-controls__center">
                <button
                  type="button"
                  className="mini-overlay-ctrl-btn"
                  onClick={() => sendCommand({ type: 'prev' })}
                  disabled={!state.track}
                  title="Предыдущий трек"
                >
                  <svg width="18" height="18" viewBox="0 0 16 16" fill="none">
                    <path d="M12 3L6 8L12 13" fill="currentColor" />
                    <path d="M4 3V13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                </button>

                <button
                  type="button"
                  className="mini-overlay-play-btn"
                  onClick={() => sendCommand({ type: 'togglePlay' })}
                  disabled={!state.track}
                  title={state.isPlaying ? 'Пауза (Пробел)' : 'Воспроизвести (Пробел)'}
                >
                  {state.isStreamLoading ? (
                    <span className="mini-overlay-spinner" />
                  ) : state.isPlaying ? (
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                      <rect x="4" y="3" width="3" height="10" rx="0.6" fill="currentColor" />
                      <rect x="9" y="3" width="3" height="10" rx="0.6" fill="currentColor" />
                    </svg>
                  ) : (
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                      <path d="M5 3L13 8L5 13V3Z" fill="currentColor" />
                    </svg>
                  )}
                </button>

                <button
                  type="button"
                  className="mini-overlay-ctrl-btn"
                  onClick={() => sendCommand({ type: 'next' })}
                  disabled={!state.track}
                  title="Следующий трек"
                >
                  <svg width="18" height="18" viewBox="0 0 16 16" fill="none">
                    <path d="M4 3L10 8L4 13" fill="currentColor" />
                    <path d="M12 3V13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                </button>
              </div>

              <div className="mini-overlay-controls__right">
                <div
                  className={`mini-overlay-volume ${isAdjustingVolume ? 'is-adjusting' : ''}`}
                  onWheel={handleVolumeWheel}
                  title={`Громкость: ${volumePct}% (M — звук, ↑/↓ или колёсико)`}
                >
                  <button
                    type="button"
                    className="mini-overlay-ctrl-btn mini-overlay-volume__btn"
                    onClick={() => {
                      const nextMuted = !state.isMuted;
                      volumeRef.current = { ...volumeRef.current, isMuted: nextMuted };
                      setState((prev) => ({ ...prev, isMuted: nextMuted }));
                      sendCommand({ type: 'toggleMute' });
                    }}
                  >
                    {effectiveVolume === 0 ? (
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                        <line x1="23" y1="9" x2="17" y2="15" />
                        <line x1="17" y1="9" x2="23" y2="15" />
                      </svg>
                    ) : effectiveVolume < 0.5 ? (
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                        <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                      </svg>
                    ) : (
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                        <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                        <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                      </svg>
                    )}
                  </button>
                  <div
                    ref={volumeBarRef}
                    className="mini-overlay-volume__track"
                    onMouseDown={handleVolumeMouseDown}
                  >
                    <div className="mini-overlay-volume__bg">
                      <div
                        className="mini-overlay-volume__fill"
                        style={{ width: `${volumePct}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right edge chevron toggle & quick-actions drawer */}
        {renderDrawerToggleAndPanel()}

        {/* Idle lyric line overlay */}
        <div className={`mini-overlay-lyrics ${showLyricsView ? 'is-visible' : ''}`}>
          {showLyricsView && lyricsPayload && (
            <MiniPlayerKaraokeLyrics
              lines={lyricsPayload.lines}
              currentProgress={currentProgress}
              duration={state.duration}
              isVisible={showLyricsView}
              isOriginOS={false}
            />
          )}
        </div>

        {/* Bottom interactive progress bar */}
        <div
          ref={progressBarRef}
          className="mini-overlay-progress"
          data-no-drag="true"
          onMouseDown={handleProgressMouseDown}
        >
          <div
            className="mini-overlay-progress__fill"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>
    </div>
  );
}
