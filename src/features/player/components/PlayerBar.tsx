import { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePlayerStore, type AudioQuality } from '../playerStore';
import { useFavouritesStore } from '../../favourites/favouritesStore';

import { formatTime } from '../../../lib/formatters';
import { showToast } from '../../../components/Toast';
import { ArtistLinks } from '../../../components/ArtistLinks';
import { LikeButton } from '../../../components/LikeButton';
import { DislikeButton } from '../../../components/DislikeButton';
import { DislikeIcon } from '../../../components/DislikeIcon';
import { useDislikesStore } from '../../dislikes/dislikesStore';
import { ShareTrackMenuItem } from '../../../components/ShareTrackMenuItem';
import { fetchUnifiedLyrics, probeAllSources } from '../lyricsService';
import { useVolumeWheel } from '../useVolumeWheel';
import { usePlaylistModalStore } from '../../playlists/playlistModalStore';
import { getAudioQualityDetails } from '../../../lib/audioQuality';
import { useNativeAudioSettingsStore } from '../../settings/nativeAudioSettingsStore';
import { CrystalIcon } from '../../../components/CrystalIcon';
import { SberCastButton } from '../../sbercast/components/SberCastButton';
import { useSberCastStore } from '../../sbercast/sbercastStore';
import { DseeQualityToggle } from './DseeQualityToggle';


const QUALITY_LIST: { id: AudioQuality; badge: string; label: string; desc: string }[] = [
  { id: 'flac', badge: 'HiFi', label: 'HiFi', desc: 'Без потерь • FLAC до 1411 кбит/с' },
  { id: 'high', badge: 'HQ', label: 'HQ', desc: 'Высокое • MP3 320 кбит/с' },
  { id: 'mid', badge: 'SQ', label: 'SQ', desc: 'Стандартное • MP3 192 кбит/с' },
];

