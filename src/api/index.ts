import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

export const isTauri = (): boolean =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri()) {
    throw new Error(`Приложение запущенно в обычном браузере. Выполните команду 'npm run tauri dev' для работы с Tauri IPC.`);
  }
  return tauriInvoke<T>(cmd, args);
}

// ─── Types ──────────────────────────────────────────────────────────────────

export interface UserProfile {
  id: number;
  username: string | null;
  email: string | null;
  avatar_url: string | null;
  subscription: Subscription | null;
}

export interface Subscription {
  is_prime: boolean;
  expiration_date: string | null;
  plan: string | null;
  is_active: boolean;
  is_hifi: boolean;
}

export interface TrackArtist {
  id: number;
  name: string;
  image_url?: string | null;
  palette?: string | null;
}

export interface Track {
  id: number;
  title: string;
  duration: number;
  artist: string;
  artist_id: number | null;
  artists?: TrackArtist[];
  album: string | null;
  album_id: number | null;
  cover_url: string | null;
  palette?: string | null;
  release_year: number | null;
  is_explicit: boolean;
  is_liked: boolean | null;
  has_flac: boolean;
}

export interface StreamInfo {
  url: string;
  quality: 'Low' | 'Mid' | 'High' | 'Flac';
  codec: string;
  bitrate: number | null;
  is_drm: boolean;
  license_url: string | null;
  sample_rate?: number | null;
  bit_depth?: number | null;
  channels?: number | null;
}

export interface StreamMetadata {
  codec: string;
  bitrate: number | null;
  sample_rate: number | null;
  bit_depth: number | null;
  channels: number | null;
}

export interface Album {
  id: number;
  title: string;
  artist: string;
  artist_id: number | null;
  artists?: TrackArtist[];
  cover_url: string | null;
  release_year: number | null;
  track_count: number;
  tracks: Track[] | null;
  is_liked: boolean | null;
}


export interface Artist {
  id: number;
  name: string;
  avatar_url: string | null;
  description: string | null;
  albums: Album[] | null;
  top_tracks: Track[] | null;
}

export interface ArtistGenre {
  id: string;
  name: string;
  rname?: string | null;
}

export interface ArtistRelease {
  id: number;
  title: string;
  date?: string | null;
  releaseType?: string | null;
  coverUrl?: string | null;
  palette?: string | null;
  explicit: boolean;
}

export interface RelatedArtist {
  id: number;
  title: string;
  imageUrl?: string | null;
  palette?: string | null;
}

export interface ArtistDetail {
  id: number;
  title: string;
  description?: string | null;
  imageUrl?: string | null;
  palette?: string | null;
  genres: ArtistGenre[];
  likesCount?: number | null;
  popularTracks: Track[];
  hasMorePopularTracks: boolean;
  popularTracksEndCursor?: string | null;
  allTrackIds: number[];
  actualRelease?: ArtistRelease | null;
  releases: ArtistRelease[];
  hasMoreReleases: boolean;
  endCursor?: string | null;
  relatedArtists: RelatedArtist[];
}

export interface ArtistReleasesPage {
  releases: ArtistRelease[];
  hasMoreReleases: boolean;
  endCursor?: string | null;
}

export interface ArtistPopularTracksPage {
  tracks: Track[];
  hasMoreTracks: boolean;
  endCursor?: string | null;
}

export interface ArtistRadioResult {
  cursor: number;
  tracks: Track[];
}


export interface Playlist {
  id: number;
  title: string;
  description: string | null;
  cover_url: string | null;
  cover_urls?: string[] | null;
  track_count: number;
  duration: number;
  is_editable: boolean;
  is_public?: boolean | null;
  owner: string | null;
  tracks: Track[] | null;
  track_ids?: string[] | null;
}

export interface ShortPlaylist {
  id: string;
  title: string;
}

export interface ShortPlaylistsPage {
  endCursor: string | null;
  hasNextPage: boolean;
}

export interface ShortPlaylistsResult {
  playlists: ShortPlaylist[];
  page: ShortPlaylistsPage;
}

export interface PlaylistItemInput {
  item_id: string;
  type: string;
}

export interface SearchResults {
  tracks: Track[];
  albums: Album[];
  artists: Artist[];
  playlists: Playlist[];
}

export interface AutocompleteResult {
  text: string;
  result_type: string;
  id: number | null;
}

export interface FlowState {
  tracks: Track[];
  session_id: string | null;
}

export interface PersonalWaveContentInput {
  trackId: string;
  trackDuration: number;
  playDuration: number;
  isSkipped: boolean;
}

