import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface AppearanceSettingsState {
  enableVisualEffects: boolean;
  setEnableVisualEffects: (enabled: boolean) => void;
  showAppleArtistLogos: boolean;
  setShowAppleArtistLogos: (enabled: boolean) => void;
}

export const useAppearanceSettingsStore = create<AppearanceSettingsState>()(
  persist(
    (set) => ({
      enableVisualEffects: true,
      setEnableVisualEffects: (enabled) => set({ enableVisualEffects: enabled }),
      showAppleArtistLogos: true,
      setShowAppleArtistLogos: (enabled) => set({ showAppleArtistLogos: enabled }),
    }),
    {
      name: 'zvuk-appearance-settings',
    }
  )
);
