import { fetchProxy } from '../../api';

export interface AppleArtistArt {
  heroUrl: string;
  logoUrl: string | null;
  logoAspect: number;
}

const CACHE_SIZE = 64;
const HERO_WIDTH = 1200;
const LOGO_WIDTH = 1000;
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// undefined = not looked up yet; null = looked up and confirmed absent
const artCache = new Map<number, AppleArtistArt | null>();
const inFlight = new Map<number, Promise<AppleArtistArt | null>>();

function setCache(artistId: number, value: AppleArtistArt | null) {
  if (artCache.has(artistId)) {
    artCache.delete(artistId);
  } else if (artCache.size >= CACHE_SIZE) {
    const oldestKey = artCache.keys().next().value;
    if (oldestKey !== undefined) {
      artCache.delete(oldestKey);
    }
  }
  artCache.set(artistId, value);
}

export function getCachedAppleArtistArt(artistId: number): AppleArtistArt | null | undefined {
  if (!artCache.has(artistId)) return undefined;
  const cached = artCache.get(artistId) ?? null;
  // Refresh LRU position
  artCache.delete(artistId);
  artCache.set(artistId, cached);
  return cached;
}

function normalizeMatchKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTitleSuffixes(raw: string): string {
  return raw
    .replace(/\((?:remastered|deluxe|bonus|live|radio edit|single version|anniversary|explicit)[^)]*\)/gi, '')
    .replace(/\[(?:remastered|deluxe|bonus|live|radio edit|single version|anniversary|explicit)[^\]]*\]/gi, '')
    .trim();
}

function buildTitleKeys(titles: string[]): Set<string> {
  const keys = new Set<string>();
  for (const title of titles) {
    const full = normalizeMatchKey(title);
    if (full) keys.add(full);
    const cleaned = normalizeMatchKey(stripTitleSuffixes(title));
    if (cleaned) keys.add(cleaned);
  }
  return keys;
}

async function fetchJsonProxy<T>(url: string): Promise<T | null> {
  try {
    const raw = await fetchProxy(url, { 'User-Agent': USER_AGENT });
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

interface ItunesSearchResult {
  artistId?: number;
  artistName?: string;
  artistLinkUrl?: string;
}

interface ItunesLookupItem {
  wrapperType?: string;
  trackName?: string;
  collectionName?: string;
}

async function sharesTitles(appleArtistId: number, localTitleKeys: Set<string>): Promise<boolean> {
  const data = await fetchJsonProxy<{ results?: ItunesLookupItem[] }>(
    `https://itunes.apple.com/lookup?id=${appleArtistId}&entity=song,album&limit=30`
  );
  if (!data?.results) return false;

  for (const item of data.results) {
    if (item.wrapperType === 'artist') continue;
    const candidates = [item.trackName, item.collectionName].filter(
      (v): v is string => typeof v === 'string' && v.trim().length > 0
    );
    for (const candidate of candidates) {
      const key = normalizeMatchKey(candidate);
      const cleanedKey = normalizeMatchKey(stripTitleSuffixes(candidate));
      if ((key && localTitleKeys.has(key)) || (cleanedKey && localTitleKeys.has(cleanedKey))) {
        return true;
      }
    }
  }
  return false;
}

function fillImageTemplate(
  template: unknown,
  width: number,
  height: number,
  format: 'png' | 'jpg'
): string | null {
  if (typeof template !== 'string' || !template.includes('{w}')) return null;
  return template
    .replace(/\{w\}/g, String(width))
    .replace(/\{h\}/g, String(Math.max(1, Math.round(height))))
    .replace(/\{c\}/g, 'bb')
    .replace(/\{f\}/g, format);
}

function findHeaderObject(node: unknown): Record<string, unknown> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findHeaderObject(item);
      if (found) return found;
    }
    return null;
  }

  const obj = node as Record<string, unknown>;
  if ('artistLogo' in obj) return obj;
  for (const value of Object.values(obj)) {
    const found = findHeaderObject(value);
    if (found) return found;
  }
  return null;
}

