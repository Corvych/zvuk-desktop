import { useEffect } from 'react';
import { usePlayerStore } from './playerStore';
import { useFavouritesStore } from '../favourites/favouritesStore';
import { useDislikesStore } from '../dislikes/dislikesStore';

/**
 * Global keyboard shortcuts for the player.
 *
 * Space           – Play / Pause
 * L               – Toggle like on current track
 * ← / →          – Seek −5 / +5 seconds
 * Shift+← / →    – Previous / Next track
 * ↑ / ↓          – Volume +5% / −5%
 * M               – Toggle mute
 * S               – Toggle shuffle
 * R               – Cycle repeat mode
 *
 * F               – Toggle fullscreen player
 * Esc             – Exit fullscreen player
 *
 * Shortcuts are suppressed when focus is inside an <input>, <textarea>, or
 * any element with [contenteditable], so the user can type normally.
 */
export function useHotkeys() {
  const toggleLikeTrack = useFavouritesStore((s) => s.toggleLikeTrack);
  const toggleDislikeTrack = useDislikesStore((s) => s.toggleDislikeTrack);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const key = e.key;
      const code = e.code;

      // Esc — exit fullscreen player (handled even if focus was on a slider or input)
      if (code === 'Escape' || key === 'Escape' || key === 'Esc') {
        const isFSOpen = usePlayerStore.getState().isFullscreenPlayerOpen;
        if (isFSOpen) {
          e.preventDefault();
          if (target && typeof target.blur === 'function') {
            target.blur();
          }
          usePlayerStore.getState().closeFullscreenPlayer();
          return;
        }
        if (usePlayerStore.getState().sidePanelTab) {
          e.preventDefault();
          usePlayerStore.getState().closeSidePanel();
          return;
        }
      }

      // Ignore if focus is in a text input (allow range sliders like volume to pass through)
      if (
        (target.tagName === 'INPUT' && (target as HTMLInputElement).type !== 'range') ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable
      ) {
        return;
      }

      // Ignore if Ctrl, Meta (Cmd), or Alt is held
      if (e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }

      // Space — play/pause (only if a track is loaded)
      if (code === 'Space' || key === ' ') {
        const { currentTrack, togglePlay } = usePlayerStore.getState();
        if (!currentTrack) return;
        e.preventDefault();
        togglePlay();
        return;
      }

      // L — toggle like on current track
      if (code === 'KeyL' || key === 'l' || key === 'L' || key === 'д' || key === 'Д') {
        const { currentTrack } = usePlayerStore.getState();
        if (!currentTrack) return;
        e.preventDefault();
        toggleLikeTrack(currentTrack.id);
        return;
      }

      // D — toggle dislike on current track
      if (code === 'KeyD' || key === 'd' || key === 'D' || key === 'в' || key === 'В') {
        const { currentTrack } = usePlayerStore.getState();
        if (!currentTrack) return;
        e.preventDefault();
        toggleDislikeTrack(currentTrack.id);
        return;
      }

      // Q — toggle queue in side panel
      if (code === 'KeyQ' || key === 'q' || key === 'Q' || key === 'й' || key === 'Й') {
        e.preventDefault();
        usePlayerStore.getState().toggleSidePanel('queue');
        return;
      }

      // ArrowRight — seek forward / next track
      if (code === 'ArrowRight' || key === 'ArrowRight') {
        e.preventDefault();
        const { currentTrack, progress, duration, seekTo, nextTrack } = usePlayerStore.getState();
        if (e.shiftKey) {
          nextTrack();
        } else {
          if (!currentTrack) return;
          seekTo(Math.min(progress + 5, duration));
        }
        return;
      }

      // ArrowLeft — seek backward / prev track
      if (code === 'ArrowLeft' || key === 'ArrowLeft') {
        e.preventDefault();
        const { currentTrack, progress, seekTo, previousTrack } = usePlayerStore.getState();
        if (e.shiftKey) {
          previousTrack();
        } else {
          if (!currentTrack) return;
          seekTo(Math.max(progress - 5, 0));
        }
        return;
      }

      // ArrowUp — volume up
      if (code === 'ArrowUp' || key === 'ArrowUp') {
        e.preventDefault();
        const { volume, setVolume } = usePlayerStore.getState();
        setVolume(Math.min(volume + 0.05, 1));
        return;
      }

      // ArrowDown — volume down
      if (code === 'ArrowDown' || key === 'ArrowDown') {
        e.preventDefault();
        const { volume, setVolume } = usePlayerStore.getState();
        setVolume(Math.max(volume - 0.05, 0));
        return;
      }

      // M — toggle mute
      if (code === 'KeyM' || key === 'm' || key === 'M' || key === 'ь' || key === 'Ь') {
        e.preventDefault();
        usePlayerStore.getState().toggleMute();
        return;
      }

      // S — toggle shuffle
      if (code === 'KeyS' || key === 's' || key === 'S' || key === 'ы' || key === 'Ы') {
        e.preventDefault();
        usePlayerStore.getState().toggleShuffle();
        return;
      }

      // R — cycle repeat
      if (code === 'KeyR' || key === 'r' || key === 'R' || key === 'к' || key === 'К') {
        e.preventDefault();
        usePlayerStore.getState().cycleRepeat();
        return;
      }

      // F — toggle fullscreen player
      if (code === 'KeyF' || key === 'f' || key === 'F' || key === 'а' || key === 'А') {
        const { currentTrack, isFullscreenPlayerOpen, openFullscreenPlayer, closeFullscreenPlayer } =
          usePlayerStore.getState();
        if (!currentTrack) return;
        e.preventDefault();
        if (isFullscreenPlayerOpen) {
          closeFullscreenPlayer();
        } else {
          openFullscreenPlayer('track');
        }
        return;
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [toggleLikeTrack, toggleDislikeTrack]);
}