export interface PersonalWaveOptions {
  popular?: number | string | null;
  mood?: string | null;
  situation?: string[] | null;
  language?: string | string[] | null;
  genre?: Record<string, unknown> | Record<string, unknown>[] | null;
  [key: string]: unknown;
}

export interface CompanionColors {
  backgroundDark?: string | null;
  backgroundShade?: string | null;
  background?: string | null;
  wavePause?: string | null;
  wavePlay?: string | null;
  surfaceAccent?: string | null;
  glowAccent?: string | null;
}

export interface CompanionImage {
  src: string;
  palette?: string | null;
  paletteBottom?: string | null;
}

export interface CompanionShortCutOption {
  key: string;
  value: string;
  type: string;
}

export interface CompanionWaveAppearance {
  fillMode?: number | null;
  shapeBlend?: number | null;
  baseFrequency?: number | null;
  edgeFrequencyMultiplier?: number | null;
  baseSpeed?: number | null;
  edgeAmplitude?: number | null;
  peakAmplitude?: number | null;
  edgeThickness?: number | null;
  peakThickness?: number | null;
  focusPosition?: number | null;
}

export interface CompanionWaveReaction {
  amplitudeResponse?: number | null;
  thicknessResponse?: number | null;
  rhythmicity?: number | null;
  fluidity?: number | null;
}

export interface CompanionShortCut {
  __typename: 'ShortCut';
  id: string;
  title: string;
  title_user?: string | null;
  type?: string | null;
  options?: CompanionShortCutOption[];
  visualization?: {
    id?: number | null;
    config?: {
      colors?: CompanionColors | null;
      animation?: {
        type?: string | null;
        wave?: {
          appearance?: CompanionWaveAppearance | null;
          reaction?: CompanionWaveReaction | null;
        } | null;
      } | null;
      texts?: {
        card_bottom?: string | null;
      } | null;
    } | null;
  } | null;
}

export interface CompanionArtist {
  __typename: 'Artist';
  id: string;
  title: string;
  image?: CompanionImage | null;
}

export interface CompanionRelease {
  __typename: 'Release';
  id: string;
  title: string;
  trackCount?: number | null;
  image?: CompanionImage | null;
}

export interface CompanionPlaylist {
  __typename: 'Playlist';
  id: string;
  title: string;
  trackCount?: number | null;
  generativeMeta?: {
    generativeCover?: {
      medium?: {
        text?: string | null;
      } | null;
    } | null;
  } | null;
  image?: CompanionImage | null;
}

export type CompanionContent =
  | CompanionShortCut
  | CompanionArtist
  | CompanionRelease
  | CompanionPlaylist;

export interface CompanionItem {
  cardId: string;
  cardType: string;
  position: number;
  isReassigned: boolean;
  presentation?: {
    explanation?: string | null;
    colors?: CompanionColors | null;
  } | null;
  content?: CompanionContent | null;
}

export interface TunerSettings {
  energy: number;
  discovery: number;
  mood: number;
  popularity: number;
}

export interface CollectionPage<T> {
  items: T[];
  total: number;
  has_next: boolean;
  offset: number;
}

export interface LyricsInfo {
  lyrics: string;
  is_synced: boolean;
  translation?: string | null;
}

export interface MusicRecommendationItem {
  itemType: 'Playlist' | 'Release' | 'Artist' | 'FavoriteTracks' | 'PersonalWave' | string;
  id: string;
  title: string;
  subtitle: string | null;
  imageUrl: string | null;
  palette: string | null;
  explicit: boolean;
  trackCount: number | null;
}

export interface ListeningHistoryItem {
  last_listening_dttm?: string | null;
  track: Track;
}

export interface RecentItem {
  id: string;
  itemType:
    | 'Artist'
    | 'Podcast'
    | 'Book'
    | 'Playlist'
    | 'FavoriteTracks'
    | 'Release'
    | 'RadioArtist'
    | 'PersonalWave'
    | 'RadioTrack'
    | 'EditorialWave'
    | 'RadioStation'
    | string;
  title: string;
  subtitle: string | null;
  imageUrl: string | null;
  coverUrls?: string[] | null;
  palette: string | null;
  explicit: boolean;
  lastListeningDttm?: string | null;
  artistId?: string | null;
  artists?: TrackArtist[];
  isWave?: boolean | null;
}

// ─── User Statistics ────────────────────────────────────────────────────────

export interface ListeningContentTypeStat {
  contentType: 'MUSIC' | 'PODCAST' | 'AUDIOBOOK' | string;
  listeningTime: number; // in minutes
}