function parseAppleArtistHtml(html: string): AppleArtistArt | null {
  const marker = html.indexOf('id="serialized-server-data"');
  if (marker < 0) return null;
  const start = html.indexOf('>', marker);
  if (start < 0) return null;
  const end = html.indexOf('</script>', start + 1);
  if (end < 0) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(html.slice(start + 1, end));
  } catch {
    return null;
  }

  const header = findHeaderObject(parsed);
  if (!header) return null;

  const logoDict = (header.artistLogo as { dictionary?: Record<string, unknown> } | undefined)
    ?.dictionary;
  const heroDict = (
    (header.artwork ?? header.colorBackdropArtwork) as
      | { dictionary?: Record<string, unknown> }
      | undefined
  )?.dictionary;

  if (!heroDict) return null;
  const heroW = Number(heroDict.width);
  const heroH = Number(heroDict.height);
  if (!Number.isFinite(heroW) || !Number.isFinite(heroH) || heroW <= 0 || heroH <= 0) {
    return null;
  }

  const heroUrl = fillImageTemplate(heroDict.url, HERO_WIDTH, (HERO_WIDTH * heroH) / heroW, 'jpg');
  if (!heroUrl) return null;

  let logoUrl: string | null = null;
  let logoAspect = 1;
  if (logoDict) {
    const logoW = Number(logoDict.width);
    const logoH = Number(logoDict.height);
    if (Number.isFinite(logoW) && Number.isFinite(logoH) && logoW > 0 && logoH > 0) {
      logoUrl = fillImageTemplate(logoDict.url, LOGO_WIDTH, (LOGO_WIDTH * logoH) / logoW, 'png');
      if (logoUrl) {
        logoAspect = logoW / logoH;
      }
    }
  }

  return { heroUrl, logoUrl, logoAspect };
}

async function lookupAppleArtistArt(
  artistName: string,
  localTitles: string[]
): Promise<{ settled: boolean; art: AppleArtistArt | null }> {
  const wantedKey = normalizeMatchKey(artistName);
  const localTitleKeys = buildTitleKeys(localTitles);
  if (!wantedKey || localTitleKeys.size === 0) {
    return { settled: false, art: null };
  }

  const search = await fetchJsonProxy<{ results?: ItunesSearchResult[] }>(
    `https://itunes.apple.com/search?term=${encodeURIComponent(artistName)}&entity=musicArtist&limit=5`
  );
  if (!search) {
    return { settled: false, art: null };
  }

  let pageUrl: string | null = null;
  for (const candidate of search.results ?? []) {
    if (!candidate.artistName || !candidate.artistId) continue;
    if (normalizeMatchKey(candidate.artistName) !== wantedKey) continue;
    const matched = await sharesTitles(candidate.artistId, localTitleKeys);
    if (!matched) continue;

    const cleanLink = candidate.artistLinkUrl?.split('?')[0]?.trim();
    pageUrl = cleanLink || `https://music.apple.com/us/artist/${candidate.artistId}`;
    break;
  }

  if (!pageUrl) {
    return { settled: true, art: null };
  }

  let html: string;
  try {
    html = await fetchProxy(pageUrl, { 'User-Agent': USER_AGENT });
  } catch {
    return { settled: false, art: null };
  }

  return { settled: true, art: parseAppleArtistHtml(html) };
}

export async function fetchAppleArtistArt(
  artistId: number,
  artistName: string,
  localTitles: string[]
): Promise<AppleArtistArt | null> {
  const cached = getCachedAppleArtistArt(artistId);
  if (cached !== undefined) return cached;

  const existing = inFlight.get(artistId);
  if (existing) return existing;

  const task = (async () => {
    try {
      const { settled, art } = await lookupAppleArtistArt(artistName, localTitles);
      if (settled) {
        setCache(artistId, art);
      }
      return art;
    } finally {
      inFlight.delete(artistId);
    }
  })();

  inFlight.set(artistId, task);
  return task;
}
