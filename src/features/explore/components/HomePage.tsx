import { useEffect, useState, useRef } from 'react';
import { usePlayerStore } from '../../player/playerStore';
import { useShallow } from 'zustand/react/shallow';
import {
  getLikedTracks,
  getEditorialPlaylists,
  getEditorialCollections,
  getPlaylist,
  getAlbum,
  getPersonalWave,
  getArtistRadio,
  getTrackRadio,
  getMusicRecommendations,
  getListeningRecent,
  getCompanion,
  type Track,
  type Playlist,
  type MusicRecommendationItem,
  type RecentItem,
  type CompanionItem,
} from '../../../api';
import { useNavigate } from 'react-router-dom';
import { SilaZvukaHero } from './SilaZvukaHero';
import { CompanionCarousel } from './CompanionCarousel';
import { formatRelativeTime } from '../../../lib/formatters';
import { ArtistLinks } from '../../../components/ArtistLinks';
import { PlaylistCover } from '../../playlists/components/PlaylistCover';
import { useFavouritesStore } from '../../favourites/favouritesStore';
import favouritesCover from '../../../assets/favourites_album_cover.jpg';


export function HomePage() {
  const { setQueue, startWave } = usePlayerStore(
    useShallow((s) => ({
      setQueue: s.setQueue,
      startWave: s.startWave,
    }))
  );
  const navigate = useNavigate();

  // Количество лайков берём реактивно из стора, чтобы обновлялся мгновенно
  const likedTrackIds = useFavouritesStore((s) => s.likedTrackIds);
  const likedCount = likedTrackIds.size;

  const [likedTracks, setLikedTracks] = useState<Track[]>([]);
  const [editorialPlaylists, setEditorialPlaylists] = useState<Playlist[]>([]);
  const [collections, setCollections] = useState<Playlist[]>([]);
  const [recommendations, setRecommendations] = useState<MusicRecommendationItem[]>([]);
  const [recentItems, setRecentItems] = useState<RecentItem[]>([]);
  const [companionItems, setCompanionItems] = useState<CompanionItem[]>([]);
  const [loading, setLoading] = useState(true);

  const gridContainerRef = useRef<HTMLDivElement>(null);
  const companionRowRef = useRef<HTMLDivElement>(null);
  useDragToScroll(companionRowRef);
  const [gridColumns, setGridColumns] = useState<number>(() => {
    if (typeof window !== 'undefined') {
      const estimatedWidth = Math.max(300, window.innerWidth - 304);
      return Math.max(1, Math.floor((estimatedWidth + 20) / (180 + 20)));
    }
    return 5;
  });

  useEffect(() => {
    const el = gridContainerRef.current;
    if (!el) return;

    const calcCols = (width: number) => {
      if (width <= 0) return;
      const count = Math.max(1, Math.floor((width + 20) / (180 + 20)));
      setGridColumns((prev) => (prev !== count ? count : prev));
    };

    calcCols(el.clientWidth);

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        calcCols(entry.contentRect.width);
      }
    });

    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let isSubscribed = true;

    async function loadHomeData() {
      try {
        setLoading(true);
        const [likedRes, editorialRes, collectionsRes, recRes, recentRes, companionRes] = await Promise.allSettled([
          getLikedTracks(0, 10),
          getEditorialPlaylists(),
          getEditorialCollections(),
          getMusicRecommendations(30, 0),
          getListeningRecent(30, 0),
          getCompanion(),
        ]);

        if (!isSubscribed) return;

        if (likedRes.status === 'fulfilled' && likedRes.value) {
          setLikedTracks(likedRes.value.items || []);
        }
        if (editorialRes.status === 'fulfilled' && Array.isArray(editorialRes.value)) {
          setEditorialPlaylists(editorialRes.value);
        }
        if (collectionsRes.status === 'fulfilled' && Array.isArray(collectionsRes.value)) {
          setCollections(collectionsRes.value);
        }
        if (recRes.status === 'fulfilled' && Array.isArray(recRes.value)) {
          const nonNull = recRes.value.filter((item) => {
            if (item.itemType === 'PersonalWave') {
              return false;
            }
            if (item.itemType === 'Playlist') {
              return (item.trackCount ?? 0) > 0;
            }
            return true;
          });
          setRecommendations(nonNull);
        }
        if (recentRes.status === 'fulfilled' && Array.isArray(recentRes.value)) {
          const seen = new Set<string>();
          const uniqueRecent = recentRes.value.filter((item) => {
            if (item.itemType === 'PersonalWave') return false;
            const key = `${item.itemType}-${item.id}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
          setRecentItems(uniqueRecent);
        }
        if (companionRes.status === 'fulfilled' && Array.isArray(companionRes.value)) {
          const sorted = [...companionRes.value].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
          setCompanionItems(sorted);
        }
      } catch (err) {
        console.error('[HomePage] Failed to load home data:', err);
      } finally {
        if (isSubscribed) setLoading(false);
      }
    }

    loadHomeData();

    return () => {
      isSubscribed = false;
    };
  }, []);

  const handlePlayLiked = () => {
    if (likedTracks.length > 0) {
      setQueue(likedTracks, 0, {
        type: 'favourites',
        offset: likedTracks.length,
        hasNext: likedTracks.length >= 50,
      });
    } else {
      navigate('/favourites');
    }
  };

  const handleRecentClick = (item: RecentItem) => {
    switch (item.itemType) {
      case 'Playlist':
        navigate(`/playlist/${item.id}`);
        break;
      case 'Release':
        navigate(`/album/${item.id}`);
        break;
      case 'Artist':
        navigate(`/artist/${item.id}`);
        break;
      case 'RadioArtist':
        navigate(`/artist/${item.artistId || item.id}`);
        break;
      case 'FavoriteTracks':
        navigate('/favourites');
        break;
      case 'PersonalWave':
        window.scrollTo({ top: 0, behavior: 'smooth' });
        break;
      case 'Podcast':
      case 'Book':
        navigate(`/album/${item.id}`);
        break;
      default:
        break;
    }
  };

  const handlePlayRecent = async (e: React.MouseEvent, item: RecentItem) => {
    e.stopPropagation();
    try {
      if (item.itemType === 'Playlist') {
        const full = await getPlaylist(Number(item.id));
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
      } else if (item.itemType === 'Release') {
        const full = await getAlbum(Number(item.id));
        if (full?.tracks && full.tracks.length > 0) {
          setQueue(full.tracks, 0);
        }
      } else if (item.itemType === 'FavoriteTracks') {
        handlePlayLiked();
      } else if (item.itemType === 'PersonalWave') {
        const tracks = await getPersonalWave(null, 15);
        if (tracks && tracks.length > 0) {
          startWave(tracks);
        }
      } else if (item.itemType === 'Artist') {
        navigate(`/artist/${item.id}`);
      } else if (item.itemType === 'RadioArtist') {
        const targetId = item.artistId || item.id;
        const res = await getArtistRadio(targetId);
        if (res?.tracks && res.tracks.length > 0) {
          startWave(res.tracks);
        }
      } else if (item.itemType === 'RadioTrack') {
        const targetId = item.artistId || item.id;
        const res = await getTrackRadio(targetId);
        if (res?.tracks && res.tracks.length > 0) {
          startWave(res.tracks);
        }
      } else if (item.itemType === 'Podcast' || item.itemType === 'Book') {
        const full = await getAlbum(Number(item.id));
        if (full?.tracks && full.tracks.length > 0) {
          setQueue(full.tracks, 0);
        }
      }
    } catch (err) {
      console.error('[HomePage] Failed to play recent item:', err);
    }
  };

  const handlePlayPlaylist = async (e: React.MouseEvent, playlist: Playlist) => {
    e.stopPropagation();
    try {
      const full = await getPlaylist(playlist.id);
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
    } catch (err) {
      console.error('[HomePage] Failed to play playlist:', err);
    }
  };

  const handleRecommendationClick = (item: MusicRecommendationItem) => {
    switch (item.itemType) {
      case 'Playlist':
        navigate(`/playlist/${item.id}`);
        break;
      case 'Release':
        navigate(`/album/${item.id}`);
        break;
      case 'Artist':
        navigate(`/artist/${item.id}`);
        break;
      case 'FavoriteTracks':
        navigate('/favourites');
        break;
      case 'PersonalWave':
        window.scrollTo({ top: 0, behavior: 'smooth' });
        break;
      default:
        break;
    }
  };

  const handlePlayRecommendation = async (e: React.MouseEvent, item: MusicRecommendationItem) => {
    e.stopPropagation();
    try {
      if (item.itemType === 'Playlist') {
        const full = await getPlaylist(Number(item.id));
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
      } else if (item.itemType === 'Release') {
        const full = await getAlbum(Number(item.id));
        if (full?.tracks && full.tracks.length > 0) {
          setQueue(full.tracks, 0);
        }
      } else if (item.itemType === 'FavoriteTracks') {
        handlePlayLiked();
      } else if (item.itemType === 'PersonalWave') {
        const tracks = await getPersonalWave(null, 15);
        if (tracks && tracks.length > 0) {
          startWave(tracks);
        }
      } else if (item.itemType === 'Artist') {
        navigate(`/artist/${item.id}`);
      }
    } catch (err) {
      console.error('[HomePage] Failed to play recommendation item:', err);
    }
  };


  return (
    <div className="page-enter page-enter-active">
      {/* Integrated Interface Stage: Мой персональный поток with dynamic #70dc55 glow */}
      <SilaZvukaHero />

      <div ref={gridContainerRef} style={{ position: 'relative', zIndex: 2 }}>
        {/* Потоки (Companion Carousel) */}
        {(loading || companionItems.length > 0) && (
          <section className="mb-lg">
            <div ref={companionRowRef} className="card-scroll-row">
              <CompanionCarousel
                items={companionItems}
                loading={loading}
                likedCount={likedCount}
                onPlayLiked={handlePlayLiked}
              />
            </div>
          </section>
        )}

      {/* Раздел Недавнее */}
      {(loading || recentItems.length > 0) && (
        <HorizontalSection
          title="Недавнее"
          loading={loading}
          depsKey={`${loading}-${recentItems.length}`}
        >
            {loading ? (
              Array.from({ length: gridColumns }).map((_, i) => (
                <div key={i} className="card">
                  <div className="card__cover">
                    <div className="skeleton" style={{ width: '100%', height: '100%' }} />
                  </div>
                  <div className="skeleton" style={{ width: '80%', height: '14px', marginBottom: '6px' }} />
                  <div className="skeleton" style={{ width: '60%', height: '12px' }} />
                </div>
              ))
            ) : (
              recentItems.map((item) => {
                const isRound = item.itemType === 'Artist' || item.itemType === 'RadioArtist';
                const isRadio = item.itemType === 'RadioArtist' || item.itemType === 'RadioTrack';
                const isFav = item.itemType === 'FavoriteTracks';
                const hasCollage =
                  item.itemType === 'Playlist' &&
                  !item.imageUrl &&
                  item.coverUrls &&
                  item.coverUrls.length >= 4;
                const cardImage = isFav ? (item.imageUrl || favouritesCover) : item.imageUrl;

                return (
                  <div
                    key={`${item.itemType}-${item.id}`}
                    className="card"
                    onClick={() => handleRecentClick(item)}
                    style={{ position: 'relative', cursor: 'pointer' }}
                  >
                    <div
                      className="card__cover"
                      style={isRound ? { borderRadius: '50%', overflow: 'hidden' } : undefined}
                    >
                      {hasCollage ? (
                        <div className="playlist-cover-collage" style={{ width: '100%', height: '100%' }}>
                          {item.coverUrls!.slice(0, 4).map((url, i) => (
                            <img
                              key={i}
                              src={url}
                              alt=""
                              loading="lazy"
                              decoding="async"
                              className="playlist-cover-collage__item"
                            />
                          ))}
                        </div>
                      ) : cardImage ? (
                        <img
                          src={cardImage}
                          alt={item.title}
                          loading="lazy"
                          decoding="async"
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                          onError={(e) => {
                            (e.currentTarget as HTMLElement).style.display = 'none';
                          }}
                        />
                      ) : (
                        <div
                          style={{
                            width: '100%',
                            height: '100%',
                            background:
                              item.itemType === 'FavoriteTracks'
                                ? 'linear-gradient(135deg, rgba(142, 114, 235, 0.6), rgba(35, 28, 75, 0.95))'
                                : item.itemType === 'PersonalWave'
                                ? 'linear-gradient(135deg, rgba(112, 220, 85, 0.4), rgba(18, 50, 16, 0.9))'
                                : 'var(--bg-card-hover)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: '28px',
                          }}
                        >
                          {item.itemType === 'Artist'
                            ? '👤'
                            : item.itemType === 'FavoriteTracks'
                            ? '❤️'
                            : item.itemType === 'PersonalWave'
                            ? '⚡'
                            : item.itemType === 'Release'
                            ? '💿'
                            : item.itemType === 'RadioStation'
                            ? '📻'
                            : item.itemType === 'Podcast'
                            ? '🎙️'
                            : item.itemType === 'Book'
                            ? '📖'
                            : '🎶'}
                        </div>
                      )}

                      {/* Radio badge */}
                      {isRadio && (
                        <div
                          style={{
                            position: 'absolute',
                            top: isRound ? '10px' : '8px',
                            left: isRound ? '10px' : '8px',
                            background: 'rgba(0, 0, 0, 0.65)',
                            backdropFilter: 'blur(6px)',
                            padding: '3px 7px',
                            borderRadius: '12px',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px',
                            fontSize: '10px',
                            fontWeight: 600,
                            color: '#70dc55',
                            border: '1px solid rgba(112, 220, 85, 0.3)',
                            zIndex: 1,
                          }}
                        >
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                            <path d="M4.93 19.07A10 10 0 0 1 12 16a10 10 0 0 1 7.07 3.07M2 12h2M20 12h2M12 2a10 10 0 0 0-7.07 17.07M12 2a10 10 0 0 1 7.07 17.07" strokeLinecap="round" />
                          </svg>
                          <span>Радио</span>
                        </div>
                      )}

                      {/* Play Button Overlay */}
                      <button
                        className={`card__play-btn card__play-overlay ${isRound ? 'card__play-overlay--center' : ''}`}
                        title={
                          item.itemType === 'Artist'
                            ? 'Перейти к исполнителю'
                            : 'Воспроизвести'
                        }
                        onClick={(e) => handlePlayRecent(e, item)}
                      >
                        {item.itemType === 'Artist' ? (
                          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                            <path d="M5 12h14M12 5l7 7-7 7" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        ) : (
                          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M8 5v14l11-7z" />
                          </svg>
                        )}
                      </button>
                    </div>

                    <div className="card__title" title={item.title}>
                      {item.title}
                    </div>

                    <div
                      className="card__subtitle"
                      style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                    >
                      {item.explicit && (
                        <span
                          style={{
                            fontSize: '9px',
                            fontWeight: 700,
                            padding: '1px 3px',
                            borderRadius: '2px',
                            background: 'rgba(255,255,255,0.15)',
                            color: 'var(--text-muted)',
                            lineHeight: 1,
                            flexShrink: 0,
                          }}
                        >
                          E
                        </span>
                      )}
                      {item.itemType === 'Release' && item.artists && item.artists.length > 0 ? (
                        <ArtistLinks artists={item.artists} />
                      ) : (
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {item.subtitle ||
                            (item.itemType === 'Playlist'
                              ? 'Плейлист'
                              : item.itemType === 'Release'
                              ? 'Альбом'
                              : item.itemType === 'Artist'
                              ? 'Исполнитель'
                              : '')}
                        </span>
                      )}
                    </div>

                    {item.lastListeningDttm && (
                      <div
                        style={{
                          fontSize: '11px',
                          color: 'var(--text-muted)',
                          marginTop: '4px',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '4px',
                          opacity: 0.85,
                        }}
                      >
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <circle cx="12" cy="12" r="10" />
                          <path d="M12 6v6l4 2" />
                        </svg>
                        <span>{formatRelativeTime(item.lastListeningDttm)}</span>
                      </div>
                    )}
                  </div>
                );
              })
            )}
        </HorizontalSection>
      )}

      {/* Рекомендуем послушать */}
      {(loading || recommendations.length > 0) && (
        <HorizontalSection
          title="Рекомендуем послушать"
          loading={loading}
          depsKey={`${loading}-${recommendations.length}`}
        >
            {loading ? (
              Array.from({ length: gridColumns }).map((_, i) => (
                <div key={i} className="card">
                  <div className="card__cover">
                    <div className="skeleton" style={{ width: '100%', height: '100%' }} />
                  </div>
                  <div className="skeleton" style={{ width: '80%', height: '14px', marginBottom: '6px' }} />
                  <div className="skeleton" style={{ width: '60%', height: '12px' }} />
                </div>
              ))
            ) : (
              recommendations.map((item) => {
                const isFav = item.itemType === 'FavoriteTracks';
                const cardImage = isFav ? (item.imageUrl || favouritesCover) : item.imageUrl;

                return (
                <div
                  key={`${item.itemType}-${item.id}`}
                  className="card"
                  onClick={() => handleRecommendationClick(item)}
                  style={{ position: 'relative' }}
                >
                  <div
                    className="card__cover"
                    style={
                      item.itemType === 'Artist'
                        ? { borderRadius: '50%', overflow: 'hidden' }
                        : undefined
                    }
                  >
                    {cardImage ? (
                      <img
                        src={cardImage}
                        alt={item.title}
                        loading="lazy"
                        decoding="async"
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        onError={(e) => {
                          (e.currentTarget as HTMLElement).style.display = 'none';
                        }}
                      />
                    ) : (
                      <div
                        style={{
                          width: '100%',
                          height: '100%',
                          background:
                            item.itemType === 'FavoriteTracks'
                              ? 'linear-gradient(135deg, rgba(142, 114, 235, 0.6), rgba(35, 28, 75, 0.95))'
                              : item.itemType === 'PersonalWave'
                              ? 'linear-gradient(135deg, rgba(112, 220, 85, 0.4), rgba(18, 50, 16, 0.9))'
                              : 'var(--bg-card-hover)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '28px',
                        }}
                      >
                        {item.itemType === 'Artist'
                          ? '👤'
                          : item.itemType === 'FavoriteTracks'
                          ? '❤️'
                          : item.itemType === 'PersonalWave'
                          ? '⚡'
                          : item.itemType === 'Release'
                          ? '💿'
                          : '🎶'}
                      </div>
                    )}

                    <button
                      className="card__play-btn card__play-overlay"
                      title={
                        item.itemType === 'Artist'
                          ? 'Перейти к исполнителю'
                          : 'Воспроизвести'
                      }
                      onClick={(e) => handlePlayRecommendation(e, item)}
                    >
                      {item.itemType === 'Artist' ? (
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                          <path d="M5 12h14M12 5l7 7-7 7" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      ) : (
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                          <path d="M8 5v14l11-7z" />
                        </svg>
                      )}
                    </button>
                  </div>

                  <div className="card__title" title={item.title}>
                    {item.title}
                  </div>

                  <div
                    className="card__subtitle"
                    style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                  >
                    {item.explicit && (
                      <span
                        style={{
                          fontSize: '9px',
                          fontWeight: 700,
                          padding: '1px 3px',
                          borderRadius: '2px',
                          background: 'rgba(255,255,255,0.15)',
                          color: 'var(--text-muted)',
                          lineHeight: 1,
                        }}
                      >
                        E
                      </span>
                    )}
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.subtitle ||
                        (item.itemType === 'Playlist'
                          ? 'Плейлист'
                          : item.itemType === 'Release'
                          ? 'Альбом'
                          : item.itemType === 'Artist'
                          ? 'Исполнитель'
                          : '')}
                    </span>
                  </div>
                </div>
              );
            })
            )}
        </HorizontalSection>
      )}

      {/* Editorial Playlists & Charts */}

      {(loading || editorialPlaylists.length > 0) && (
        <HorizontalSection
          title="Популярные плейлисты Звука"
          loading={loading}
          depsKey={`${loading}-${editorialPlaylists.length}`}
          action={
            <button
              className="btn btn--ghost"
              style={{ fontSize: '13px', color: 'var(--accent)' }}
              onClick={() => navigate('/playlists')}
            >
              Смотреть все →
            </button>
          }
        >
            {loading ? (
              Array.from({ length: gridColumns }).map((_, i) => (
                <div key={i} className="card">
                  <div className="card__cover">
                    <div className="skeleton" style={{ width: '100%', height: '100%' }} />
                  </div>
                  <div className="skeleton" style={{ width: '80%', height: '14px', marginBottom: '6px' }} />
                  <div className="skeleton" style={{ width: '60%', height: '12px' }} />
                </div>
              ))
            ) : (
              editorialPlaylists.map((pl) => (
                <div key={pl.id} className="card" onClick={() => navigate(`/playlist/${pl.id}`)}>
                  <div className="card__cover">
                    <PlaylistCover playlist={pl} />
                    <button
                      className="card__play-btn card__play-overlay"
                      title="Воспроизвести"
                      onClick={(e) => handlePlayPlaylist(e, pl)}
                    >
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M8 5v14l11-7z" />
                      </svg>
                    </button>
                  </div>
                  <div className="card__title">{pl.title}</div>
                  <div className="card__subtitle">{pl.description || `${pl.track_count || ''} треков`}</div>
                </div>
              ))
            )}
        </HorizontalSection>
      )}

      {/* Подборки */}
      {(loading || collections.length > 0) && (
        <HorizontalSection
          title="Подборки"
          loading={loading}
          depsKey={`${loading}-${collections.length}`}
        >
          {loading ? (
            Array.from({ length: gridColumns }).map((_, i) => (
              <div key={i} className="card">
                <div className="card__cover">
                  <div className="skeleton" style={{ width: '100%', height: '100%' }} />
                </div>
                <div className="skeleton" style={{ width: '80%', height: '14px', marginBottom: '6px' }} />
                <div className="skeleton" style={{ width: '60%', height: '12px' }} />
              </div>
            ))
          ) : (
            collections.map((pl) => (
              <div key={pl.id} className="card" onClick={() => navigate(`/playlist/${pl.id}`)}>
                <div className="card__cover">
                  <PlaylistCover playlist={pl} />
                  <button
                    className="card__play-btn card__play-overlay"
                    title="Воспроизвести"
                    onClick={(e) => handlePlayPlaylist(e, pl)}
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                  </button>
                </div>
                <div className="card__title">{pl.title}</div>
                <div className="card__subtitle">{pl.description || `${pl.track_count || ''} треков`}</div>
              </div>
            ))
          )}
        </HorizontalSection>
      )}
      </div>
    </div>
  );
}

function useDragToScroll(ref: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    let isPointerDown = false;
    let hasDragged = false;
    let startX = 0;
    let startScrollLeft = 0;

    const handleMouseMove = (e: MouseEvent) => {
      if (!isPointerDown) return;
      const dx = e.clientX - startX;
      if (!hasDragged && Math.abs(dx) >= 5) {
        hasDragged = true;
        el.classList.add('is-dragging');
      }
      if (hasDragged) {
        e.preventDefault();
        el.scrollLeft = startScrollLeft - dx;
      }
    };

    const handleMouseUp = () => {
      if (!isPointerDown) return;
      isPointerDown = false;
      el.classList.remove('is-dragging');
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      if (hasDragged) {
        window.setTimeout(() => {
          hasDragged = false;
        }, 0);
      }
    };

    const handleMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      if (el.scrollWidth <= el.clientWidth) return;
      isPointerDown = true;
      hasDragged = false;
      startX = e.clientX;
      startScrollLeft = el.scrollLeft;
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    };

    const handleClickCapture = (e: MouseEvent) => {
      if (hasDragged) {
        e.preventDefault();
        e.stopPropagation();
        hasDragged = false;
      }
    };

    const handleDragStart = (e: DragEvent) => {
      e.preventDefault();
    };

    el.addEventListener('mousedown', handleMouseDown);
    el.addEventListener('click', handleClickCapture, true);
    el.addEventListener('dragstart', handleDragStart);

    return () => {
      el.classList.remove('is-dragging');
      el.removeEventListener('mousedown', handleMouseDown);
      el.removeEventListener('click', handleClickCapture, true);
      el.removeEventListener('dragstart', handleDragStart);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [ref]);
}

function HorizontalSection({
  title,
  loading,
  depsKey,
  action,
  children,
}: {
  title: string;
  loading: boolean;
  depsKey: string | number;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  useDragToScroll(rowRef);
  const [scrollState, setScrollState] = useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });

  useEffect(() => {
    const el = rowRef.current;
    if (!el) return;

    const updateScrollButtons = () => {
      const { scrollLeft, scrollWidth, clientWidth } = el;
      const canLeft = scrollLeft > 2;
      const canRight = scrollLeft + clientWidth < scrollWidth - 2;
      setScrollState((prev) =>
        prev.left === canLeft && prev.right === canRight ? prev : { left: canLeft, right: canRight }
      );
    };

    updateScrollButtons();
    el.addEventListener('scroll', updateScrollButtons, { passive: true });
    const ro = new ResizeObserver(updateScrollButtons);
    ro.observe(el);

    return () => {
      el.removeEventListener('scroll', updateScrollButtons);
      ro.disconnect();
    };
  }, [depsKey]);

  const scrollRow = (direction: -1 | 1) => {
    const el = rowRef.current;
    if (!el) return;
    const distance = Math.max(360, Math.floor(el.clientWidth * 0.75));
    el.scrollBy({ left: direction * distance, behavior: 'smooth' });
  };

  return (
    <section className="mb-lg">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
        <h3 style={{ margin: 0 }}>{title}</h3>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {action}
          {!loading && (scrollState.left || scrollState.right) && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <button
                type="button"
                className="btn btn--ghost"
                aria-label={`Прокрутить «${title}» влево`}
                disabled={!scrollState.left}
                onClick={() => scrollRow(-1)}
                style={{
                  width: '30px',
                  height: '30px',
                  padding: 0,
                  borderRadius: '50%',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: scrollState.left ? 1 : 0.35,
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M15 18l-6-6 6-6" />
                </svg>
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                aria-label={`Прокрутить «${title}» вправо`}
                disabled={!scrollState.right}
                onClick={() => scrollRow(1)}
                style={{
                  width: '30px',
                  height: '30px',
                  padding: 0,
                  borderRadius: '50%',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: scrollState.right ? 1 : 0.35,
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </button>
            </div>
          )}
        </div>
      </div>

      <div ref={rowRef} className="card-scroll-row">
        {children}
      </div>
    </section>
  );
}