export interface TopArtistStat {
  id?: string | null;
  title: string;
  imageUrl?: string | null;
  palette?: string | null;
  listeningTime: number; // in minutes
}

export interface TopTrackStat {
  id?: string | null;
  title: string;
  artistName?: string | null;
  artistId?: string | null;
  coverUrl?: string | null;
  palette?: string | null;
  duration?: number | null;
  listeningTime: number; // in minutes
}

export interface TopGenreStat {
  id?: string | null;
  name: string;
  rname?: string | null;
  playlistId?: string | null;
  listeningTime: number; // in minutes
}

export interface PlatformStatisticsData {
  app: 'ALL' | 'APP' | 'DEVICES' | 'WEB' | 'AUTO' | 'OKKO' | string;
  listeningStats: ListeningContentTypeStat[];
  topArtistsStats: TopArtistStat[];
  topTracksStats: TopTrackStat[];
  topGenresStats: TopGenreStat[];
  totalListeningTime: number; // in minutes
}

export interface PeriodStatisticsData {
  period: 'WEEK' | 'MONTH' | 'YEAR' | string;
  data: PlatformStatisticsData[];
}

export interface UserStatisticsSegment {
  title: string;
  subtitle?: string | null;
}

export interface UserStatisticsResponse {
  updateDatetime?: string | null;
  segment?: UserStatisticsSegment | null;
  statistics: PeriodStatisticsData[];
}


// ─── API Functions ──────────────────────────────────────────────────────────

// Auth & Sber ID
export const loginWithToken = (token: string) =>
  invoke<UserProfile>('login_with_token', { token });

export const openSberIdLogin = () =>
  invoke<void>('open_sber_id_login');

export const openBrowserLogin = () =>
  invoke<void>('open_browser_login');

export const closeSberidWindow = () =>
  invoke<void>('close_sberid_window');

export const checkAuthStatus = () =>
  invoke<UserProfile | null>('check_auth_status');

export const getSubscription = () =>
  invoke<Subscription | null>('get_subscription');

export const logout = () =>
  invoke<void>('logout');

export const resetSberIdSession = () =>
  invoke<void>('reset_sber_id_session');

export const getUserStatistics = () =>
  invoke<UserStatisticsResponse | null>('get_user_statistics');

// Tracks, Albums & Artists
export const getTrack = (id: number) =>
  invoke<Track>('get_track', { id });

export const getTracksByIds = (ids: (string | number)[]) =>
  invoke<Track[]>('get_tracks_by_ids', { ids: ids.map(String) });

export const getAlbum = (id: number) =>
  invoke<Album>('get_album', { id });

export const getArtist = (id: number) =>
  invoke<ArtistDetail>('get_artist', { id });

export const getArtistReleases = (id: number, cursor?: string, limit?: number) =>
  invoke<ArtistReleasesPage>('get_artist_releases', { id, cursor, limit });

export const getArtistPopularTracks = (id: number, cursor?: string | null, limit?: number) =>
  invoke<ArtistPopularTracksPage>('get_artist_popular_tracks', { id, cursor, limit });

export const getStreamUrl = (id: number, quality: string, forceRefresh = false) =>
  invoke<StreamInfo>('get_stream_url', { id, quality, forceRefresh });

export const prefetchStreamUrl = (id: number, quality: string) => {
  if (!isTauri()) return Promise.resolve();
  return invoke<void>('prefetch_stream_url', { id, quality });
};

export const probeStreamUrl = (url: string) =>
  invoke<StreamMetadata>('probe_stream_url', { url });

export const logPlaybackDebug = (message: string) => {
  if (!isTauri()) return;
  invoke<void>('log_playback_debug', { message }).catch(() => {});
};

export const getLyrics = (id: number) =>
  invoke<LyricsInfo | null>('get_lyrics', { id });

// Search
export const searchAll = (query: string) =>
  invoke<SearchResults>('search', { query });

export const autocomplete = (query: string) =>
  invoke<AutocompleteResult[]>('autocomplete', { query });

// Playlists
export const getPlaylist = (id: number) =>
  invoke<Playlist>('get_playlist', { id });

export const getUserPlaylists = (offset: number, limit: number) =>
  invoke<CollectionPage<Playlist>>('get_user_playlists', { offset, limit });

export const getEditorialPlaylists = () =>
  invoke<Playlist[]>('get_editorial_playlists');

export const getEditorialCollections = () =>
  invoke<Playlist[]>('get_editorial_collections');

