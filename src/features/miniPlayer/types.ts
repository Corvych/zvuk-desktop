export type MiniPlayerStyle = 'classic' | 'originos6' | 'oneui9' | 'm3expressive';

export interface MiniPlayerAudioPayload {
  bass: number;
  mid: number;
  treble: number;
  energy: number;
}

export interface MiniPlayerLyricWord {
  text: string;
  time: number;
  endTime: number;
  hasSpaceAfter?: boolean;
}

export interface MiniPlayerLyricLine {
  time: number;
  endTime?: number;
  text: string;
  words?: MiniPlayerLyricWord[];
  isInstrumental?: boolean;
}

export interface MiniPlayerLyricsPayload {
  trackId: string | number;
  lines: MiniPlayerLyricLine[];
}

export interface MiniPlayerTrack {
  id: string | number;
  title: string;
  artist: string;
  coverUrl?: string | null;
  palette?: string | null;
}

export interface MiniPlayerStatePayload {
  track: MiniPlayerTrack | null;
  isPlaying: boolean;
  isStreamLoading: boolean;
  progress: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  isLiked: boolean;
  isDisliked: boolean;
  shuffle?: boolean;
  style?: MiniPlayerStyle;
  idleLyricsEnabled?: boolean;
}

export type MiniPlayerCommandPayload =
  | { type: 'togglePlay' }
  | { type: 'next' }
  | { type: 'prev' }
  | { type: 'toggleLike' }
  | { type: 'toggleDislike' }
  | { type: 'setVolume'; value: number }
  | { type: 'toggleMute' }
  | { type: 'toggleShuffle' }
  | { type: 'shareTrack' }
  | { type: 'startPersonalWave' }
  | { type: 'playFavourites' }
  | { type: 'seek'; value: number }
  | { type: 'showMain' };
