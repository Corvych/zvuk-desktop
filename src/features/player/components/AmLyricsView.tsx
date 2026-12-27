import React, { useEffect, useRef } from 'react';
import '@uimaxbai/am-lyrics/am-lyrics.js';
import type { AmLyrics } from '@uimaxbai/am-lyrics';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'am-lyrics': React.DetailedHTMLProps<
        React.HTMLAttributes<AmLyrics>,
        AmLyrics
      >;
    }
  }
}

export interface AmLyricsViewProps {
  ttml?: string;
  songTitle?: string;
  songArtist?: string;
  songAlbum?: string;
  songDurationMs?: number;
  currentTimeMs: number;
  paused: boolean;
  onLineClick?: (timestampMs: number) => void;
  className?: string;
  style?: React.CSSProperties;
  autoScroll?: boolean;
  interpolate?: boolean;
  highlightColor?: string;
  fontFamily?: string;
  noBlur?: boolean;
  hidePlayedLines?: boolean;
}

export const AmLyricsView: React.FC<AmLyricsViewProps> = ({
  ttml,
  songTitle,
  songArtist,
  songAlbum,
  songDurationMs,
  currentTimeMs,
  paused,
  onLineClick,
  className,
  style,
  autoScroll = true,
  interpolate = true,
  highlightColor = '#ffffff',
  fontFamily,
  noBlur = false,
  hidePlayedLines = false,
}) => {
  const elRef = useRef<AmLyrics | null>(null);
  const onLineClickRef = useRef(onLineClick);
  onLineClickRef.current = onLineClick;

  // Bind line-click event listener
  useEffect(() => {
    const el = elRef.current;
    if (!el) return;

    const handleLineClick = (e: Event) => {
      const customEvent = e as CustomEvent<{ timestamp?: number }>;
      const ts = customEvent.detail?.timestamp;
      if (typeof ts === 'number' && Number.isFinite(ts)) {
        onLineClickRef.current?.(ts);
      }
    };

    el.addEventListener('line-click', handleLineClick);
    return () => {
      el.removeEventListener('line-click', handleLineClick);
    };
  }, []);

  // Sync static/metadata & lyrics properties
  useEffect(() => {
    const el = elRef.current;
    if (!el) return;

    el.ttml = ttml;
    el.songTitle = songTitle;
    el.songArtist = songArtist;
    el.songAlbum = songAlbum;
    el.songDurationMs = songDurationMs;
    el.autoScroll = autoScroll;
    el.interpolate = interpolate;
    el.highlightColor = highlightColor;
    el.fontFamily = fontFamily;
    el.noBlur = noBlur;
    el.hidePlayedLines = hidePlayedLines;
  }, [
    ttml,
    songTitle,
    songArtist,
    songAlbum,
    songDurationMs,
    autoScroll,
    interpolate,
    highlightColor,
    fontFamily,
    noBlur,
    hidePlayedLines,
  ]);

  // Sync paused state
  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    el.paused = paused;
  }, [paused]);

  // Sync playback time (ms)
  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    el.currentTime = currentTimeMs;
  }, [currentTimeMs]);

  return <am-lyrics ref={elRef} className={className} style={style} />;
};
