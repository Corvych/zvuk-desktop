import { useEffect } from 'react';
import { usePlayerStore } from './playerStore';
import { setWindowTitle } from '../../api';

const DEFAULT_TITLE = 'Zvuk Desktop';

/**
 * Synchronises the application window title with the currently playing track.
 * When playing: "Artists - Track"
 * When paused or stopped: "Zvuk Desktop"
 */
export function useWindowTitle() {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);

  useEffect(() => {
    if (isPlaying && currentTrack) {
      const artistNames = (
        currentTrack.artists && currentTrack.artists.length > 0
          ? currentTrack.artists.map((a) => a.name?.trim()).filter(Boolean).join(', ')
          : currentTrack.artist?.trim() || ''
      ).trim();

      const trackTitle = (currentTrack.title || '').trim();

      let title = DEFAULT_TITLE;
      if (artistNames && trackTitle) {
        title = `${artistNames} - ${trackTitle}`;
      } else if (trackTitle) {
        title = trackTitle;
      } else if (artistNames) {
        title = artistNames;
      }

      setWindowTitle(title).catch(() => {});
    } else {
      setWindowTitle(DEFAULT_TITLE).catch(() => {});
    }
  }, [isPlaying, currentTrack]);

  useEffect(() => {
    return () => {
      setWindowTitle(DEFAULT_TITLE).catch(() => {});
    };
  }, []);
}