export const createPlaylist = (title: string, description?: string) =>
  invoke<Playlist>('create_playlist', { title, description });

export const deletePlaylist = (id: number) =>
  invoke<void>('delete_playlist', { id });

export const getUserShortPlaylists = (limit = 15, offset?: string | null) =>
  invoke<ShortPlaylistsResult>('get_user_short_playlists', { limit, offset: offset || null });

export const addItemsToPlaylist = (
  id: string | number,
  items: PlaylistItemInput[] | (string | number)[]
) => {
  const formattedItems: PlaylistItemInput[] = items.map((it) => {
    if (typeof it === 'object' && it !== null && 'item_id' in it) {
      return it as PlaylistItemInput;
    }
    return { item_id: String(it), type: 'track' };
  });
  return invoke<void>('add_items_to_playlist', { id: String(id), items: formattedItems });
};

export const updatePlaylist = (
  id: string | number,
  name: string,
  isPublic: boolean,
  items: PlaylistItemInput[] | (string | number)[]
) => {
  const formattedItems: PlaylistItemInput[] = items.map((it) => {
    if (typeof it === 'object' && it !== null && 'item_id' in it) {
      return it as PlaylistItemInput;
    }
    return { item_id: String(it), type: 'track' };
  });
  return invoke<void>('update_playlist', {
    id: String(id),
    name,
    is_public: isPublic,
    items: formattedItems,
  });
};

export const addTrackToPlaylist = (playlistId: number, trackId: number) =>
  invoke<void>('add_track_to_playlist', { playlistId, trackId });

export const removeTrackFromPlaylist = (playlistId: number, trackId: number) =>
  invoke<void>('remove_track_from_playlist', { playlistId, trackId });

// Favourites
export const getLikedTracks = (offset: number, limit: number) =>
  invoke<CollectionPage<Track>>('get_liked_tracks', { offset, limit });

export const getLikedTrackIds = () =>
  invoke<number[]>('get_liked_track_ids');

export const getLikedAlbumIds = () =>
  invoke<number[]>('get_liked_album_ids');

export const getLikedAlbums = (offset: number, limit: number) =>
  invoke<CollectionPage<Album>>('get_liked_albums', { offset, limit });

export const likeTrack = (trackId: number) =>
  invoke<void>('like_track', { trackId });

export const unlikeTrack = (trackId: number) =>
  invoke<void>('unlike_track', { trackId });

export const likeAlbum = (albumId: number) =>
  invoke<void>('like_album', { albumId });

export const unlikeAlbum = (albumId: number) =>
  invoke<void>('unlike_album', { albumId });

export const getLikedArtistIds = () =>
  invoke<number[]>('get_liked_artist_ids');

export const likeArtist = (artistId: number) =>
  invoke<void>('like_artist', { artistId });

export const unlikeArtist = (artistId: number) =>
  invoke<void>('unlike_artist', { artistId });

// Dislikes / Hidden Collection
export const getDislikedTrackIds = () =>
  invoke<number[]>('get_disliked_track_ids');

export const getDislikedArtistIds = () =>
  invoke<number[]>('get_disliked_artist_ids');

export const dislikeTrack = (trackId: number) =>
  invoke<void>('dislike_track', { trackId });

export const undislikeTrack = (trackId: number) =>
  invoke<void>('undislike_track', { trackId });

export const dislikeArtist = (artistId: number) =>
  invoke<void>('dislike_artist', { artistId });

export const undislikeArtist = (artistId: number) =>
  invoke<void>('undislike_artist', { artistId });

// Recommendations / Sound Energy / Personal Wave
export const getPersonalWave = (
  contentInput?: PersonalWaveContentInput | null,
  first?: number | null,
  options?: PersonalWaveOptions | null,
  waveSrc?: string | null,
  waveType?: string | null,
  waveInput?: any
) =>
  invoke<Track[]>('get_personal_wave', {
    contentInput: contentInput ?? null,
    first: first ?? null,
    options: options ?? null,
    waveSrc: waveSrc ?? null,
    waveType: waveType ?? null,
    waveInput: waveInput ?? null,
  });

export const getFlow = (sessionId?: string) =>
  invoke<FlowState>('get_flow', { sessionId });

export const tuneFlow = (
  sessionId: string,
  energy: number,
  discovery: number,
  mood: number,
  popularity: number
) => invoke<FlowState>('tune_flow', { sessionId, energy, discovery, mood, popularity });

export const getMusicRecommendations = (limit?: number, offset?: number) =>
  invoke<MusicRecommendationItem[]>('get_music_recommendations', { limit, offset });

