import { useState, useEffect, useRef, useMemo } from 'react';
import { usePlayerStore } from '../playerStore';
import { useShallow } from 'zustand/react/shallow';
import { useFavouritesStore } from '../../favourites/favouritesStore';
import { useDislikesStore } from '../../dislikes/dislikesStore';
import { formatTime } from '../../../lib/formatters';
import { CrystalIcon } from '../../../components/CrystalIcon';
import { LikeButton } from '../../../components/LikeButton';
import { DislikeButton } from '../../../components/DislikeButton';
import { parseLyrics } from '../lyricsParser';
import { lyricLinesToTTML } from '../ttmlConverter';
import { AmLyricsView } from './AmLyricsView';
import { useKaraokeSmoothTime } from '../useKaraokeSmoothTime';
import {
  fetchUnifiedLyrics,
  probeAllSources,
  fetchLyricsBySource,
  getCachedUnifiedLyrics,
  getCachedProbeResults,
  type ResolvedLyrics,
  type SourceAvailability,
} from '../lyricsService';
import { useLyricsSettingsStore } from '../../settings/lyricsSettingsStore';

type LyricsSourceId = 'zvuk' | 'betterlyrics' | 'netease' | 'lrclib';

export function RightSidePanel() {
  const {
    currentTrack,
    isPlaying,
    progress,
    queue,
    queueIndex,
    queueContext,
    isFetchingMoreQueue,
    sidePanelTab,
    closeSidePanel,
    setSidePanelTab,
    openFullscreenPlayer,
    playQueueTrack,
    seekTo,
    loadMoreQueueTracks,
  } = usePlayerStore(
    useShallow((s) => ({
      currentTrack: s.currentTrack,
      isPlaying: s.isPlaying,
      progress: s.sidePanelTab === 'lyrics' ? s.progress : 0,
      queue: s.queue,
      queueIndex: s.queueIndex,
      queueContext: s.queueContext,
      isFetchingMoreQueue: s.isFetchingMoreQueue,
      sidePanelTab: s.sidePanelTab,
      closeSidePanel: s.closeSidePanel,
      setSidePanelTab: s.setSidePanelTab,
      openFullscreenPlayer: s.openFullscreenPlayer,
      playQueueTrack: s.playQueueTrack,
      seekTo: s.seekTo,
      loadMoreQueueTracks: s.loadMoreQueueTracks,
    }))
  );

  const isLiked = useFavouritesStore((s) => s.isLiked(currentTrack?.id));
  const toggleLikeTrack = useFavouritesStore((s) => s.toggleLikeTrack);
  const isDisliked = useDislikesStore((s) => s.isDisliked(currentTrack?.id));
  const toggleDislikeTrack = useDislikesStore((s) => s.toggleDislikeTrack);

  // Lyrics settings
  const {
    enableZvuk,
    enableBetterLyrics,
    enableNetease,
    enableLrclib,
    timingOffset,
  } = useLyricsSettingsStore();

  // Sub-second precision for ultra-smooth 60fps karaoke word fill & line scrolling
  const [smoothTime, setSmoothTime] = useKaraokeSmoothTime({
    isActive: sidePanelTab === 'lyrics',
    isPlaying,
    progress,
  });

  // Lyrics local state
  const [lyricsInfo, setLyricsInfo] = useState<ResolvedLyrics | null>(() => {
    return currentTrack ? (getCachedUnifiedLyrics(currentTrack.id, null) ?? null) : null;
  });
  const [lyricsLoading, setLyricsLoading] = useState(() => {
    if (!currentTrack) return false;
    return getCachedUnifiedLyrics(currentTrack.id, null) === undefined;
  });
  const [sourcesAvailability, setSourcesAvailability] = useState<Record<string, SourceAvailability>>(() => {
    return currentTrack ? (getCachedProbeResults(currentTrack.id) ?? {}) : {};
  });
  const [sourceMenuOpen, setSourceMenuOpen] = useState(false);
  const sourceMenuRef = useRef<HTMLDivElement>(null);

  // Fetch or update lyrics whenever track changes
  useEffect(() => {
    if (!currentTrack) {
      setLyricsInfo(null);
      setLyricsLoading(false);
      return;
    }

    let isMounted = true;
    const cached = getCachedUnifiedLyrics(currentTrack.id, null);
    if (cached !== undefined) {
      setLyricsInfo(cached);
      setLyricsLoading(false);
    } else {
      setLyricsLoading(true);
      fetchUnifiedLyrics(currentTrack)
        .then((res) => {
          if (isMounted) {
            setLyricsInfo(res);
            setLyricsLoading(false);
          }
        })
        .catch(() => {
          if (isMounted) setLyricsLoading(false);
        });
    }

    probeAllSources(currentTrack)
      .then((probes) => {
        if (isMounted) setSourcesAvailability(probes);
      })
      .catch(() => {});

    return () => {
      isMounted = false;
    };
  }, [currentTrack]);

  // Click outside source dropdown
  useEffect(() => {
    if (!sourceMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (sourceMenuRef.current && !sourceMenuRef.current.contains(e.target as Node)) {
        setSourceMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [sourceMenuOpen]);

  // Convert resolved lyrics to TTML for am-lyrics engine (BetterLyrics is already TTML)
  const lyricsTtml = useMemo(() => {
    if (!lyricsInfo || !lyricsInfo.lyrics) return undefined;
    if (lyricsInfo.format === 'ttml') {
      return lyricsInfo.lyrics;
    }
    const parsed = parseLyrics(lyricsInfo.lyrics, lyricsInfo.is_synced);
    if (parsed.length === 0) return undefined;
    return lyricLinesToTTML(parsed, lyricsInfo.is_synced, currentTrack?.duration);
  }, [lyricsInfo, currentTrack?.duration]);

  // Effective audio playback time with user-configured offset
  const effectiveSmoothTime = Math.max(0, smoothTime + timingOffset);

  const handleSourceSelect = async (sourceId: LyricsSourceId) => {
    if (!currentTrack) return;
    setSourceMenuOpen(false);
    setLyricsLoading(true);
    try {
      const res = await fetchLyricsBySource(currentTrack, sourceId);
      setLyricsInfo(res);
    } catch (e) {
      console.warn('[RightSidePanel] Failed to switch lyrics source:', e);
    } finally {
      setLyricsLoading(false);
    }
  };

  if (!sidePanelTab) return null;

  const upcomingQueue = queue.slice(queueIndex + 1);

  return (
    <aside className="right-side-panel">
      {/* Top Header */}
      <div className="right-side-panel__header">
        <div className="right-side-panel__tabs">
          <button
            type="button"
            className={`right-side-panel__tab ${
              sidePanelTab === 'queue' ? 'right-side-panel__tab--active' : ''
            }`}
            onClick={() => setSidePanelTab('queue')}
          >
            <span>Очередь</span>
            {upcomingQueue.length > 0 && (
              <span className="right-side-panel__badge">{upcomingQueue.length}</span>
            )}
          </button>
          <button
            type="button"
            className={`right-side-panel__tab ${
              sidePanelTab === 'lyrics' ? 'right-side-panel__tab--active' : ''
            }`}
            onClick={() => setSidePanelTab('lyrics')}
          >
            <span>Текст песни</span>
            {lyricsInfo && (
              <span className="right-side-panel__badge right-side-panel__badge--accent">
                {lyricsInfo.has_word_sync ? 'Караоке' : lyricsInfo.is_synced ? 'LRC' : 'Текст'}
              </span>
            )}
          </button>
        </div>

        <div className="right-side-panel__actions">
          <button
            type="button"
            className="right-side-panel__action-btn"
            onClick={() => openFullscreenPlayer(sidePanelTab)}
            title="Развернуть во весь экран"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 3 21 3 21 9" />
              <polyline points="9 21 3 21 3 15" />
              <line x1="21" y1="3" x2="14" y2="10" />
              <line x1="3" y1="21" x2="10" y2="14" />
            </svg>
          </button>

          <button
            type="button"
            className="right-side-panel__action-btn"
            onClick={closeSidePanel}
            title="Закрыть панель (Esc)"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="right-side-panel__body">
        {/* TAB: QUEUE */}
        {sidePanelTab === 'queue' && (
          <div className="right-side-panel__queue-view">
            {/* Current Playing Track */}
            {currentTrack && (
              <div className="side-queue-section">
                <div className="side-queue-section__title">СЕЙЧАС ИГРАЕТ</div>
                <div className="side-queue-item side-queue-item--current">
                  <div className="side-queue-item__thumb">
                    {currentTrack.cover_url ? (
                      <img src={currentTrack.cover_url} alt={currentTrack.title} />
                    ) : (
                      <span>🎵</span>
                    )}
                  </div>
                  <div className="side-queue-item__meta">
                    <div className="side-queue-item__title" title={currentTrack.title}>
                      <span>{currentTrack.title}</span>
                      {currentTrack.has_flac && (
                        <span className="track-badge-hifi" title="HiFi Audio (Lossless)"><CrystalIcon size={11} /></span>
                      )}
                    </div>
                    <div className="side-queue-item__artist" title={currentTrack.artist}>
                      {currentTrack.artist}
                    </div>
                  </div>
                  <div className="side-queue-item__actions">
                    <LikeButton
                      isLiked={!!isLiked}
                      onToggle={() => toggleLikeTrack(currentTrack.id)}
                      size={16}
                    />
                    <DislikeButton
                      isDisliked={!!isDisliked}
                      onToggle={() => toggleDislikeTrack(currentTrack.id)}
                      size={16}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Upcoming Queue */}
            <div className="side-queue-section side-queue-section--upcoming">
              <div className="side-queue-section__header">
                <span className="side-queue-section__title">
                  ДАЛЕЕ В ОЧЕРЕДИ {upcomingQueue.length > 0 && `(${upcomingQueue.length})`}
                </span>
              </div>

              {upcomingQueue.length > 0 ? (
                <div className="side-queue-list">
                  {upcomingQueue.map((track, i) => {
                    const actualIdx = queueIndex + 1 + i;
                    return (
                      <div
                        key={`${track.id}-${actualIdx}`}
                        className="side-queue-item"
                        onClick={() => playQueueTrack(actualIdx)}
                      >
                        <span className="side-queue-item__index">{i + 1}</span>
                        <div className="side-queue-item__thumb">
                          {track.cover_url ? (
                            <img src={track.cover_url} alt={track.title} />
                          ) : (
                            <span>🎵</span>
                          )}
                        </div>
                        <div className="side-queue-item__meta">
                          <div className="side-queue-item__title" title={track.title}>
                            <span>{track.title}</span>
                            {track.has_flac && (
                              <span className="track-badge-hifi" title="HiFi Audio (Lossless)"><CrystalIcon size={11} /></span>
                            )}
                          </div>
                          <div className="side-queue-item__artist" title={track.artist}>
                            {track.artist}
                          </div>
                        </div>
                        <div className="side-queue-item__duration">
                          {formatTime(track.duration)}
                        </div>
                      </div>
                    );
                  })}

                  {queueContext?.hasNext && (
                    <button
                      type="button"
                      className="side-queue-load-more"
                      onClick={() => loadMoreQueueTracks()}
                      disabled={isFetchingMoreQueue}
                    >
                      {isFetchingMoreQueue ? 'Загрузка...' : 'Загрузить ещё треки'}
                    </button>
                  )}
                </div>
              ) : (
                <div className="side-queue-empty">
                  <span>Очередь воспроизведения пуста</span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB: LYRICS */}
        {sidePanelTab === 'lyrics' && (
          <div className="right-side-panel__lyrics-view">
            {/* Top Source HUD */}
            <div className="side-lyrics-hud">
              <div className="side-lyrics-source-selector" ref={sourceMenuRef}>
                <button
                  type="button"
                  className={`side-lyrics-source-tag ${
                    sourceMenuOpen ? 'side-lyrics-source-tag--open' : ''
                  }`}
                  onClick={() => setSourceMenuOpen((p) => !p)}
                  title="Выбрать источник текста"
                >
                  <span className="side-lyrics-source-tag__name">
                    {lyricsInfo ? lyricsInfo.sourceLabel : 'Поиск текста...'}
                  </span>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                </button>

                {sourceMenuOpen && (
                  <div className="side-lyrics-source-menu">
                    <div className="side-lyrics-source-menu__title">ИСТОЧНИК ТЕКСТА</div>
                    {(
                      [
                        { id: 'betterlyrics', label: 'Apple Music / Better Lyrics', enabled: enableBetterLyrics },
                        { id: 'zvuk', label: 'Звук', enabled: enableZvuk },
                        { id: 'netease', label: 'NetEase Cloud', enabled: enableNetease },
                        { id: 'lrclib', label: 'LRCLIB (Community)', enabled: enableLrclib },
                      ] as const
                    ).map((src) => {
                      const avail = sourcesAvailability[src.id];
                      const isCurrent = lyricsInfo?.source === src.id;
                      return (
                        <button
                          key={src.id}
                          type="button"
                          className={`side-lyrics-source-item ${
                            isCurrent ? 'side-lyrics-source-item--current' : ''
                          }`}
                          onClick={() => handleSourceSelect(src.id)}
                        >
                          <span className="side-lyrics-source-item__name">{src.label}</span>
                          {avail && avail.status === 'available' && (
                            <span className="side-lyrics-source-item__badge">
                              {avail.hasWordSync ? 'Караоке' : avail.isSynced ? 'LRC' : 'Текст'}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Lyrics Scrollable Container */}
            <div className="side-lyrics-container side-lyrics-container--am">
              {lyricsLoading ? (
                <div className="side-lyrics-status">
                  <div className="side-lyrics-spinner" />
                  <span>Загрузка текста песни...</span>
                </div>
              ) : currentTrack ? (
                <AmLyricsView
                  key={`${currentTrack.id}:${lyricsInfo?.source ?? 'am-fallback'}`}
                  className="side-am-lyrics"
                  ttml={lyricsTtml}
                  songTitle={currentTrack.title}
                  songArtist={currentTrack.artist}
                  songAlbum={currentTrack.album ?? undefined}
                  songDurationMs={
                    currentTrack.duration > 0
                      ? Math.round(currentTrack.duration * 1000)
                      : undefined
                  }
                  currentTimeMs={effectiveSmoothTime * 1000}
                  paused={!isPlaying}
                  onLineClick={(timestampMs) => {
                    const targetAudioTime = Math.max(0, timestampMs / 1000 - timingOffset);
                    seekTo(targetAudioTime);
                    setSmoothTime(targetAudioTime);
                  }}
                />
              ) : (
                <div className="side-lyrics-status">
                  <span>Текст для этого трека не найден</span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
