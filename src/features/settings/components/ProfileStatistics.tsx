import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  getUserStatistics,
  getTrack,
  type UserStatisticsResponse,
  type PeriodStatisticsData,
  type PlatformStatisticsData,
  type TopTrackStat,
} from '../../../api';
import { usePlayerStore } from '../../player/playerStore';
import { useShallow } from 'zustand/react/shallow';
import { showToast } from '../../../components/Toast';

const PERIOD_LABELS: Record<string, string> = {
  WEEK: 'Неделя',
  MONTH: 'Месяц',
  YEAR: 'Год (Итоги)',
};

function PlatformIcon({ code }: { code: string }) {
  const common = {
    width: 14,
    height: 14,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    style: { flexShrink: 0, opacity: 0.88 },
  };

  switch (code) {
    case 'ALL':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="10" />
          <path d="M2 12h20" />
          <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
        </svg>
      );
    case 'APP':
      return (
        <svg {...common}>
          <rect x="6" y="2" width="12" height="20" rx="2.5" />
          <line x1="12" y1="18" x2="12.01" y2="18" />
        </svg>
      );
    case 'SBERDEVICES':
    case 'DEVICES':
      return (
        <svg {...common}>
          <rect x="6" y="3" width="12" height="18" rx="3" />
          <circle cx="12" cy="14" r="3" />
          <line x1="12" y1="7" x2="12.01" y2="7" />
        </svg>
      );
    case 'WEB':
      return (
        <svg {...common}>
          <rect x="2" y="4" width="20" height="13" rx="2" />
          <path d="M2 20h20" />
        </svg>
      );
    case 'AUTO':
      return (
        <svg {...common}>
          <path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9L18 10l-2.3-4.6A2 2 0 0 0 13.9 4H9.1a2 2 0 0 0-1.8 1.1L5 10l-2.5 1.1C1.7 11.3 1 12.1 1 13v3c0 .6.4 1 1 1h2" />
          <circle cx="7" cy="17" r="2" />
          <circle cx="17" cy="17" r="2" />
        </svg>
      );
    case 'OKKO':
      return (
        <svg {...common}>
          <rect x="2" y="4" width="20" height="16" rx="2.5" />
          <polygon points="10 9 16 12 10 15 10 9" fill="currentColor" stroke="none" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <path d="M9 18V5l12-2v13" />
          <circle cx="6" cy="18" r="3" />
          <circle cx="18" cy="16" r="3" />
        </svg>
      );
  }
}

const PLATFORM_LABELS: Record<string, string> = {
  ALL: 'Все платформы',
  APP: 'Приложение',
  SBERDEVICES: 'Умные устройства',
  DEVICES: 'Умные устройства',
  WEB: 'Веб',
  AUTO: 'Авто',
  OKKO: 'Okko',
};

const CONTENT_TYPE_CONFIG: Record<string, { label: string; color: string }> = {
  MUSIC: { label: 'Музыка', color: '#21A038' },
  PODCAST: { label: 'Подкасты', color: '#8B5CF6' },
  AUDIOBOOK: { label: 'Аудиокниги', color: '#F59E0B' },
};

function formatListeningTime(minutes: number): string {
  if (minutes < 1) return '< 1 мин';
  if (minutes < 60) return `${minutes} мин`;
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  return remMinutes > 0 ? `${hours} ч ${remMinutes} мин` : `${hours} ч`;
}

function formatDate(dateStr?: string | null): string | null {
  if (!dateStr) return null;
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return null;
    return d.toLocaleDateString('ru-RU', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return null;
  }
}

