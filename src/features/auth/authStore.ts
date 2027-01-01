import { create } from 'zustand';
import { listen } from '@tauri-apps/api/event';
import type { UserProfile } from '../../api';
import * as api from '../../api';

if (api.isTauri()) {
  listen<UserProfile>('auth-changed', (event) => {
    useAuthStore.setState({
      user: event.payload,
      isAuthenticated: event.payload !== null,
      isLoading: false,
      sessionCheckFailed: false,
      error: null,
    });
  });
}

interface AuthState {
  user: UserProfile | null;
  isLoading: boolean;
  isSberIdOpening: boolean;
  isAuthenticated: boolean;
  isGuest: boolean;
  sessionCheckFailed: boolean;
  showLoginModal: boolean;
  error: string | null;

  checkAuth: () => Promise<void>;
  login: (token: string) => Promise<void>;
  startSberIdLogin: () => Promise<void>;
  startBrowserLogin: () => Promise<void>;
  logout: () => Promise<void>;
  resetSberIdAndSwitchAccount: () => Promise<void>;
  continueAsGuest: () => void;
  openLoginModal: () => void;
  closeLoginModal: () => void;
  clearError: () => void;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  isLoading: true,
  isSberIdOpening: false,
  isAuthenticated: false,
  isGuest: false,
  sessionCheckFailed: false,
  showLoginModal: false,
  error: null,

  continueAsGuest: () => set({ isGuest: true, showLoginModal: false }),
  openLoginModal: () => set({ showLoginModal: true }),
  closeLoginModal: () => set({ showLoginModal: false }),

  checkAuth: async () => {
    const prevUser = get().user;
    const wasAuthenticated = get().isAuthenticated && prevUser !== null;
    set({
      isLoading: !wasAuthenticated,
      error: null,
    });
    try {
      const user = await api.checkAuthStatus();
      set({
        user,
        isAuthenticated: user !== null,
        isLoading: false,
        sessionCheckFailed: false,
        error: null,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (wasAuthenticated) {
        // Keep active session intact on transient network/VPN check failures
        set({
          user: prevUser,
          isAuthenticated: true,
          isLoading: false,
          sessionCheckFailed: false,
        });
      } else {
        set({
          user: null,
          isAuthenticated: false,
          isLoading: false,
          sessionCheckFailed: true,
          error: message,
        });
      }
    }
  },

  login: async (token: string) => {
    set({ isLoading: true, error: null });
    try {
      const user = await api.loginWithToken(token);
      set({
        user,
        isAuthenticated: true,
        isLoading: false,
        sessionCheckFailed: false,
        error: null,
      });
    } catch (err) {
      set({
        isLoading: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  startSberIdLogin: async () => {
    set({ isSberIdOpening: true, error: null });
    try {
      await api.openSberIdLogin();
    } catch (err) {
      set({
        error: `Не удалось открыть окно Сбер ID: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      set({ isSberIdOpening: false });
    }
  },

  startBrowserLogin: async () => {
    set({ isSberIdOpening: true, error: null });
    try {
      await api.openBrowserLogin();
    } catch (err) {
      set({
        error: `Не удалось открыть браузер: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      set({ isSberIdOpening: false });
    }
  },

  logout: async () => {
    try {
      await api.logout();
    } catch {
      // Ignore logout errors
    }
    set({ user: null, isAuthenticated: false, sessionCheckFailed: false, error: null });
  },

  resetSberIdAndSwitchAccount: async () => {
    try {
      await api.resetSberIdSession();
    } catch {
      // Ignore
    }
    set({ user: null, isAuthenticated: false, sessionCheckFailed: false, error: null, showLoginModal: false });
    try {
      set({ isSberIdOpening: true });
      await api.openSberIdLogin();
    } catch (err) {
      set({
        error: `Не удалось открыть окно входа: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      set({ isSberIdOpening: false });
    }
  },

  clearError: () => set({ error: null }),
}));