export function PlayerBar() {
  const isSberCastConnected = useSberCastStore((s) => s.isConnected);
  const {
    currentTrack,
    isPlaying,
    isStreamLoading,
    progress,
    duration,
    volume,
    isMuted,
    shuffle,
    repeat,
    quality,
    setQuality,
    togglePlay,
    nextTrack,
    previousTrack,
    seekTo,
    setVolume,
    toggleMute,
    toggleShuffle,
    cycleRepeat,
    openFullscreenPlayer,
    streamInfo,
    sidePanelTab,
    toggleSidePanel,
    startTrackRadio,
  } = usePlayerStore();

  const navigate = useNavigate();
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const qualityMenuRef = useRef<HTMLDivElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const progressTrackRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dragTime, setDragTime] = useState<number | null>(null);
  const volumeControlRef = useVolumeWheel();
  const liveDseeInfo = useNativeAudioSettingsStore((s) => (s.useNativeAudio ? s.liveDseeInfo : null));
  const isDseeLoading = isPlaying && Boolean(liveDseeInfo?.dseeProcessing);
  const audioDetails = useMemo(
    () => getAudioQualityDetails(streamInfo, quality, liveDseeInfo),
    [streamInfo, quality, liveDseeInfo]
  );

  useEffect(() => {
    if (!showQualityMenu && !isMoreMenuOpen) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (qualityMenuRef.current && !qualityMenuRef.current.contains(e.target as Node)) {
        setShowQualityMenu(false);
      }
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setIsMoreMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowQualityMenu(false);
        setIsMoreMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [showQualityMenu, isMoreMenuOpen]);

  // Prefetch lyrics & source probe in background for current playing track so fullscreen opens instantly
  useEffect(() => {
    if (currentTrack) {
      fetchUnifiedLyrics(currentTrack).catch(() => {});
      probeAllSources(currentTrack).catch(() => {});
    }
  }, [currentTrack?.id]);

  const isLiked = useFavouritesStore((s) => s.isLiked(currentTrack?.id));
  const toggleLikeTrack = useFavouritesStore((s) => s.toggleLikeTrack);
  const isDisliked = useDislikesStore((s) => s.isDisliked(currentTrack?.id));
  const toggleDislikeTrack = useDislikesStore((s) => s.toggleDislikeTrack);

  const displayProgress = dragTime !== null ? dragTime : progress;
  const progressPercent = duration > 0 ? Math.min(100, Math.max(0, (displayProgress / duration) * 100)) : 0;

  const calculateTimeFromEvent = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const el = progressTrackRef.current;
      if (!el || duration <= 0) return 0;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      const percent = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      return percent * duration;
    },
    [duration]
  );

  const handleProgressPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || duration <= 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    setDragTime(calculateTimeFromEvent(e));
  };

  const handleProgressPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    setDragTime(calculateTimeFromEvent(e));
  };

  const handleProgressPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    const finalTime = calculateTimeFromEvent(e);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setIsDragging(false);
    setDragTime(null);
    seekTo(finalTime);
  };

  const handleProgressPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setIsDragging(false);
    setDragTime(null);
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setVolume(parseFloat(e.target.value));
  };

  return (
    <div className="player-bar player-area">
      {/* Left: Track Info */}
      <div className="player-bar__track">
        {currentTrack ? (
          <>
            <div
              className="player-bar__cover"
              style={{ cursor: 'pointer' }}
              onClick={() => openFullscreenPlayer('track')}
              title="Открыть полноэкранный плеер"
            >
              {currentTrack.cover_url && (
                <img src={currentTrack.cover_url} alt={currentTrack.title} />
              )}
            </div>
            <div className="player-bar__info">
              <div
                className="player-bar__title"
                style={{ cursor: currentTrack.album_id ? 'pointer' : 'default' }}
                onClick={() => currentTrack.album_id && navigate(`/album/${currentTrack.album_id}`)}
                title={currentTrack.title}
              >
                {currentTrack.title}
              </div>
              <div className="player-bar__artist">
                <ArtistLinks
                  artists={currentTrack.artists}
                  artistId={currentTrack.artist_id}
                  artistName={currentTrack.artist}
                />
              </div>
              {!isSberCastConnected && (
                <div
                  className="player-bar__quality"
                  onClick={() => setShowQualityMenu((prev) => !prev)}
                  title={`Качество звука: ${audioDetails.fullSummary}`}
                >
                  <span className="player-bar__quality-meta">
                    {audioDetails.codec === 'FLAC' || audioDetails.dseeActive
                      ? `${audioDetails.bitDepthText} / ${audioDetails.sampleRateText} • ${audioDetails.bitrateText}`
                      : `${audioDetails.bitrateText} • ${audioDetails.sampleRateText}`}
                    {(audioDetails.dseeActive || isDseeLoading) && (
                      <span
                        className={`dsee-badge${isDseeLoading ? ' dsee-badge--loading' : ''}`}
                        title={
                          isDseeLoading
                            ? 'Улучшение звука Sony DSEE HX...'
                            : audioDetails.dseeSummary || 'Sony DSEE HX'
                        }
                      >
                        DSEE HX
                      </span>
                    )}
                  </span>
                </div>
              )}
            </div>


            <LikeButton
              isLiked={!!isLiked}
              onToggle={() => currentTrack && toggleLikeTrack(currentTrack.id)}
              title={isLiked ? 'Удалить из любимых (L)' : 'Добавить в любимое (L)'}
              size={18}
            />

            <DislikeButton
              isDisliked={!!isDisliked}
              onToggle={() => currentTrack && toggleDislikeTrack(currentTrack.id)}
              title={isDisliked ? 'Снять отметку «Не нравится» (D)' : 'Не нравится / Скрыть (D)'}
              size={18}
            />

            <div style={{ position: 'relative' }} ref={moreMenuRef}>
              <button
                type="button"
                className="player-bar__btn"
                onClick={() => setIsMoreMenuOpen((p) => !p)}
                title="Дополнительно"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                  <circle cx="5" cy="12" r="2" />
                  <circle cx="12" cy="12" r="2" />
                  <circle cx="19" cy="12" r="2" />
                </svg>
              </button>

              {isMoreMenuOpen && (
                <div className="player-bar-dropdown-menu">
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreMenuOpen(false);
                      startTrackRadio(currentTrack);
                      showToast(`Запущен поток в стиле «${currentTrack.title}»`, 'info');
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9" />
                      <path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5" />
                      <circle cx="12" cy="12" r="2" fill="currentColor" />
                      <path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5" />
                      <path d="M19.1 4.9C23 8.8 23 15.2 19.1 19.1" />
                    </svg>
                    Поток по треку
                  </button>
                  <ShareTrackMenuItem
                    track={currentTrack}
                    onClose={() => setIsMoreMenuOpen(false)}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreMenuOpen(false);
                      usePlaylistModalStore.getState().openAddToPlaylist(currentTrack);
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="12" y1="5" x2="12" y2="19" />
                      <line x1="5" y1="12" x2="19" y2="12" />
                    </svg>
                    Добавить в плейлист
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreMenuOpen(false);
                      navigator.clipboard.writeText(`${currentTrack.artist} - ${currentTrack.title}`);
                      showToast('Название трека скопировано', 'info');
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                    </svg>
                    Скопировать название
                  </button>
                  {currentTrack.album_id && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsMoreMenuOpen(false);
                        navigate(`/album/${currentTrack.album_id}`);
                      }}
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <circle cx="12" cy="12" r="10" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                      Перейти к альбому
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreMenuOpen(false);
                      toggleDislikeTrack(currentTrack.id);
                    }}
                  >
                    <DislikeIcon size={16} active={isDisliked} />
                    {isDisliked ? 'Снять отметку «Не нравится»' : 'Не рекомендовать трек'}
                  </button>
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="player-bar__info">
            <div className="player-bar__title" style={{ color: 'var(--text-muted)' }}>
              Ничего не играет
            </div>
          </div>
        )}
      </div>

      {/* Center: Controls */}
      <div className="player-bar__controls">
        <div className="player-bar__buttons">
          <button
            className={`player-bar__btn ${shuffle ? 'player-bar__btn--active' : ''}`}
            onClick={toggleShuffle}
            title="Перемешать"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M2 4H6L10 12H14M2 12H6L10 4H14M12 3L14 4L12 5M12 11L14 12L12 13" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </button>

          <button className="player-bar__btn" onClick={previousTrack} title="Предыдущий">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M12 3L6 8L12 13" fill="currentColor"/>
              <path d="M4 3V13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
            </svg>
          </button>

          <button
            className="player-bar__btn player-bar__btn--play"
            onClick={togglePlay}
            title={isPlaying ? 'Пауза' : 'Воспроизвести'}
          >
            {isPlaying ? (
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                <rect x="4" y="3" width="3" height="10" rx="0.5" fill="currentColor"/>
                <rect x="9" y="3" width="3" height="10" rx="0.5" fill="currentColor"/>
              </svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                <path d="M5 3L13 8L5 13V3Z" fill="currentColor"/>
              </svg>
            )}
          </button>

          <button className="player-bar__btn" onClick={nextTrack} title="Следующий">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M4 3L10 8L4 13" fill="currentColor"/>
              <path d="M12 3V13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
            </svg>
          </button>

          <button
            className={`player-bar__btn ${repeat !== 'off' ? 'player-bar__btn--active' : ''}`}
            onClick={cycleRepeat}
            title={repeat === 'one' ? 'Повторять трек' : repeat === 'all' ? 'Повторять все' : 'Повтор выкл'}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M2 6C2 4.34 3.34 3 5 3H11C12.66 3 14 4.34 14 6V7M14 10C14 11.66 12.66 13 11 13H5C3.34 13 2 11.66 2 10V9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
              <path d="M12 5L14 7L16 5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/>
              <path d="M4 11L2 9L0 11" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/>
              {repeat === 'one' && <text x="7" y="10" fontSize="7" fill="currentColor" fontWeight="bold">1</text>}
            </svg>
          </button>
        </div>

        {/* Progress Bar */}
        <div className="progress-bar">
          <span className="progress-bar__time">{formatTime(displayProgress)}</span>
          <div
            ref={progressTrackRef}
            className={`progress-bar__track${
              isDragging ? ' progress-bar__track--dragging' : ''
            }${
              isDseeLoading
                ? ' progress-bar__track--loading progress-bar__track--loading-dsee'
                : isStreamLoading
                  ? ' progress-bar__track--loading'
                  : ''
            }`}
            onPointerDown={handleProgressPointerDown}
            onPointerMove={handleProgressPointerMove}
            onPointerUp={handleProgressPointerUp}
            onPointerCancel={handleProgressPointerCancel}
          >
            <div className="progress-bar__fill" style={{ width: `${progressPercent}%` }} />
          </div>
          <span className="progress-bar__time">{formatTime(duration)}</span>
        </div>
      </div>

      {/* Right: Volume & Extras */}
      <div className="player-bar__right">
        {/* Quality Switcher */}
        {!isSberCastConnected && (
          <div className="player-quality-container" ref={qualityMenuRef}>
            <button
              type="button"
              className={`quality-badge-btn quality-badge-btn--${
                audioDetails.isHiRes
                  ? 'hires'
                  : audioDetails.badgeLabel === 'HiFi'
                  ? 'hifi'
                  : audioDetails.badgeLabel === 'HQ'
                  ? 'hq'
                  : 'sq'
              } ${showQualityMenu ? 'quality-badge-btn--active' : ''}`}
              onClick={() => setShowQualityMenu((prev) => !prev)}
              title={`Качество звука: ${audioDetails.fullSummary}`}
              aria-label="Выбор качества звука"
            >
              {audioDetails.badgeLabel}
              {audioDetails.badgeLabel === 'HiFi' && (
                <CrystalIcon size={10} className="quality-badge__crystal" />
              )}
            </button>

            {showQualityMenu && (
              <div className="quality-menu">
                <div className="quality-menu__header">Качество звука</div>
                <div className="quality-menu__list">
                  {QUALITY_LIST.map((item) => {
                    const isSelected = quality === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`quality-menu__item ${isSelected ? 'quality-menu__item--active' : ''}`}
                        onClick={() => {
                          if (quality !== item.id) {
                            setQuality(item.id);
                            showToast(`Качество ${item.badge} применится со следующего трека`, 'info');
                          }
                          setShowQualityMenu(false);
                        }}
                      >
                        <span
                          className={`quality-badge quality-badge--${
                            item.id === 'flac' ? 'hifi' : item.id === 'high' ? 'hq' : 'sq'
                          }`}
                        >
                          {item.badge}
                          {item.badge === 'HiFi' && (
                            <CrystalIcon size={10} className="quality-badge__crystal" />
                          )}
                        </span>
                        <div className="quality-menu__info">
                          <div className="quality-menu__label">{item.label}</div>
                          <div className="quality-menu__desc">{item.desc}</div>
                        </div>
                        {isSelected && (
                          <svg
                            className="quality-menu__check"
                            width="16"
                            height="16"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                        )}
                      </button>
                    );
                  })}
                </div>
                <div className="quality-menu__divider" />
                <DseeQualityToggle variant="bar" />
              </div>
            )}
          </div>
        )}

        <div
          ref={volumeControlRef}
          className={`volume-control ${isSberCastConnected ? 'volume-control--sbercast' : ''}`}
          title={
            isSberCastConnected
              ? `Громкость колонки SberCast: ${Math.round((isMuted ? 0 : volume) * 100)}% (прокрутка колёсиком мыши)`
              : `Громкость: ${Math.round((isMuted ? 0 : volume) * 100)}% (прокрутка колёсиком мыши)`
          }
        >
          <button
            className="player-bar__btn"
            onClick={toggleMute}
            title={
              isSberCastConnected
                ? isMuted
                  ? 'Включить звук колонки'
                  : 'Выключить звук колонки (колёсико для громкости)'
                : isMuted
                ? 'Включить звук'
                : 'Выключить звук (колёсико для громкости)'
            }
            style={{
              color: isSberCastConnected ? '#21c063' : undefined,
            }}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              {isMuted || volume === 0 ? (
                <>
                  <path d="M2 6H4L8 3V13L4 10H2V6Z" fill="currentColor"/>
                  <path d="M11 6L14 9M14 6L11 9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
                </>
              ) : volume < 0.5 ? (
                <>
                  <path d="M2 6H4L8 3V13L4 10H2V6Z" fill="currentColor"/>
                  <path d="M11 5.5C11.8 6.5 11.8 9.5 11 10.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
                </>
              ) : (
                <>
                  <path d="M2 6H4L8 3V13L4 10H2V6Z" fill="currentColor"/>
                  <path d="M11 4C12.5 5.5 12.5 10.5 11 12" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
                  <path d="M13 2.5C15 4.5 15 11.5 13 13.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
                </>
              )}
            </svg>
          </button>
          <input
            type="range"
            className="volume-control__slider"
            min="0"
            max="1"
            step="0.01"
            value={isMuted ? 0 : volume}
            onChange={handleVolumeChange}
            style={{
              background: `linear-gradient(to right, ${isSberCastConnected ? '#21c063' : '#ffffff'} 0%, ${isSberCastConnected ? '#21c063' : '#ffffff'} ${Math.round((isMuted ? 0 : volume) * 100)}%, rgba(255, 255, 255, 0.18) ${Math.round((isMuted ? 0 : volume) * 100)}%, rgba(255, 255, 255, 0.18) 100%)`,
            }}
            title={
              isSberCastConnected
                ? `Громкость колонки SberCast: ${Math.round((isMuted ? 0 : volume) * 100)}% (прокрутка колёсиком мыши)`
                : `Громкость: ${Math.round((isMuted ? 0 : volume) * 100)}% (прокрутка колёсиком мыши)`
            }
          />
        </div>

        {/* SberCast, Lyrics, Queue, Fullscreen Buttons */}
        <SberCastButton />

        <button
          className={`player-bar__btn ${sidePanelTab === 'lyrics' ? 'player-bar__btn--active' : ''}`}
          onClick={() => toggleSidePanel('lyrics')}
          title="Текст песни"
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
            <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
            <line x1="12" y1="19" x2="12" y2="23" />
            <line x1="8" y1="23" x2="16" y2="23" />
          </svg>
        </button>

        <button
          className={`player-bar__btn ${sidePanelTab === 'queue' ? 'player-bar__btn--active' : ''}`}
          onClick={() => toggleSidePanel('queue')}
          title="Очередь воспроизведения"
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="8" y1="6" x2="21" y2="6" />
            <line x1="8" y1="12" x2="21" y2="12" />
            <line x1="8" y1="18" x2="21" y2="18" />
            <line x1="3" y1="6" x2="3.01" y2="6" />
            <line x1="3" y1="12" x2="3.01" y2="12" />
            <line x1="3" y1="18" x2="3.01" y2="18" />
          </svg>
        </button>

        <button
          className="player-bar__btn"
          onClick={() => openFullscreenPlayer('track')}
          title="Полноэкранный плеер (F)"
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 3 21 3 21 9" />
            <polyline points="9 21 3 21 3 15" />
            <line x1="21" y1="3" x2="14" y2="10" />
            <line x1="3" y1="21" x2="10" y2="14" />
          </svg>
        </button>
      </div>
    </div>
  );
}
