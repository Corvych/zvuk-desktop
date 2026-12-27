import { defineContentScript } from 'wxt/utils/define-content-script';
import { browser } from 'wxt/browser';
import { parseZvukUrl, type ZvukContentType } from '../../utils/linkParser';
import { getSettings } from '../../utils/settings';
import { showDeepLinkOverlay } from './overlay';

const TYPE_LABELS: Record<ZvukContentType, string> = {
  track: 'трек',
  release: 'альбом',
  artist: 'артиста',
  playlist: 'плейлист',
};

export default defineContentScript({
  matches: ['*://zvuk.com/*', '*://*.zvuk.com/*'],
  runAt: 'document_idle',
  main() {
    let lastUrl = window.location.href;
    let initialLoad = true;

    async function handleUrlCheck(url: string, isNavigation = false) {
      const settings = await getSettings();
      if (!settings.enabled) return;

      const parsed = parseZvukUrl(url, settings.protocolScheme);
      if (!parsed) return;

      if (!isNavigation) {
        // Initial landing / cold link
        if (settings.onlyExternalShares) {
          const referrer = document.referrer.toLowerCase();
          const isFromZvuk = referrer.includes('zvuk.com');
          if (isFromZvuk) {
            return;
          }
        }

        showDeepLinkOverlay({
          deepLink: parsed.deepLink,
          mode: settings.transitionMode,
          typeLabel: TYPE_LABELS[parsed.type],
        });
      } else {
        // Browsing on site: SPA navigation to a track, album, playlist, artist, release
        if (!settings.suggestWhileBrowsing) {
          return;
        }

        showDeepLinkOverlay({
          deepLink: parsed.deepLink,
          mode: 'suggest',
          typeLabel: TYPE_LABELS[parsed.type],
        });
      }
    }

    // Check on initial load
    handleUrlCheck(window.location.href, false).finally(() => {
      initialLoad = false;
    });

    // 1. Polling check (imperative for Firefox where content scripts have isolated Xray wrappers)
    setInterval(() => {
      const currentUrl = window.location.href;
      if (currentUrl !== lastUrl) {
        lastUrl = currentUrl;
        handleUrlCheck(currentUrl, true);
      }
    }, 250);

    // 2. Handle SPA navigation: intercept pushState & replaceState
    const originalPushState = history.pushState;
    history.pushState = function (...args) {
      originalPushState.apply(this, args);
      const newUrl = window.location.href;
      if (newUrl !== lastUrl) {
        lastUrl = newUrl;
        handleUrlCheck(newUrl, true);
      }
    };

    const originalReplaceState = history.replaceState;
    history.replaceState = function (...args) {
      originalReplaceState.apply(this, args);
      const newUrl = window.location.href;
      if (newUrl !== lastUrl) {
        lastUrl = newUrl;
        handleUrlCheck(newUrl, true);
      }
    };

    window.addEventListener('popstate', () => {
      const newUrl = window.location.href;
      if (newUrl !== lastUrl) {
        lastUrl = newUrl;
        handleUrlCheck(newUrl, true);
      }
    });

    // Listen to messages from background context menu
    browser.runtime.onMessage.addListener((message) => {
      if (message && message.type === 'TRIGGER_DEEP_LINK' && message.deepLink) {
        getSettings().then((settings) => {
          showDeepLinkOverlay({
            deepLink: message.deepLink,
            mode: settings.transitionMode,
          });
        });
      }
    });
  },
});
