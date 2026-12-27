import { defineConfig } from 'wxt';

export default defineConfig({
  suppressWarnings: {
    firefoxDataCollection: true,
  },
  manifest: {
    name: 'Zvuk Desktop Bridge',
    description: 'Мягкий и быстрый переход по ссылкам Звука в приложение Zvuk Desktop',
    version: '1.0.0',
    permissions: ['storage', 'contextMenus'],
    host_permissions: ['*://zvuk.com/*', '*://*.zvuk.com/*'],
    browser_specific_settings: {
      gecko: {
        id: 'zvuk-desktop-bridge@corvych.com',
        strict_min_version: '109.0',
      },
    },
    icons: {
      32: '/icon-32.png',
      48: '/icon-48.png',
      128: '/icon-128.png',
    },
    action: {
      default_title: 'Zvuk Desktop Bridge',
      default_popup: 'entrypoints/popup/index.html',
      default_icon: {
        32: '/icon-32.png',
        48: '/icon-48.png',
        128: '/icon-128.png',
      },
    },
  },
});
