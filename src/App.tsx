import { useEffect, useState, useRef } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { SplashScreen } from './components/SplashScreen';
import { TitleBar } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { ToastContainer } from './components/Toast';
import { PlayerBar } from './features/player/components/PlayerBar';
import { FullscreenPlayer } from './features/player/components/FullscreenPlayer';
import { RightSidePanel } from './features/player/components/RightSidePanel';
import { LoginPage } from './features/auth/components/LoginPage';
import { HomePage } from './features/explore/components/HomePage';
import { SearchPage } from './features/search/components/SearchPage';
import { LibraryPage } from './features/library/components/LibraryPage';
import { FavouritesPage } from './features/favourites/components/FavouritesPage';
import { PlaylistsPage } from './features/playlists/components/PlaylistsPage';
import { PlaylistDetailPage } from './features/playlists/components/PlaylistDetailPage';
import { AddToPlaylistModal } from './features/playlists/components/AddToPlaylistModal';
import { SberCastPairingModal } from './features/sbercast/components/SberCastPairingModal';
import { useSberCastStore } from './features/sbercast/sbercastStore';
import { AlbumDetailPage } from './features/library/components/AlbumDetailPage';
import { ArtistDetailPage } from './features/artists/components/ArtistDetailPage';
import { SettingsPage } from './features/settings/components/SettingsPage';
import { UpdateModal } from './features/updater/components/UpdateModal';
import { useUpdateStore } from './features/updater/updateStore';

import { useAuthStore } from './features/auth/authStore';
import { usePlayerStore } from './features/player/playerStore';

import { useAudioPlayer } from './features/player/useAudioPlayer';
import { useHotkeys } from './features/player/useHotkeys';
import { useMediaSession } from './features/player/useMediaSession';
import { useTaskbarActions } from './features/player/useTaskbarActions';
import { useDiscordPresence } from './features/player/useDiscordPresence';
import { useAudioReactive } from './features/player/useAudioReactive';
import { useWindowTitle } from './features/player/useWindowTitle';
import { useClipboardPasteHandler } from './hooks/useClipboardPasteHandler';
import { useFavouritesStore } from './features/favourites/favouritesStore';
import { useDislikesStore } from './features/dislikes/dislikesStore';
import { extractMonetThemeFromPalette, extractMonetFromImage, parseHexToRgb, type MonetTheme } from './lib/monetPalette';
import { usePlaylistModalStore } from './features/playlists/playlistModalStore';

import { AuroraCanvas } from './components/AuroraCanvas';
import { useAppearanceSettingsStore } from './features/settings/appearanceSettingsStore';
import { initWindowFreezeListeners } from './lib/windowFreezeStore';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { MiniPlayerApp } from './features/miniPlayer/MiniPlayerApp';
import { MiniPlayerGuideModal } from './features/miniPlayer/MiniPlayerGuideModal';
import { useMiniPlayerSync } from './features/miniPlayer/useMiniPlayerSync';

