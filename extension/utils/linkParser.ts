import type { ProtocolScheme } from './settings';

export type ZvukContentType = 'track' | 'artist' | 'release' | 'playlist';

export interface ParsedZvukTarget {
  type: ZvukContentType;
  id: string;
  deepLink: string;
  webUrl: string;
}

export function normalizeType(raw: string): ZvukContentType | null {
  const lower = raw.toLowerCase().replace(/^(?:open[-_]?)/, '');
  if (lower === 'track') return 'track';
  if (lower === 'artist') return 'artist';
  if (lower === 'release' || lower === 'album') return 'release';
  if (lower === 'playlist') return 'playlist';
  return null;
}

/**
 * Checks whether the given URL is a supported Zvuk content page.
 */
export function parseZvukUrl(
  urlStr: string,
  scheme: ProtocolScheme = 'zvuk'
): ParsedZvukTarget | null {
  if (!urlStr) return null;

  try {
    const url = new URL(urlStr);
    const host = url.hostname.toLowerCase();
    if (!host.endsWith('zvuk.com')) {
      return null;
    }

    // Match path: /track/12345, /artist/12345, /release/12345, /album/12345, /playlist/12345
    const match = url.pathname.match(
      /^\/(track|artist|release|album|playlist)\/([a-zA-Z0-9_-]+)/i
    );
    if (!match) return null;

    const rawType = match[1];
    const id = match[2];
    const type = normalizeType(rawType);
    if (!type || !id) return null;

    return {
      type,
      id,
      deepLink: `${scheme}://${type}/${id}`,
      webUrl: `https://zvuk.com/${type}/${id}`,
    };
  } catch {
    return null;
  }
}
