import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  getPersonalWave,
  getArtistRadio,
  getTrackRadio,
  getLikedTracks,
  getTracksByIds,
  getPlaylist,
  getArtistPopularTracks,
  type Track,
  type StreamInfo,
  type PersonalWaveContentInput,
  type PersonalWaveOptions,
  type CompanionColors,
} from '../../api';
import { useDislikesStore } from '../dislikes/dislikesStore';

function isTrackHidden(t: Track): boolean {
  try {
    const dislikes = useDislikesStore.getState();
    const artistId = t.artist_id || (t.artists && t.artists[0]?.id);
    return dislikes.isDisliked(t.id) || dislikes.isArtistDisliked(artistId);
  } catch {
    return false;
  }
}

export interface QueueContext {
  type: 'favourites' | 'playlist' | 'album' | 'artist' | 'custom';
  id?: string | number;
  offset: number;
  hasNext: boolean;
  total?: number;
  allTrackIds?: (string | number)[];
  cursor?: string | null;
}

export type RepeatMode = 'off' | 'all' | 'one';

export type AudioQuality = 'flac' | 'high' | 'mid';

export interface EmotionDescriptor {
  id: string;
  label: string;
  color: string;
  rgb: [number, number, number];
}

export interface WaveMoodInfo {
  activeRgb: string; // e.g. "152, 175, 244"
  dominantEmotions: EmotionDescriptor[];
  pad: { x: number; y: number };
  discovery: 'favorite' | 'unfamiliar' | null;
  popularity: 'popular' | 'rare' | null;
  language: 'russian' | 'foreign' | 'instrumental' | null;
}

export interface WaveArtist {
  id: string | number;
  name: string;
  imageUrl?: string | null;
  palette?: string | null;
}

export interface WaveTrack {
  id: string | number;
  title: string;
  artist?: string | null;
  artistId?: string | number | null;
  imageUrl?: string | null;
  palette?: string | null;
}

interface PlayerState {
  // Current track
  currentTrack: Track | null;
  streamInfo: StreamInfo | null;

  // Queue
  queue: Track[];
  queueIndex: number;

  // Playback state
  isPlaying: boolean;
  isStreamLoading: boolean;
  progress: number; // seconds
  duration: number; // seconds
  volume: number; // 0-1
  isMuted: boolean;

  // Seek — set by user drag/click; consumed & cleared by useAudioPlayer
  seekTarget: number | null;

  // Modes
  shuffle: boolean;
  repeat: RepeatMode;

  // Quality
  isHiFi: boolean;
  quality: AudioQuality;

  // Crossfade
  crossfadeEnabled: boolean;
  crossfadeDuration: number; // seconds (1..12)

  // Personal Wave, Artist Radio & Track Radio (Сила Звука)
  isWaveMode: boolean;
  waveType: 'personal' | 'artist' | 'track';
  waveArtist: WaveArtist | null;
  waveTrack: WaveTrack | null;
  artistRadioPlayedCount: number;
  trackRadioPlayedCount: number;
  waveOptions: PersonalWaveOptions | null;
  waveMood: WaveMoodInfo | null;
  waveShortcutId: string | null;
  waveShortcutTitle: string | null;
  waveColors: CompanionColors | null;

  // Fullscreen player
  isFullscreenPlayerOpen: boolean;
  fullscreenTab: 'track' | 'lyrics' | 'queue';

  // Queue Context for dynamic pagination (favourites, playlists, etc.)
  queueContext: QueueContext | null;
  isFetchingMoreQueue: boolean;

  // Actions
  setTrack: (track: Track, streamInfo?: StreamInfo) => void;
  setQueue: (tracks: Track[], startIndex?: number, context?: QueueContext | null) => void;
  appendToQueue: (tracks: Track[], cursorUpdate?: { cursor?: string | null; hasNext?: boolean }) => void;
  loadMoreQueueTracks: () => Promise<boolean>;
  playQueueTrack: (index: number) => void;
  startWave: (initialTracks: Track[], options?: PersonalWaveOptions | null, shortcutId?: string | null, colors?: CompanionColors | null, shortcutTitle?: string | null) => void;
  startArtistWave: (artist: WaveArtist, initialTracks: Track[]) => void;
  startTrackWave: (track: WaveTrack, initialTracks: Track[]) => void;
  startTrackRadio: (track: Track) => Promise<void>;
  setWaveOptions: (options: PersonalWaveOptions) => void;
  setWaveMood: (mood: WaveMoodInfo | null) => void;
  addToQueue: (track: Track) => void;
  removeFromQueue: (index: number) => void;
  nextTrack: (isSkipped?: boolean | unknown) => void;
  previousTrack: () => void;