function AppShell({
  isRevealed = true,
  isBackgroundMode = false,
}: {
  isRevealed?: boolean;
  isBackgroundMode?: boolean;
}) {
  useAudioPlayer();
  useHotkeys();
  useMediaSession();
  useTaskbarActions();
  useDiscordPresence();
  useClipboardPasteHandler();
  useAudioReactive();
  useWindowTitle();
  useMiniPlayerSync();

  const location = useLocation();
  const isHome = location.pathname === '/';
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isFullscreenPlayerOpen = usePlayerStore((s) => s.isFullscreenPlayerOpen);
  const sidePanelTab = usePlayerStore((s) => s.sidePanelTab);
  const waveMood = usePlayerStore((s) => s.waveMood);
  const waveColors = usePlayerStore((s) => s.waveColors);
  const isWaveMode = usePlayerStore((s) => s.isWaveMode);
  const waveType = usePlayerStore((s) => s.waveType);
  const waveArtist = usePlayerStore((s) => s.waveArtist);
  const waveTrack = usePlayerStore((s) => s.waveTrack);
  const loadLikedIds = useFavouritesStore((s) => s.loadLikedIds);
  const loadDislikedIds = useDislikesStore((s) => s.loadDislikedIds);

  const [artistMonet, setArtistMonet] = useState<MonetTheme | null>(null);
  const mainAreaRef = useRef<HTMLElement>(null);
  const auroraRef = useRef<HTMLDivElement>(null);
  const enableVisualEffects = useAppearanceSettingsStore((s) => s.enableVisualEffects);
  const loadUserPlaylistIds = usePlaylistModalStore((s) => s.loadUserPlaylistIds);

  useEffect(() => {
    loadLikedIds();
    loadDislikedIds();
    loadUserPlaylistIds();
  }, [loadLikedIds, loadDislikedIds, loadUserPlaylistIds]);

  useEffect(() => {
    if (isWaveMode && waveType === 'artist' && waveArtist) {
      if (waveArtist.palette) {
        setArtistMonet(extractMonetThemeFromPalette(waveArtist.palette));
      } else if (waveArtist.imageUrl) {
        extractMonetFromImage(waveArtist.imageUrl).then(setArtistMonet);
      } else {
        setArtistMonet(null);
      }
    } else if (isWaveMode && waveType === 'track' && waveTrack) {
      if (waveTrack.palette) {
        setArtistMonet(extractMonetThemeFromPalette(waveTrack.palette));
      } else if (waveTrack.imageUrl) {
        extractMonetFromImage(waveTrack.imageUrl).then(setArtistMonet);
      } else {
        setArtistMonet(null);
      }
    } else if (
      isWaveMode &&
      waveType === 'personal' &&
      waveMood?.discovery === 'favorite' &&
      waveMood.dominantEmotions.length === 0
    ) {
      extractMonetFromImage('/favourites_album_cover.jpg').then(setArtistMonet);
    } else {
      setArtistMonet(null);
    }
  }, [isWaveMode, waveType, waveArtist, waveTrack, waveMood]);

  useEffect(() => {
    if (artistMonet) {
      document.documentElement.style.setProperty('--wave-mood-rgb', artistMonet.glowRgb);
      document.documentElement.style.setProperty('--aurora-secondary-rgb', artistMonet.secondaryRgb);
      document.documentElement.style.setProperty('--aurora-tertiary-rgb', artistMonet.tertiaryRgb);
      document.documentElement.style.setProperty('--wave-mood-gradient', artistMonet.gradient);
    } else if (isWaveMode && waveType === 'personal' && waveColors) {
      const toRgbStr = (hex?: string | null, fallback = '112, 220, 85') => {
        if (!hex) return fallback;
        const parsed = parseHexToRgb(hex);
        return parsed ? `${parsed[0]}, ${parsed[1]}, ${parsed[2]}` : fallback;
      };
      const primaryRgb = toRgbStr(waveColors.wavePlay || waveColors.surfaceAccent || waveColors.background);
      const secondaryRgb = toRgbStr(waveColors.glowAccent || waveColors.surfaceAccent || waveColors.wavePlay, primaryRgb);
      const tertiaryRgb = toRgbStr(waveColors.background || waveColors.backgroundShade || waveColors.backgroundDark, primaryRgb);

      document.documentElement.style.setProperty('--wave-mood-rgb', primaryRgb);
      document.documentElement.style.setProperty('--aurora-secondary-rgb', secondaryRgb);
      document.documentElement.style.setProperty('--aurora-tertiary-rgb', tertiaryRgb);
      document.documentElement.style.setProperty(
        '--wave-mood-gradient',
        `linear-gradient(135deg, rgb(${primaryRgb}) 0%, rgb(${secondaryRgb}) 55%, rgb(${tertiaryRgb}) 100%)`
      );
    } else {
      const rgb = waveMood?.activeRgb ?? '112, 220, 85';
      document.documentElement.style.setProperty('--wave-mood-rgb', rgb);
      document.documentElement.style.removeProperty('--aurora-secondary-rgb');
      document.documentElement.style.removeProperty('--aurora-tertiary-rgb');
      document.documentElement.style.removeProperty('--wave-mood-gradient');
    }
  }, [artistMonet, isWaveMode, waveType, waveColors, waveMood]);

  useEffect(() => {
    const mainEl = mainAreaRef.current;
    if (!mainEl) return;

    let scrollTimer: ReturnType<typeof setTimeout> | null = null;

    const handleScroll = () => {
      if (auroraRef.current) {
        auroraRef.current.style.transform = `translate3d(0, -${mainEl.scrollTop}px, 0)`;
      }

      mainEl.classList.add('is-scrolling');
      if (scrollTimer) clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        mainEl.classList.remove('is-scrolling');
      }, 1000);
    };

    mainEl.addEventListener('scroll', handleScroll, { passive: true });
    if (auroraRef.current) {
      auroraRef.current.style.transform = `translate3d(0, -${mainEl.scrollTop}px, 0)`;
    }

    return () => {
      mainEl.removeEventListener('scroll', handleScroll);
      if (scrollTimer) clearTimeout(scrollTimer);
    };
  }, [location.pathname, isBackgroundMode]);

  if (isBackgroundMode) {
    return null;
  }

  return (
    <div
      className={`app-layout ${isHome ? 'app-layout--home' : ''} ${
        !isRevealed ? 'app-layout--hidden' : 'app-layout--revealing'
      } ${sidePanelTab ? 'app-layout--has-side-panel' : ''}`}
    >
      {enableVisualEffects && !isFullscreenPlayerOpen && (
        <div
          ref={auroraRef}
          data-audio-reactive=""
          className={`app-backdrop-aurora ${isHome ? 'app-backdrop-aurora--home' : ''} ${
            isPlaying ? 'app-backdrop-aurora--playing' : ''
          }`}
        >
          <div className="app-backdrop-aurora__flood" />
          <div className="app-backdrop-aurora__layer1" />
          <div className="app-backdrop-aurora__layer2" />
          <div className="app-backdrop-aurora__layer3" />
          <div className="app-backdrop-aurora__sidebar" />
          <AuroraCanvas className="app-backdrop-aurora__canvas" />
        </div>
      )}
      <TitleBar />
      <Sidebar />
      <main ref={mainAreaRef} className="main-area">
        <div key={location.pathname} className="page-transition">
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/sound-energy" element={<Navigate to="/" replace />} />
            <Route path="/library" element={<LibraryPage />} />
            <Route path="/favourites" element={<FavouritesPage />} />
            <Route path="/playlists" element={<PlaylistsPage />} />
            <Route path="/playlist/:id" element={<PlaylistDetailPage />} />
            <Route path="/album/:id" element={<AlbumDetailPage />} />
            <Route path="/release/:id" element={<AlbumDetailPage />} />
            <Route path="/artist/:id" element={<ArtistDetailPage />} />
            <Route path="/settings" element={<SettingsPage />} />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </main>
      <ToastContainer />
      <UpdateModal />
      <AddToPlaylistModal />
      <SberCastPairingModal />
      <MiniPlayerGuideModal />
      <RightSidePanel />
      <PlayerBar />
      <FullscreenPlayer />
    </div>
  );
}

