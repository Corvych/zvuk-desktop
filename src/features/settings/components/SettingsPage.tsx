import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../../auth/authStore';
import { usePlayerStore, type AudioQuality } from '../../player/playerStore';
import { useShallow } from 'zustand/react/shallow';
import { showToast } from '../../../components/Toast';
import { useLyricsSettingsStore, type LyricsSource } from '../lyricsSettingsStore';
import { useAppearanceSettingsStore } from '../appearanceSettingsStore';
import { useNativeAudioSettingsStore } from '../nativeAudioSettingsStore';
import { useDiscordSettingsStore } from '../discordSettingsStore';
import { useUpdateStore } from '../../updater/updateStore';
import { openUrl } from '@tauri-apps/plugin-opener';
import { invoke } from '@tauri-apps/api/core';
import { getCacheLimitMb, setCacheLimitMb } from '../../../api';
import { ProfileStatistics } from './ProfileStatistics';
import { isMacOS } from '../../../lib/platform';
import {
  DEFAULT_MINI_PLAYER_SHORTCUT,
  formatShortcutLabel,
  useMiniPlayerSettingsStore,
} from '../../miniPlayer/miniPlayerSettingsStore';

type SettingsTab = 'profile' | 'playback' | 'appearance' | 'integrations' | 'about';

const VALID_TABS: SettingsTab[] = ['profile', 'playback', 'appearance', 'integrations', 'about'];

const QUALITY_OPTIONS: { label: string; description: string; value: AudioQuality }[] = [
  { label: 'HiFi (FLAC)', description: 'Максимальное качество с серверов Звука (доступно по подписке)', value: 'flac' },
  { label: 'HQ (Высокое)', description: 'MP3 320 кбит/с', value: 'high' },
  { label: 'SQ (Среднее)', description: 'MP3 192 кбит/с', value: 'mid' },
];

const CACHE_LIMIT_OPTIONS: { label: string; description: string; value: number }[] = [
  { label: '250 МБ', description: 'Экономный — минимум нагрузки на память (~1–2 трека)', value: 250 },
  { label: '500 МБ', description: 'Оптимальный (Рекомендуется) — стабильный буфер для Hi-Fi FLAC', value: 500 },
  { label: '1 ГБ', description: 'Расширенный — запас для альбомов и непрерывных сессий (~10 треков)', value: 1024 },
  { label: '2 ГБ', description: 'Максимальный — большой буфер для тяжелых плейлистов', value: 2048 },
];

const LYRICS_SOURCE_INFO: Record<
  LyricsSource,
  {
    title: string;
    badge: string;
    description: string;
  }
> = {
  betterlyrics: {
    title: 'Better Lyrics (LRC.RED)',
    badge: 'Word-Sync (TTML)',
    description: 'Глобальная база Apple Music & Better Lyrics с поддержкой пословной и слоговой синхронизации',
  },
  netease: {
    title: 'NetEase Cloud Music',
    badge: 'YRC Sync',
    description: 'Каталог с богатой поддержкой пословного караоке (YRC) для зарубежной, русской и азиатской музыки',
  },
  zvuk: {
    title: 'Каталог Звук',
    badge: 'Официальный',
    description: 'Официальные синхронизированные и построчные тексты сервиса Звук',
  },
  lrclib: {
    title: 'LRCLIB',
    badge: 'Сообщество',
    description: 'Глобальная открытая библиотека синхронизированных караоке-текстов (.lrc)',
  },
};

function formatExpirationDate(dateStr?: string | null): string | null {
  if (!dateStr) return null;
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return null;
    return d.toLocaleDateString('ru-RU', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  } catch {
    return null;
  }
}