  setIsPlaying: (playing: boolean) => void;
  setIsStreamLoading: (loading: boolean) => void;
  togglePlay: () => void;
  setProgress: (seconds: number) => void;
  setDuration: (seconds: number) => void;
  seekTo: (seconds: number) => void;
  clearSeekTarget: () => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  setQuality: (q: AudioQuality) => void;
  setCrossfadeEnabled: (enabled: boolean) => void;
  setCrossfadeDuration: (seconds: number) => void;

  toggleShuffle: () => void;
  cycleRepeat: () => void;

  setStreamInfo: (info: StreamInfo) => void;
  clearPlayer: () => void;

  openFullscreenPlayer: (tab?: 'track' | 'lyrics' | 'queue') => void;
  closeFullscreenPlayer: () => void;
  setFullscreenTab: (tab: 'track' | 'lyrics' | 'queue') => void;

  // Right Side Panel (Spotify-style)
  sidePanelTab: 'queue' | 'lyrics' | null;
  openSidePanel: (tab: 'queue' | 'lyrics') => void;
  toggleSidePanel: (tab: 'queue' | 'lyrics') => void;
  closeSidePanel: () => void;
  setSidePanelTab: (tab: 'queue' | 'lyrics') => void;
}

let activeQueueFetchPromise: Promise<boolean> | null = null;
let activeFetchContextId = 0;