export default function App() {
  if (typeof window !== 'undefined' && window.location.pathname === '/mini') {
    return <MiniPlayerApp />;
  }
  return <MainApp />;
}

function MainApp() {
  const { isLoading, isAuthenticated, isGuest, sessionCheckFailed, showLoginModal, checkAuth, closeLoginModal } = useAuthStore();
  const [showSplash, setShowSplash] = useState(true);
  const [isAppRevealed, setIsAppRevealed] = useState(false);
  const [isBackgroundMode, setIsBackgroundMode] = useState(false);
  const [splashKey, setSplashKey] = useState(0);
  const lastAutoRetryRef = useRef(0);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    invoke<boolean>('is_background_mode')
      .then((bg) => {
        if (bg) {
          setIsBackgroundMode(true);
          setShowSplash(false);
          setIsAppRevealed(true);
        }
      })
      .catch(() => {});

    listen<boolean>('app:background-mode', (event) => {
      const bg = Boolean(event.payload);
      setIsBackgroundMode(bg);
      if (!bg) {
        setShowSplash(false);
        setIsAppRevealed(true);
      }
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  useEffect(() => {
    if (!sessionCheckFailed || isAuthenticated) return;

    const retryIfAllowed = () => {
      const now = Date.now();
      if (now - lastAutoRetryRef.current < 4000) return;
      lastAutoRetryRef.current = now;
      checkAuth();
    };

    window.addEventListener('online', retryIfAllowed);
    window.addEventListener('focus', retryIfAllowed);
    return () => {
      window.removeEventListener('online', retryIfAllowed);
      window.removeEventListener('focus', retryIfAllowed);
    };
  }, [sessionCheckFailed, isAuthenticated, checkAuth]);

  useEffect(() => {
    return initWindowFreezeListeners();
  }, []);

  useEffect(() => {
    useUpdateStore.getState().init();
    useSberCastStore.getState().init();
    const timer = setTimeout(() => {
      useUpdateStore.getState().checkForUpdates();
    }, 3000);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const handleReplay = () => {
      setIsAppRevealed(false);
      setSplashKey((k) => k + 1);
      setShowSplash(true);
    };
    window.addEventListener('replay-splash', handleReplay);
    return () => window.removeEventListener('replay-splash', handleReplay);
  }, []);

  return (
    <>
      {showSplash && !isBackgroundMode && (
        <SplashScreen
          key={splashKey}
          isLoading={isLoading}
          minDuration={2200}
          onRevealing={() => setIsAppRevealed(true)}
          onFinish={() => setShowSplash(false)}
        />
      )}

      {!isAuthenticated && !isGuest ? (
        <BrowserRouter>
          <LoginPage />
        </BrowserRouter>
      ) : (
        <BrowserRouter>
          <AppShell isRevealed={isAppRevealed || !showSplash} isBackgroundMode={isBackgroundMode} />
      {showLoginModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            background: 'rgba(0,0,0,0.7)',
            backdropFilter: 'blur(8px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) closeLoginModal();
          }}
        >
          <div style={{ position: 'relative', width: '100%', maxWidth: '440px' }}>
            <button
              onClick={closeLoginModal}
              style={{
                position: 'absolute',
                top: '16px',
                right: '16px',
                zIndex: 10,
                background: 'transparent',
                border: 'none',
                color: 'var(--text-muted)',
                fontSize: '20px',
                cursor: 'pointer',
              }}
            >
              ✕
            </button>
            <LoginPage />
          </div>
        </div>
      )}
    </BrowserRouter>
  )}
</>
);
}
