import type { LyricLine } from './lyricsParser';

function escapeXml(text: string): string {
  return text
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
  const vocalLines = lines.filter((line) => !line.isInstrumental);
  if (vocalLines.length === 0) return '';

  if (!isSynced) {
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

    if (line.hasEnhancedTimings && line.words.length > 0) {
      const firstWordStart = Math.max(0, line.words[0].time);
      const lastWordEnd = Math.max(
        firstWordStart,
        line.words[line.words.length - 1].endTime
      );
      const pBegin = Math.min(lineStart, firstWordStart);
      const pEnd = Math.max(lineEnd, lastWordEnd);

      const spans = line.words
        .map((word, wIdx) => {
          const wBegin = Math.max(0, word.time);
          const wEnd = Math.max(wBegin, word.endTime);
          const isLast = wIdx === line.words.length - 1;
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
