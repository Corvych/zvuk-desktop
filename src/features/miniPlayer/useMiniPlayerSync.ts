import { useEffect, useCallback, useRef } from 'react';
import { emit, listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { usePlayerStore } from '../player/playerStore';
import { sampleAudioBands } from '../player/audioService';
import { fetchUnifiedLyrics, getCachedUnifiedLyrics } from '../player/lyricsService';
import { parseLyrics } from '../player/lyricsParser';
import { useFavouritesStore } from '../favourites/favouritesStore';
import { useDislikesStore } from '../dislikes/dislikesStore';
import { getLikedTracks, getPersonalWave } from '../../api';
import { showToast } from '../../components/Toast';
import { useMiniPlayerSettingsStore } from './miniPlayerSettingsStore';
import type {
  MiniPlayerAudioPayload,
  MiniPlayerCommandPayload,
  MiniPlayerLyricsPayload,
  MiniPlayerStatePayload,
} from './types';

function buildStatePayload(): MiniPlayerStatePayload {
  const player = usePlayerStore.getState();
  const track = player.currentTrack;
  const isLiked = track ? useFavouritesStore.getState().isLiked(track.id) : false;
  const isDisliked = track ? useDislikesStore.getState().isDisliked(track.id) : false;
  const style = useMiniPlayerSettingsStore.getState().style;
  const idleLyricsEnabled = useMiniPlayerSettingsStore.getState().idleLyricsEnabled;

  return {
    track: track
      ? {
          id: track.id,
          title: track.title,
          artist:
            track.artists && track.artists.length > 0
              ? track.artists.map((a) => a.name).join(', ')
              : track.artist || '',
          coverUrl: track.cover_url ?? null,
          palette: track.palette ?? null,
        }
      : null,
    isPlaying: player.isPlaying,
    isStreamLoading: player.isStreamLoading,
    progress: player.progress,
    duration: player.duration,
    volume: player.volume,
    isMuted: player.isMuted,
    isLiked,
    isDisliked,
    shuffle: player.shuffle,
    style,
    idleLyricsEnabled,
  };
}

/**
 * Keeps the separate `mini` overlay window synchronized with `main`'s player state
 * and executes playback/navigation commands received from the mini player.
 */
export function useMiniPlayerSync() {
  const enabled = useMiniPlayerSettingsStore((s) => s.enabled);
  const shortcut = useMiniPlayerSettingsStore((s) => s.shortcut);
  const style = useMiniPlayerSettingsStore((s) => s.style);
  const idleLyricsEnabled = useMiniPlayerSettingsStore((s) => s.idleLyricsEnabled);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isStreamLoading = usePlayerStore((s) => s.isStreamLoading);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const lastBroadcastRef = useRef<number>(0);
  const lastBroadcastProgressRef = useRef<number>(-1);
  const isMiniVisibleRef = useRef<boolean>(false);

  const broadcastLyrics = useCallback(async () => {
    const track = usePlayerStore.getState().currentTrack;
    if (!track) {
      void emit('mini-player:lyrics', null);
      return;
    }

    try {
      const cached = getCachedUnifiedLyrics(track.id, null);
      const resolved = cached !== undefined ? cached : await fetchUnifiedLyrics(track);

      // Ensure track didn't change while awaiting
      if (usePlayerStore.getState().currentTrack?.id !== track.id) return;

      if (!resolved || !resolved.lyrics || !resolved.is_synced) {
        void emit('mini-player:lyrics', { trackId: track.id, lines: [] } satisfies MiniPlayerLyricsPayload);
        return;
      }

      const parsed = parseLyrics(resolved.lyrics, true);
      const syncedLines = parsed
        .filter((l) => l.time !== undefined && (l.isInstrumental || l.text.trim().length > 0))
        .map((l) => ({
          time: l.time ?? 0,
          endTime: l.endTime,
          text: l.text.trim(),
          words:
            l.hasEnhancedTimings && l.words && l.words.length > 0
              ? l.words.map((w) => ({
                  text: w.text,
                  time: w.time,
                  endTime: w.endTime,
                  hasSpaceAfter: w.hasSpaceAfter,
                }))
              : undefined,
          isInstrumental: Boolean(l.isInstrumental),
        }));

      void emit('mini-player:lyrics', {
        trackId: track.id,
        lines: syncedLines,
      } satisfies MiniPlayerLyricsPayload);
    } catch {
      void emit('mini-player:lyrics', { trackId: track.id, lines: [] } satisfies MiniPlayerLyricsPayload);
    }
  }, []);

  const broadcastState = useCallback(() => {
    const payload = buildStatePayload();
    lastBroadcastRef.current = Date.now();
    lastBroadcastProgressRef.current = payload.progress;
    void emit('mini-player:state', payload);
  }, []);

  // Sync persisted enabled state & shortcut to Rust backend on startup / change
  useEffect(() => {
    invoke('set_mini_player_enabled', { enabled }).catch((err) => {
      console.warn('[MiniPlayer] Failed to set mini player enabled state:', err);
    });
  }, [enabled]);

  useEffect(() => {
    if (!shortcut) return;
    invoke('set_mini_player_shortcut', { shortcut }).catch((err) => {
      console.warn('[MiniPlayer] Failed to register shortcut:', err);
    });
  }, [shortcut]);

  // Sync persisted style/size to Rust backend & mini window on startup / change
  useEffect(() => {
    invoke('set_mini_player_style', { style }).catch((err) => {
      console.warn('[MiniPlayer] Failed to set mini player style:', err);
    });
    broadcastState();
  }, [style, idleLyricsEnabled, broadcastState]);

  // Fetch and broadcast synced lyrics whenever currentTrack changes
  useEffect(() => {
    void broadcastLyrics();
  }, [currentTrack?.id, broadcastLyrics]);

  // Stream smoothed audio levels to mini window when OriginOS 6 or OneUI 9 is active & playing
  useEffect(() => {
    if ((style !== 'originos6' && style !== 'oneui9') || !isPlaying || isStreamLoading) {
      void emit('mini-player:audio', { bass: 0, mid: 0, treble: 0, energy: 0 } satisfies MiniPlayerAudioPayload);
      return;
    }

    const freqArray = new Uint8Array(64);
    const timer = window.setInterval(() => {
      if (!isMiniVisibleRef.current) return;
      const bands = sampleAudioBands(freqArray);
      const payload: MiniPlayerAudioPayload = bands ?? {
        bass: 0,
        mid: 0,
        treble: 0,
        energy: 0,
      };
      void emit('mini-player:audio', payload);
    }, 48);

    return () => window.clearInterval(timer);
  }, [style, isPlaying, isStreamLoading]);

  // Subscribe to player & favourites stores and broadcast changes
  useEffect(() => {
    broadcastState();

    const unsubPlayer = usePlayerStore.subscribe((state, prevState) => {
      const importantChanged =
        state.currentTrack?.id !== prevState.currentTrack?.id ||
        state.isPlaying !== prevState.isPlaying ||
        state.isStreamLoading !== prevState.isStreamLoading ||
        state.duration !== prevState.duration ||
        state.volume !== prevState.volume ||
        state.isMuted !== prevState.isMuted ||
        state.shuffle !== prevState.shuffle;

      const progressChanged =
        Math.abs(state.progress - lastBroadcastProgressRef.current) >= 0.25;

      if (importantChanged || (progressChanged && Date.now() - lastBroadcastRef.current >= 200)) {
        broadcastState();
      }
    });

    const unsubFav = useFavouritesStore.subscribe(() => {
      broadcastState();
    });

    const unsubDislike = useDislikesStore.subscribe(() => {
      broadcastState();
    });

    return () => {
      unsubPlayer();
      unsubFav();
      unsubDislike();
    };
  }, [broadcastState]);

  // Listen for state requests & commands from the mini window
  useEffect(() => {
    const unlistenReq = listen('mini-player:request-state', () => {
      broadcastState();
      void broadcastLyrics();
    });

    const unlistenVisible = listen<boolean>('mini-player:visible', (event) => {
      isMiniVisibleRef.current = Boolean(event.payload);
    });

    const unlistenOpened = listen('mini-player:opened', () => {
      const { hasSeenGuide, openGuide } = useMiniPlayerSettingsStore.getState();
      if (!hasSeenGuide) {
        openGuide();
      }
    });

    const unlistenCmd = listen<MiniPlayerCommandPayload>('mini-player:command', (event) => {
      const cmd = event.payload;
      if (!cmd) return;
      const player = usePlayerStore.getState();

      switch (cmd.type) {
        case 'togglePlay':
          if (player.currentTrack) player.togglePlay();
          break;
        case 'next':
          player.nextTrack();
          break;
        case 'prev':
          player.previousTrack();
          break;
        case 'seek':
          if (typeof cmd.value === 'number' && Number.isFinite(cmd.value)) {
            player.seekTo(cmd.value);
          }
          break;
        case 'toggleLike':
          if (player.currentTrack) {
            void useFavouritesStore.getState().toggleLikeTrack(player.currentTrack.id);
          }
          break;
        case 'toggleDislike':
          if (player.currentTrack) {
            void useDislikesStore.getState().toggleDislikeTrack(player.currentTrack.id);
          }
          break;
        case 'setVolume':
          if (typeof cmd.value === 'number' && Number.isFinite(cmd.value)) {
            player.setVolume(cmd.value);
          }
          break;
        case 'toggleMute':
          player.toggleMute();
          break;
        case 'toggleShuffle':
          player.toggleShuffle();
          break;
        case 'shareTrack':
          if (player.currentTrack) {
            void navigator.clipboard.writeText(`https://zvuk.com/track/${player.currentTrack.id}`);
            showToast('Ссылка на трек скопирована', 'success');
          }
          break;
        case 'startPersonalWave':
          void (async () => {
            try {
              const tracks = await getPersonalWave(null, 15);
              if (tracks && tracks.length > 0) {
                usePlayerStore.getState().startWave(tracks);
              }
            } catch (err) {
              console.warn('[MiniPlayer] Failed to start personal wave:', err);
            }
          })();
          break;
        case 'playFavourites':
          void (async () => {
            try {
              const page = await getLikedTracks(50, 0);
              if (page?.items && page.items.length > 0) {
                usePlayerStore.getState().setQueue(page.items, 0, {
                  type: 'favourites',
                  offset: page.items.length,
                  hasNext: page.has_next,
                  total: page.total,
                });
              }
            } catch (err) {
              console.warn('[MiniPlayer] Failed to play favourites:', err);
            }
          })();
          break;
        case 'showMain':
          void invoke('show_main_window');
          break;
      }
    });

    return () => {
      void unlistenReq.then((fn) => fn());
      void unlistenVisible.then((fn) => fn());
      void unlistenOpened.then((fn) => fn());
      void unlistenCmd.then((fn) => fn());
    };
  }, [broadcastState, broadcastLyrics]);
}
