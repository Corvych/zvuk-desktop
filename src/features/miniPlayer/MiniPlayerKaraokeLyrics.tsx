import { useMemo } from 'react';
import { InstrumentalBreakIndicator } from '../player/components/InstrumentalBreakIndicator';
import type { MiniPlayerLyricLine, MiniPlayerLyricWord } from './types';

interface MiniPlayerKaraokeLyricsProps {
  lines: MiniPlayerLyricLine[];
  currentProgress: number;
  duration: number;
  isVisible: boolean;
  isOriginOS: boolean;
}

function getDynamicLyricFontSize(text: string, isOriginOS: boolean): number {
  const len = text.trim().length;
  const maxPx = isOriginOS ? 25 : 21;
  const minPx = isOriginOS ? 14.5 : 13;
  const t = Math.min(1, Math.max(0, (len - 12) / 56));
  return Math.round((maxPx - (maxPx - minPx) * t) * 10) / 10;
}

export function MiniPlayerKaraokeLyrics({
  lines,
  currentProgress,
  duration,
  isOriginOS,
}: MiniPlayerKaraokeLyricsProps) {
  const activeState = useMemo(() => {
    if (lines.length === 0) return null;

    let activeIdx = -1;
    const t = currentProgress + 0.12;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].time <= t) {
        activeIdx = i;
      } else {
        break;
      }
    }

    if (activeIdx === -1) {
      const firstTime = lines[0]?.time ?? 0;
      if (firstTime > 1) {
        return {
          key: 'intro-break',
          isBreak: true,
          time: 0,
          endTime: firstTime,
          text: '',
          words: [] as MiniPlayerLyricWord[],
        };
      }
      activeIdx = 0;
    }

    const line = lines[activeIdx];
    const nextTime = lines[activeIdx + 1]?.time ?? (duration || line.time + 5);
    const lineEnd = line.endTime ?? nextTime;

    if (line.isInstrumental || !line.text) {
      return {
        key: `break-${activeIdx}-${line.time}`,
        isBreak: true,
        time: line.time,
        endTime: lineEnd,
        text: '',
        words: [] as MiniPlayerLyricWord[],
      };
    }

    const hasValidWordTimings = Boolean(
      line.words &&
        line.words.length > 0 &&
        line.words.some((w) => w.endTime > w.time && w.endTime > 0)
    );

    return {
      key: `line-${activeIdx}-${line.time}`,
      isBreak: false,
      time: line.time,
      endTime: lineEnd,
      text: line.text,
      words: hasValidWordTimings ? line.words! : ([] as MiniPlayerLyricWord[]),
      isKaraoke: hasValidWordTimings,
    };
  }, [lines, currentProgress, duration]);

  if (!activeState) return null;

  if (activeState.isBreak) {
    return (
      <InstrumentalBreakIndicator
        time={activeState.time}
        endTime={activeState.endTime}
        currentTime={currentProgress}
        isActive={true}
        size={isOriginOS ? 'large' : 'medium'}
      />
    );
  }

  const fontSize = getDynamicLyricFontSize(activeState.text, isOriginOS);

  if (!activeState.isKaraoke) {
    return (
      <div
        key={activeState.key}
        className="mini-lyrics-line mini-lyrics-line--plain"
        style={{ fontSize: `${fontSize}px` }}
      >
        {activeState.text}
      </div>
    );
  }

  return (
    <div
      key={activeState.key}
      className="mini-lyrics-line"
      style={{ fontSize: `${fontSize}px` }}
    >
      {activeState.words.map((word, idx) => {
        const wDur = Math.max(0.16, word.endTime - word.time);
        const rawProgress = (currentProgress - word.time) / wDur;
        const progress = Math.min(1, Math.max(0, rawProgress));
        const pct = Math.round(progress * 1000) / 10;
        const isCurrentWord = progress > 0 && progress < 1;

        return (
          <span key={`${idx}-${word.time}`} className="mini-karaoke-word-wrap">
            <span className={`mini-karaoke-word ${isCurrentWord ? 'is-singing' : ''}`}>
              <span className="mini-karaoke-word__base">{word.text}</span>
              <span
                className={`mini-karaoke-word__fill ${isCurrentWord ? 'is-feather' : ''}`}
                style={{ width: `${pct}%` }}
                aria-hidden="true"
              >
                {word.text}
              </span>
            </span>
            {word.hasSpaceAfter !== false && idx < activeState.words.length - 1 ? ' ' : ''}
          </span>
        );
      })}
    </div>
  );
}