export const getCompanion = () =>
  invoke<CompanionItem[]>('get_companion');

export const getArtistRadio = (
  artistId: string | number,
  cursor?: number,
  limit?: number
) =>
  invoke<ArtistRadioResult>('get_artist_radio', {
    artistId: String(artistId),
    cursor: cursor ?? 0,
    limit: limit ?? 25,
  });

export const getTrackRadio = (
  trackId: string | number,
  cursor?: number,
  limit?: number
) =>
  invoke<ArtistRadioResult>('get_track_radio', {
    trackId: String(trackId),
    cursor: cursor ?? 0,
    limit: limit ?? 25,
  });

export const getListeningHistory = (limit?: number, offset?: number) =>
  invoke<ListeningHistoryItem[]>('get_listening_history', { limit, offset });

export const getListeningRecent = (limit?: number, offset?: number) =>
  invoke<RecentItem[]>('get_listening_recent', { limit, offset });

// Settings / Cache
export const getCacheLimitMb = () =>
  invoke<number>('get_cache_limit_mb');

export const setCacheLimitMb = (limitMb: number) =>
  invoke<void>('set_cache_limit_mb', { limitMb });

export type CoverSize = 'small' | 'medium' | 'large' | string;

/**
 * Returns image URL with the specified resolution size query parameter.
 * - 'small': 300x300
 * - 'medium': 600x600
 * - 'large': 900x900
 */
export function getCoverUrl(
  url?: string | null,
  size: CoverSize = 'large'
): string {
  if (!url) return '';

  if (url.includes('{size}')) {
    return url.replace('{size}', size);
  }

  if (/[?&]size=[^&]+/.test(url)) {
    return url.replace(/([?&]size=)[^&]+/, `$1${size}`);
  }

  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}size=${size}`;
}

// ─── Discord RPC ────────────────────────────────────────────────────────────

export interface DiscordRpcSettings {
  enabled: boolean;
  client_id: string;
  show_buttons: boolean;
  show_pause: boolean;
}

export interface DiscordActivity {
  title: string;
  artist: string;
  album?: string | null;
  cover_url?: string | null;
  duration?: number;
  position?: number;
  is_playing: boolean;
  track_id?: number | null;
}

export interface DiscordStatus {
  connected: boolean;
  error?: string | null;
}

export const getDiscordSettings = () =>
  invoke<DiscordRpcSettings>('get_discord_settings');

export const setDiscordSettings = (settings: DiscordRpcSettings) =>
  invoke<void>('set_discord_settings', { settings });

export const updateDiscordActivity = (activity: DiscordActivity | null) =>
  invoke<void>('update_discord_activity', { activity });

export const getDiscordStatus = () =>
  invoke<DiscordStatus>('get_discord_status');

export const updateTaskbarPlayback = (
  isPlaying: boolean,
  canPrev: boolean,
  canNext: boolean,
  isLiked: boolean,
  canLike: boolean
) => {
  if (!isTauri()) return Promise.resolve();
  return invoke<void>('update_taskbar_playback', {
    isPlaying,
    canPrev,
    canNext,
    isLiked,
    canLike,
  }).catch(() => {});
};

export const setPlaybackPowerAssertion = (active: boolean): Promise<boolean> => {
  if (!isTauri()) return Promise.resolve(false);
  return invoke<boolean>('set_playback_power_assertion', { active }).catch(() => false);
};

export const setWindowTitle = async (title: string): Promise<void> => {
  if (typeof document !== 'undefined') {
    document.title = title;
  }
  if (!isTauri()) return;
  try {
    await getCurrentWindow().setTitle(title);
  } catch {
    await invoke<void>('window_set_title', { title }).catch(() => {});
  }
};

export const downloadAndInstallUpdate = (url: string, filename?: string) =>
  invoke<void>('download_and_install_update', { url, filename });

/**
 * Generic proxy request via Tauri native backend to bypass browser CORS restrictions.
 */
export async function fetchProxy(
  url: string,
  headers?: Record<string, string>,
): Promise<string> {
  if (isTauri()) {
    return invoke<string>('fetch_proxy', { url, headers });
  }
  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`HTTP error ${res.status}`);
  }
  return res.text();
}

export async function resolveRedirect(url: string): Promise<string> {
  if (isTauri()) {
    return invoke<string>('resolve_redirect', { url });
  }
  // Browser fallback (may be restricted by CORS)
  const res = await fetch(url, { method: 'GET', redirect: 'follow' });
  return res.url || url;
}




