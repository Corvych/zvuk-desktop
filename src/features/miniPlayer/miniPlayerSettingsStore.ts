import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { invoke } from '@tauri-apps/api/core';
import { isMacOS } from '../../lib/platform';
import type { MiniPlayerStyle } from './types';

export const DEFAULT_MINI_PLAYER_SHORTCUT = 'Alt+Backquote';
export const DEFAULT_MINI_PLAYER_STYLE: MiniPlayerStyle = 'classic';

export interface MiniPlayerSettingsState {
  enabled: boolean;
  shortcut: string;
  style: MiniPlayerStyle;
  idleLyricsEnabled: boolean;
  hasSeenGuide: boolean;
  isGuideOpen: boolean;
  setEnabled: (enabled: boolean) => Promise<{ ok: boolean; error?: string }>;
  setShortcut: (shortcut: string) => Promise<{ ok: boolean; error?: string }>;
  setStyle: (style: MiniPlayerStyle) => void;
  setIdleLyricsEnabled: (enabled: boolean) => void;
  openGuide: () => void;
  closeGuide: () => void;
}

export const useMiniPlayerSettingsStore = create<MiniPlayerSettingsState>()(
  persist(
    (set, get) => ({
      enabled: true,
      shortcut: DEFAULT_MINI_PLAYER_SHORTCUT,
      style: DEFAULT_MINI_PLAYER_STYLE,
      idleLyricsEnabled: true,
      hasSeenGuide: false,
      isGuideOpen: false,
      setEnabled: async (enabled: boolean) => {
        try {
          await invoke('set_mini_player_enabled', { enabled });
          set({ enabled });
          if (enabled && !get().hasSeenGuide) {
            get().openGuide();
          }
          return { ok: true };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      },
      setShortcut: async (shortcut: string) => {
        try {
          await invoke('set_mini_player_shortcut', { shortcut });
          set({ shortcut });
          return { ok: true };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      },
      setStyle: (style: MiniPlayerStyle) => {
        set({ style });
        void invoke('set_mini_player_style', { style }).catch(() => {});
      },
      setIdleLyricsEnabled: (idleLyricsEnabled: boolean) => {
        set({ idleLyricsEnabled });
      },
      openGuide: () => {
        set({ isGuideOpen: true });
      },
      closeGuide: () => {
        set({ isGuideOpen: false, hasSeenGuide: true });
      },
    }),
    {
      name: 'zvuk-mini-player-settings',
      version: 4,
      partialize: (state) => ({
        enabled: state.enabled,
        shortcut: state.shortcut,
        style: state.style,
        idleLyricsEnabled: state.idleLyricsEnabled,
        hasSeenGuide: state.hasSeenGuide,
      }),
      migrate: (persistedState: unknown, version: number) => {
        const state = persistedState as Partial<MiniPlayerSettingsState> | undefined;
        let nextState = { ...state };
        if (
          version < 3 &&
          (nextState?.shortcut === 'CommandOrControl+Shift+M' ||
            nextState?.shortcut === 'Alt+Shift+Z' ||
            nextState?.shortcut === 'CommandOrControl+Shift+Backquote')
        ) {
          nextState = { ...nextState, shortcut: DEFAULT_MINI_PLAYER_SHORTCUT };
        }
        if (version < 4 && !nextState?.style) {
          nextState = { ...nextState, style: DEFAULT_MINI_PLAYER_STYLE };
        }
        return nextState as MiniPlayerSettingsState;
      },
    }
  )
);

/** Format Tauri shortcut string into a human-friendly label for UI display. */
export function formatShortcutLabel(shortcut: string): string {
  return shortcut
    .replace(/CommandOrControl/g, isMacOS ? 'Cmd' : 'Ctrl')
    .replace(/\bAlt\b/g, isMacOS ? 'Option' : 'Alt')
    .replace(/\bBackquote\b/g, '~')
    .replace(/\+/g, ' + ');
}
