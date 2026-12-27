import { defineBackground } from 'wxt/utils/define-background';
import { browser } from 'wxt/browser';
import { parseZvukUrl } from '../utils/linkParser';
import { getSettings } from '../utils/settings';

export default defineBackground(() => {
  // Setup context menu
  browser.runtime.onInstalled.addListener(() => {
    browser.contextMenus.create({
      id: 'open-in-zvuk-desktop',
      title: 'Открыть в Zvuk Desktop',
      contexts: ['link', 'page'],
      targetUrlPatterns: ['*://zvuk.com/*', '*://*.zvuk.com/*'],
    });
  });

  browser.contextMenus.onClicked.addListener(async (info, tab) => {
    if (info.menuItemId === 'open-in-zvuk-desktop') {
      const targetUrl = info.linkUrl || info.pageUrl || (tab && tab.url);
      if (!targetUrl) return;

      const settings = await getSettings();
      const parsed = parseZvukUrl(targetUrl, settings.protocolScheme);
      if (parsed) {
        if (tab && tab.id) {
          // Send message to tab or open deep link
          browser.tabs.sendMessage(tab.id, {
            type: 'TRIGGER_DEEP_LINK',
            deepLink: parsed.deepLink,
          }).catch(() => {
            // Fallback: update tab url or open
            browser.tabs.update(tab.id, { url: parsed.deepLink });
          });
        }
      }
    }
  });
});
