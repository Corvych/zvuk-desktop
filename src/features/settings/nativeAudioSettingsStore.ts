import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { invoke } from '@tauri-apps/api/core';

export interface LiveDseeInfo {
  dspActive: boolean;
  dseeProcessing?: boolean;
  inputRate: number;
  outputRate: number;
  f76Active: boolean;
  f80Active: boolean;
}

export interface NativeAudioSettingsState {
  useNativeAudio: boolean;
  dseeEnabled: boolean;
  upsampleFactor: 1 | 2 | 4;
  heqEnabled: boolean;
  bypassLossless: boolean;
  liveDseeInfo: LiveDseeInfo | null;
  setUseNativeAudio: (enabled: boolean) => void;
  setDseeEnabled: (enabled: boolean) => void;
  setUpsampleFactor: (factor: 1 | 2 | 4) => void;
  setHeqEnabled: (enabled: boolean) => void;
  setBypassLossless: (bypass: boolean) => void;
  setLiveDseeInfo: (info: LiveDseeInfo | null) => void;
  syncToBackend: () => void;
}

export const useNativeAudioSettingsStore = create<NativeAudioSettingsState>()(
  persist(
    (set, get) => ({
      useNativeAudio: false,
      dseeEnabled: true,
      upsampleFactor: 2,
      heqEnabled: true,
      bypassLossless: true,
      liveDseeInfo: null,
      setUseNativeAudio: (useNativeAudio) => {
        set({ useNativeAudio, ...(useNativeAudio ? {} : { liveDseeInfo: null }) });
        get().syncToBackend();
      },
      setDseeEnabled: (dseeEnabled) => {
        set({ dseeEnabled });
        get().syncToBackend();
      },
      setUpsampleFactor: (upsampleFactor) => {
        set({ upsampleFactor });
        get().syncToBackend();
      },
      setHeqEnabled: (heqEnabled) => {
        set({ heqEnabled });
        get().syncToBackend();
      },
      setBypassLossless: (bypassLossless) => {
        set({ bypassLossless });
        get().syncToBackend();
      },
      setLiveDseeInfo: (info) => {
        const prev = get().liveDseeInfo;
        if (
          prev &&
          info &&
          prev.dspActive === info.dspActive &&
          (prev.dseeProcessing ?? false) === (info.dseeProcessing ?? false) &&
          prev.inputRate === info.inputRate &&
          prev.outputRate === info.outputRate &&
          prev.f76Active === info.f76Active &&
          prev.f80Active === info.f80Active
        ) {
          return;
        }
        if (prev === null && info === null) return;
        set({ liveDseeInfo: info });
      },
      syncToBackend: () => {
        const s = get();
        invoke('native_audio_set_dsee', {
          settings: {
            enabled: s.dseeEnabled,
            upsampleFactor: s.upsampleFactor,
            heqEnabled: s.heqEnabled,
            bypassLossless: s.bypassLossless,
          },
        }).catch(() => {});
      },
    }),
    {
      name: 'zvuk-native-audio-settings',
      partialize: (state) => ({
        useNativeAudio: state.useNativeAudio,
        dseeEnabled: state.dseeEnabled,
        upsampleFactor: state.upsampleFactor,
        heqEnabled: state.heqEnabled,
        bypassLossless: state.bypassLossless,
      }),
    }
  )
);
