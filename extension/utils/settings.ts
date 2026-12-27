import { browser } from 'wxt/browser';

export type TransitionMode = 'countdown' | 'immediate' | 'confirm';
export type ProtocolScheme = 'zvuk' | 'zvuk-desktop' | 'sberzvuk';

export interface ExtensionSettings {
  enabled: boolean;
  transitionMode: TransitionMode;
  protocolScheme: ProtocolScheme;
  onlyExternalShares: boolean;
  suggestWhileBrowsing: boolean;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  enabled: true,
  transitionMode: 'countdown',
  protocolScheme: 'zvuk',
  onlyExternalShares: false,
  suggestWhileBrowsing: true,
};

const STORAGE_KEY = 'zvuk_extension_settings';

export async function getSettings(): Promise<ExtensionSettings> {
  try {
    const res = await browser.storage.sync.get(STORAGE_KEY);
    if (res && res[STORAGE_KEY]) {
      return { ...DEFAULT_SETTINGS, ...res[STORAGE_KEY] };
    }
  } catch (err) {
    console.warn('[ZvukBridge] Failed to read sync storage, falling back to local/default:', err);
  }
  return DEFAULT_SETTINGS;
}

export async function saveSettings(settings: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  const current = await getSettings();
  const updated: ExtensionSettings = { ...current, ...settings };
  try {
    await browser.storage.sync.set({ [STORAGE_KEY]: updated });
  } catch (err) {
    console.error('[ZvukBridge] Failed to save settings:', err);
  }
  return updated;
}
