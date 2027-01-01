import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  getPersonalWave,
  getArtistRadio,
  getTrackRadio,
  getLikedTracks,
  getLikedTrackIds,
  getTracksByIds,
  getPlaylist,
  getAlbum,
  getArtistPopularTracks,
  type Track,
  type StreamInfo,
  type Playlist,
  type PersonalWaveContentInput,
  type PersonalWaveOptions,
  type CompanionColors,
} from '../../api';
import { showToast } from '../../components/Toast';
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
  playRevision: number;
  shuffleHistory: number[];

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
let playIntentGeneration = 0;
let activeNextTrackSeq = 0;

export function beginPlayIntent(): number {
  return ++playIntentGeneration;
}

export function isPlayIntentCurrent(intentId: number): boolean {
  return intentId === playIntentGeneration;
}

export function shuffleArrayFisherYates<T>(items: readonly T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function orderTracksByIds(tracks: Track[], ids: readonly string[]): Track[] {
  const byId = new Map(tracks.map((t) => [String(t.id), t]));
  const ordered = ids.map((id) => byId.get(id)).filter((t): t is Track => Boolean(t));
  return ordered.length > 0 ? ordered : tracks;
}

function findNextSequentialIndex(
  queue: Track[],
  fromIndex: number
): number | null {
  for (let i = fromIndex + 1; i < queue.length; i++) {
    if (!isTrackHidden(queue[i])) return i;
  }
  return null;
}

function findFirstPlayableIndex(queue: Track[]): number {
  const idx = queue.findIndex((t) => !isTrackHidden(t));
  return idx >= 0 ? idx : 0;
}

function pickNextShuffleIndex(
  queue: Track[],
  currentIndex: number,
  isWaveMode: boolean
): number | null {
  if (queue.length <= 1) return null;
  if (isWaveMode) {
    const aheadUnplayed: number[] = [];
    for (let i = currentIndex + 1; i < queue.length; i++) {
      if (!isTrackHidden(queue[i])) aheadUnplayed.push(i);
    }
    if (aheadUnplayed.length > 0) {
      return aheadUnplayed[Math.floor(Math.random() * aheadUnplayed.length)];
    }
  }
  const nonHidden: number[] = [];
  const fallback: number[] = [];
  for (let i = 0; i < queue.length; i++) {
    if (i === currentIndex) continue;
    fallback.push(i);
    if (!isTrackHidden(queue[i])) nonHidden.push(i);
  }
  const pool = nonHidden.length > 0 ? nonHidden : fallback;
  if (pool.length === 0) return null;
  return pool[Math.floor(Math.random() * pool.length)];
}

export const usePlayerStore = create<PlayerState>()(
  persist(
    (set, get) => ({
      currentTrack: null,
      streamInfo: null,
      playRevision: 0,
      shuffleHistory: [],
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
        playIntentGeneration++;
        activeNextTrackSeq++;
        activeFetchContextId++;
        activeQueueFetchPromise = null;
        set((state) => ({
          currentTrack: track,
          streamInfo: streamInfo ?? null,
          queue: [track],
          queueIndex: 0,
          shuffleHistory: [],
          playRevision: state.playRevision + 1,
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
        }));
      },

      setQueue: (tracks, startIndex = 0, context = null) => {
        if (!tracks || tracks.length === 0) return;
        const safeIndex = Math.max(0, Math.min(startIndex, tracks.length - 1));
        playIntentGeneration++;
        activeNextTrackSeq++;
        activeFetchContextId++;
        activeQueueFetchPromise = null;
        set((state) => ({
          queue: tracks,
          queueIndex: safeIndex,
          currentTrack: tracks[safeIndex],
          shuffleHistory: [],
          playRevision: state.playRevision + 1,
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
        }));

        // If starting near the end of loaded tracks, proactively prefetch next page
        const remaining = tracks.length - (safeIndex + 1);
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
        const { queue, queueIndex, shuffle, shuffleHistory } = get();
        if (index >= 0 && index < queue.length) {
          playIntentGeneration++;
          activeNextTrackSeq++;
          const nextHistory =
            shuffle && queueIndex >= 0 && index !== queueIndex
              ? [...shuffleHistory, queueIndex].slice(-100)
              : shuffleHistory;
          set((state) => ({
            queueIndex: index,
            currentTrack: queue[index],
            shuffleHistory: nextHistory,
            playRevision: state.playRevision + 1,
            progress: 0,
            seekTarget: index === queueIndex ? 0 : null,
            isPlaying: true,
          }));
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
            const loadBatchByIds = async (allTrackIds: string[]) => {
              const currentOffset = queueContext.offset ?? get().queue.length;
              const nextSlice = allTrackIds.slice(currentOffset, currentOffset + 50);
              if (nextSlice.length === 0) {
                set((state) => ({
                  queueContext: state.queueContext ? { ...state.queueContext, hasNext: false } : null,
                }));
                return false;
              }
              const res = await getTracksByIds(nextSlice);
              if (activeFetchContextId !== thisFetchContextId) return false;

              if (res && res.length > 0) {
                const orderedRes = orderTracksByIds(res, nextSlice);
                const freshQueue = get().queue;
                const existingIds = new Set(freshQueue.map((t) => String(t.id)));
                const newTracks = orderedRes.filter((t) => !existingIds.has(String(t.id)));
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
                        total: state.queueContext.total ?? allTrackIds.length,
                      }
                    : null,
                }));
                return newTracks.length > 0;
              }
              return false;
            };

            if (queueContext.type === 'favourites') {
              if (queueContext.allTrackIds && queueContext.allTrackIds.length > 0) {
                return await loadBatchByIds(queueContext.allTrackIds.map(String));
              }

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
                return await loadBatchByIds(allTrackIds.map(String));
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
        if (!initialTracks || initialTracks.length === 0) return;
        playIntentGeneration++;
        activeNextTrackSeq++;
        activeFetchContextId++;
        activeQueueFetchPromise = null;
        const firstTrack = initialTracks[0];
        set((state) => ({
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
          shuffleHistory: [],
          playRevision: state.playRevision + 1,
          queueContext: null,
          isFetchingMoreQueue: false,
          progress: 0,
          seekTarget: null,
          isPlaying: true,
        }));
      },

      startArtistWave: (artist, initialTracks) => {
        if (!initialTracks || initialTracks.length === 0) return;
        playIntentGeneration++;
        activeNextTrackSeq++;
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

        const firstTrack = initialTracks[0];
        set((state) => ({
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
          shuffleHistory: [],
          playRevision: state.playRevision + 1,
          queueContext: null,
          isFetchingMoreQueue: false,
          progress: 0,
          seekTarget: null,
          isPlaying: true,
        }));
      },

      startTrackWave: (track, initialTracks) => {
        if (!initialTracks || initialTracks.length === 0) return;
        playIntentGeneration++;
        activeNextTrackSeq++;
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

        const firstTrack = initialTracks[0];
        set((state) => ({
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
          shuffleHistory: [],
          playRevision: state.playRevision + 1,
          queueContext: null,
          isFetchingMoreQueue: false,
          progress: 0,
          seekTarget: null,
          isPlaying: true,
        }));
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
          if (index < 0 || index >= state.queue.length) return state;
          const newQueue = [...state.queue];
          newQueue.splice(index, 1);

          const nextHistory = state.shuffleHistory
            .filter((idx) => idx !== index)
            .map((idx) => (idx > index ? idx - 1 : idx));

          if (newQueue.length === 0) {
            return {
              queue: [],
              queueIndex: -1,
              currentTrack: null,
              shuffleHistory: [],
              isPlaying: false,
              progress: 0,
              seekTarget: null,
              duration: 0,
              playRevision: state.playRevision + 1,
            };
          }

          if (index < state.queueIndex) {
            return {
              queue: newQueue,
              queueIndex: state.queueIndex - 1,
              shuffleHistory: nextHistory,
            };
          }

          if (index === state.queueIndex) {
            const nextIdx = Math.min(index, newQueue.length - 1);
            return {
              queue: newQueue,
              queueIndex: nextIdx,
              currentTrack: newQueue[nextIdx],
              shuffleHistory: nextHistory,
              progress: 0,
              seekTarget: null,
              playRevision: state.playRevision + 1,
            };
          }

          return { queue: newQueue, shuffleHistory: nextHistory };
        }),

      nextTrack: async (isSkipped?: boolean | unknown) => {
        const mySeq = ++activeNextTrackSeq;
        const myIntent = playIntentGeneration;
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
          waveMood,
        } = get();
        if (queue.length === 0 && !isWaveMode) return;

        const skipped = typeof isSkipped === 'boolean' ? isSkipped : true;
        const waveTypeParam = waveMood?.discovery === 'favorite' ? 'FAVTRACKS' : null;

        // Repeat current track only on natural track end; explicit manual skip still advances
        if (repeat === 'one' && !skipped && currentTrack) {
          set((state) => ({
            progress: 0,
            seekTarget: null,
            isPlaying: true,
            playRevision: state.playRevision + 1,
          }));
          return;
        }

        // Background wave/radio queue replenishment (guarded by playIntentGeneration)
        if (isWaveMode && waveType === 'artist' && waveArtist) {
          const nextPlayedCount = artistRadioPlayedCount + 1;
          set({ artistRadioPlayedCount: nextPlayedCount });

          const remainingInQueue = queue.length - (queueIndex + 1);
          if (remainingInQueue <= 5) {
            getArtistRadio(waveArtist.id, nextPlayedCount, 25)
              .then((res) => {
                if (!isPlayIntentCurrent(myIntent) || !get().isWaveMode) return;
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

          const remainingInQueue = queue.length - (queueIndex + 1);
          if (remainingInQueue <= 5) {
            getTrackRadio(waveTrack.id, nextPlayedCount, 25)
              .then((res) => {
                if (!isPlayIntentCurrent(myIntent) || !get().isWaveMode) return;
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
          const contentInput: PersonalWaveContentInput = {
            trackId: String(currentTrack.id),
            trackDuration: Math.max(0, Math.round(currentTrack.duration)),
            playDuration: Math.max(0, Math.round(progress)),
            isSkipped: skipped,
          };

          getPersonalWave(contentInput, 2, waveOptions, 'AMAZME', waveTypeParam)
            .then((newTracks) => {
              if (!isPlayIntentCurrent(myIntent) || !get().isWaveMode) return;
              if (newTracks && newTracks.length > 0) {
                const currentQueue = get().queue;
                const tailIds = new Set(currentQueue.slice(-10).map((t) => t.id));
                const toAdd = newTracks.filter((t) => !tailIds.has(t.id) && !isTrackHidden(t));
                if (toAdd.length > 0) {
                  set((state) => ({ queue: [...state.queue, ...toAdd] }));
                }
              }
            })
            .catch((err) => console.warn('[PersonalWave] Background replenish failed:', err));
        }

        let nextIndex: number | null = null;
        if (shuffle) {
          nextIndex = pickNextShuffleIndex(queue, queueIndex, isWaveMode);
          if (nextIndex === null && queue.length === 1 && !isWaveMode) {
            if (repeat === 'all' || skipped) {
              set((state) => ({
                queueIndex: 0,
                currentTrack: queue[0],
                progress: 0,
                seekTarget: null,
                isPlaying: true,
                playRevision: state.playRevision + 1,
              }));
              return;
            }
          }
        } else {
          nextIndex = findNextSequentialIndex(queue, queueIndex);
        }

        if (nextIndex === null) {
          if (isWaveMode) {
            if (waveType === 'artist' && waveArtist) {
              try {
                const res = await getArtistRadio(waveArtist.id, get().artistRadioPlayedCount, 25);
                if (activeNextTrackSeq !== mySeq || !isPlayIntentCurrent(myIntent)) return;
                if (res?.tracks && res.tracks.length > 0) {
                  const currentQueue = get().queue;
                  const tailIds = new Set(currentQueue.slice(-15).map((t) => t.id));
                  const nonHidden = res.tracks.filter((t) => !tailIds.has(t.id) && !isTrackHidden(t));
                  const toUse = nonHidden.length > 0 ? nonHidden : res.tracks.filter((t) => !isTrackHidden(t));
                  const finalBatch = toUse.length > 0 ? toUse : res.tracks;
                  set((state) => ({
                    queue: [...currentQueue, ...finalBatch],
                    queueIndex: currentQueue.length,
                    currentTrack: finalBatch[0],
                    progress: 0,
                    seekTarget: null,
                    isPlaying: true,
                    playRevision: state.playRevision + 1,
                  }));
                  return;
                }
              } catch (e) {
                console.error('[ArtistRadio] End of queue fetch failed:', e);
              }
            } else if (waveType === 'track' && waveTrack) {
              try {
                const res = await getTrackRadio(waveTrack.id, get().trackRadioPlayedCount || 0, 25);
                if (activeNextTrackSeq !== mySeq || !isPlayIntentCurrent(myIntent)) return;
                if (res?.tracks && res.tracks.length > 0) {
                  const currentQueue = get().queue;
                  const tailIds = new Set(currentQueue.slice(-15).map((t) => t.id));
                  const nonHidden = res.tracks.filter((t) => !tailIds.has(t.id) && !isTrackHidden(t));
                  const toUse = nonHidden.length > 0 ? nonHidden : res.tracks.filter((t) => !isTrackHidden(t));
                  const finalBatch = toUse.length > 0 ? toUse : res.tracks;
                  set((state) => ({
                    queue: [...currentQueue, ...finalBatch],
                    queueIndex: currentQueue.length,
                    currentTrack: finalBatch[0],
                    progress: 0,
                    seekTarget: null,
                    isPlaying: true,
                    playRevision: state.playRevision + 1,
                  }));
                  return;
                }
              } catch (e) {
                console.error('[TrackRadio] End of queue fetch failed:', e);
              }
            } else {
              try {
                const contentInput: PersonalWaveContentInput | null = currentTrack
                  ? {
                      trackId: String(currentTrack.id),
                      trackDuration: Math.max(0, Math.round(currentTrack.duration)),
                      playDuration: Math.max(0, Math.round(progress)),
                      isSkipped: skipped,
                    }
                  : null;
                const newTracks = await getPersonalWave(contentInput, 3, waveOptions, 'AMAZME', waveTypeParam);
                if (activeNextTrackSeq !== mySeq || !isPlayIntentCurrent(myIntent)) return;
                const validTracks = newTracks?.filter((t) => !isTrackHidden(t)) ?? [];
                const finalBatch = validTracks.length > 0 ? validTracks : (newTracks ?? []);
                if (finalBatch.length > 0) {
                  const currentQueue = get().queue;
                  set((state) => ({
                    queue: [...currentQueue, ...finalBatch],
                    queueIndex: currentQueue.length,
                    currentTrack: finalBatch[0],
                    progress: 0,
                    seekTarget: null,
                    isPlaying: true,
                    playRevision: state.playRevision + 1,
                  }));
                  return;
                }
              } catch (e) {
                console.error('[PersonalWave] End of queue fetch failed:', e);
              }
            }
          } else if (get().queueContext?.hasNext) {
            await get().loadMoreQueueTracks();
            if (activeNextTrackSeq !== mySeq || !isPlayIntentCurrent(myIntent)) return;
            const updatedQueue = get().queue;
            const nextAfterLoad = findNextSequentialIndex(updatedQueue, queueIndex);
            if (nextAfterLoad !== null && nextAfterLoad < updatedQueue.length) {
              set((state) => ({
                queueIndex: nextAfterLoad,
                currentTrack: updatedQueue[nextAfterLoad],
                progress: 0,
                seekTarget: null,
                isPlaying: true,
                playRevision: state.playRevision + 1,
              }));
              const remainingAfter = updatedQueue.length - (nextAfterLoad + 1);
              if (remainingAfter <= 5 && get().queueContext?.hasNext) {
                get().loadMoreQueueTracks().catch(() => {});
              }
              return;
            }
          }

          if (repeat === 'all' && queue.length > 0) {
            nextIndex = findFirstPlayableIndex(queue);
          } else {
            set({ isPlaying: false, seekTarget: null });
            return;
          }
        }

        if (activeNextTrackSeq !== mySeq || !isPlayIntentCurrent(myIntent)) return;
        const currentQueue = get().queue;
        if (nextIndex === null || nextIndex < 0 || nextIndex >= currentQueue.length) {
          set({ isPlaying: false, seekTarget: null });
          return;
        }

        set((state) => ({
          queueIndex: nextIndex!,
          currentTrack: currentQueue[nextIndex!],
          shuffleHistory:
            shuffle && queueIndex >= 0 && nextIndex !== queueIndex
              ? [...state.shuffleHistory, queueIndex].slice(-100)
              : state.shuffleHistory,
          progress: 0,
          seekTarget: null,
          isPlaying: true,
          playRevision: state.playRevision + 1,
        }));

        // Proactively prefetch more tracks when remaining tracks <= 5
        const remainingInQueue = currentQueue.length - (nextIndex + 1);
        if (remainingInQueue <= 5 && get().queueContext?.hasNext) {
          get().loadMoreQueueTracks().catch((err) =>
            console.warn('[playerStore] Proactive queue fetch error:', err)
          );
        }
      },

      previousTrack: () => {
        const { queue, queueIndex, progress, shuffle, shuffleHistory, repeat, currentTrack } = get();
        if (queue.length === 0) {
          if (currentTrack) {
            set((state) => ({
              progress: 0,
              seekTarget: 0,
              isPlaying: true,
              playRevision: state.playRevision + 1,
            }));
          }
          return;
        }

        activeNextTrackSeq++;

        // If more than 3s into the track, restart it from 0 and ensure playback
        if (progress > 3) {
          set({ progress: 0, seekTarget: 0, isPlaying: true });
          return;
        }

        if (shuffle && shuffleHistory.length > 0) {
          const nextHistory = [...shuffleHistory];
          while (nextHistory.length > 0) {
            const candidate = nextHistory.pop()!;
            if (candidate >= 0 && candidate < queue.length && candidate !== queueIndex) {
              set((state) => ({
                queueIndex: candidate,
                currentTrack: queue[candidate],
                shuffleHistory: nextHistory,
                progress: 0,
                seekTarget: null,
                isPlaying: true,
                playRevision: state.playRevision + 1,
              }));
              return;
            }
          }
        }

        const prevIndex =
          queueIndex > 0
            ? queueIndex - 1
            : repeat === 'all' || queue.length > 1
            ? queue.length - 1
            : 0;

        set((state) => ({
          queueIndex: prevIndex,
          currentTrack: queue[prevIndex],
          progress: 0,
          seekTarget: prevIndex === queueIndex ? 0 : null,
          isPlaying: true,
          playRevision: state.playRevision + 1,
        }));
      },

      setIsPlaying: (playing) =>
        set((state) => {
          if (playing && !state.currentTrack) return state;
          return { isPlaying: playing };
        }),
      togglePlay: () =>
        set((state) => {
          if (!state.currentTrack) return state;
          return { isPlaying: !state.isPlaying };
        }),
      setProgress: (seconds) => set({ progress: seconds }),
      setDuration: (seconds) => set({ duration: seconds }),
      // User-initiated seek: update both display and signal the audio element
      seekTo: (seconds) => set({ progress: seconds, seekTarget: seconds }),
      clearSeekTarget: () => set({ seekTarget: null }),

      setVolume: (volume) => set({ volume: Math.max(0, Math.min(1, volume)), isMuted: false }),
      toggleMute: () => set((state) => ({ isMuted: !state.isMuted })),
      setQuality: (q) => set({ quality: q }),

      toggleShuffle: () => set((state) => ({ shuffle: !state.shuffle, shuffleHistory: [] })),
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

      clearPlayer: () => {
        playIntentGeneration++;
        activeNextTrackSeq++;
        activeFetchContextId++;
        activeQueueFetchPromise = null;
        set((state) => ({
          currentTrack: null,
          streamInfo: null,
          queue: [],
          queueIndex: -1,
          shuffleHistory: [],
          playRevision: state.playRevision + 1,
          isPlaying: false,
          isStreamLoading: false,
          progress: 0,
          seekTarget: null,
          duration: 0,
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
        }));
      },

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
          state.playRevision = 0;
          state.shuffleHistory = [];
          if (state.queue.length === 0) {
            state.queueIndex = -1;
          } else if (state.queueIndex < 0 || state.queueIndex >= state.queue.length) {
            state.queueIndex = state.currentTrack
              ? state.queue.findIndex((t) => String(t.id) === String(state.currentTrack?.id))
              : 0;
            if (state.queueIndex < 0) state.queueIndex = 0;
          }
          if (state.isWaveMode && state.queueContext) {
            state.queueContext = null;
          }
        }
      },
    }
  )
);

export type CollectionPlayResult = 'started' | 'empty' | 'cancelled' | 'error';

export async function playPlaylistById(
  id: number | string,
  options?: {
    shuffle?: boolean;
    prefetchedPlaylist?: Playlist | null;
    silent?: boolean;
  }
): Promise<CollectionPlayResult> {
  const intent = beginPlayIntent();
  const shuffle = Boolean(options?.shuffle);
  try {
    const pre = options?.prefetchedPlaylist;
    const hasAllPrefetchedTracks =
      Boolean(pre?.tracks && pre.tracks.length > 0) &&
      (!shuffle || !pre?.track_ids || pre.track_ids.length <= (pre.tracks?.length ?? 0));
    const full = hasAllPrefetchedTracks && pre ? pre : await getPlaylist(Number(id));
    if (!isPlayIntentCurrent(intent)) return 'cancelled';

    const allIds = full?.track_ids?.map(String) ?? [];
    if (shuffle && allIds.length > (full?.tracks?.length ?? 0)) {
      const shuffledIds = shuffleArrayFisherYates(allIds);
      const firstSlice = shuffledIds.slice(0, 50);
      const rawTracks = await getTracksByIds(firstSlice);
      if (!isPlayIntentCurrent(intent)) return 'cancelled';
      const firstTracks = orderTracksByIds(rawTracks || [], firstSlice);
      if (firstTracks.length > 0) {
        usePlayerStore.getState().setQueue(firstTracks, 0, {
          type: 'playlist',
          id: String(full.id),
          offset: firstSlice.length,
          hasNext: shuffledIds.length > firstSlice.length,
          total: shuffledIds.length,
          allTrackIds: shuffledIds,
        });
        return 'started';
      }
    }

    if (full?.tracks && full.tracks.length > 0) {
      const queueTracks = shuffle ? shuffleArrayFisherYates(full.tracks) : full.tracks;
      usePlayerStore.getState().setQueue(queueTracks, 0, {
        type: 'playlist',
        id: String(full.id),
        offset: full.tracks.length,
        total: full.track_ids?.length ?? full.track_count ?? full.tracks.length,
        hasNext: !shuffle && (full.track_ids?.length ?? 0) > full.tracks.length,
        allTrackIds: full.track_ids ? full.track_ids.map(String) : undefined,
      });
      return 'started';
    }

    if (!options?.silent) {
      showToast('В плейлисте нет доступных треков', 'info');
    }
    return 'empty';
  } catch (err) {
    if (!isPlayIntentCurrent(intent)) return 'cancelled';
    console.error('[playerStore] Failed to play playlist:', err);
    if (!options?.silent) {
      showToast('Не удалось загрузить плейлист', 'error');
    }
    return 'error';
  }
}

export async function playAlbumById(
  id: number | string,
  options?: {
    shuffle?: boolean;
    prefetchedTracks?: Track[] | null;
    emptyMessage?: string;
    errorMessage?: string;
    silent?: boolean;
  }
): Promise<CollectionPlayResult> {
  const intent = beginPlayIntent();
  const shuffle = Boolean(options?.shuffle);
  try {
    let tracks =
      options?.prefetchedTracks && options.prefetchedTracks.length > 0
        ? options.prefetchedTracks
        : null;
    if (!tracks) {
      const full = await getAlbum(Number(id));
      if (!isPlayIntentCurrent(intent)) return 'cancelled';
      tracks = full?.tracks ?? null;
    }

    if (tracks && tracks.length > 0) {
      const finalTracks = shuffle ? shuffleArrayFisherYates(tracks) : tracks;
      usePlayerStore.getState().setQueue(finalTracks, 0);
      return 'started';
    }

    if (!options?.silent) {
      showToast(options?.emptyMessage ?? 'В релизе нет доступных треков', 'info');
    }
    return 'empty';
  } catch (err) {
    if (!isPlayIntentCurrent(intent)) return 'cancelled';
    console.error('[playerStore] Failed to play album:', err);
    if (!options?.silent) {
      showToast(options?.errorMessage ?? 'Не удалось загрузить релиз', 'error');
    }
    return 'error';
  }
}

export async function playShuffledFavourites(options?: {
  fallbackTracks?: Track[];
  likedIds?: (string | number)[];
  silent?: boolean;
}): Promise<CollectionPlayResult> {
  const intent = beginPlayIntent();
  try {
    let allIds =
      options?.likedIds && options.likedIds.length > 0
        ? options.likedIds.map(String)
        : [];
    if (allIds.length === 0) {
      try {
        const fetchedIds = await getLikedTrackIds();
        if (!isPlayIntentCurrent(intent)) return 'cancelled';
        if (fetchedIds && fetchedIds.length > 0) {
          allIds = fetchedIds.map(String);
        }
      } catch (e) {
        console.warn('[playerStore] Failed to fetch liked track ids, falling back:', e);
      }
    }

    if (allIds.length > 0) {
      const shuffledIds = shuffleArrayFisherYates(allIds);
      const firstSlice = shuffledIds.slice(0, 50);
      const rawTracks = await getTracksByIds(firstSlice);
      if (!isPlayIntentCurrent(intent)) return 'cancelled';
      const firstTracks = orderTracksByIds(rawTracks || [], firstSlice);
      if (firstTracks.length > 0) {
        usePlayerStore.getState().setQueue(firstTracks, 0, {
          type: 'favourites',
          offset: firstSlice.length,
          hasNext: shuffledIds.length > firstSlice.length,
          total: shuffledIds.length,
          allTrackIds: shuffledIds,
        });
        return 'started';
      }
    }

    if (options?.fallbackTracks && options.fallbackTracks.length > 0) {
      const shuffled = shuffleArrayFisherYates(options.fallbackTracks);
      usePlayerStore.getState().setQueue(shuffled, 0, {
        type: 'favourites',
        offset: shuffled.length,
        hasNext: false,
        total: shuffled.length,
      });
      return 'started';
    }

    const res = await getLikedTracks(0, 50);
    if (!isPlayIntentCurrent(intent)) return 'cancelled';
    if (res?.items && res.items.length > 0) {
      const shuffled = shuffleArrayFisherYates(res.items);
      usePlayerStore.getState().setQueue(shuffled, 0, {
        type: 'favourites',
        offset: 50,
        hasNext: Boolean(res.has_next),
        total: res.total,
      });
      return 'started';
    }

    if (!options?.silent) {
      showToast('В избранном нет доступных треков', 'info');
    }
    return 'empty';
  } catch (err) {
    if (!isPlayIntentCurrent(intent)) return 'cancelled';
    console.error('[playerStore] Failed to shuffle favourites:', err);
    if (!options?.silent) {
      showToast('Не удалось перемешать любимые треки', 'error');
    }
    return 'error';
  }
}

