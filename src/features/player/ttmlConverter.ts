import { parseLyrics, type LyricLine } from './lyricsParser';

function escapeXml(text: string): string {
  return text
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatTtmlSeconds(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  return `${safe.toFixed(3)}s`;
}

/**
 * Converts parsed LyricLine[] (from LRC, YRC, or plain text) into a TTML document
 * compatible with `@uimaxbai/am-lyrics`.
 */
export function lyricLinesToTTML(
  lines: LyricLine[],
  isSynced: boolean,
  durationSeconds?: number
): string {
  const vocalLines = lines.filter((line) => !line.isInstrumental && line.text.trim().length > 0);
  if (vocalLines.length === 0) return '';

  const hasAnyTiming = vocalLines.some((line) => line.time !== undefined);

  if (!isSynced || !hasAnyTiming) {
    const paragraphs = vocalLines
      .map((line) => `      <p>${escapeXml(line.text || '')}</p>`)
      .join('\n');

    return [
      '<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata">',
      '  <body>',
      '    <div>',
      paragraphs,
      '    </div>',
      '  </body>',
      '</tt>',
    ].join('\n');
  }

  const paragraphs: string[] = [];

  for (let i = 0; i < vocalLines.length; i++) {
    const line = vocalLines[i];
    const nextLine = vocalLines[i + 1];

    const lineStart = Math.max(0, line.time ?? 0);
    let lineEnd =
      line.endTime !== undefined && line.endTime > lineStart
        ? line.endTime
        : nextLine?.time !== undefined && nextLine.time > lineStart
        ? nextLine.time
        : lineStart + 4;

    if (durationSeconds && durationSeconds > lineStart && lineEnd > durationSeconds) {
      lineEnd = durationSeconds;
    }
    if (lineEnd < lineStart) {
      lineEnd = lineStart;
    }

    const validWords = line.hasEnhancedTimings
      ? line.words.filter((w) => w.text.length > 0)
      : [];

    if (validWords.length > 0) {
      const firstWordStart = Math.max(0, validWords[0].time);
      const lastWordEnd = Math.max(
        firstWordStart,
        validWords[validWords.length - 1].endTime
      );
      const pBegin = Math.min(lineStart, firstWordStart);
      const pEnd = Math.max(lineEnd, lastWordEnd);

      const spans = validWords
        .map((word, wIdx) => {
          const wBegin = Math.max(0, word.time);
          const wEnd = Math.max(wBegin, word.endTime);
          const isLast = wIdx === validWords.length - 1;
          const trailingSpace = !isLast && word.hasSpaceAfter !== false ? ' ' : '';
          return `<span begin="${formatTtmlSeconds(wBegin)}" end="${formatTtmlSeconds(
            wEnd
          )}">${escapeXml(word.text)}</span>${trailingSpace}`;
        })
        .join('');

      paragraphs.push(
        `      <p begin="${formatTtmlSeconds(pBegin)}" end="${formatTtmlSeconds(
          pEnd
        )}">${spans}</p>`
      );
    } else {
      paragraphs.push(
        `      <p begin="${formatTtmlSeconds(lineStart)}" end="${formatTtmlSeconds(
          lineEnd
        )}">${escapeXml(line.text || '')}</p>`
      );
    }
  }

  return [
    '<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata">',
    '  <body>',
    '    <div>',
    paragraphs.join('\n'),
    '    </div>',
    '  </body>',
    '</tt>',
  ].join('\n');
}

/**
 * Converts raw lyrics of any supported format (TTML, YRC, Enhanced LRC, LRC, plain text)
 * into a TTML string ready to be passed to `<am-lyrics ttml={...}>`.
 */
export function convertLyricsToTTML(
  rawLyrics: string | undefined | null,
  isSynced: boolean,
  format?: 'lrc' | 'yrc' | 'ttml',
  durationSeconds?: number
): string | undefined {
  if (!rawLyrics || !rawLyrics.trim()) return undefined;
  if (format === 'ttml' || rawLyrics.includes('<tt')) {
    return rawLyrics;
  }
  const parsed = parseLyrics(rawLyrics, isSynced);
  if (parsed.length === 0) return undefined;
  const ttml = lyricLinesToTTML(parsed, isSynced, durationSeconds);
  return ttml || undefined;
}