export const usePlayerStore = create<PlayerState>()(
  persist(
    (set, get) => ({
      currentTrack: null,
      streamInfo: null,
      queue: [],
      queueIndex: -1,
      isPlaying: false,
      isStreamLoading: false,
      progress: 0,
      duration: 0,
      volume: 0.7,
      isMuted: false,
      seekTarget: null,
      shuffle: false,
      repeat: 'off' as RepeatMode,
      isHiFi: false,
      quality: 'high' as AudioQuality,
      isWaveMode: false,
      waveType: 'personal',
      waveArtist: null,
      waveTrack: null,
      artistRadioPlayedCount: 0,
      trackRadioPlayedCount: 0,
      waveOptions: null,
      waveMood: null,
      waveShortcutId: null,
      waveShortcutTitle: null,
      waveColors: null,
      isFullscreenPlayerOpen: false,
      fullscreenTab: 'track',
      queueContext: null,
      isFetchingMoreQueue: false,
      crossfadeEnabled: false,
      crossfadeDuration: 5,

      setCrossfadeEnabled: (enabled) => set({ crossfadeEnabled: enabled }),
      setCrossfadeDuration: (seconds) =>
        set({ crossfadeDuration: Math.max(1, Math.min(12, Math.round(seconds))) }),

      setTrack: (track, streamInfo) => {
        activeFetchContextId++;
        activeQueueFetchPromise = null;
        set({
          currentTrack: track,
          streamInfo: streamInfo ?? null,
          progress: 0,
          seekTarget: null,
          duration: track.duration,
          isPlaying: true,
          isHiFi: streamInfo?.quality === 'Flac',
          isWaveMode: false,
          waveType: 'personal',
          waveArtist: null,
          waveTrack: null,
          waveShortcutId: null,
          waveShortcutTitle: null,
          waveColors: null,
          artistRadioPlayedCount: 0,
          trackRadioPlayedCount: 0,
          queueContext: null,
          isFetchingMoreQueue: false,
        });
      },

      setQueue: (tracks, startIndex = 0, context = null) => {
        activeFetchContextId++;
        activeQueueFetchPromise = null;
        set({
          queue: tracks,
          queueIndex: startIndex,
          currentTrack: tracks[startIndex] ?? null,
          progress: 0,
          seekTarget: null,
          isPlaying: true,
          isWaveMode: false,
          waveType: 'personal',
          waveArtist: null,
          waveTrack: null,
          waveShortcutId: null,
          waveShortcutTitle: null,
          waveColors: null,
          artistRadioPlayedCount: 0,
          trackRadioPlayedCount: 0,
          queueContext: context ?? null,
          isFetchingMoreQueue: false,
        });

        // If starting near the end of loaded tracks, proactively prefetch next page
        const remaining = tracks.length - (startIndex + 1);
        if (context?.hasNext && remaining <= 5) {
          get().loadMoreQueueTracks().catch((err) =>
            console.warn('[playerStore] Initial prefetch error:', err)
          );
        }
      },

      appendToQueue: (tracks, cursorUpdate) =>
        set((state) => {
          if (!tracks || tracks.length === 0) return state;
          const existingIds = new Set(state.queue.map((t) => String(t.id)));
          const newTracks = tracks.filter((t) => !existingIds.has(String(t.id)));
          if (newTracks.length === 0 && !cursorUpdate) return state;
          const nextQueue = [...state.queue, ...newTracks];
          return {
            queue: nextQueue,
            queueContext: state.queueContext
              ? {
                  ...state.queueContext,
                  offset: Math.max(state.queueContext.offset, nextQueue.length),
                  cursor: cursorUpdate && 'cursor' in cursorUpdate ? cursorUpdate.cursor : state.queueContext.cursor,
                  hasNext:
                    cursorUpdate && typeof cursorUpdate.hasNext === 'boolean'
                      ? cursorUpdate.hasNext
                      : state.queueContext.total
                      ? nextQueue.length < state.queueContext.total
                      : state.queueContext.allTrackIds
                      ? nextQueue.length < state.queueContext.allTrackIds.length
                      : state.queueContext.hasNext,
                }
              : null,
          };
        }),

      playQueueTrack: (index: number) => {
        const { queue } = get();
        if (index >= 0 && index < queue.length) {
          set({
            queueIndex: index,
            currentTrack: queue[index],
            progress: 0,
            seekTarget: null,
            isPlaying: true,
          });
          const remaining = queue.length - (index + 1);
          if (remaining <= 5 && get().queueContext?.hasNext) {
            get().loadMoreQueueTracks().catch(() => {});
          }
        }
      },

      loadMoreQueueTracks: async () => {
        if (activeQueueFetchPromise) {
          return activeQueueFetchPromise;
        }

        const { queueContext } = get();
        if (!queueContext || !queueContext.hasNext) return false;

        const thisFetchContextId = activeFetchContextId;
        set({ isFetchingMoreQueue: true });

        activeQueueFetchPromise = (async () => {
          try {
            if (queueContext.type === 'favourites') {
              const currentOffset = queueContext.offset ?? get().queue.length;
              const res = await getLikedTracks(currentOffset, 50);
              if (activeFetchContextId !== thisFetchContextId) return false;

              if (res?.items && res.items.length > 0) {
                const freshQueue = get().queue;
                const existingIds = new Set(freshQueue.map((t) => String(t.id)));
                const newTracks = res.items.filter((t) => !existingIds.has(String(t.id)));
                const nextQueue = [...freshQueue, ...newTracks];
                const nextOffset = currentOffset + 50;
                const hasNext = res.has_next;
                set((state) => ({
                  queue: nextQueue,
                  queueContext: state.queueContext
                    ? {
                        ...state.queueContext,
                        offset: nextOffset,
                        hasNext,
                        total: res.total,
                      }
                    : null,
                }));
                return newTracks.length > 0;
              } else {
                set((state) => ({
                  queueContext: state.queueContext ? { ...state.queueContext, hasNext: false } : null,
                }));
                return false;
              }
            } else if (queueContext.type === 'playlist') {
              let allTrackIds = queueContext.allTrackIds;
              if (!allTrackIds || allTrackIds.length === 0) {
                if (queueContext.id) {
                  try {
                    const pl = await getPlaylist(Number(queueContext.id));
                    if (pl?.track_ids && pl.track_ids.length > 0) {
                      allTrackIds = pl.track_ids.map(String);
                      if (activeFetchContextId === thisFetchContextId) {
                        set((state) => ({
                          queueContext: state.queueContext
                            ? { ...state.queueContext, allTrackIds }
                            : null,
                        }));
                      }
                    }
                  } catch (e) {
                    console.error('[playerStore] Failed to resolve playlist track_ids:', e);
                  }
                }
              }

              if (allTrackIds && allTrackIds.length > 0) {
                const currentOffset = queueContext.offset ?? get().queue.length;
                const nextSlice = allTrackIds.slice(currentOffset, currentOffset + 50);
                if (nextSlice.length > 0) {
                  const res = await getTracksByIds(nextSlice);
                  if (activeFetchContextId !== thisFetchContextId) return false;

                  if (res && res.length > 0) {
                    const freshQueue = get().queue;
                    const existingIds = new Set(freshQueue.map((t) => String(t.id)));
                    const newTracks = res.filter((t) => !existingIds.has(String(t.id)));
                    const nextQueue = [...freshQueue, ...newTracks];
                    const nextOffset = currentOffset + nextSlice.length;
                    const hasNext = nextOffset < allTrackIds.length;
                    set((state) => ({
                      queue: nextQueue,
                      queueContext: state.queueContext
                        ? {
                            ...state.queueContext,
                            offset: nextOffset,
                            hasNext,
                            allTrackIds,
                          }
                        : null,
                    }));
                    return newTracks.length > 0;
                  }
                } else {
                  set((state) => ({
                    queueContext: state.queueContext ? { ...state.queueContext, hasNext: false } : null,
                  }));
                  return false;
                }
              }
            } else if (queueContext.type === 'artist' && queueContext.id != null) {
              const res = await getArtistPopularTracks(
                Number(queueContext.id),
                queueContext.cursor ?? null,
                25
              );
              if (activeFetchContextId !== thisFetchContextId) return false;

              if (res?.tracks && res.tracks.length > 0) {
                const freshQueue = get().queue;
                const existingIds = new Set(freshQueue.map((t) => String(t.id)));
                const newTracks = res.tracks.filter((t) => !existingIds.has(String(t.id)));
                const nextQueue = [...freshQueue, ...newTracks];
                set((state) => ({
                  queue: nextQueue,
                  queueContext: state.queueContext
                    ? {
                        ...state.queueContext,
                        offset: nextQueue.length,
                        hasNext: res.hasMoreTracks,
                        cursor: res.endCursor ?? null,
                      }
                    : null,
                }));
                return newTracks.length > 0;
              } else {
                set((state) => ({
                  queueContext: state.queueContext ? { ...state.queueContext, hasNext: false } : null,
                }));
                return false;
              }
            }
            return false;
          } catch (err) {
            console.error('[playerStore] Failed to load more queue tracks:', err);
            return false;
          } finally {
            if (activeFetchContextId === thisFetchContextId) {
              set({ isFetchingMoreQueue: false });
            }
            activeQueueFetchPromise = null;
          }
        })();

        return activeQueueFetchPromise;
      },

      startWave: (initialTracks, options, shortcutId, colors, shortcutTitle) => {
        activeFetchContextId++;
        activeQueueFetchPromise = null;
        const firstTrack = initialTracks[0] ?? null;
        const isSameTrack = firstTrack !== null && get().currentTrack?.id === firstTrack.id;
        set({
          isWaveMode: true,
          waveType: 'personal',
          waveArtist: null,
          waveTrack: null,
          waveShortcutId: shortcutId ?? null,
          waveShortcutTitle: shortcutTitle ?? null,
          waveColors: colors ?? null,
          artistRadioPlayedCount: 0,
          trackRadioPlayedCount: 0,
          waveOptions: options ?? { popular: null, mood: 'energy:0.5,fun:0.5' },
          queue: initialTracks,
          queueIndex: 0,
          currentTrack: firstTrack,
          progress: 0,
          seekTarget: isSameTrack ? 0 : null,
          isPlaying: true,
          queueContext: null,
          isFetchingMoreQueue: false,
        });
      },

      startArtistWave: (artist, initialTracks) => {
        activeFetchContextId++;
        activeQueueFetchPromise = null;
        let resolvedArtist = { ...artist };
        if (!resolvedArtist.palette || !resolvedArtist.imageUrl) {
          const match = initialTracks
            .flatMap((t) => t.artists || [])
            .find((a) => String(a.id) === String(artist.id));
          if (match) {
            if (!resolvedArtist.palette && match.palette) {
              resolvedArtist.palette = match.palette;
            }
            if (!resolvedArtist.imageUrl && match.image_url) {
              resolvedArtist.imageUrl = match.image_url;
            }
          }
        }

        const firstTrack = initialTracks[0] ?? null;
        const isSameTrack = firstTrack !== null && get().currentTrack?.id === firstTrack.id;
        set({
          isWaveMode: true,
          waveType: 'artist',
          waveArtist: resolvedArtist,
          waveTrack: null,
          waveShortcutId: null,
          waveShortcutTitle: null,
          waveColors: null,
          artistRadioPlayedCount: 0,
          trackRadioPlayedCount: 0,
          waveOptions: null,
          queue: initialTracks,
          queueIndex: 0,
          currentTrack: firstTrack,
          progress: 0,
          seekTarget: isSameTrack ? 0 : null,
          isPlaying: true,
          queueContext: null,
          isFetchingMoreQueue: false,
        });
      },

      startTrackWave: (track, initialTracks) => {
        activeFetchContextId++;
        activeQueueFetchPromise = null;
        let resolvedTrack = { ...track };
        if (!resolvedTrack.palette || !resolvedTrack.imageUrl) {
          const match = initialTracks.find((t) => String(t.id) === String(track.id));
          if (match) {
            if (!resolvedTrack.palette && match.palette) {
              resolvedTrack.palette = match.palette;
            }
            if (!resolvedTrack.imageUrl && match.cover_url) {
              resolvedTrack.imageUrl = match.cover_url;
            }
          }
        }

        const firstTrack = initialTracks[0] ?? null;
        const isSameTrack = firstTrack !== null && get().currentTrack?.id === firstTrack.id;
        set({
          isWaveMode: true,
          waveType: 'track',
          waveArtist: null,
          waveTrack: resolvedTrack,
          waveShortcutId: null,
          waveShortcutTitle: null,
          waveColors: null,
          artistRadioPlayedCount: 0,
          trackRadioPlayedCount: 0,
          waveOptions: null,
          queue: initialTracks,
          queueIndex: 0,
          currentTrack: firstTrack,
          progress: 0,
          seekTarget: isSameTrack ? 0 : null,
          isPlaying: true,
          queueContext: null,
          isFetchingMoreQueue: false,
        });
      },

      startTrackRadio: async (track: Track) => {
        try {
          const res = await getTrackRadio(track.id, 0, 25);
          if (res?.tracks && res.tracks.length > 0) {
            let tracksToPlay = res.tracks;
            if (!tracksToPlay.some((t) => String(t.id) === String(track.id))) {
              tracksToPlay = [track, ...tracksToPlay];
            }
            get().startTrackWave(
              {
                id: track.id,
                title: track.title,
                artist: track.artist,
                artistId: track.artist_id ?? track.artists?.[0]?.id,
                imageUrl: track.cover_url,
                palette: track.palette,
              },
              tracksToPlay
            );
          }
        } catch (err) {
          console.error('[playerStore] Failed to start track radio:', err);
        }
      },

      setWaveOptions: (options) =>
        set({
          waveOptions: options,
        }),

      setWaveMood: (mood) => {
        set({ waveMood: mood, waveColors: null, waveShortcutTitle: null });
        if (typeof document !== 'undefined') {
          const rgb = mood?.activeRgb ?? '112, 220, 85';
          document.documentElement.style.setProperty('--wave-mood-rgb', rgb);
        }
      },

      addToQueue: (track) =>
        set((state) => ({
          queue: [...state.queue, track],
        })),

      removeFromQueue: (index) =>
        set((state) => {
          const newQueue = [...state.queue];
          newQueue.splice(index, 1);
          return { queue: newQueue };
        }),

      nextTrack: async (isSkipped?: boolean | unknown) => {
        const {
          queue,
          queueIndex,
          shuffle,
          repeat,
          isWaveMode,
          waveType,
          waveArtist,
          waveTrack,
          artistRadioPlayedCount,
          trackRadioPlayedCount,
          currentTrack,
          progress,
          waveOptions,
        } = get();
        if (queue.length === 0 && !isWaveMode) return;

        const skipped = typeof isSkipped === 'boolean' ? isSkipped : true;

        // If in artist wave mode:
        if (isWaveMode && waveType === 'artist' && waveArtist) {
          const nextPlayedCount = artistRadioPlayedCount + 1;
          set({ artistRadioPlayedCount: nextPlayedCount });

          // If remaining tracks in queue <= 5, fetch more tracks with cursor = nextPlayedCount
          const remainingInQueue = queue.length - (queueIndex + 1);
          if (remainingInQueue <= 5) {
            getArtistRadio(waveArtist.id, nextPlayedCount, 25)
              .then((res) => {
                if (res?.tracks && res.tracks.length > 0) {
                  const currentQueue = get().queue;
                  const tailIds = new Set(currentQueue.slice(-15).map((t) => t.id));
                  const toAdd = res.tracks.filter((t) => !tailIds.has(t.id) && !isTrackHidden(t));
                  if (toAdd.length > 0) {
                    set((state) => ({ queue: [...state.queue, ...toAdd] }));
                  }
                }
              })
              .catch((err) => console.warn('[ArtistRadio] Failed to fetch next wave tracks:', err));
          }
        } else if (isWaveMode && waveType === 'track' && waveTrack) {
          const nextPlayedCount = (trackRadioPlayedCount || 0) + 1;
          set({ trackRadioPlayedCount: nextPlayedCount });

          // If remaining tracks in queue <= 5, fetch more tracks with cursor = nextPlayedCount
          const remainingInQueue = queue.length - (queueIndex + 1);
          if (remainingInQueue <= 5) {
            getTrackRadio(waveTrack.id, nextPlayedCount, 25)
              .then((res) => {
                if (res?.tracks && res.tracks.length > 0) {
                  const currentQueue = get().queue;
                  const tailIds = new Set(currentQueue.slice(-15).map((t) => t.id));
                  const toAdd = res.tracks.filter((t) => !tailIds.has(t.id) && !isTrackHidden(t));
                  if (toAdd.length > 0) {
                    set((state) => ({ queue: [...state.queue, ...toAdd] }));
                  }
                }
              })
              .catch((err) => console.warn('[TrackRadio] Failed to fetch next wave tracks:', err));
          }
        } else if (isWaveMode && currentTrack) {
          // Standard personal wave replenishment
          const contentInput: PersonalWaveContentInput = {
            trackId: String(currentTrack.id),
            trackDuration: Math.max(0, Math.round(currentTrack.duration)),
            playDuration: Math.max(0, Math.round(progress)),
            isSkipped: skipped,
          };

          const waveTypeParam = get().waveMood?.discovery === 'favorite' ? 'FAVTRACKS' : null;
          getPersonalWave(contentInput, 2, waveOptions, 'AMAZME', waveTypeParam)
            .then((newTracks) => {
              if (newTracks && newTracks.length > 0) {
                const currentQueue = get().queue;
                const tailIds = new Set(currentQueue.slice(-10).map((t) => t.id));
                const toAdd = newTracks.filter((t) => !tailIds.has(t.id) && !isTrackHidden(t));
                if (toAdd.length > 0) {
                  set((state) => ({ queue: [...state.queue, ...toAdd] }));
                }
              }
            })
        }

        let nextIndex: number;
        if (repeat === 'one') {
          nextIndex = queueIndex;
        } else if (shuffle) {
          nextIndex = Math.floor(Math.random() * queue.length);
        } else {
          nextIndex = queueIndex + 1;
          if (nextIndex >= queue.length) {
            if (isWaveMode) {
              if (waveType === 'artist' && waveArtist) {
                // End of artist radio queue reached, fetch synchronously
                try {
                  const res = await getArtistRadio(waveArtist.id, get().artistRadioPlayedCount, 25);
                  if (res?.tracks && res.tracks.length > 0) {
                    const currentQueue = get().queue;
                    const tailIds = new Set(currentQueue.slice(-15).map((t) => t.id));
                    const newTracks = res.tracks.filter((t) => !tailIds.has(t.id));
                    const toUse = newTracks.length > 0 ? newTracks : res.tracks;
                    set({
                      queue: [...currentQueue, ...toUse],
                      queueIndex: currentQueue.length,
                      currentTrack: toUse[0],
                      progress: 0,
                      isPlaying: true,
                    });
                    return;
                  }
                } catch (e) {
                  console.error('[ArtistRadio] End of queue fetch failed:', e);
                }
              } else if (waveType === 'track' && waveTrack) {
                // End of track radio queue reached, fetch synchronously
                try {
                  const res = await getTrackRadio(waveTrack.id, get().trackRadioPlayedCount || 0, 25);
                  if (res?.tracks && res.tracks.length > 0) {
                    const currentQueue = get().queue;
                    const tailIds = new Set(currentQueue.slice(-15).map((t) => t.id));
                    const newTracks = res.tracks.filter((t) => !tailIds.has(t.id));
                    const toUse = newTracks.length > 0 ? newTracks : res.tracks;
                    set({
                      queue: [...currentQueue, ...toUse],
                      queueIndex: currentQueue.length,
                      currentTrack: toUse[0],
                      progress: 0,
                      isPlaying: true,
                    });
                    return;
                  }
                } catch (e) {
                  console.error('[TrackRadio] End of queue fetch failed:', e);
                }
              } else {
                // If we reached the end of the queue in wave mode, fetch synchronously
                try {
                  const contentInput: PersonalWaveContentInput | null = currentTrack
                    ? {
                        trackId: String(currentTrack.id),
                        trackDuration: Math.max(0, Math.round(currentTrack.duration)),
                        playDuration: Math.max(0, Math.round(progress)),
                        isSkipped: skipped,
                      }
                    : null;
                  const newTracks = await getPersonalWave(contentInput, 1, waveOptions);
                  const validTracks = newTracks?.filter((t) => !isTrackHidden(t)) ?? [];
                  if (validTracks.length > 0) {
                    const currentQueue = get().queue;
                    set({
                      queue: [...currentQueue, ...validTracks],
                      queueIndex: currentQueue.length,
                      currentTrack: validTracks[0],
                      progress: 0,
                      seekTarget: null,
                      isPlaying: true,
                    });
                    return;
                  }
                } catch (e) {
                  console.error('[PersonalWave] End of queue fetch failed:', e);
                }
              }
            } else if (get().queueContext?.hasNext) {
              // End of queue reached in paginated source: await next page!
              await get().loadMoreQueueTracks();
              const updatedQueue = get().queue;
              if (nextIndex < updatedQueue.length) {
                set({
                  queueIndex: nextIndex,
                  currentTrack: updatedQueue[nextIndex],
                  progress: 0,
                  seekTarget: null,
                  isPlaying: true,
                });
                const remainingAfter = updatedQueue.length - (nextIndex + 1);
                if (remainingAfter <= 5 && get().queueContext?.hasNext) {
                  get().loadMoreQueueTracks().catch(() => {});
                }
                return;
              }
            }

            if (repeat === 'all') {
              nextIndex = 0;
            } else {
              set({ isPlaying: false, seekTarget: null });
              return;
            }
          }
        }

        const currentQueue = get().queue;
        set({
          queueIndex: nextIndex,
          currentTrack: currentQueue[nextIndex],
          progress: 0,
          seekTarget: null,
          isPlaying: true,
        });

        // Proactively prefetch more tracks when remaining tracks <= 5
        const remainingInQueue = currentQueue.length - (nextIndex + 1);
        if (remainingInQueue <= 5 && get().queueContext?.hasNext) {
          get().loadMoreQueueTracks().catch((err) =>
            console.warn('[playerStore] Proactive queue fetch error:', err)
          );
        }
      },

      previousTrack: () => {
        const { queue, queueIndex, progress } = get();
        if (queue.length === 0) return;

        // If more than 3s into the track, restart it
        if (progress > 3) {
          set({ progress: 0, seekTarget: 0 });
          return;
        }

        const prevIndex = queueIndex > 0 ? queueIndex - 1 : queue.length - 1;
        set({
          queueIndex: prevIndex,
          currentTrack: queue[prevIndex],
          progress: 0,
          seekTarget: null,
          isPlaying: true,
        });
      },

      setIsPlaying: (playing) => set({ isPlaying: playing }),
      togglePlay: () => set((state) => ({ isPlaying: !state.isPlaying })),
      setProgress: (seconds) => set({ progress: seconds }),
      setDuration: (seconds) => set({ duration: seconds }),
      // User-initiated seek: update both display and signal the audio element
      seekTo: (seconds) => set({ progress: seconds, seekTarget: seconds }),
      clearSeekTarget: () => set({ seekTarget: null }),

      setVolume: (volume) => set({ volume: Math.max(0, Math.min(1, volume)), isMuted: false }),
      toggleMute: () => set((state) => ({ isMuted: !state.isMuted })),
      setQuality: (q) => set({ quality: q }),

      toggleShuffle: () => set((state) => ({ shuffle: !state.shuffle })),
      cycleRepeat: () =>
        set((state) => {
          const modes: RepeatMode[] = ['off', 'all', 'one'];
          const currentIdx = modes.indexOf(state.repeat);
          return { repeat: modes[(currentIdx + 1) % modes.length] };
        }),

      setStreamInfo: (info) =>
        set({
          streamInfo: info,
          isHiFi: info.quality === 'Flac',
        }),

      setIsStreamLoading: (loading) => set({ isStreamLoading: loading }),

      clearPlayer: () =>
        set({
          currentTrack: null,
          streamInfo: null,
          queue: [],
          queueIndex: -1,
          isPlaying: false,
          isStreamLoading: false,
          progress: 0,
          duration: 0,
          isWaveMode: false,
          waveType: 'personal',
          waveArtist: null,
          waveShortcutId: null,
          waveColors: null,
          artistRadioPlayedCount: 0,
        }),

      openFullscreenPlayer: (tab = 'track') =>
        set({ isFullscreenPlayerOpen: true, fullscreenTab: tab }),

      closeFullscreenPlayer: () =>
        set({ isFullscreenPlayerOpen: false }),

      setFullscreenTab: (tab) =>
        set({ fullscreenTab: tab }),

      // Right Side Panel
      sidePanelTab: null,
      openSidePanel: (tab) => set({ sidePanelTab: tab }),
      toggleSidePanel: (tab) =>
        set((state) => ({ sidePanelTab: state.sidePanelTab === tab ? null : tab })),
      closeSidePanel: () => set({ sidePanelTab: null }),
      setSidePanelTab: (tab) => set({ sidePanelTab: tab }),
    }),
    {
      name: 'zvuk-player',
      partialize: (state) => ({
        // Preferences
        volume: state.volume,
        isMuted: state.isMuted,
        shuffle: state.shuffle,
        repeat: state.repeat,
        quality: state.quality,
        crossfadeEnabled: state.crossfadeEnabled,
        crossfadeDuration: state.crossfadeDuration,
        sidePanelTab: state.sidePanelTab,

        // Playback state & Queue
        currentTrack: state.currentTrack,
        queue: state.queue,
        queueIndex: state.queueIndex,
        progress: state.progress,
        duration: state.duration,
        isHiFi: state.isHiFi,

        // Wave mode state
        isWaveMode: state.isWaveMode,
        waveType: state.waveType,
        waveArtist: state.waveArtist,
        waveTrack: state.waveTrack,
        artistRadioPlayedCount: state.artistRadioPlayedCount,
        trackRadioPlayedCount: state.trackRadioPlayedCount,
        waveOptions: state.waveOptions,
        waveMood: state.waveMood,
        waveShortcutId: state.waveShortcutId,
        waveShortcutTitle: state.waveShortcutTitle,
        waveColors: state.waveColors,

        // Queue context
        queueContext: state.queueContext,
      }),
      onRehydrateStorage: () => (state) => {
        if (state) {
          state.isPlaying = false;
          state.isStreamLoading = false;
          state.seekTarget = null;
          if (state.isWaveMode && state.queueContext) {
            state.queueContext = null;
          }
        }
      },
    }
  )
);