export function SettingsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const currentTabParam = searchParams.get('tab') as SettingsTab;
  const activeTab: SettingsTab = VALID_TABS.includes(currentTabParam) ? currentTabParam : 'profile';

  const setActiveTab = (tab: SettingsTab) => {
    setSearchParams({ tab }, { replace: true });
  };

  const { user, logout, resetSberIdAndSwitchAccount, openLoginModal } = useAuthStore();
  const {
    quality,
    setQuality,
    crossfadeEnabled,
    crossfadeDuration,
    setCrossfadeEnabled,
    setCrossfadeDuration,
  } = usePlayerStore(
    useShallow((s) => ({
      quality: s.quality,
      setQuality: s.setQuality,
      crossfadeEnabled: s.crossfadeEnabled,
      crossfadeDuration: s.crossfadeDuration,
      setCrossfadeEnabled: s.setCrossfadeEnabled,
      setCrossfadeDuration: s.setCrossfadeDuration,
    }))
  );
  const {
    enableZvuk,
    enableBetterLyrics,
    enableNetease,
    enableLrclib,
    preferWordSync,
    sourceOrder = ['betterlyrics', 'netease', 'zvuk', 'lrclib'],
    moveSource,
    setSourceEnabled,
    setPreferWordSync,
  } = useLyricsSettingsStore();

  const isSourceActive = (source: LyricsSource): boolean => {
    if (source === 'betterlyrics') return enableBetterLyrics;
    if (source === 'netease') return enableNetease;
    if (source === 'zvuk') return enableZvuk;
    if (source === 'lrclib') return enableLrclib;
    return false;
  };

  const handleToggleSource = (source: LyricsSource, nextVal: boolean) => {
    if (!nextVal) {
      const activeCount =
        (source !== 'betterlyrics' && enableBetterLyrics ? 1 : 0) +
        (source !== 'netease' && enableNetease ? 1 : 0) +
        (source !== 'zvuk' && enableZvuk ? 1 : 0) +
        (source !== 'lrclib' && enableLrclib ? 1 : 0);

      if (activeCount === 0) {
        showToast('Хотя бы один источник текстов должен оставаться активным', 'warning');
        return;
      }
    }

    setSourceEnabled(source, nextVal);
    showToast(
      nextVal
        ? `Источник ${LYRICS_SOURCE_INFO[source].title} включен`
        : `Источник ${LYRICS_SOURCE_INFO[source].title} отключен`,
      'info'
    );
  };

  const {
    enableVisualEffects,
    setEnableVisualEffects,
    showAppleArtistLogos,
    setShowAppleArtistLogos,
  } = useAppearanceSettingsStore();

  const {
    enabled: discordEnabled,
    clientId: discordClientId,
    showButtons: discordShowButtons,
    showPause: discordShowPause,
    connected: discordConnected,
    setEnabled: setDiscordEnabled,
    setClientId: setDiscordClientId,
    setShowButtons: setDiscordShowButtons,
    setShowPause: setDiscordShowPause,
    resetClientId: resetDiscordClientId,
    checkStatus: checkDiscordStatus,
  } = useDiscordSettingsStore();

  const {
    currentVersion,
    updateInfo,
    hasUpdate,
    isChecking: isCheckingUpdates,
    checkForUpdates,
    openModal: openUpdateModal,
    lastChecked: lastUpdateChecked,
  } = useUpdateStore();

  const handleManualCheckUpdates = async () => {
    try {
      const found = await checkForUpdates(true);
      if (found) {
        showToast('Найдено обновление!', 'success');
      } else {
        showToast('У вас установлена последняя версия', 'success');
      }
    } catch {
      showToast('Не удалось проверить обновления', 'error');
    }
  };

  const [inputClientId, setInputClientId] = useState(discordClientId);

  useEffect(() => {
    setInputClientId(discordClientId);
  }, [discordClientId]);

  const [cacheLimit, setCacheLimit] = useState<number>(500);

  useEffect(() => {
    getCacheLimitMb()
      .then((val) => {
        if (val) setCacheLimit(val);
      })
      .catch((err) => console.warn('[Settings] Failed to fetch cache limit:', err));
  }, []);

  const handleCacheLimitChange = async (val: number) => {
    try {
      await setCacheLimitMb(val);
      setCacheLimit(val);
      showToast(`Лимит кэша установлен на ${val} МБ. Перезапустите приложение для применения`, 'info');
    } catch {
      showToast('Не удалось сохранить лимит кэша', 'error');
    }
  };

  const formattedExpiration = formatExpirationDate(user?.subscription?.expiration_date);

  const TABS: { id: SettingsTab; label: string; icon: React.ReactNode; badge?: React.ReactNode }[] = [
    {
      id: 'profile',
      label: 'Профиль',
      icon: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
          <circle cx="12" cy="7" r="4" />
        </svg>
      ),
      badge: user?.subscription?.is_prime ? (
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            background: 'rgba(33, 160, 56, 0.2)',
            color: '#21A038',
            fontSize: '10px',
            fontWeight: 700,
            padding: '1px 6px',
            borderRadius: '6px',
            letterSpacing: '0.02em',
          }}
        >
          Прайм
        </span>
      ) : undefined,
    },
    {
      id: 'playback',
      label: 'Воспроизведение',
      icon: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
          <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
        </svg>
      ),
    },
    {
      id: 'appearance',
      label: 'Персонализация',
      icon: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />
        </svg>
      ),
    },
    {
      id: 'integrations',
      label: 'Интеграции',
      icon: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2" y="2" width="20" height="8" rx="2" ry="2" />
          <rect x="2" y="14" width="20" height="8" rx="2" ry="2" />
          <line x1="6" y1="6" x2="6.01" y2="6" />
          <line x1="6" y1="18" x2="6.01" y2="18" />
        </svg>
      ),
      badge: discordEnabled && discordConnected ? (
        <span
          style={{
            width: '6px',
            height: '6px',
            borderRadius: '50%',
            background: '#23A55A',
            boxShadow: '0 0 6px rgba(35, 165, 90, 0.6)',
          }}
        />
      ) : undefined,
    },
    {
      id: 'about',
      label: 'О приложении',
      icon: (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="16" x2="12" y2="12" />
          <line x1="12" y1="8" x2="12.01" y2="8" />
        </svg>
      ),
      badge: hasUpdate ? (
        <span
          style={{
            background: '#21A038',
            color: 'white',
            fontSize: '9px',
            fontWeight: 700,
            padding: '1px 5px',
            borderRadius: '10px',
            letterSpacing: '0.02em',
          }}
        >
          NEW
        </span>
      ) : undefined,
    },
  ];

  return (
    <div className="page-enter page-enter-active">
      <div className="page-header" style={{ marginBottom: '18px' }}>
        <h1 className="page-header__title">Настройки</h1>
      </div>

      {/* Tabs Navigation */}
      <div
        role="tablist"
        aria-label="Разделы настроек"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          background: 'rgba(255, 255, 255, 0.03)',
          padding: '6px',
          borderRadius: '14px',
          border: '1px solid var(--border-subtle)',
          marginBottom: '22px',
          overflowX: 'auto',
        }}
      >
        {TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(tab.id)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '9px 16px',
                borderRadius: '10px',
                border: isActive ? '1px solid var(--border)' : '1px solid transparent',
                background: isActive ? 'var(--bg-card)' : 'transparent',
                color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                fontSize: '13px',
                fontWeight: isActive ? 600 : 500,
                cursor: 'pointer',
                transition: 'all 0.16s ease',
                whiteSpace: 'nowrap',
                boxShadow: isActive ? '0 2px 8px rgba(0, 0, 0, 0.25)' : 'none',
              }}
              onMouseEnter={(e) => {
                if (!isActive) {
                  e.currentTarget.style.background = 'rgba(255, 255, 255, 0.05)';
                  e.currentTarget.style.color = 'var(--text-primary)';
                }
              }}
              onMouseLeave={(e) => {
                if (!isActive) {
                  e.currentTarget.style.background = 'transparent';
                  e.currentTarget.style.color = 'var(--text-secondary)';
                }
              }}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.badge}
            </button>
          );
        })}
      </div>

      {/* TAB CONTENT: Профиль */}
      {activeTab === 'profile' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Account Card */}
          <section
            style={{
              padding: '22px',
              background: 'var(--bg-secondary)',
              borderRadius: 'var(--radius-lg)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <h4 style={{ marginBottom: '16px', fontSize: '16px' }}>Данные аккаунта</h4>
            {user ? (
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '14px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                    {user.avatar_url ? (
                      <img
                        src={user.avatar_url}
                        alt={user.username || 'User'}
                        style={{ width: '56px', height: '56px', borderRadius: '50%', objectFit: 'cover' }}
                      />
                    ) : (
                      <div
                        style={{
                          width: '56px',
                          height: '56px',
                          borderRadius: '50%',
                          background: 'var(--accent)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontWeight: 700,
                          fontSize: '20px',
                          color: 'white',
                        }}
                      >
                        {(user.username || 'U')[0].toUpperCase()}
                      </div>
                    )}
                    <div>
                      <div style={{ fontWeight: 600, fontSize: '17px' }}>{user.username ?? user.email ?? 'Пользователь'}</div>
                      {user.email && (
                        <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '3px' }}>
                          {user.email}
                        </div>
                      )}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <button className="btn btn--secondary" onClick={logout}>
                      Выйти из аккаунта
                    </button>
                    <button
                      className="btn btn--secondary"
                      onClick={resetSberIdAndSwitchAccount}
                      title="Выйти и открыть чистое окно Сбер ID для входа под другим аккаунтом"
                      style={{ borderColor: 'rgba(33, 160, 56, 0.4)', color: 'var(--text-primary)' }}
                    >
                      Сменить Сбер ID
                    </button>
                  </div>
                </div>

                {/* SberPrime Subscription Card */}
                <div
                  style={{
                    marginTop: '20px',
                    padding: '16px 18px',
                    borderRadius: 'var(--radius-md)',
                    background: user.subscription?.is_prime
                      ? 'linear-gradient(135deg, rgba(33, 160, 56, 0.14) 0%, rgba(23, 128, 43, 0.04) 100%)'
                      : 'var(--bg-card)',
                    border: user.subscription?.is_prime
                      ? '1px solid rgba(33, 160, 56, 0.35)'
                      : '1px solid var(--border-subtle)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '12px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                    <div
                      style={{
                        width: '42px',
                        height: '42px',
                        borderRadius: '12px',
                        background: user.subscription?.is_prime ? 'var(--accent)' : 'var(--bg-secondary)',
                        color: user.subscription?.is_prime ? 'white' : 'var(--text-muted)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontWeight: 700,
                        fontSize: '20px',
                        flexShrink: 0,
                      }}
                    >
                      {user.subscription?.is_prime ? (
                        <img
                          src="/sberprime-flag.svg"
                          alt="СберПрайм"
                          style={{ width: '22px', height: '22px', filter: 'brightness(0) invert(1)' }}
                        />
                      ) : (
                        '♫'
                      )}
                    </div>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 600, fontSize: '15px', color: 'var(--text-primary)' }}>
                          {user.subscription?.is_prime
                            ? 'Подписка СберПрайм'
                            : user.subscription?.is_active
                              ? (user.subscription.plan || 'Подписка активна')
                              : 'Базовый доступ'}
                        </span>
                        {user.subscription?.is_prime && (
                          <span
                            style={{
                              background: '#21A038',
                              color: 'white',
                              fontSize: '11px',
                              fontWeight: 700,
                              padding: '2px 8px',
                              borderRadius: '100px',
                              letterSpacing: '0.04em',
                              textTransform: 'uppercase',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                          >
                            <img
                              src="/sberprime-flag.svg"
                              alt=""
                              style={{ width: '10px', height: '10px', filter: 'brightness(0) invert(1)' }}
                            />
                            Прайм
                          </span>
                        )}
                        {user.subscription?.is_hifi && (
                          <span className="hifi-badge" style={{ display: 'inline-flex' }}>HiFi</span>
                        )}
                      </div>
                      <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                        {formattedExpiration ? (
                          <>
                            Действует до{' '}
                            <strong style={{ color: 'var(--text-primary)' }}>
                              {formattedExpiration}
                            </strong>
                          </>
                        ) : user.subscription?.is_prime ? (
                          'Подписка СберПрайм активна'
                        ) : (
                          'Без активной подписки СберПрайм'
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div>
                <p style={{ color: 'var(--text-muted)', marginBottom: '14px' }}>Вы не авторизованы в сервисе Звук.</p>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <button className="btn btn--primary" onClick={openLoginModal}>
                    Войти в аккаунт
                  </button>
                  <button
                    className="btn btn--secondary"
                    onClick={resetSberIdAndSwitchAccount}
                    title="Сбросить сохраненные куки Сбер ID и открыть чистое окно входа для выбора аккаунта"
                  >
                    Сменить / Сбросить сессию Сбер ID
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Background Service & Autostart Section */}
          <BackgroundServiceSettingsSection />

          {/* User Listening Statistics */}
          {user && <ProfileStatistics />}
        </div>
      )}

      {/* TAB CONTENT: Воспроизведение */}
      {activeTab === 'playback' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Audio Quality Section */}
          <section
            style={{
              padding: '20px',
              background: 'var(--bg-secondary)',
              borderRadius: 'var(--radius-lg)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <h4 style={{ marginBottom: '4px' }}>Качество звука</h4>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '12px' }}>
              При смене качества текущий трек перезапустится с сохранением позиции.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {QUALITY_OPTIONS.map((opt) => (
                <QualityOption
                  key={opt.value}
                  label={opt.label}
                  description={opt.description}
                  value={opt.value}
                  isSelected={quality === opt.value}
                  onSelect={(q) => {
                    if (quality !== q) {
                      setQuality(q);
                      const badge = q === 'flac' ? 'HiFi' : q === 'high' ? 'HQ' : 'SQ';
                      showToast(`Качество звука: ${badge}`, 'info');
                    }
                  }}
                />
              ))}
            </div>
          </section>

          {/* Experimental Native Audio Engine & DSEE HX Section */}
          <NativeAudioSettingsSection />

          {/* Crossfade Section */}
          <section
            style={{
              padding: '20px',
              background: 'var(--bg-secondary)',
              borderRadius: 'var(--radius-lg)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
              <h4 style={{ margin: 0 }}>Плавный переход (Кроссфейд)</h4>
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: '100px',
                  background: crossfadeEnabled ? 'rgba(33, 160, 56, 0.15)' : 'rgba(255, 255, 255, 0.06)',
                  color: crossfadeEnabled ? 'var(--accent)' : 'var(--text-muted)',
                  border: crossfadeEnabled ? '1px solid rgba(33, 160, 56, 0.3)' : '1px solid var(--border-subtle)',
                }}
              >
                {crossfadeEnabled ? `${crossfadeDuration} сек` : 'Выкл'}
              </span>
            </div>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '14px' }}>
              Плавное затухание текущего трека с одновременным нарастанием следующего перед окончанием воспроизведения.
            </p>

            <ToggleRow
              label="Включить кроссфейд между треками"
              description="Работает при автоматическом переходе к следующему треку в очереди или потоке"
              checked={crossfadeEnabled}
              badge={crossfadeEnabled ? 'Активно' : 'Выкл'}
              onChange={(val) => {
                setCrossfadeEnabled(val);
                showToast(
                  val ? `Кроссфейд включен (${crossfadeDuration} сек)` : 'Кроссфейд выключен',
                  'info'
                );
              }}
            />

            <div
              style={{
                marginTop: '14px',
                padding: '12px 14px',
                borderRadius: 'var(--radius-md)',
                background: 'rgba(255, 255, 255, 0.03)',
                border: '1px solid var(--border-subtle)',
                opacity: crossfadeEnabled ? 1 : 0.5,
                transition: 'opacity var(--transition-fast)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                <span style={{ fontSize: '13px', fontWeight: 500 }}>Длительность перехода</span>
                <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--accent)', fontVariantNumeric: 'tabular-nums' }}>
                  {crossfadeDuration} сек
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={12}
                step={1}
                value={crossfadeDuration}
                disabled={!crossfadeEnabled}
                onChange={(e) => setCrossfadeDuration(Number(e.target.value))}
                style={{
                  width: '100%',
                  accentColor: 'var(--accent)',
                  cursor: crossfadeEnabled ? 'pointer' : 'not-allowed',
                }}
              />
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: '11px',
                  color: 'var(--text-muted)',
                  marginTop: '4px',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                <span>1 сек</span>
                <span>6 сек</span>
                <span>12 сек</span>
              </div>
            </div>
          </section>

          {/* Cache & Memory Section */}
          <section
            style={{
              padding: '20px',
              background: 'var(--bg-secondary)',
              borderRadius: 'var(--radius-lg)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
              <h4 style={{ margin: 0 }}>Кэш и оперативная память</h4>
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: '100px',
                  background: 'rgba(33, 160, 56, 0.15)',
                  color: 'var(--accent)',
                  border: '1px solid rgba(33, 160, 56, 0.3)',
                }}
              >
                {cacheLimit >= 1024 ? `${(cacheLimit / 1024).toFixed(cacheLimit % 1024 === 0 ? 0 : 1)} ГБ` : `${cacheLimit} МБ`}
              </span>
            </div>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '14px' }}>
              Ограничивает максимальный объем ОЗУ и кэша WebView2 под аудиотреки для предотвращения утечек памяти.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {CACHE_LIMIT_OPTIONS.map((opt) => (
                <CacheOption
                  key={opt.value}
                  label={opt.label}
                  description={opt.description}
                  value={opt.value}
                  isSelected={cacheLimit === opt.value}
                  onSelect={handleCacheLimitChange}
                />
              ))}
            </div>
            <p style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '12px', marginBottom: 0 }}>
              💡 Изменение сохраняется в конфигурации приложения и применяется движком WebView2 при перезапуске.
            </p>
          </section>

          {/* Lyrics Sources Section - Reorderable Unified List */}
          <section
            style={{
              padding: '20px',
              background: 'var(--bg-secondary)',
              borderRadius: 'var(--radius-lg)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
              <h4 style={{ margin: 0 }}>Источники текстов песен</h4>
              <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Караоке и LRC</span>
            </div>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '16px' }}>
              Настройте приоритет поиска и доступные базы караоке-текстов в плеере.
            </p>

            {/* Reorderable Sources List */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '16px' }}>
              {sourceOrder.map((sourceKey, index) => {
                const isEnabled = isSourceActive(sourceKey);
                const info = LYRICS_SOURCE_INFO[sourceKey];
                const isFirst = index === 0;
                const isLast = index === sourceOrder.length - 1;

                return (
                  <div
                    key={sourceKey}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '12px 14px',
                      background: isEnabled ? 'var(--bg-card)' : 'rgba(255, 255, 255, 0.02)',
                      borderRadius: 'var(--radius-md)',
                      border: `1px solid ${isEnabled ? 'var(--border-subtle)' : 'rgba(255, 255, 255, 0.04)'}`,
                      opacity: isEnabled ? 1 : 0.6,
                      transition: 'all 0.2s ease',
                      gap: '12px',
                    }}
                  >
                    {/* Left: Reorder controls + Priority Index */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                      <div
                        style={{
                          width: '26px',
                          height: '26px',
                          borderRadius: '6px',
                          background: isEnabled && isFirst ? 'var(--accent)' : 'rgba(255, 255, 255, 0.07)',
                          color: isEnabled && isFirst ? '#ffffff' : 'var(--text-secondary)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '12px',
                          fontWeight: 700,
                          fontFamily: 'monospace',
                        }}
                        title={isFirst ? 'Основной источник поиска' : `Приоритет #${index + 1}`}
                      >
                        #{index + 1}
                      </div>

                      {/* Up / Down Reorder buttons */}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        <button
                          type="button"
                          disabled={isFirst}
                          onClick={() => {
                            moveSource(sourceKey, 'up');
                            showToast(`Приоритет источника «${info.title}» повышен`, 'info');
                          }}
                          aria-label="Поднять в приоритете"
                          style={{
                            padding: '2px 4px',
                            border: 'none',
                            background: 'transparent',
                            color: isFirst ? 'rgba(255, 255, 255, 0.15)' : 'var(--text-secondary)',
                            cursor: isFirst ? 'not-allowed' : 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            lineHeight: 1,
                            borderRadius: '3px',
                            transition: 'all 0.1s ease',
                          }}
                          onMouseEnter={(e) => {
                            if (!isFirst) (e.currentTarget.style.color = 'var(--text-primary)');
                          }}
                          onMouseLeave={(e) => {
                            if (!isFirst) (e.currentTarget.style.color = 'var(--text-secondary)');
                          }}
                        >
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="18 15 12 9 6 15" />
                          </svg>
                        </button>
                        <button
                          type="button"
                          disabled={isLast}
                          onClick={() => {
                            moveSource(sourceKey, 'down');
                            showToast(`Приоритет источника «${info.title}» понижен`, 'info');
                          }}
                          aria-label="Опустить в приоритете"
                          style={{
                            padding: '2px 4px',
                            border: 'none',
                            background: 'transparent',
                            color: isLast ? 'rgba(255, 255, 255, 0.15)' : 'var(--text-secondary)',
                            cursor: isLast ? 'not-allowed' : 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            lineHeight: 1,
                            borderRadius: '3px',
                            transition: 'all 0.1s ease',
                          }}
                          onMouseEnter={(e) => {
                            if (!isLast) (e.currentTarget.style.color = 'var(--text-primary)');
                          }}
                          onMouseLeave={(e) => {
                            if (!isLast) (e.currentTarget.style.color = 'var(--text-secondary)');
                          }}
                        >
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="6 9 12 15 18 9" />
                          </svg>
                        </button>
                      </div>
                    </div>

                    {/* Center: Title + Badges + Description */}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)' }}>
                          {info.title}
                        </span>
                        {isFirst && isEnabled && (
                          <span
                            style={{
                              fontSize: '10px',
                              fontWeight: 700,
                              padding: '1px 6px',
                              borderRadius: '4px',
                              background: 'rgba(33, 160, 56, 0.2)',
                              color: '#21A038',
                              letterSpacing: '0.03em',
                              textTransform: 'uppercase',
                            }}
                          >
                            Основной
                          </span>
                        )}
                        <span
                          style={{
                            fontSize: '11px',
                            fontWeight: 700,
                            padding: '1px 6px',
                            borderRadius: '4px',
                            background: 'rgba(255, 255, 255, 0.08)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          {info.badge}
                        </span>
                      </div>
                      <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px', lineHeight: 1.35 }}>
                        {info.description}
                      </div>
                    </div>

                    {/* Right: Toggle Switch */}
                    <div
                      onClick={() => handleToggleSource(sourceKey, !isEnabled)}
                      title={isEnabled ? 'Отключить источник' : 'Включить источник'}
                      style={{
                        width: '38px',
                        height: '20px',
                        borderRadius: '11px',
                        background: isEnabled ? 'var(--accent)' : 'rgba(255, 255, 255, 0.15)',
                        position: 'relative',
                        transition: 'background 0.2s ease',
                        flexShrink: 0,
                        cursor: 'pointer',
                      }}
                    >
                      <div
                        style={{
                          position: 'absolute',
                          top: '2px',
                          left: isEnabled ? '20px' : '2px',
                          width: '16px',
                          height: '16px',
                          borderRadius: '50%',
                          background: '#FFFFFF',
                          boxShadow: '0 1px 3px rgba(0, 0, 0, 0.35)',
                          transition: 'left 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Smart Word-Sync Preference Toggle */}
            <div style={{ marginBottom: '14px' }}>
              <ToggleRow
                label="Приоритет пословной синхронизации (Word-Sync)"
                description="Автоматически отдавать предпочтение слоговому караоке (Better Lyrics или NetEase), если оно найдено"
                checked={preferWordSync}
                badge={preferWordSync ? 'Активно' : 'Выкл'}
                onChange={(val) => {
                  setPreferWordSync(val);
                  showToast(val ? 'Приоритет слогового караоке включен' : 'Приоритет слогового караоке выключен', 'info');
                }}
              />
            </div>

            <p style={{ fontSize: '11px', color: 'var(--text-secondary)', margin: 0 }}>
              💡 Порядок сверху вниз задает очередь поиска: плеер опрашивает базы в этом порядке и загружает первый найденный караоке-текст.
            </p>
          </section>
        </div>
      )}

      {/* TAB CONTENT: Персонализация */}
      {activeTab === 'appearance' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* GPU & Performance Section */}
          <section
            style={{
              padding: '20px',
              background: 'var(--bg-secondary)',
              borderRadius: 'var(--radius-lg)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
              <h4 style={{ margin: 0 }}>Производительность и видеокарта (GPU)</h4>
              <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Графика</span>
            </div>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '16px' }}>
              Управление фоновыми анимациями и аудио-реактивными эффектами в плеере.
            </p>

            <ToggleRow
              label="Северное сияние и аудио-реактивность"
              description="WebGL процедурный фон Авроры и динамическая пульсация под бас. Отключите для максимальной разгрузки GPU и экономии батареи"
              checked={enableVisualEffects}
              badge={enableVisualEffects ? 'Включено' : 'Эко-режим'}
              onChange={(val) => {
                setEnableVisualEffects(val);
                showToast(val ? 'Визуальные эффекты включены' : 'Эко-режим включен (нагрузка на GPU снята)', 'info');
              }}
            />
            <ToggleRow
              label="Логотипы артистов из Apple Music"
              description="Подгружать фирменный типографский логотип исполнителя в шапку страницы артиста вместо обычного текста"
              checked={showAppleArtistLogos}
              badge={showAppleArtistLogos ? 'Включено' : 'Выключено'}
              onChange={(val) => {
                setShowAppleArtistLogos(val);
                showToast(val ? 'Логотипы артистов включены' : 'Логотипы артистов отключены', 'info');
              }}
            />
          </section>

          {/* Mini Player Overlay Section */}
          <MiniPlayerSettingsSection />

          {/* Extensibility notice card */}
          <div
            style={{
              padding: '16px 18px',
              background: 'var(--bg-card)',
              borderRadius: 'var(--radius-md)',
              border: '1px dashed var(--border)',
              display: 'flex',
              alignItems: 'center',
              gap: '14px',
            }}
          >
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '10px',
                background: 'rgba(255, 255, 255, 0.05)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--accent)',
                flexShrink: 0,
              }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
              </svg>
            </div>
            <div>
              <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)' }}>
                Раздел будет расширяться
              </div>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
                В следующих обновлениях сюда добавятся выбор цветовых акцентов, тем оформления и кастомизация интерфейса плеера.
              </div>
            </div>
          </div>

          {/* Keyboard Shortcuts Section */}
          <section
            style={{
              padding: '20px',
              background: 'var(--bg-secondary)',
              borderRadius: 'var(--radius-lg)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <h4 style={{ marginBottom: '14px' }}>Горячие клавиши</h4>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '10px' }}>
              {[
                { key: 'Пробел', label: 'Воспроизведение / пауза' },
                { key: 'L', label: 'Добавить в любимое (лайк)' },
                { key: '← / →', label: 'Перемотка на 5 сек' },
                { key: 'Shift + ← / →', label: 'Предыдущий / след. трек' },
                { key: '↑ / ↓', label: 'Громкость +5% / −5%' },
                { key: 'M', label: 'Выключить / включить звук' },
                { key: 'S', label: 'Случайный порядок' },
                { key: 'R', label: 'Режим повтора' },
                { key: 'F', label: 'Полноэкранный плеер' },
                { key: 'Esc', label: 'Выход из полноэкранного плеера' },
              ].map((item) => (
                <div
                  key={item.key}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '8px 12px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-subtle)',
                    fontSize: '13px',
                  }}
                >
                  <span style={{ color: 'var(--text-secondary)' }}>{item.label}</span>
                  <kbd
                    style={{
                      fontFamily: 'inherit',
                      fontSize: '12px',
                      fontWeight: 600,
                      color: 'var(--text-primary)',
                      padding: '2px 8px',
                      background: 'var(--bg-surface)',
                      borderRadius: '4px',
                      border: '1px solid var(--border)',
                      boxShadow: '0 1px 2px rgba(0, 0, 0, 0.2)',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {item.key}
                  </kbd>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB CONTENT: Интеграции */}
      {activeTab === 'integrations' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Discord Rich Presence Section */}
          <section
            style={{
              padding: '20px',
              background: 'var(--bg-secondary)',
              borderRadius: 'var(--radius-lg)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <h4 style={{ margin: 0 }}>Discord Rich Presence</h4>
              </div>
            </div>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '16px' }}>
              Транслирует играющий трек, исполнителя, альбом, обложку и интерактивный прогресс-бар в ваш статус Discord («Listening to...»).
            </p>

            <ToggleRow
              label="Транслировать статус в Discord"
              description="Показывать текущее воспроизведение в вашем профиле Discord в реальном времени"
              checked={discordEnabled}
              badge={discordEnabled ? (discordConnected ? 'Подключено' : 'Ожидание Discord') : 'Выключено'}
              onChange={async (val) => {
                await setDiscordEnabled(val);
                showToast(val ? 'Discord Rich Presence включен' : 'Discord Rich Presence отключен', 'info');
              }}
            />

            {discordEnabled && (
              <div style={{ marginTop: '16px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {/* Status indicator bar */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '10px 14px',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <div
                      style={{
                        width: '10px',
                        height: '10px',
                        borderRadius: '50%',
                        background: discordConnected ? '#23A55A' : '#F0B232',
                        boxShadow: discordConnected
                          ? '0 0 8px rgba(35, 165, 90, 0.6)'
                          : '0 0 8px rgba(240, 178, 50, 0.4)',
                      }}
                    />
                    <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)' }}>
                      {discordConnected
                        ? 'Клиент Discord обнаружен и подключен'
                        : 'Ожидание запуска Discord (запустите Discord на компьютере)'}
                    </span>
                  </div>
                  <button
                    className="btn btn--secondary"
                    style={{ padding: '4px 10px', fontSize: '12px' }}
                    onClick={() => {
                      checkDiscordStatus();
                      showToast('Проверка соединения с Discord...', 'info');
                    }}
                  >
                    Обновить
                  </button>
                </div>

                {/* Client ID Configuration */}
                <div
                  style={{
                    padding: '14px',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                    <label style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)' }}>
                      Discord Application ID (Client ID)
                    </label>
                    {inputClientId.trim() !== '' && (
                      <button
                        className="btn btn--secondary"
                        style={{ fontSize: '11px', padding: '2px 8px' }}
                        onClick={async () => {
                          await resetDiscordClientId();
                          setInputClientId('');
                          showToast('Сброшено на Client ID по умолчанию', 'info');
                        }}
                      >
                        Сбросить по умолчанию
                      </button>
                    )}
                  </div>
                  <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '10px' }}>
                    По умолчанию используется ключ разработчика. Вы можете указать собственный Application ID, если хотите настроить свое имя или иконку.
                  </p>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input
                      type="text"
                      value={inputClientId}
                      onChange={(e) => setInputClientId(e.target.value)}
                      placeholder="По умолчанию (ключ разработчика)"
                      style={{
                        flex: 1,
                        padding: '8px 12px',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--border)',
                        background: 'var(--bg-surface)',
                        color: 'var(--text-primary)',
                        fontSize: '13px',
                        outline: 'none',
                        fontFamily: 'monospace',
                      }}
                    />
                    <button
                      className="btn btn--secondary"
                      disabled={inputClientId === discordClientId}
                      onClick={async () => {
                        await setDiscordClientId(inputClientId);
                        showToast('Discord Client ID сохранен', 'info');
                      }}
                    >
                      Применить
                    </button>
                  </div>
                  <div style={{ marginTop: '10px' }}>
                    <a
                      href="https://discord.com/developers/applications"
                      onClick={async (e) => {
                        e.preventDefault();
                        try {
                          await openUrl('https://discord.com/developers/applications');
                        } catch {
                          window.open('https://discord.com/developers/applications', '_blank');
                        }
                      }}
                      style={{
                        fontSize: '12px',
                        color: 'var(--accent)',
                        textDecoration: 'none',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        cursor: 'pointer',
                      }}
                    >
                      <span>Создать свое приложение в Discord Developer Portal ↗</span>
                    </a>
                  </div>
                </div>

                {/* Additional Toggles */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <ToggleRow
                    label="Кнопка «Слушать в Звуке»"
                    description="Добавляет в активность кнопку с прямой ссылкой на воспроизводимый трек на Звук"
                    checked={discordShowButtons}
                    badge={discordShowButtons ? 'Вкл' : 'Выкл'}
                    onChange={async (val) => {
                      await setDiscordShowButtons(val);
                      showToast(val ? 'Кнопка трека включена' : 'Кнопка трека отключена', 'info');
                    }}
                  />

                  <ToggleRow
                    label="Отображать активность при паузе"
                    description="При паузе оставляет обложку и название трека с отметкой «На паузе». При отключении статус сразу скрывается при паузе"
                    checked={discordShowPause}
                    badge={discordShowPause ? 'Вкл' : 'Скрывать'}
                    onChange={async (val) => {
                      await setDiscordShowPause(val);
                      showToast(val ? 'Статус при паузе активен' : 'Статус скрывается при паузе', 'info');
                    }}
                  />
                </div>
              </div>
            )}
          </section>

          {/* Background Service & Autostart Section */}
          <BackgroundServiceSettingsSection />

          {/* User Listening Statistics */}
          {user && <ProfileStatistics />}
        </div>
      )}

      {/* TAB CONTENT: О приложении */}
      {activeTab === 'about' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <section
            style={{
              padding: '20px',
              background: 'var(--bg-secondary)',
              borderRadius: 'var(--radius-lg)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
              <div>
                <h4 style={{ margin: 0, fontSize: '16px', fontWeight: 600 }}>О приложении</h4>
                <div style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '2px' }}>
                  Неофициальный десктоп-клиент для сервиса Звук
                </div>
              </div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '8px',
                  padding: '4px 10px',
                  fontSize: '12px',
                  fontFamily: 'monospace',
                  color: 'var(--text-secondary)',
                }}
              >
                <span>Версия:</span>
                <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>v{currentVersion || __APP_VERSION__}</span>
              </div>
            </div>

            {/* Update status panel */}
            <div
              style={{
                background: hasUpdate ? 'rgba(21, 182, 72, 0.08)' : 'var(--bg-card)',
                border: `1px solid ${hasUpdate ? 'rgba(21, 182, 72, 0.3)' : 'var(--border-subtle)'}`,
                borderRadius: 'var(--radius-md)',
                padding: '16px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '14px',
                marginBottom: '16px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <div
                  style={{
                    width: '38px',
                    height: '38px',
                    borderRadius: '10px',
                    background: hasUpdate ? 'rgba(21, 182, 72, 0.18)' : 'rgba(255, 255, 255, 0.06)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: hasUpdate ? 'var(--accent)' : 'var(--text-muted)',
                    flexShrink: 0,
                  }}
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                </div>
                <div>
                  <div style={{ fontSize: '14px', fontWeight: 600, color: hasUpdate ? 'var(--accent-light, #4ade80)' : 'var(--text-primary)' }}>
                    {hasUpdate
                      ? `Доступна новая версия v${updateInfo?.version}!`
                      : 'У вас установлена самая свежая версия'}
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
                    {lastUpdateChecked
                      ? `Последняя проверка: ${new Date(lastUpdateChecked).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`
                      : 'Автоматическая проверка при запуске'}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                {hasUpdate && (
                  <button
                    type="button"
                    onClick={openUpdateModal}
                    style={{
                      padding: '8px 14px',
                      borderRadius: '8px',
                      background: 'var(--accent)',
                      color: 'var(--accent-contrast, #ffffff)',
                      border: 'none',
                      fontSize: '13px',
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                  >
                    Посмотреть детали
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleManualCheckUpdates}
                  disabled={isCheckingUpdates}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '8px',
                    background: 'var(--bg-surface)',
                    border: '1px solid var(--border)',
                    color: 'var(--text-primary)',
                    fontSize: '13px',
                    fontWeight: 500,
                    cursor: isCheckingUpdates ? 'not-allowed' : 'pointer',
                    opacity: isCheckingUpdates ? 0.7 : 1,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  {isCheckingUpdates ? (
                    <>
                      <span style={{ display: 'inline-block', animation: 'spin 1s linear infinite' }}>↻</span>
                      Проверка...
                    </>
                  ) : (
                    <>
                      <span>↻</span>
                      Проверить обновления
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Links and Test actions */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                <a
                  href="https://github.com/Corvych/zvuk-desktop"
                  onClick={async (e) => {
                    e.preventDefault();
                    try {
                      await openUrl('https://github.com/Corvych/zvuk-desktop');
                    } catch {
                      window.open('https://github.com/Corvych/zvuk-desktop', '_blank');
                    }
                  }}
                  style={{
                    fontSize: '12px',
                    color: 'var(--accent)',
                    textDecoration: 'none',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    cursor: 'pointer',
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z" />
                  </svg>
                  <span>GitHub репозиторий ↗</span>
                </a>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function QualityOption({
  label,
  description,
  value,
  isSelected,
  onSelect,
}: {
  label: string;
  description: string;
  value: AudioQuality;
  isSelected: boolean;
  onSelect: (q: AudioQuality) => void;
}) {
  return (
    <div
      role="radio"
      aria-checked={isSelected}
      tabIndex={0}
      onClick={() => onSelect(value)}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onSelect(value)}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '10px 14px',
        background: isSelected ? 'var(--accent-muted)' : 'transparent',
        border: `1px solid ${isSelected ? 'var(--accent)' : 'var(--border-subtle)'}`,
        borderRadius: 'var(--radius-md)',
        cursor: 'pointer',
        transition: 'all 0.15s',
        userSelect: 'none',
      }}
    >
      <div>
        <div style={{ fontSize: '14px', fontWeight: 500, color: isSelected ? 'var(--accent-light)' : 'var(--text-primary)' }}>
          {label}
        </div>
        <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>{description}</div>
      </div>
      <div
        style={{
          width: '16px',
          height: '16px',
          borderRadius: '50%',
          border: `2px solid ${isSelected ? 'var(--accent)' : 'var(--border)'}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
          transition: 'border-color 0.15s',
        }}
      >
        {isSelected && (
          <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: 'var(--accent)' }} />
        )}
      </div>
    </div>
  );
}

function CacheOption({
  label,
  description,
  value,
  isSelected,
  onSelect,
}: {
  label: string;
  description: string;
  value: number;
  isSelected: boolean;
  onSelect: (val: number) => void;
}) {
  return (
    <div
      role="radio"
      aria-checked={isSelected}
      tabIndex={0}
      onClick={() => onSelect(value)}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onSelect(value)}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '10px 14px',
        background: isSelected ? 'var(--accent-muted)' : 'transparent',
        border: `1px solid ${isSelected ? 'var(--accent)' : 'var(--border-subtle)'}`,
        borderRadius: 'var(--radius-md)',
        cursor: 'pointer',
        transition: 'all 0.15s',
        userSelect: 'none',
      }}
    >
      <div>
        <div style={{ fontSize: '14px', fontWeight: 500, color: isSelected ? 'var(--accent-light)' : 'var(--text-primary)' }}>
          {label}
        </div>
        <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>{description}</div>
      </div>
      <div
        style={{
          width: '16px',
          height: '16px',
          borderRadius: '50%',
          border: `2px solid ${isSelected ? 'var(--accent)' : 'var(--border)'}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
          transition: 'border-color 0.15s',
        }}
      >
        {isSelected && (
          <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: 'var(--accent)' }} />
        )}
      </div>
    </div>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
  badge,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (val: boolean) => void;
  badge?: string;
}) {
  return (
    <div
      onClick={() => onChange(!checked)}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '12px 14px',
        background: 'var(--bg-card)',
        borderRadius: 'var(--radius-md)',
        border: '1px solid var(--border-subtle)',
        cursor: 'pointer',
        userSelect: 'none',
        transition: 'all 0.15s ease',
      }}
    >
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)' }}>{label}</span>
          {badge && (
            <span
              style={{
                fontSize: '11px',
                fontWeight: 700,
                padding: '2px 7px',
                borderRadius: '6px',
                background: 'rgba(255, 255, 255, 0.08)',
                color: 'var(--text-secondary)',
                letterSpacing: '0.02em',
              }}
            >
              {badge}
            </span>
          )}
        </div>
        <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>{description}</div>
      </div>
      <div
        style={{
          width: '40px',
          height: '22px',
          borderRadius: '12px',
          background: checked ? 'var(--accent)' : 'rgba(255, 255, 255, 0.15)',
          position: 'relative',
          transition: 'background 0.2s ease',
          flexShrink: 0,
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: '3px',
            left: checked ? '21px' : '3px',
            width: '16px',
            height: '16px',
            borderRadius: '50%',
            background: '#FFFFFF',
            boxShadow: '0 1px 3px rgba(0, 0, 0, 0.35)',
            transition: 'left 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
          }}
        />
      </div>
    </div>
  );
}

function NativeAudioSettingsSection() {
  const {
    useNativeAudio,
    dseeEnabled,
    upsampleFactor,
    heqEnabled,
    bypassLossless,
    setUseNativeAudio,
    setDseeEnabled,
    setUpsampleFactor,
    setHeqEnabled,
    setBypassLossless,
  } = useNativeAudioSettingsStore();

  return (
    <section
      style={{
        padding: '20px',
        background: 'var(--bg-secondary)',
        borderRadius: 'var(--radius-lg)',
        border: '1px solid var(--border-subtle)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
        <h4 style={{ margin: 0 }}>Нативный аудио-движок и DSEE HX</h4>
        <span
          style={{
            fontSize: '10px',
            fontWeight: 700,
            textTransform: 'uppercase',
            letterSpacing: '0.04em',
            padding: '2px 7px',
            borderRadius: '6px',
            background: 'rgba(139, 92, 246, 0.16)',
            color: '#a78bfa',
          }}
        >
          Экспериментально
        </span>
      </div>
      <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '12px' }}>
        Декодирование и вывод звука через Rust ({typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || navigator.userAgent) ? 'symphonia + CoreAudio' : 'symphonia + WASAPI'}) с нативным DSP-ядром Sony DSEE HX. Применяется со следующего трека.
      </p>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <ToggleRow
          label={`Использовать нативный движок (Rust + ${typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || navigator.userAgent) ? 'CoreAudio' : 'WASAPI'})`}
          description="Обходит браузерный плеер для прямой DSP-обработки и вывода повышенной частоты дискретизации"
          checked={useNativeAudio}
          onChange={(v) => {
            setUseNativeAudio(v);
            showToast(
              v
                ? 'Нативный движок включён (применится со следующего трека)'
                : 'Возврат к стандартному браузерному плееру',
              'info'
            );
          }}
        />

        {useNativeAudio && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
              marginTop: '4px',
              paddingLeft: '12px',
              borderLeft: '2px solid rgba(167, 139, 250, 0.35)',
            }}
          >
            <ToggleRow
              label="Включить DSEE HX"
              description="Восстановление высоких частот и деталей сжатого аудио в реальном времени"
              checked={dseeEnabled}
              onChange={(v) => {
                setDseeEnabled(v);
                showToast('Настройка DSEE HX применится со следующего трека', 'info');
              }}
            />

            {dseeEnabled && (
              <>
                <div
                  style={{
                    padding: '12px 14px',
                    background: 'var(--bg-tertiary)',
                    borderRadius: 'var(--radius-md)',
                  }}
                >
                  <div style={{ fontSize: '13px', fontWeight: 500, marginBottom: '8px' }}>
                    Множитель апсемплинга
                  </div>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    {([1, 2, 4] as const).map((factor) => {
                      const active = upsampleFactor === factor;
                      const label =
                        factor === 1
                          ? '1× (без апсемплинга)'
                          : factor === 2
                            ? '2× (88.2 / 96 кГц)'
                            : '4× (176.4 / 192 кГц)';
                      return (
                        <button
                          key={factor}
                          type="button"
                          onClick={() => {
                            setUpsampleFactor(factor);
                            showToast(`Апсемплинг ${factor}× применится со следующего трека`, 'info');
                          }}
                          style={{
                            flex: 1,
                            padding: '8px 10px',
                            borderRadius: 'var(--radius-sm)',
                            border: active
                              ? '1px solid var(--accent)'
                              : '1px solid var(--border-subtle)',
                            background: active ? 'rgba(139, 92, 246, 0.16)' : 'transparent',
                            color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                            fontSize: '12px',
                            fontWeight: active ? 600 : 400,
                            cursor: 'pointer',
                          }}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <ToggleRow
                  label="Пропускать для Lossless (FLAC)"
                  description="Отключает DSEE HX для треков в FLAC, оставляя оригинальный сигнал без изменений"
                  checked={bypassLossless}
                  onChange={setBypassLossless}
                />

                <ToggleRow
                  label="HEQ-фильтр"
                  description="Гармонический эквалайзер и фазовая компенсация перед этапом расширения полосы"
                  checked={heqEnabled}
                  onChange={setHeqEnabled}
                />
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}


function BackgroundServiceSettingsSection() {
  const [bgSettings, setBgSettings] = useState<{ enabled: boolean; is_dev: boolean }>({
    enabled: false,
    is_dev: import.meta.env.DEV,
  });
  const [isSavingBg, setIsSavingBg] = useState(false);

  useEffect(() => {
    invoke<{ enabled: boolean; is_dev: boolean }>('get_background_service_settings')
      .then((res) => setBgSettings(res))
      .catch(() => { });
  }, []);

  return (
    <section
      style={{
        padding: '20px',
        background: 'var(--bg-secondary)',
        borderRadius: 'var(--radius-lg)',
        border: '1px solid var(--border-subtle)',
        opacity: bgSettings.is_dev ? 0.78 : 1,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
        <h4 style={{ margin: 0 }}>Фоновый сервис и автозапуск</h4>
        <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Системный трей</span>
      </div>
      <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '16px' }}>
        Запускает лёгкий фоновый сервис при старте системы с иконкой в трее, слушает глобальный хоткей мини-плеера и позволяет воспроизводить музыку без раскрытия большого окна.
      </p>

      <ToggleRow
        label="Запускать в фоне вместе с системой"
        description={
          bgSettings.is_dev
            ? 'Отключено на dev-профиле, чтобы не регистрировать отладочную сборку в автозапуске системы'
            : 'При закрытии главного окна приложение продолжит работать в системном трее'
        }
        checked={bgSettings.is_dev ? false : bgSettings.enabled}
        badge={
          bgSettings.is_dev
            ? 'Отключено (dev)'
            : bgSettings.enabled
              ? 'Вкл'
              : 'Выкл'
        }
        onChange={async (val) => {
          if (bgSettings.is_dev) {
            showToast('Фоновый сервис недоступен в режиме разработки (dev)', 'info');
            return;
          }
          if (isSavingBg) return;
          setIsSavingBg(true);
          try {
            const updated = await invoke<{ enabled: boolean; is_dev: boolean }>(
              'set_background_service_enabled',
              { enabled: val }
            );
            setBgSettings(updated);
            showToast(
              updated.enabled
                ? 'Фоновый сервис и автозапуск включены'
                : 'Фоновый сервис и автозапуск выключены',
              'success'
            );
          } catch (err) {
            showToast(
              err instanceof Error ? err.message : String(err),
              'error'
            );
          } finally {
            setIsSavingBg(false);
          }
        }}
      />
    </section>
  );
}

function MiniPlayerSettingsSection() {
  const {
    enabled,
    shortcut,
    style,
    idleLyricsEnabled,
    hasSeenGuide,
    setEnabled,
    setShortcut,
    setStyle,
    setIdleLyricsEnabled,
    openGuide,
  } = useMiniPlayerSettingsStore();
  const [isRecording, setIsRecording] = useState(false);

  useEffect(() => {
    if (!isRecording) return;

    const handleKeyDown = async (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.code === 'Escape') {
        setIsRecording(false);
        return;
      }

      if (
        [
          'ControlLeft',
          'ControlRight',
          'ShiftLeft',
          'ShiftRight',
          'AltLeft',
          'AltRight',
          'MetaLeft',
          'MetaRight',
        ].includes(e.code)
      ) {
        return;
      }

      const parts: string[] = [];
      if (e.ctrlKey || e.metaKey) parts.push('CommandOrControl');
      if (e.altKey) parts.push('Alt');
      if (e.shiftKey) parts.push('Shift');

      if (parts.length === 0) {
        showToast(
          isMacOS ? 'Добавьте модификатор (Cmd, Option или Shift)' : 'Добавьте модификатор (Ctrl, Alt или Shift)',
          'info'
        );
        return;
      }

      let keyName = e.code;
      if (keyName.startsWith('Key')) keyName = keyName.slice(3);
      else if (keyName.startsWith('Digit')) keyName = keyName.slice(5);
      else if (keyName === 'Space') keyName = 'Space';

      parts.push(keyName);
      const combo = parts.join('+');

      setIsRecording(false);
      const res = await setShortcut(combo);
      if (res.ok) {
        showToast(`Сочетание обновлено: ${formatShortcutLabel(combo)}`, 'success');
      } else {
        showToast(res.error || 'Не удалось назначить сочетание', 'error');
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isRecording, setShortcut]);

  return (
    <section
      style={{
        padding: '20px',
        background: 'var(--bg-secondary)',
        borderRadius: 'var(--radius-lg)',
        border: '1px solid var(--border-subtle)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
        <h4 style={{ margin: 0 }}>Мини-плеер (оверлей)</h4>
        <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Окно поверх всех окон</span>
      </div>
      <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '16px' }}>
        Компактный плавающий плеер, который можно вызвать из любого приложения глобальным сочетанием клавиш.
      </p>

      <div
        style={{
          padding: '14px',
          marginBottom: '10px',
          background: 'var(--bg-card)',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ flex: '1 1 260px', minWidth: 0 }}>
          <ToggleRow
            label="Включить мини-плеер"
            description="Регистрирует глобальное сочетание клавиш и позволяет вызывать плавающий плеер поверх всех окон"
            checked={enabled}
            badge={enabled ? 'Вкл' : 'Выкл'}
            onChange={async (val) => {
              const res = await setEnabled(val);
              if (res.ok) {
                showToast(val ? 'Мини-плеер включён' : 'Мини-плеер отключён', 'info');
              } else {
                showToast(res.error || 'Не удалось изменить состояние мини-плеера', 'error');
              }
            }}
          />
        </div>

        {hasSeenGuide && (
          <button
            type="button"
            className="btn btn--secondary"
            style={{ padding: '7px 12px', fontSize: '12px', flexShrink: 0 }}
            onClick={openGuide}
          >
            Как пользоваться
          </button>
        )}
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
          padding: '12px 14px',
          background: 'var(--bg-card)',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--border-subtle)',
          opacity: enabled ? 1 : 0.45,
          pointerEvents: enabled ? 'auto' : 'none',
          transition: 'opacity 0.15s ease',
        }}
      >
        <div>
          <div style={{ fontSize: '14px', fontWeight: 500, color: 'var(--text-primary)' }}>
            Глобальное сочетание клавиш
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
            {isRecording
              ? `Нажмите новую комбинацию (например ${formatShortcutLabel(DEFAULT_MINI_PLAYER_SHORTCUT)}) или Esc для отмены`
              : `Текущее: ${formatShortcutLabel(shortcut)}`}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            type="button"
            className="btn btn--secondary"
            style={{ padding: '7px 12px', fontSize: '12px' }}
            onClick={() => setIsRecording((v) => !v)}
          >
            {isRecording ? 'Ожидание клавиш…' : 'Изменить'}
          </button>

          {shortcut !== DEFAULT_MINI_PLAYER_SHORTCUT && (
            <button
              type="button"
              className="btn btn--ghost"
              style={{ padding: '7px 10px', fontSize: '12px' }}
              onClick={async () => {
                const res = await setShortcut(DEFAULT_MINI_PLAYER_SHORTCUT);
                if (res.ok) showToast(`Сочетание сброшено на ${formatShortcutLabel(DEFAULT_MINI_PLAYER_SHORTCUT)}`, 'info');
              }}
            >
              Сбросить
            </button>
          )}

          <button
            type="button"
            className="btn btn--primary"
            style={{ padding: '7px 12px', fontSize: '12px' }}
            disabled={!enabled}
            onClick={() => void invoke('toggle_mini_player')}
          >
            Открыть / Скрыть
          </button>
        </div>
      </div>

      <div
        style={{
          padding: '14px',
          marginTop: '10px',
          background: 'var(--bg-card)',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--border-subtle)',
          opacity: enabled ? 1 : 0.45,
          pointerEvents: enabled ? 'auto' : 'none',
          transition: 'opacity 0.15s ease',
        }}
      >
        <ToggleRow
          label="Переключать на текст через 4 секунды неактивности"
          description="При потере фокуса и наличии синхронизированного текста мини-плеер автоматически покажет текущую строку"
          checked={idleLyricsEnabled}
          badge={idleLyricsEnabled ? 'Вкл' : 'Выкл'}
          onChange={(val) => {
            setIdleLyricsEnabled(val);
            showToast(
              val
                ? 'Переключение на текст через 4 сек включено'
                : 'Переключение на текст при неактивности выключено',
              'info'
            );
          }}
        />
      </div>

      <div
        style={{
          padding: '14px',
          marginTop: '10px',
          background: 'var(--bg-card)',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--border-subtle)',
          opacity: enabled ? 1 : 0.45,
          pointerEvents: enabled ? 'auto' : 'none',
          transition: 'opacity 0.15s ease',
        }}
      >
        <div style={{ marginBottom: '12px' }}>
          <div style={{ fontSize: '14px', fontWeight: 500, color: 'var(--text-primary)' }}>
            Стиль мини-плеера
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
            Выберите внешний вид плавающего окна
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '12px',
          }}
        >
          {/* Classic schematic preview */}
          <button
            type="button"
            onClick={() => setStyle('classic')}
            style={{
              textAlign: 'left',
              padding: '12px',
              borderRadius: 'var(--radius-md)',
              background: style === 'classic' ? 'rgba(255, 255, 255, 0.06)' : 'rgba(255, 255, 255, 0.02)',
              border: style === 'classic'
                ? '1.5px solid var(--accent, #00d074)'
                : '1px solid var(--border-subtle)',
              cursor: 'pointer',
              transition: 'border-color 0.15s ease, background 0.15s ease',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            {/* Schematic wireframe: Blur */}
            <div
              style={{
                position: 'relative',
                width: '100%',
                height: '76px',
                borderRadius: '11px',
                background: 'linear-gradient(120deg, rgba(24, 24, 34, 0.95), rgba(14, 14, 22, 0.95))',
                border: '1px solid rgba(255, 255, 255, 0.12)',
                overflow: 'hidden',
                padding: '10px 12px 12px',
                boxSizing: 'border-box',
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
              }}
            >
              {/* Cover */}
              <div
                style={{
                  width: '44px',
                  height: '44px',
                  borderRadius: '7px',
                  background: 'rgba(255, 255, 255, 0.14)',
                  flexShrink: 0,
                }}
              />
              {/* Meta + controls */}
              <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '5px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                  <div style={{ width: '58%', height: '7px', borderRadius: '4px', background: 'rgba(255, 255, 255, 0.72)' }} />
                  <div style={{ width: '22%', height: '5px', borderRadius: '3px', background: 'rgba(255, 255, 255, 0.28)' }} />
                </div>
                <div style={{ width: '38%', height: '5px', borderRadius: '3px', background: 'rgba(255, 255, 255, 0.34)' }} />
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '3px' }}>
                  <div style={{ display: 'flex', gap: '5px' }}>
                    <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: 'rgba(255, 255, 255, 0.3)' }} />
                    <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: 'rgba(255, 255, 255, 0.22)' }} />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <div style={{ width: '7px', height: '7px', borderRadius: '2px', background: 'rgba(255, 255, 255, 0.5)' }} />
                    <div style={{ width: '16px', height: '16px', borderRadius: '50%', background: 'rgba(255, 255, 255, 0.9)' }} />
                    <div style={{ width: '7px', height: '7px', borderRadius: '2px', background: 'rgba(255, 255, 255, 0.5)' }} />
                  </div>
                  <div style={{ width: '16px', height: '4px', borderRadius: '2px', background: 'rgba(255, 255, 255, 0.28)' }} />
                </div>
              </div>
              {/* Bottom progress bar */}
              <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '3px', background: 'rgba(255, 255, 255, 0.1)' }}>
                <div style={{ width: '55%', height: '100%', background: '#ffffff' }} />
              </div>
            </div>

            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)' }}>
                  Blur
                </span>
                {style === 'classic' && (
                  <span style={{ fontSize: '11px', fontWeight: 500, color: 'var(--accent, #00d074)' }}>
                    Активен
                  </span>
                )}
              </div>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                Компактный плеер стандартного стиля
              </div>
            </div>
          </button>

          {/* OriginOS 6 schematic preview */}
          <button
            type="button"
            onClick={() => setStyle('originos6')}
            style={{
              textAlign: 'left',
              padding: '12px',
              borderRadius: 'var(--radius-md)',
              background: style === 'originos6' ? 'rgba(255, 255, 255, 0.06)' : 'rgba(255, 255, 255, 0.02)',
              border: style === 'originos6'
                ? '1.5px solid var(--accent, #00d074)'
                : '1px solid var(--border-subtle)',
              cursor: 'pointer',
              transition: 'border-color 0.15s ease, background 0.15s ease',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            {/* Schematic wireframe: OriginOS 6 */}
            <div
              style={{
                position: 'relative',
                width: '100%',
                height: '76px',
                borderRadius: '15px',
                background: '#07070a',
                border: '1px solid rgba(255, 255, 255, 0.1)',
                overflow: 'hidden',
                padding: '9px 12px 8px',
                boxSizing: 'border-box',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
              }}
            >
              {/* Dual-crest Monet gradient glow */}
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  background:
                    'radial-gradient(60% 65% at 28% 105%, rgba(0, 208, 116, 0.52) 0%, transparent 72%), radial-gradient(60% 65% at 72% 105%, rgba(56, 152, 255, 0.48) 0%, transparent 72%)',
                  pointerEvents: 'none',
                }}
              />
              {/* Top row: cover + title/artist */}
              <div style={{ position: 'relative', zIndex: 1, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <div
                  style={{
                    width: '26px',
                    height: '26px',
                    borderRadius: '6px',
                    background: 'rgba(255, 255, 255, 0.16)',
                    flexShrink: 0,
                  }}
                />
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <div style={{ width: '48%', height: '6px', borderRadius: '3px', background: 'rgba(255, 255, 255, 0.85)' }} />
                  <div style={{ width: '30%', height: '4.5px', borderRadius: '3px', background: 'rgba(255, 255, 255, 0.4)' }} />
                </div>
              </div>

              {/* Middle row: time - bar - time */}
              <div style={{ position: 'relative', zIndex: 1, display: 'flex', alignItems: 'center', gap: '6px' }}>
                <div style={{ width: '16px', height: '4px', borderRadius: '2px', background: 'rgba(255, 255, 255, 0.35)' }} />
                <div style={{ flex: 1, height: '3px', borderRadius: '999px', background: 'rgba(255, 255, 255, 0.16)', overflow: 'hidden' }}>
                  <div style={{ width: '58%', height: '100%', background: '#ffffff', borderRadius: '999px' }} />
                </div>
                <div style={{ width: '16px', height: '4px', borderRadius: '2px', background: 'rgba(255, 255, 255, 0.35)' }} />
              </div>

              {/* Bottom row: white logo | prev, play, next | heart */}
              <div style={{ position: 'relative', zIndex: 1, display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'center' }}>
                <div style={{ width: '11px', height: '11px', borderRadius: '3px', background: 'rgba(255, 255, 255, 0.88)', justifySelf: 'start' }} />
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', justifySelf: 'center' }}>
                  <div style={{ width: '7px', height: '7px', borderRadius: '2px', background: 'rgba(255, 255, 255, 0.8)' }} />
                  <div style={{ width: '9px', height: '10px', borderRadius: '2px', background: '#ffffff' }} />
                  <div style={{ width: '7px', height: '7px', borderRadius: '2px', background: 'rgba(255, 255, 255, 0.8)' }} />
                </div>
                <div style={{ width: '9px', height: '9px', borderRadius: '50%', background: 'rgba(255, 255, 255, 0.45)', justifySelf: 'end' }} />
              </div>
            </div>

            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)' }}>
                  OriginOS 6 (vivo)
                </span>
                {style === 'originos6' && (
                  <span style={{ fontSize: '11px', fontWeight: 500, color: 'var(--accent, #00d074)' }}>
                    Активен
                  </span>
                )}
              </div>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                Тёмная карточка с плавным ритмичным свечением
              </div>
            </div>
          </button>

          {/* OneUI 9 schematic preview */}
          <button
            type="button"
            onClick={() => setStyle('oneui9')}
            style={{
              textAlign: 'left',
              padding: '12px',
              borderRadius: 'var(--radius-md)',
              background: style === 'oneui9' ? 'rgba(255, 255, 255, 0.06)' : 'rgba(255, 255, 255, 0.02)',
              border: style === 'oneui9'
                ? '1.5px solid var(--accent, #00d074)'
                : '1px solid var(--border-subtle)',
              cursor: 'pointer',
              transition: 'border-color 0.15s ease, background 0.15s ease',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            {/* Schematic wireframe: OneUI 9 */}
            <div
              style={{
                position: 'relative',
                width: '100%',
                height: '76px',
                borderRadius: '15px',
                background: 'linear-gradient(135deg, rgba(64, 72, 108, 0.55) 0%, rgba(20, 22, 32, 0.92) 100%)',
                border: '1px solid rgba(255, 255, 255, 0.14)',
                overflow: 'hidden',
                padding: '8px 11px 7px',
                boxSizing: 'border-box',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
              }}
            >
              {/* Top row: Zvuk badge | Options pill */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <div style={{ width: '8px', height: '8px', borderRadius: '2px', background: 'rgba(255, 255, 255, 0.85)' }} />
                  <div style={{ width: '22px', height: '4px', borderRadius: '2px', background: 'rgba(255, 255, 255, 0.7)' }} />
                </div>
                <div style={{ width: '32px', height: '10px', borderRadius: '999px', background: 'rgba(255, 255, 255, 0.2)' }} />
              </div>

              {/* Meta */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                <div style={{ width: '42%', height: '5.5px', borderRadius: '3px', background: 'rgba(255, 255, 255, 0.9)' }} />
                <div style={{ width: '28%', height: '4px', borderRadius: '2px', background: 'rgba(255, 255, 255, 0.5)' }} />
              </div>

              {/* Wave progress */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <div style={{ width: '52%', height: '5px', borderRadius: '999px', background: 'rgba(224, 219, 255, 0.88)' }} />
                <div style={{ width: '7px', height: '7px', borderRadius: '50%', background: '#ebe7ff', marginLeft: '-3px' }} />
                <div style={{ flex: 1, height: '2px', borderRadius: '999px', background: 'rgba(255, 255, 255, 0.26)' }} />
              </div>

              {/* Bottom controls */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 6px' }}>
                <div style={{ width: '7px', height: '7px', borderRadius: '2px', background: 'rgba(255, 255, 255, 0.65)' }} />
                <div style={{ width: '6px', height: '6px', borderRadius: '2px', background: 'rgba(255, 255, 255, 0.85)' }} />
                <div style={{ width: '8px', height: '9px', borderRadius: '2px', background: '#ffffff' }} />
                <div style={{ width: '6px', height: '6px', borderRadius: '2px', background: 'rgba(255, 255, 255, 0.85)' }} />
                <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#ffffff' }} />
              </div>
            </div>

            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)' }}>
                  OneUI 9 (Samsung)
                </span>
                {style === 'oneui9' && (
                  <span style={{ fontSize: '11px', fontWeight: 500, color: 'var(--accent, #00d074)' }}>
                    Активен
                  </span>
                )}
              </div>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                Обложка на весь фон с аудиореактивной волной
              </div>
            </div>
          </button>

          {/* Material Design 3 Expressive (Pixel) schematic preview */}
          <button
            type="button"
            onClick={() => setStyle('m3expressive')}
            style={{
              textAlign: 'left',
              padding: '12px',
              borderRadius: 'var(--radius-md)',
              background: style === 'm3expressive' ? 'rgba(255, 255, 255, 0.06)' : 'rgba(255, 255, 255, 0.02)',
              border: style === 'm3expressive'
                ? '1.5px solid var(--accent, #00d074)'
                : '1px solid var(--border-subtle)',
              cursor: 'pointer',
              transition: 'border-color 0.15s ease, background 0.15s ease',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            {/* Schematic wireframe: M3 Expressive */}
            <div
              style={{
                position: 'relative',
                width: '100%',
                height: '76px',
                borderRadius: '15px',
                background: 'linear-gradient(135deg, rgba(64, 58, 36, 0.8) 0%, rgba(26, 24, 17, 0.96) 100%)',
                border: '1px solid rgba(255, 255, 255, 0.14)',
                overflow: 'hidden',
                padding: '8px 11px 7px',
                boxSizing: 'border-box',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
              }}
            >
              {/* Top row: logo | Options pill */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ width: '11px', height: '11px', borderRadius: '50%', background: 'rgba(239, 230, 173, 0.85)' }} />
                <div style={{ width: '36px', height: '11px', borderRadius: '999px', background: '#efe6ad' }} />
              </div>

              {/* Middle row: meta + squircle play button */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '3px' }}>
                  <div style={{ width: '58%', height: '5.5px', borderRadius: '3px', background: 'rgba(255, 255, 255, 0.92)' }} />
                  <div style={{ width: '38%', height: '4px', borderRadius: '2px', background: 'rgba(255, 255, 255, 0.55)' }} />
                </div>
                <div style={{ width: '22px', height: '17px', borderRadius: '6px', background: '#efe6ad' }} />
              </div>

              {/* Bottom row: prev | squiggle bar | next | shuffle | plus */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <div style={{ width: '6px', height: '6px', borderRadius: '2px', background: 'rgba(255, 255, 255, 0.85)' }} />
                <div style={{ flex: 1, height: '2.5px', borderRadius: '999px', background: 'rgba(255, 255, 255, 0.35)', position: 'relative' }}>
                  <div style={{ width: '48%', height: '100%', background: '#ffffff', borderRadius: '999px' }} />
                </div>
                <div style={{ width: '6px', height: '6px', borderRadius: '2px', background: 'rgba(255, 255, 255, 0.85)' }} />
                <div style={{ width: '6px', height: '6px', borderRadius: '2px', background: 'rgba(255, 255, 255, 0.65)' }} />
                <div style={{ width: '7px', height: '7px', borderRadius: '50%', border: '1.5px solid rgba(255, 255, 255, 0.85)' }} />
              </div>
            </div>

            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)' }}>
                  Material Design 3 Expressive (Pixel)
                </span>
                {style === 'm3expressive' && (
                  <span style={{ fontSize: '11px', fontWeight: 500, color: 'var(--accent, #00d074)' }}>
                    Активен
                  </span>
                )}
              </div>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                Волнистый прогресс-бар и кнопка-сквиркл в стиле Pixel
              </div>
            </div>
          </button>
        </div>
      </div>
    </section>
  );
}
