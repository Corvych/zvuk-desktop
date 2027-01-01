import { useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import {
  getAlbum,
  getArtistRadio,
  getCoverUrl,
  getPersonalWave,
  getPlaylist,
  type CompanionColors,
  type CompanionItem,
  type CompanionShortCut,
  type PersonalWaveOptions,
} from '../../../api';
import { usePlayerStore } from '../../player/playerStore';
import { pluralizeTracks } from '../../../lib/formatters';
import favouritesCover from '../../../assets/favourites_album_cover.jpg';

function resolveCompanionColors(item: CompanionItem): CompanionColors {
  const pres = item.presentation?.colors;
  const vis =
    item.content?.__typename === 'ShortCut'
      ? item.content.visualization?.config?.colors
      : undefined;

  return {
    backgroundDark: vis?.backgroundDark || pres?.backgroundDark || '#10141c',
    backgroundShade: vis?.backgroundShade || pres?.backgroundShade || '#182030',
    background: vis?.background || pres?.background || '#1e293b',
    wavePause: vis?.wavePause || pres?.wavePause || '#334155',
    wavePlay: vis?.wavePlay || pres?.wavePlay || '#475569',
    surfaceAccent: vis?.surfaceAccent || pres?.surfaceAccent || '#5b7099',
    glowAccent: vis?.glowAccent || pres?.glowAccent || '#70dc55',
  };
}

function buildWaveOptionsFromShortCut(shortcut: CompanionShortCut): PersonalWaveOptions | undefined {
  const opts = shortcut.options;
  if (!opts || opts.length === 0) return undefined;

  const result: PersonalWaveOptions = {};
  for (const opt of opts) {
    if (!opt.key) continue;
    let parsed: unknown = opt.value;

    if (opt.type === 'NORMALIZED_FLOAT' || opt.type === 'FLOAT' || opt.type === 'INT') {
      const num = Number(opt.value);
      parsed = Number.isNaN(num) ? opt.value : num;
    } else if (opt.type === 'JSON') {
      try {
        parsed = JSON.parse(opt.value);
      } catch {
        parsed = opt.value;
      }
    }

    if (opt.key === 'situation') {
      const existing = Array.isArray(result.situation) ? result.situation : [];
      result.situation = [...existing, String(parsed)];
    } else if (opt.key === 'mood') {
      result.mood = String(parsed);
    } else if (opt.key === 'popular') {
      result.popular = parsed as number | string;
    } else if (opt.key === 'language') {
      result.language = String(parsed);
    } else if (opt.key === 'genre') {
      result.genre = parsed as Record<string, unknown>;
    } else {
      result[opt.key] = parsed;
    }
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

function getPaletteColors(palette?: string | null, paletteBottom?: string | null) {
  const primary = palette?.split(',')[0]?.trim() || '#2a3040';
  const secondary =
    paletteBottom?.split(',')[0]?.trim() || palette?.split(',')[1]?.trim() || '#14171f';
  const accent = palette?.split(',')[2]?.trim() || primary;
  return { primary, secondary, accent };
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createRng(seedStr: string) {
  let s = hashSeed(seedStr) || 1;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface CardWaveBeam {
  left: string;
  width: number;
  angle: number;
  blur: number;
  opacity: number;
  highlightBias: number;
}

function buildCardBackdropPattern(seedStr: string) {
  const rand = createRng(seedStr);
  const bgAngle = Math.round(110 + rand() * 130); // 110..240 deg
  const radialX = Math.round(15 + rand() * 75); // 15%..90%
  const radialY = Math.round(10 + rand() * 80); // 10%..90%
  const radialSize = Math.round(55 + rand() * 35); // 55%..90%

  const baseSign = rand() > 0.45 ? -1 : 1;
  const baseAngle = baseSign * (18 + rand() * 34); // +/- 18..52 deg
  const beamCount = 2 + Math.floor(rand() * 3); // 2..4 beams

  const beams: CardWaveBeam[] = Array.from({ length: beamCount }, (_, i) => {
    const slot = (i + 0.2 + rand() * 0.6) / beamCount;
    return {
      left: `${Math.round(slot * 88 - 8)}%`,
      width: Math.round(28 + rand() * 68),
      angle: Math.round(baseAngle + (rand() - 0.5) * 26),
      blur: Math.round(10 + rand() * 16),
      opacity: Number((0.42 + rand() * 0.5).toFixed(2)),
      highlightBias: rand(),
    };
  });

  return { bgAngle, radialX, radialY, radialSize, beams };
}

function getCardBadge(item: CompanionItem): string | null {
  switch (item.cardType) {
    case 'PERSONAL_WAVE_DEFAULT':
      return 'Персональный поток';
    case 'PERSONAL_WAVE_MOOD':
      return 'Настроение';
    case 'PERSONAL_WAVE_SITUATION':
      return 'Ситуация';
    case 'PERSONAL_WAVE_GENRE':
      return 'Жанр';
    case 'PERSONAL_WAVE_POPULAR':
      return 'Чарты';
    case 'PERSONAL_WAVE_ENGLISH':
      return 'Язык';
    case 'CONTENT_WAVE_BY_ARTIST':
      return 'Поток по артисту';
    case 'FREQUENTLY_LISTENED_ARTIST':
      return 'Часто слушаете';
    case 'FAVORITE_ARTISTS_NEW_RELEASE':
      return 'Новый релиз';
    case 'LISTENING_RELEASE':
      return 'Продолжить слушать';
    case 'FAVORITE':
      return 'Коллекция';
    default:
      if (item.content?.__typename === 'Playlist') return 'Плейлист';
      if (item.content?.__typename === 'Release') return 'Релиз';
      if (item.content?.__typename === 'Artist') return 'Исполнитель';
      return 'Поток';
  }
}

function GlassPlayButton({
  activePlaying,
  isBusy,
  title,
  onClick,
  strokeId,
}: {
  activePlaying: boolean;
  isBusy: boolean;
  title: string;
  onClick: (e: React.MouseEvent) => void;
  strokeId: string;
}) {
  return (
    <button
      type="button"
      className={`companion-glass-play ${activePlaying ? 'is-playing' : ''}`}
      aria-label={activePlaying ? `Пауза: ${title}` : `Слушать: ${title}`}
      onClick={onClick}
      disabled={isBusy}
    >
      {isBusy ? (
        <span className="companion-card__spinner" />
      ) : activePlaying ? (
        <span className="companion-glass-pause" aria-hidden="true">
          <span className="companion-glass-pause__bar" />
          <span className="companion-glass-pause__bar" />
        </span>
      ) : (
        <span className="companion-glass-triangle" aria-hidden="true">
          <svg
            className="companion-glass-triangle__rim"
            viewBox="0 0 260 260"
            fill="none"
          >
            <defs>
              <linearGradient id={`${strokeId}-fill`} x1="12%" y1="10%" x2="88%" y2="88%">
                <stop offset="0%" stopColor="rgba(255, 255, 255, 0.14)" />
                <stop offset="50%" stopColor="rgba(0, 0, 0, 0.30)" />
                <stop offset="100%" stopColor="rgba(0, 0, 0, 0.50)" />
              </linearGradient>
              <linearGradient id={strokeId} x1="12%" y1="10%" x2="88%" y2="88%">
                <stop offset="0%" stopColor="rgba(255, 255, 255, 0.72)" />
                <stop offset="45%" stopColor="rgba(255, 255, 255, 0.14)" />
                <stop offset="100%" stopColor="rgba(255, 255, 255, 0.36)" />
              </linearGradient>
            </defs>
            <path
              d="M 65.17 33.01 L 201.83 111.99 Q 233 130 201.83 148.01 L 65.17 226.99 Q 34 245 34 209 L 34 51 Q 34 15 65.17 33.01 Z"
              fill={`url(#${strokeId}-fill)`}
              stroke={`url(#${strokeId})`}
              strokeWidth="3.5"
            />
          </svg>
        </span>
      )}
    </button>
  );
}

interface CompanionCarouselProps {
  items: CompanionItem[];
  loading: boolean;
  likedCount: number;
  onPlayLiked: () => void;
}

export function CompanionCarousel({
  items,
  loading,
  likedCount,
  onPlayLiked,
}: CompanionCarouselProps) {
  const navigate = useNavigate();
  const uid = useId();
  const [loadingCardKey, setLoadingCardKey] = useState<string | null>(null);

  const {
    isPlaying,
    isWaveMode,
    waveType,
    waveArtist,
    waveShortcutId,
    togglePlay,
    startWave,
    startArtistWave,
    setQueue,
  } = usePlayerStore(
    useShallow((s) => ({
      isPlaying: s.isPlaying,
      isWaveMode: s.isWaveMode,
      waveType: s.waveType,
      waveArtist: s.waveArtist,
      waveShortcutId: s.waveShortcutId,
      togglePlay: s.togglePlay,
      startWave: s.startWave,
      startArtistWave: s.startArtistWave,
      setQueue: s.setQueue,
    }))
  );

  const getItemKey = (item: CompanionItem, idx: number) =>
    `${item.cardId}-${item.position ?? idx}-${item.content?.__typename || 'none'}-${item.content && 'id' in item.content ? item.content.id : 'x'}`;

  const isItemActive = (item: CompanionItem): boolean => {
    if (!isWaveMode) return false;
    if (item.content?.__typename === 'ShortCut' && waveType === 'personal') {
      if (item.cardType === 'PERSONAL_WAVE_DEFAULT' && !waveShortcutId) {
        return true;
      }
      return waveShortcutId === item.content.id;
    }
    if (
      item.cardType === 'CONTENT_WAVE_BY_ARTIST' &&
      item.content?.__typename === 'Artist' &&
      waveType === 'artist' &&
      waveArtist
    ) {
      return String(waveArtist.id) === String(item.content.id);
    }
    return false;
  };

  const handlePlayItem = async (e: React.MouseEvent | null, item: CompanionItem, key: string) => {
    if (e) e.stopPropagation();
    if (loadingCardKey === key) return;

    if (isItemActive(item)) {
      togglePlay();
      return;
    }

    const content = item.content;

    if (item.cardType === 'FAVORITE' || !content) {
      onPlayLiked();
      return;
    }

    try {
      setLoadingCardKey(key);

      if (content.__typename === 'ShortCut') {
        const waveOpts = buildWaveOptionsFromShortCut(content);
        const colors = resolveCompanionColors(item);
        const shortcutTitle = content.title_user || content.title;
        const tracks = await getPersonalWave(null, 15, waveOpts ?? null, 'AMAZME', null);
        if (tracks && tracks.length > 0) {
          startWave(tracks, waveOpts ?? null, content.id, colors, shortcutTitle);
        }
      } else if (content.__typename === 'Artist') {
        const res = await getArtistRadio(content.id, 0, 25);
        if (res?.tracks && res.tracks.length > 0) {
          startArtistWave(
            {
              id: content.id,
              name: content.title,
              imageUrl: content.image?.src ? getCoverUrl(content.image.src, 'medium') : null,
              palette: content.image?.palette ?? null,
            },
            res.tracks
          );
        }
      } else if (content.__typename === 'Release') {
        const full = await getAlbum(Number(content.id));
        if (full?.tracks && full.tracks.length > 0) {
          setQueue(full.tracks, 0);
        }
      } else if (content.__typename === 'Playlist') {
        const full = await getPlaylist(Number(content.id));
        if (full?.tracks && full.tracks.length > 0) {
          setQueue(full.tracks, 0, {
            type: 'playlist',
            id: String(full.id),
            offset: full.tracks.length,
            total: full.track_ids?.length ?? full.track_count ?? full.tracks.length,
            hasNext: (full.track_ids?.length ?? 0) > full.tracks.length,
            allTrackIds: full.track_ids ? full.track_ids.map(String) : undefined,
          });
        }
      }
    } catch (err) {
      console.error('[CompanionCarousel] Failed to start item:', err);
    } finally {
      setLoadingCardKey(null);
    }
  };

  const handleCardClick = (item: CompanionItem, key: string) => {
    const content = item.content;
    if (item.cardType === 'FAVORITE' || !content) {
      navigate('/favourites');
      return;
    }

    if (content.__typename === 'ShortCut' || item.cardType === 'CONTENT_WAVE_BY_ARTIST') {
      void handlePlayItem(null, item, key);
      return;
    }

    if (content.__typename === 'Artist') {
      navigate(`/artist/${content.id}`);
    } else if (content.__typename === 'Release') {
      navigate(`/album/${content.id}`);
    } else if (content.__typename === 'Playlist') {
      navigate(`/playlist/${content.id}`);
    }
  };

  if (loading) {
    return (
      <>
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="companion-card companion-card--skeleton">
            <div className="skeleton" style={{ width: '96px', height: '14px', borderRadius: '6px' }} />
            <div style={{ marginTop: 'auto' }}>
              <div className="skeleton" style={{ width: '68%', height: '20px', marginBottom: '8px' }} />
              <div className="skeleton" style={{ width: '92%', height: '13px' }} />
            </div>
          </div>
        ))}
      </>
    );
  }

  return (
    <>
      {items.map((item, idx) => {
        const key = getItemKey(item, idx);
        const content = item.content;
        const active = isItemActive(item);
        const activePlaying = active && isPlaying;
        const isBusy = loadingCardKey === key;
        const badge = getCardBadge(item);
        const explanation =
          item.presentation?.explanation ||
          (content?.__typename === 'Playlist'
            ? content.generativeMeta?.generativeCover?.medium?.text
            : null) ||
          (item.cardType === 'FAVORITE' && likedCount > 0 ? pluralizeTracks(likedCount) : null);

        const isShortCutOrFavorite = !content || content.__typename === 'ShortCut';
        const colors = resolveCompanionColors(item);
        const mediaColors = getPaletteColors(
          content && 'image' in content ? content.image?.palette : null,
          content && 'image' in content ? content.image?.paletteBottom : null
        );

        const title =
          item.cardType === 'FAVORITE' || !content
            ? 'Любимые треки'
            : content.__typename === 'ShortCut'
            ? content.title_user || content.title
            : content.title;

        const coverUrl =
          item.cardType === 'FAVORITE'
            ? favouritesCover
            : content && 'image' in content && content.image?.src
            ? getCoverUrl(content.image.src, 'medium')
            : null;

        const pattern = buildCardBackdropPattern(key);

        const cardBackground = isShortCutOrFavorite
          ? `linear-gradient(${pattern.bgAngle}deg, ${colors.backgroundDark} 0%, ${colors.backgroundShade} 55%, #0a0c10 100%)`
          : `linear-gradient(${pattern.bgAngle}deg, ${mediaColors.primary}aa 0%, ${mediaColors.secondary}dd 60%, #0b0d12 100%)`;

        const wavePrimary = isShortCutOrFavorite
          ? colors.wavePlay || colors.surfaceAccent || '#009048'
          : mediaColors.primary;
        const waveHighlight = isShortCutOrFavorite
          ? colors.glowAccent || colors.surfaceAccent || '#92FF59'
          : mediaColors.accent;
        const accentColor = isShortCutOrFavorite
          ? colors.glowAccent || colors.surfaceAccent || '#70dc55'
          : '#70dc55';

        return (
          <div
            key={key}
            className={`companion-card ${active ? 'companion-card--active' : ''} ${
              activePlaying ? 'companion-card--playing' : ''
            }`}
            onClick={() => handleCardClick(item, key)}
            style={{
              background: cardBackground,
              boxShadow: active
                ? `inset 0 0 22px 2px ${accentColor}55, inset 0 0 8px 1px ${accentColor}88, inset 0 0 0 1px ${accentColor}44`
                : 'inset 0 0 0 1px rgba(255, 255, 255, 0.1)',
            }}
          >
            {/* Randomized diagonal silk wave beams */}
            <div className="companion-card__waves" aria-hidden="true">
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  background: `radial-gradient(circle at ${pattern.radialX}% ${pattern.radialY}%, ${waveHighlight}38 0%, ${wavePrimary}18 ${Math.round(pattern.radialSize * 0.55)}%, transparent ${pattern.radialSize}%)`,
                }}
              />
              {pattern.beams.map((beam, bIdx) => (
                <div
                  key={bIdx}
                  className={`companion-card__wave-beam companion-card__wave-beam--${(bIdx % 3) + 1}`}
                  style={{
                    left: beam.left,
                    width: `${beam.width}px`,
                    transform: `rotate(${beam.angle}deg)`,
                    filter: `blur(${beam.blur}px)`,
                    opacity: beam.opacity,
                    background:
                      beam.highlightBias > 0.5
                        ? `linear-gradient(90deg, transparent 0%, ${waveHighlight}99 42%, ${wavePrimary}bb 68%, transparent 100%)`
                        : `linear-gradient(90deg, transparent 0%, ${wavePrimary}cc 35%, ${waveHighlight}aa 55%, ${wavePrimary}88 74%, transparent 100%)`,
                  }}
                />
              ))}
            </div>

            {/* Cover artwork for Artist / Release / Playlist / Favorite */}
            {coverUrl && (
              <div
                className={`companion-card__media ${
                  content?.__typename === 'Artist' ? 'companion-card__media--round' : ''
                }`}
              >
                <img src={coverUrl} alt={title} loading="lazy" decoding="async" />
              </div>
            )}

            {/* Liquid Glass Play Triangle / Pause Bars */}
            <div className={`companion-card__play-wrap ${coverUrl ? 'companion-card__play-wrap--over-media' : ''}`}>
              <GlassPlayButton
                activePlaying={activePlaying}
                isBusy={isBusy}
                title={title}
                onClick={(e) => void handlePlayItem(e, item, key)}
                strokeId={`${uid}-glass-${idx}`}
              />
            </div>

            {/* Top row: badge */}
            <div className="companion-card__top">
              {badge ? (
                <span className="companion-card__badge">
                  {activePlaying && (
                    <span className="companion-card__bars" aria-hidden="true">
                      <span style={{ background: accentColor }} />
                      <span style={{ background: accentColor }} />
                      <span style={{ background: accentColor }} />
                    </span>
                  )}
                  <span>{badge}</span>
                </span>
              ) : (
                <span />
              )}
            </div>

            {/* Bottom row: title + explanation */}
            <div className="companion-card__body">
              <div className="companion-card__title" title={title}>
                {title}
              </div>
              {explanation && (
                <div className="companion-card__subtitle" title={explanation}>
                  {explanation}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </>
  );
}
