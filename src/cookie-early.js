// Shared single-instance bootstrap; homepage and /events can load it independently of the main page graph.
import { initPartnerOutboundTracking } from './partner-outbound.js';
import { initCookieBanner, syncCookieBannerLanguage } from './utils/cookie-banner.js';

function boot() {
  initPartnerOutboundTracking();
  initCookieBanner();
}

if (document.body) {
  boot();
} else {
  // An async module can finish before the parser creates the body.
  // Do not wait for DOMContentLoaded, which also waits for the catalogue.
  const observer = new MutationObserver(() => {
    if (!document.body) return;
    observer.disconnect();
    boot();
  });
  observer.observe(document.documentElement, { childList: true });
}

window.addEventListener('ajsee:lang-changed', (event) => {
  syncCookieBannerLanguage(event.detail?.lang);
});
