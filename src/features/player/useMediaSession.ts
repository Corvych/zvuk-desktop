import { useEffect } from 'react';
import { usePlayerStore } from './playerStore';
import { useShallow } from 'zustand/react/shallow';
import { updateTaskbarPlayback, isTauri } from '../../api';
import { listen } from '@tauri-apps/api/event';

/**
 * Synchronises the current track with:
 *  1. The browser's Media Session API (SMTC / volume overlay)
 *  2. Windows Taskbar Thumbnail Toolbar (mini-player under taskbar preview)
 */
export function useMediaSession() {
  const {
    currentTrack,
    isPlaying,
    togglePlay,
    nextTrack,
    previousTrack,
    seekTo,
    queueIndex,
    queueLength,
    isWaveMode,
    hasNextContext,
  } = usePlayerStore(
    useShallow((s) => ({
      currentTrack: s.currentTrack,
      isPlaying: s.isPlaying,
      togglePlay: s.togglePlay,
      nextTrack: s.nextTrack,
      previousTrack: s.previousTrack,
      seekTo: s.seekTo,
      queueIndex: s.queueIndex,
      queueLength: s.queue.length,
      isWaveMode: s.isWaveMode,
      hasNextContext: s.queueContext?.hasNext ?? false,
    }))
  );

  const canPrev = queueIndex > 0;
  const canNext = isWaveMode || hasNextContext || queueIndex < queueLength - 1;

  // ── Windows Taskbar Thumbnail Toolbar sync ────────────────────────────────
  useEffect(() => {
    updateTaskbarPlayback(isPlaying, canPrev, canNext);
  }, [isPlaying, canPrev, canNext]);

  // ── Listen for Windows Taskbar Thumbnail Toolbar clicks ───────────────────
  useEffect(() => {
    if (!isTauri()) return;

    let cleanups: (() => void)[] = [];
    let isCancelled = false;

    const setupListeners = async () => {
      try {
        const u1 = await listen('taskbar-prev', () => {
          usePlayerStore.getState().previousTrack();
        });
        const u2 = await listen('taskbar-play-pause', () => {
          usePlayerStore.getState().togglePlay();
        });
        const u3 = await listen('taskbar-next', () => {
          usePlayerStore.getState().nextTrack();
        });

        if (isCancelled) {
          u1();
          u2();
          u3();
        } else {
          cleanups.push(u1, u2, u3);
        }
      } catch (err) {
        console.warn('[useMediaSession] Failed to setup taskbar listeners:', err);
      }
    };

    setupListeners();

    return () => {
      isCancelled = true;
      cleanups.forEach((fn) => fn());
    };
  }, []);


  // ── Metadata ──────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;

    if (!currentTrack) {
      navigator.mediaSession.metadata = null;
      return;
    }

    navigator.mediaSession.metadata = new MediaMetadata({
      title: currentTrack.title,
      artist: currentTrack.artist,
      album: currentTrack.album ?? undefined,
      artwork: currentTrack.cover_url
        ? [
            { src: currentTrack.cover_url, sizes: '512x512', type: 'image/jpeg' },
          ]
        : [],
    });
  }, [currentTrack?.id, currentTrack?.title, currentTrack?.artist, currentTrack?.album, currentTrack?.cover_url]);

  // ── Playback state ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.playbackState = currentTrack
      ? isPlaying
        ? 'playing'
        : 'paused'
      : 'none';
  }, [currentTrack, isPlaying]);

  // ── Position state (seek bar in SMTC) ────────────────────────────────────
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;

    let lastSentAt = 0;
    const updatePosition = (pos: number, dur: number, playing: boolean) => {
      if (!dur || dur <= 0) return;
      try {
        navigator.mediaSession.setPositionState({
          duration: dur,
          playbackRate: playing ? 1 : 0,
          position: Math.max(0, Math.min(pos, dur)),
        });
      } catch {
        // setPositionState may throw if called before metadata is set
      }
    };

    const initial = usePlayerStore.getState();
    updatePosition(initial.progress, initial.duration, initial.isPlaying);

    return usePlayerStore.subscribe((state, prev) => {
      if (
        state.progress === prev.progress &&
        state.duration === prev.duration &&
        state.isPlaying === prev.isPlaying
      ) {
        return;
      }
      const now = performance.now();
      if (
        now - lastSentAt < 500 &&
        state.duration === prev.duration &&
        state.isPlaying === prev.isPlaying
      ) {
        return;
      }
      lastSentAt = now;
      updatePosition(state.progress, state.duration, state.isPlaying);
    });
  }, []);

  // ── Action handlers ───────────────────────────────────────────────────────
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;

    const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
      ['play',          () => { if (!usePlayerStore.getState().isPlaying) togglePlay(); }],
      ['pause',         () => { if (usePlayerStore.getState().isPlaying) togglePlay(); }],
      ['nexttrack',     () => nextTrack()],
      ['previoustrack', () => previousTrack()],
      ['seekto',        (details) => {
        if (details.seekTime !== undefined && details.seekTime !== null) {
          seekTo(details.seekTime);
        }
      }],
      ['seekforward',   (details) => {
        const { progress, duration } = usePlayerStore.getState();
        const skip = details.seekOffset ?? 10;
        seekTo(Math.min(progress + skip, duration));
      }],
      ['seekbackward',  (details) => {
        const { progress } = usePlayerStore.getState();
        const skip = details.seekOffset ?? 10;
        seekTo(Math.max(progress - skip, 0));
      }],
    ];

    for (const [action, handler] of handlers) {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        // Some actions may not be supported in all environments
      }
    }

    return () => {
      for (const [action] of handlers) {
        try {
          navigator.mediaSession.setActionHandler(action, null);
        } catch {
          // ignore
        }
      }
    };
  }, [togglePlay, nextTrack, previousTrack, seekTo]);
}
