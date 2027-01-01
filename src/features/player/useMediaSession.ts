import { useEffect } from 'react';
import { usePlayerStore } from './playerStore';
import { useShallow } from 'zustand/react/shallow';
import { updateTaskbarPlayback, isTauri } from '../../api';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useFavouritesStore } from '../favourites/favouritesStore';
import { useAuthStore } from '../auth/authStore';
import { useNativeAudioSettingsStore } from '../settings/nativeAudioSettingsStore';
import { showToast } from '../../components/Toast';

/**
 * Synchronises the current track with:
 *  1. The browser's Media Session API (when using WebView2 audio) OR native Windows SMTC (when using Native Audio)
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
  const canLike = Boolean(currentTrack);
  const isLiked = useFavouritesStore((s) =>
    currentTrack ? s.likedTrackIds.has(Number(currentTrack.id)) : false
  );
  const useNativeAudio = useNativeAudioSettingsStore((s) => s.useNativeAudio);
  const useNativeSmtc = isTauri() && useNativeAudio;

  // ── Windows Taskbar Thumbnail Toolbar sync ────────────────────────────────
  useEffect(() => {
    updateTaskbarPlayback(isPlaying, canPrev, canNext, isLiked, canLike);
  }, [isPlaying, canPrev, canNext, isLiked, canLike]);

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
        const u4 = await listen('taskbar-like', () => {
          const track = usePlayerStore.getState().currentTrack;
          if (!track) return;
          if (!useAuthStore.getState().isAuthenticated) {
            showToast('Войдите в аккаунт, чтобы оценить трек', 'info');
            return;
          }
          void useFavouritesStore.getState().toggleLikeTrack(track.id);
        });

        if (isCancelled) {
          u1();
          u2();
          u3();
          u4();
        } else {
          cleanups.push(u1, u2, u3, u4);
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


  // ── Native Windows SMTC enable/disable & event listeners ─────────────────
  useEffect(() => {
    if (!isTauri()) return;
    invoke('smtc_set_enabled', { enabled: useNativeSmtc }).catch(() => {});
    if (useNativeSmtc && 'mediaSession' in navigator) {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = 'none';
    }
  }, [useNativeSmtc]);

  useEffect(() => {
    if (!useNativeSmtc) return;

    let cleanups: (() => void)[] = [];
    let isCancelled = false;

    const setupSmtcListeners = async () => {
      try {
        const u1 = await listen('smtc-play', () => {
          if (!usePlayerStore.getState().isPlaying) {
            usePlayerStore.getState().togglePlay();
          }
        });
        const u2 = await listen('smtc-pause', () => {
          if (usePlayerStore.getState().isPlaying) {
            usePlayerStore.getState().togglePlay();
          }
        });
        const u3 = await listen('smtc-next', () => {
          usePlayerStore.getState().nextTrack();
        });
        const u4 = await listen('smtc-previous', () => {
          usePlayerStore.getState().previousTrack();
        });
        const u5 = await listen<number>('smtc-seek', (event) => {
          if (typeof event.payload === 'number' && Number.isFinite(event.payload)) {
            usePlayerStore.getState().seekTo(event.payload);
          }
        });

        if (isCancelled) {
          u1();
          u2();
          u3();
          u4();
          u5();
        } else {
          cleanups.push(u1, u2, u3, u4, u5);
        }
      } catch (err) {
        console.warn('[useMediaSession] Failed to setup SMTC listeners:', err);
      }
    };

    setupSmtcListeners();

    return () => {
      isCancelled = true;
      cleanups.forEach((fn) => fn());
    };
  }, [useNativeSmtc]);

  // ── Metadata ──────────────────────────────────────────────────────────────
  useEffect(() => {
    if (useNativeSmtc) {
      invoke('smtc_set_metadata', {
        title: currentTrack?.title ?? null,
        artist: currentTrack?.artist ?? null,
        album: currentTrack?.album ?? null,
        coverUrl: currentTrack?.cover_url ?? null,
        canPrev,
        canNext,
      }).catch(() => {});
      return;
    }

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
  }, [
    useNativeSmtc,
    currentTrack?.id,
    currentTrack?.title,
    currentTrack?.artist,
    currentTrack?.album,
    currentTrack?.cover_url,
    canPrev,
    canNext,
  ]);

  // ── Playback state ────────────────────────────────────────────────────────
  useEffect(() => {
    if (useNativeSmtc) {
      invoke('smtc_set_playback_state', { isPlaying }).catch(() => {});
      return;
    }
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.playbackState = currentTrack
      ? isPlaying
        ? 'playing'
        : 'paused'
      : 'none';
  }, [useNativeSmtc, currentTrack, isPlaying]);

  // ── Position state (seek bar in SMTC) ────────────────────────────────────
  useEffect(() => {
    if (!useNativeSmtc && !('mediaSession' in navigator)) return;

    let lastSentAt = 0;
    const updatePosition = (pos: number, dur: number, playing: boolean) => {
      if (!dur || dur <= 0) return;
      const clamped = Math.min(pos, dur);
      if (useNativeSmtc) {
        invoke('smtc_set_timeline', { position: clamped, duration: dur }).catch(() => {});
        return;
      }
      try {
        navigator.mediaSession.setPositionState({
          duration: dur,
          playbackRate: playing ? 1 : 0,
          position: clamped,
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
  }, [useNativeSmtc]);

  // ── Action handlers ───────────────────────────────────────────────────────
  useEffect(() => {
    if (useNativeSmtc || !('mediaSession' in navigator)) return;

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
  }, [useNativeSmtc, togglePlay, nextTrack, previousTrack, seekTo]);
}