export function ProfileStatistics() {
  const navigate = useNavigate();
  const { setTrack, setQueue, currentTrack, isPlaying } = usePlayerStore(
    useShallow((s) => ({
      setTrack: s.setTrack,
      setQueue: s.setQueue,
      currentTrack: s.currentTrack,
      isPlaying: s.isPlaying,
    }))
  );

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [stats, setStats] = useState<UserStatisticsResponse | null>(null);
  const [selectedPeriod, setSelectedPeriod] = useState<string>('WEEK');
  const [selectedPlatform, setSelectedPlatform] = useState<string>('ALL');
  const [playingTrackId, setPlayingTrackId] = useState<string | null>(null);

  const loadStatistics = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    try {
      const res = await getUserStatistics();
      setStats(res);

      if (res && res.statistics && res.statistics.length > 0) {
        // If current period is not in returned list, select the first available
        const hasPeriod = res.statistics.some((s) => s.period === selectedPeriod);
        if (!hasPeriod) {
          setSelectedPeriod(res.statistics[0].period);
        }
      }
      if (isManualRefresh) {
        showToast('Статистика обновлена', 'info');
      }
    } catch (err) {
      console.warn('[ProfileStatistics] Error loading stats:', err);
      if (isManualRefresh) {
        showToast('Не удалось загрузить статистику прослушиваний', 'error');
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [selectedPeriod]);

  useEffect(() => {
    loadStatistics();
  }, [loadStatistics]);

  // Current period data
  const currentPeriodData: PeriodStatisticsData | undefined = stats?.statistics?.find(
    (s) => s.period === selectedPeriod
  ) || stats?.statistics?.[0];

  // Available platforms for the period
  const availablePlatforms: string[] = currentPeriodData
    ? currentPeriodData.data.map((d) => d.app)
    : ['ALL'];

  // Ensure active platform is valid
  const effectivePlatform = availablePlatforms.includes(selectedPlatform)
    ? selectedPlatform
    : availablePlatforms[0] || 'ALL';

  // Current platform data
  const platformData: PlatformStatisticsData | undefined =
    currentPeriodData?.data?.find((d) => d.app === effectivePlatform) ||
    currentPeriodData?.data?.[0];

  const handlePlayTrack = async (trackStat: TopTrackStat) => {
    if (!trackStat.id) return;
    const trackIdNum = parseInt(trackStat.id, 10);
    if (isNaN(trackIdNum)) return;

    try {
      setPlayingTrackId(trackStat.id);
      const fullTrack = await getTrack(trackIdNum);
      if (fullTrack) {
        setTrack(fullTrack);
        setQueue([fullTrack], 0);
      }
    } catch (e) {
      console.warn('Failed to play top track:', e);
      showToast('Не удалось воспроизвести трек', 'error');
    } finally {
      setPlayingTrackId(null);
    }
  };

  if (loading) {
    return (
      <section
        style={{
          padding: '24px',
          background: 'var(--bg-secondary)',
          borderRadius: 'var(--radius-lg)',
          border: '1px solid var(--border-subtle)',
          display: 'flex',
          flexDirection: 'column',
          gap: '16px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ height: '22px', width: '220px', background: 'var(--bg-card)', borderRadius: '6px' }} />
          <div style={{ height: '32px', width: '120px', background: 'var(--bg-card)', borderRadius: '8px' }} />
        </div>
        <div style={{ height: '110px', background: 'var(--bg-card)', borderRadius: '12px' }} />
        <div style={{ height: '140px', background: 'var(--bg-card)', borderRadius: '12px' }} />
      </section>
    );
  }

  const hasData =
    Boolean(platformData) &&
    ((platformData?.totalListeningTime ?? 0) > 0 ||
      (platformData?.listeningStats?.length ?? 0) > 0 ||
      (platformData?.topTracksStats?.length ?? 0) > 0 ||
      (platformData?.topArtistsStats?.length ?? 0) > 0);

  const totalMinutes = platformData?.totalListeningTime || 0;
  const listeningStats = platformData?.listeningStats || [];
  const topTracks = platformData?.topTracksStats || [];
  const topArtists = platformData?.topArtistsStats || [];
  const topGenres = platformData?.topGenresStats || [];

  return (
    <section
      style={{
        padding: '22px',
        background: 'var(--bg-secondary)',
        borderRadius: 'var(--radius-lg)',
        border: '1px solid var(--border-subtle)',
        display: 'flex',
        flexDirection: 'column',
        gap: '20px',
      }}
    >
      {/* Header with Title, Segment, and Refresh button */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <h4 style={{ margin: 0, fontSize: '17px', fontWeight: 700, color: 'var(--text-primary)' }}>
            Статистика прослушиваний
          </h4>

          {stats?.segment && (
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '4px 12px',
                borderRadius: '100px',
                background: 'linear-gradient(135deg, rgba(33, 160, 56, 0.22) 0%, rgba(139, 92, 246, 0.22) 100%)',
                border: '1px solid rgba(33, 160, 56, 0.4)',
                fontSize: '12px',
                fontWeight: 600,
                color: 'var(--text-primary)',
              }}
              title={stats.segment.subtitle || undefined}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{ flexShrink: 0, color: '#a88cf8' }}
              >
                <path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3z" />
              </svg>
              <span>{stats.segment.title}</span>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          {stats?.updateDatetime && (
            <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
              Обновлено {formatDate(stats.updateDatetime)}
            </span>
          )}
          <button
            className="btn btn--secondary"
            onClick={() => loadStatistics(true)}
            disabled={refreshing}
            style={{
              padding: '6px 12px',
              fontSize: '13px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
            title="Обновить данные статистики"
          >
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                transform: refreshing ? 'rotate(360deg)' : 'none',
                transition: 'transform 0.6s ease',
              }}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                <path d="M3 3v5h5" />
                <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
                <path d="M16 16h5v5" />
              </svg>
            </span>
            <span>{refreshing ? 'Загрузка...' : 'Обновить'}</span>
          </button>
        </div>
      </div>

      {/* Period Selection Tabs */}
      {stats?.statistics && stats.statistics.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            background: 'var(--bg-card)',
            padding: '4px',
            borderRadius: '10px',
            width: 'fit-content',
            border: '1px solid var(--border-subtle)',
          }}
        >
          {stats.statistics.map((s) => {
            const isActive = s.period === (currentPeriodData?.period || selectedPeriod);
            const label = PERIOD_LABELS[s.period] || s.period;
            return (
              <button
                key={s.period}
                onClick={() => setSelectedPeriod(s.period)}
                style={{
                  border: 'none',
                  background: isActive ? 'var(--accent, #21A038)' : 'transparent',
                  color: isActive ? '#fff' : 'var(--text-secondary)',
                  padding: '6px 16px',
                  borderRadius: '7px',
                  fontSize: '13px',
                  fontWeight: isActive ? 600 : 500,
                  cursor: 'pointer',
                  transition: 'background 0.15s ease, color 0.15s ease',
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}

      {/* Platform Chips (if more than 1 available) */}
      {availablePlatforms.length > 1 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Источник:</span>
          {availablePlatforms.map((appCode) => {
            const isPlatformActive = appCode === effectivePlatform;
            const label = PLATFORM_LABELS[appCode] || appCode;
            return (
              <button
                key={appCode}
                onClick={() => setSelectedPlatform(appCode)}
                style={{
                  border: isPlatformActive ? '1px solid var(--accent, #21A038)' : '1px solid var(--border-subtle)',
                  background: isPlatformActive ? 'rgba(33, 160, 56, 0.12)' : 'var(--bg-card)',
                  color: isPlatformActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                  padding: '4px 10px',
                  borderRadius: '100px',
                  fontSize: '12px',
                  fontWeight: isPlatformActive ? 600 : 500,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  transition: 'all 0.15s ease',
                }}
              >
                <PlatformIcon code={appCode} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      )}

      {!hasData ? (
        <div
          style={{
            padding: '36px 20px',
            textAlign: 'center',
            background: 'var(--bg-card)',
            borderRadius: 'var(--radius-md)',
            border: '1px dashed var(--border-subtle)',
          }}
        >
          <div style={{ fontSize: '36px', marginBottom: '10px' }}>📊</div>
          <div style={{ fontWeight: 600, fontSize: '15px', color: 'var(--text-primary)', marginBottom: '6px' }}>
            Статистика формируется
          </div>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', maxWidth: '440px', margin: '0 auto', lineHeight: 1.5 }}>
            Сервер Звука рассчитывает персональные витрины прослушиваний периодически (обычно ночью). Продолжайте слушать любимые треки, и они появятся здесь!
          </p>
        </div>
      ) : (
        <>
          {/* Main Time Counter Card */}
          <div
            style={{
              padding: '20px',
              borderRadius: 'var(--radius-md)',
              background: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
              <div>
                <span style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', fontWeight: 600 }}>
                  Всего времени
                </span>
                <div style={{ fontSize: '28px', fontWeight: 800, color: 'var(--text-primary)', marginTop: '2px' }}>
                  {formatListeningTime(totalMinutes)}
                </div>
              </div>
              <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                {totalMinutes.toLocaleString('ru-RU')} минут аудио
              </div>
            </div>

            {/* Linear Row Diagram (Stacked Progress Bar) */}
            {listeningStats.length > 0 && totalMinutes > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div
                  style={{
                    height: '10px',
                    width: '100%',
                    borderRadius: '100px',
                    overflow: 'hidden',
                    display: 'flex',
                    background: 'rgba(255, 255, 255, 0.08)',
                  }}
                >
                  {listeningStats.map((item) => {
                    const pct = Math.max(0, Math.min(100, (item.listeningTime / totalMinutes) * 100));
                    const config = CONTENT_TYPE_CONFIG[item.contentType] || {
                      color: 'var(--accent, #21A038)',
                      label: item.contentType,
                    };
                    return (
                      <div
                        key={item.contentType}
                        style={{
                          width: `${pct}%`,
                          background: config.color,
                          transition: 'width 0.3s ease',
                        }}
                        title={`${config.label}: ${formatListeningTime(item.listeningTime)} (${Math.round(pct)}%)`}
                      />
                    );
                  })}
                </div>

                {/* Content Type Legend */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>
                  {listeningStats.map((item) => {
                    const config = CONTENT_TYPE_CONFIG[item.contentType] || {
                      color: 'var(--accent, #21A038)',
                      label: item.contentType,
                    };
                    const pct = totalMinutes > 0 ? Math.round((item.listeningTime / totalMinutes) * 100) : 0;
                    return (
                      <div key={item.contentType} style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '12px' }}>
                        <span
                          style={{
                            width: '9px',
                            height: '9px',
                            borderRadius: '50%',
                            background: config.color,
                            display: 'inline-block',
                          }}
                        />
                        <span style={{ color: 'var(--text-primary)', fontWeight: 500 }}>{config.label}</span>
                        <span style={{ color: 'var(--text-muted)' }}>
                          {formatListeningTime(item.listeningTime)} ({pct}%)
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Grid Layout: Top Tracks & Top Artists */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
              gap: '16px',
            }}
          >
            {/* Top Tracks */}
            {topTracks.length > 0 && (
              <div
                style={{
                  padding: '18px',
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <h5 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>Топ треков</h5>
                  <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>{topTracks.length}</span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {topTracks.slice(0, 5).map((track, idx) => {
                    const isCurrent = currentTrack && String(currentTrack.id) === track.id;
                    const isTrackPlaying = isCurrent && isPlaying;
                    const isFetching = playingTrackId === track.id;

                    return (
                      <div
                        key={track.id || idx}
                        onClick={() => handlePlayTrack(track)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '6px 10px',
                          borderRadius: '8px',
                          background: isCurrent ? 'rgba(33, 160, 56, 0.12)' : 'transparent',
                          cursor: 'pointer',
                          transition: 'background 0.15s ease',
                        }}
                        onMouseEnter={(e) => {
                          if (!isCurrent) e.currentTarget.style.background = 'rgba(255, 255, 255, 0.04)';
                        }}
                        onMouseLeave={(e) => {
                          if (!isCurrent) e.currentTarget.style.background = 'transparent';
                        }}
                        title="Нажмите для воспроизведения"
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                          <span
                            style={{
                              width: '18px',
                              textAlign: 'center',
                              fontSize: '13px',
                              fontWeight: 700,
                              color: idx === 0 ? 'var(--accent, #21A038)' : 'var(--text-muted)',
                            }}
                          >
                            {idx + 1}
                          </span>

                          {track.coverUrl ? (
                            <img
                              src={track.coverUrl}
                              alt=""
                              style={{
                                width: '38px',
                                height: '38px',
                                borderRadius: '6px',
                                objectFit: 'cover',
                                flexShrink: 0,
                              }}
                            />
                          ) : (
                            <div
                              style={{
                                width: '38px',
                                height: '38px',
                                borderRadius: '6px',
                                background: 'rgba(255, 255, 255, 0.08)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: '16px',
                                flexShrink: 0,
                              }}
                            >
                              ♫
                            </div>
                          )}

                          <div style={{ minWidth: 0 }}>
                            <div
                              style={{
                                fontSize: '13px',
                                fontWeight: 600,
                                color: isCurrent ? 'var(--accent, #21A038)' : 'var(--text-primary)',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                              }}
                            >
                              {track.title}
                            </div>
                            {track.artistName && (
                              <div
                                style={{
                                  fontSize: '12px',
                                  color: 'var(--text-secondary)',
                                  whiteSpace: 'nowrap',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                }}
                              >
                                {track.artistName}
                              </div>
                            )}
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                          <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 500 }}>
                            {formatListeningTime(track.listeningTime)}
                          </span>
                          <span style={{ fontSize: '13px', opacity: 0.7 }}>
                            {isFetching ? '⏳' : isTrackPlaying ? '▶' : '▶'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Top Artists */}
            {topArtists.length > 0 && (
              <div
                style={{
                  padding: '18px',
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <h5 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>Любимые исполнители</h5>
                  <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>{topArtists.length}</span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {topArtists.slice(0, 5).map((artist, idx) => (
                    <div
                      key={artist.id || idx}
                      onClick={() => {
                        if (artist.id) navigate(`/artist/${artist.id}`);
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '6px 10px',
                        borderRadius: '8px',
                        cursor: artist.id ? 'pointer' : 'default',
                        transition: 'background 0.15s ease',
                      }}
                      onMouseEnter={(e) => {
                        if (artist.id) e.currentTarget.style.background = 'rgba(255, 255, 255, 0.04)';
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.background = 'transparent';
                      }}
                      title={artist.id ? 'Открыть страницу исполнителя' : undefined}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                        <span
                          style={{
                            width: '18px',
                            textAlign: 'center',
                            fontSize: '13px',
                            fontWeight: 700,
                            color: idx === 0 ? 'var(--accent, #21A038)' : 'var(--text-muted)',
                          }}
                        >
                          {idx + 1}
                        </span>

                        {artist.imageUrl ? (
                          <img
                            src={artist.imageUrl}
                            alt=""
                            style={{
                              width: '38px',
                              height: '38px',
                              borderRadius: '50%',
                              objectFit: 'cover',
                              flexShrink: 0,
                            }}
                          />
                        ) : (
                          <div
                            style={{
                              width: '38px',
                              height: '38px',
                              borderRadius: '50%',
                              background: 'rgba(255, 255, 255, 0.08)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontSize: '16px',
                              flexShrink: 0,
                            }}
                          >
                            👤
                          </div>
                        )}

                        <div style={{ minWidth: 0 }}>
                          <div
                            style={{
                              fontSize: '13px',
                              fontWeight: 600,
                              color: 'var(--text-primary)',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            {artist.title}
                          </div>
                        </div>
                      </div>

                      <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 500, flexShrink: 0 }}>
                        {formatListeningTime(artist.listeningTime)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Top Genres Chips */}
          {topGenres.length > 0 && (
            <div
              style={{
                padding: '16px 18px',
                borderRadius: 'var(--radius-md)',
                background: 'var(--bg-card)',
                border: '1px solid var(--border-subtle)',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h5 style={{ margin: 0, fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)' }}>
                  Любимые жанры
                </h5>
                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  {topGenres.length} {topGenres.length === 1 ? 'жанр' : 'жанров'}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                {topGenres.map((g, idx) => {
                  const genreTitle = g.rname || g.name;
                  return (
                    <div
                      key={g.id || idx}
                      onClick={() => {
                        if (g.playlistId) navigate(`/playlist/${g.playlistId}`);
                      }}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '100px',
                        background: 'rgba(255, 255, 255, 0.05)',
                        border: '1px solid var(--border-subtle)',
                        fontSize: '12px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        cursor: g.playlistId ? 'pointer' : 'default',
                        transition: 'background 0.15s ease',
                      }}
                      onMouseEnter={(e) => {
                        if (g.playlistId) e.currentTarget.style.background = 'rgba(255, 255, 255, 0.1)';
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.background = 'rgba(255, 255, 255, 0.05)';
                      }}
                      title={g.playlistId ? 'Открыть плейлист жанра' : undefined}
                    >
                      <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{genreTitle}</span>
                      <span style={{ color: 'var(--text-muted)', fontSize: '11px' }}>
                        {formatListeningTime(g.listeningTime)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
