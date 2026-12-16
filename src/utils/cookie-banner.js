import {
  readConsent,
  writeConsent,
  applyConsent,
  initializeConsentMode,
  hasConsentDecision,
} from './consent.js';

const COOKIE_BANNER_FALLBACKS = {
  cs: {
    title: 'Používáme cookies',
    desc: 'Používáme nezbytné cookies pro fungování webu a se souhlasem také analytické a marketingové cookies pro měření návštěvnosti, kampaní a zlepšování AJSEE.cz.',
    privacy: 'Zásady ochrany osobních údajů',
    cookies: 'Zásady používání cookies',
    reject: 'Odmítnout',
    settings: 'Nastavení',
    acceptAll: 'Přijmout vše',
    modalTitle: 'Nastavení cookies',
    necessaryTitle: 'Nezbytné cookies',
    necessaryText: 'Tyto cookies jsou nutné pro základní fungování webu.',
    alwaysActive: 'Vždy aktivní',
    analyticsTitle: 'Analytické cookies',
    analyticsText: 'Pomáhají nám měřit návštěvnost a zlepšovat web pomocí Google Analytics.',
    allowAnalytics: 'Povolit analytiku',
    marketingTitle: 'Marketingové cookies',
    marketingText: 'Umožňují měřit kampaně a reklamy, včetně Google Ads. Použijeme je pouze s tvým souhlasem.',
    allowMarketing: 'Povolit marketing',
    save: 'Uložit nastavení',
  },
  en: {
    title: 'We use cookies',
    desc: 'We use necessary cookies for the website to function and, with your consent, analytics and marketing cookies to measure traffic, campaigns and improve AJSEE.cz.',
    privacy: 'Privacy Policy',
    cookies: 'Cookies Policy',
    reject: 'Reject',
    settings: 'Settings',
    acceptAll: 'Accept all',
    modalTitle: 'Cookie settings',
    necessaryTitle: 'Necessary cookies',
    necessaryText: 'These cookies are required for the basic functioning of the website.',
    alwaysActive: 'Always active',
    analyticsTitle: 'Analytics cookies',
    analyticsText: 'They help us measure traffic and improve the website using Google Analytics.',
    allowAnalytics: 'Allow analytics',
    marketingTitle: 'Marketing cookies',
    marketingText: 'Enable campaign and advertising measurement, including Google Ads. We use them only with your consent.',
    allowMarketing: 'Allow marketing',
    save: 'Save settings',
  },
  de: {
    title: 'Wir verwenden Cookies',
    desc: 'Wir verwenden notwendige Cookies und mit deiner Einwilligung Analyse- und Marketing-Cookies, um Traffic und Kampagnen zu messen und AJSEE.cz zu verbessern.',
    privacy: 'Datenschutzerklärung',
    cookies: 'Cookie-Richtlinie',
    reject: 'Ablehnen',
    settings: 'Einstellungen',
    acceptAll: 'Alle akzeptieren',
    modalTitle: 'Cookie-Einstellungen',
    necessaryTitle: 'Notwendige Cookies',
    necessaryText: 'Diese Cookies sind für die grundlegende Funktion der Website erforderlich.',
    alwaysActive: 'Immer aktiv',
    analyticsTitle: 'Analytische Cookies',
    analyticsText: 'Sie helfen uns, den Traffic zu messen und die Website mit Google Analytics zu verbessern.',
    allowAnalytics: 'Analyse erlauben',
    marketingTitle: 'Marketing-Cookies',
    marketingText: 'Ermöglichen die Messung von Kampagnen und Werbung, einschließlich Google Ads. Wir verwenden sie nur mit deiner Einwilligung.',
    allowMarketing: 'Marketing erlauben',
    save: 'Einstellungen speichern',
  },
  sk: {
    title: 'Používame cookies',
    desc: 'Používame nevyhnutné cookies a so súhlasom aj analytické a marketingové cookies na meranie návštevnosti, kampaní a zlepšovanie AJSEE.cz.',
    privacy: 'Zásady ochrany osobných údajov',
    cookies: 'Zásady používania cookies',
    reject: 'Odmietnuť',
    settings: 'Nastavenia',
    acceptAll: 'Prijať všetko',
    modalTitle: 'Nastavenia cookies',
    necessaryTitle: 'Nevyhnutné cookies',
    necessaryText: 'Tieto cookies sú potrebné pre základné fungovanie webu.',
    alwaysActive: 'Vždy aktívne',
    analyticsTitle: 'Analytické cookies',
    analyticsText: 'Pomáhajú nám merať návštevnosť a zlepšovať web pomocou Google Analytics.',
    allowAnalytics: 'Povoliť analytiku',
    marketingTitle: 'Marketingové cookies',
    marketingText: 'Umožňujú merať kampane a reklamy vrátane Google Ads. Použijeme ich iba s tvojím súhlasom.',
    allowMarketing: 'Povoliť marketing',
    save: 'Uložiť nastavenia',
  },
  pl: {
    title: 'Używamy plików cookies',
    desc: 'Używamy niezbędnych plików cookies, a za Twoją zgodą także analitycznych i marketingowych do pomiaru ruchu, kampanii i ulepszania AJSEE.cz.',
    privacy: 'Polityka prywatności',
    cookies: 'Polityka cookies',
    reject: 'Odrzuć',
    settings: 'Ustawienia',
    acceptAll: 'Akceptuj wszystko',
    modalTitle: 'Ustawienia cookies',
    necessaryTitle: 'Niezbędne cookies',
    necessaryText: 'Te pliki cookies są wymagane do podstawowego działania strony.',
    alwaysActive: 'Zawsze aktywne',
    analyticsTitle: 'Analityczne cookies',
    analyticsText: 'Pomagają nam mierzyć ruch i ulepszać stronę za pomocą Google Analytics.',
    allowAnalytics: 'Włącz analitykę',
    marketingTitle: 'Marketingowe pliki cookies',
    marketingText: 'Umożliwiają pomiar kampanii i reklam, w tym Google Ads. Używamy ich wyłącznie za Twoją zgodą.',
    allowMarketing: 'Włącz marketing',
    save: 'Zapisz ustawienia',
  },
  hu: {
    title: 'Sütiket használunk',
    desc: 'A működéshez szükséges sütiket, hozzájárulásoddal pedig analitikai és marketing sütiket használunk a forgalom és kampányok mérésére, valamint az AJSEE.cz fejlesztésére.',
    privacy: 'Adatvédelmi tájékoztató',
    cookies: 'Cookie-szabályzat',
    reject: 'Elutasítás',
    settings: 'Beállítások',
    acceptAll: 'Összes elfogadása',
    modalTitle: 'Süti-beállítások',
    necessaryTitle: 'Szükséges sütik',
    necessaryText: 'Ezek a sütik a weboldal alapvető működéséhez szükségesek.',
    alwaysActive: 'Mindig aktív',
    analyticsTitle: 'Analitikai sütik',
    analyticsText: 'Segítenek mérni a forgalmat és fejleszteni a weboldalt a Google Analytics segítségével.',
    allowAnalytics: 'Analitika engedélyezése',
    marketingTitle: 'Marketing sütik',
    marketingText: 'Lehetővé teszik a kampányok és hirdetések, köztük a Google Ads mérését. Csak a hozzájárulásoddal használjuk őket.',
    allowMarketing: 'Marketing engedélyezése',
    save: 'Beállítások mentése',
  },
};

let listenersBound = false;
let initialized = false;

function normalizeLang(value) {
  const lang = String(value || '').trim().toLowerCase();
  return COOKIE_BANNER_FALLBACKS[lang] ? lang : null;
}

function getActiveLang(preferredLang = null) {
  const explicit = normalizeLang(preferredLang);
  if (explicit) return explicit;

  try {
    const url = new URL(window.location.href);
    const fromUrl = normalizeLang(url.searchParams.get('lang'));
    if (fromUrl) return fromUrl;
  } catch {}

  const htmlLang = normalizeLang(document.documentElement.getAttribute('lang'));
  if (htmlLang) return htmlLang;

  return 'cs';
}

function getByPath(obj, path) {
  return path.split('.').reduce((acc, key) => acc?.[key], obj);
}

function getText(key, lang) {
  const currentLang = getActiveLang(lang);
  const translations = window.translations || {};
  const fullKey = `cookie-banner.${key}`;

  const translated =
    getByPath(translations, fullKey) ??
    translations[fullKey];

  if (typeof translated === 'string' && translated.trim()) {
    return translated;
  }

  return COOKIE_BANNER_FALLBACKS[currentLang]?.[key] ?? COOKIE_BANNER_FALLBACKS.cs[key] ?? '';
}

function buildLangHref(path, lang) {
  const currentLang = getActiveLang(lang);
  const url = new URL(path, window.location.origin);

  if (currentLang === 'cs') {
    url.searchParams.delete('lang');
  } else {
    url.searchParams.set('lang', currentLang);
  }

  return url.pathname + url.search + url.hash;
}

function createBanner(lang) {
  const wrapper = document.createElement('div');
  wrapper.id = 'cookie-banner';
  wrapper.className = 'cookie-banner';
  wrapper.innerHTML = `
    <div class="cookie-banner__card" role="dialog" aria-labelledby="cookie-banner-title" aria-describedby="cookie-banner-desc" aria-modal="false">
      <h2 id="cookie-banner-title" data-cookie-text="title">${getText('title', lang)}</h2>
      <p id="cookie-banner-desc" data-cookie-text="desc">${getText('desc', lang)}</p>
      <div class="cookie-banner__links">
        <a href="${buildLangHref('/privacy-policy', lang)}" data-lang-link data-cookie-policy="/privacy-policy" data-cookie-text="privacy">${getText('privacy', lang)}</a>
        <a href="${buildLangHref('/cookies-policy', lang)}" data-lang-link data-cookie-policy="/cookies-policy" data-cookie-text="cookies">${getText('cookies', lang)}</a>
      </div>
      <div class="cookie-banner__actions">
        <button type="button" class="btn btn-secondary" data-action="reject" data-cookie-text="reject">${getText('reject', lang)}</button>
        <button type="button" class="btn btn-secondary" data-action="settings" data-cookie-text="settings">${getText('settings', lang)}</button>
        <button type="button" class="btn btn-primary" data-action="accept-all" data-cookie-text="acceptAll">${getText('acceptAll', lang)}</button>
      </div>
    </div>
  `;
  return wrapper;
}

function createModal(lang) {
  const modal = document.createElement('div');
  modal.id = 'cookie-preferences';
  modal.className = 'cookie-modal is-hidden';
  modal.innerHTML = `
    <div class="cookie-modal__backdrop" data-close="true"></div>
    <div class="cookie-modal__dialog" role="dialog" aria-modal="true" aria-labelledby="cookie-modal-title">
      <h2 id="cookie-modal-title" data-cookie-text="modalTitle">${getText('modalTitle', lang)}</h2>

      <div class="cookie-modal__section">
        <div>
          <strong data-cookie-text="necessaryTitle">${getText('necessaryTitle', lang)}</strong>
          <p data-cookie-text="necessaryText">${getText('necessaryText', lang)}</p>
        </div>
        <label class="switch">
          <input type="checkbox" checked disabled />
          <span class="switch__ui" aria-hidden="true"></span>
          <span class="switch__label" data-cookie-text="alwaysActive">${getText('alwaysActive', lang)}</span>
        </label>
      </div>

      <div class="cookie-modal__section">
        <div>
          <strong data-cookie-text="analyticsTitle">${getText('analyticsTitle', lang)}</strong>
          <p data-cookie-text="analyticsText">${getText('analyticsText', lang)}</p>
        </div>
        <label class="switch">
          <input type="checkbox" id="cookie-analytics-toggle" />
          <span class="switch__ui" aria-hidden="true"></span>
          <span class="switch__label" data-cookie-text="allowAnalytics">${getText('allowAnalytics', lang)}</span>
        </label>
      </div>

      <div class="cookie-modal__section">
        <div>
          <strong data-cookie-text="marketingTitle">${getText('marketingTitle', lang)}</strong>
          <p data-cookie-text="marketingText">${getText('marketingText', lang)}</p>
        </div>
        <label class="switch">
          <input type="checkbox" id="cookie-marketing-toggle" />
          <span class="switch__ui" aria-hidden="true"></span>
          <span class="switch__label" data-cookie-text="allowMarketing">${getText('allowMarketing', lang)}</span>
        </label>
      </div>

      <div class="cookie-modal__actions">
        <button type="button" class="btn btn-secondary" data-action="reject" data-cookie-text="reject">${getText('reject', lang)}</button>
        <button type="button" class="btn btn-primary" data-action="save" data-cookie-text="save">${getText('save', lang)}</button>
        <button type="button" class="btn btn-primary" data-action="accept-all" data-cookie-text="acceptAll">${getText('acceptAll', lang)}</button>
      </div>
    </div>
  `;
  return modal;
}

function removeBannerUi() {
  document.getElementById('cookie-banner')?.remove();
  document.getElementById('cookie-preferences')?.remove();
}

function updateUiCopy(root, lang) {
  for (const element of root.querySelectorAll('[data-cookie-text]')) {
    const value = getText(element.dataset.cookieText, lang);
    if (element.textContent !== value) element.textContent = value;
  }

  for (const link of root.querySelectorAll('[data-cookie-policy]')) {
    const href = buildLangHref(link.dataset.cookiePolicy, lang);
    if (link.getAttribute('href') !== href) link.setAttribute('href', href);
  }
}

function mountUi(lang, { force = false, openPreferences = false, hideBanner = false } = {}) {
  if (!force && hasConsentDecision()) return;

  const resolvedLang = getActiveLang(lang);
  const existingBanner = document.getElementById('cookie-banner');
  const existingModal = document.getElementById('cookie-preferences');
  const banner = existingBanner || createBanner(resolvedLang);
  const modal = existingModal || createModal(resolvedLang);

  // Translation readiness can initialize this UI more than once. Keep its
  // elements and pending choice; only changed copy needs a text update.
  updateUiCopy(banner, resolvedLang);
  updateUiCopy(modal, resolvedLang);

  if (hideBanner || openPreferences || !modal.classList.contains('is-hidden')) {
    banner.hidden = true;
  }

  if (!existingBanner) document.body.appendChild(banner);
  if (!existingModal) {
    const analyticsToggle = modal.querySelector('#cookie-analytics-toggle');
    if (analyticsToggle) analyticsToggle.checked = !!readConsent()?.analytics;
    const marketingToggle = modal.querySelector('#cookie-marketing-toggle');
    if (marketingToggle) marketingToggle.checked = !!readConsent()?.marketing;
    document.body.appendChild(modal);
  }

  if (openPreferences) {
    modal.classList.remove('is-hidden');
  }
}

function openModal() {
  const modal = document.getElementById('cookie-preferences');
  const banner = document.getElementById('cookie-banner');
  const consent = readConsent();
  const analyticsToggle = document.getElementById('cookie-analytics-toggle');
  const marketingToggle = document.getElementById('cookie-marketing-toggle');

  if (analyticsToggle) {
    analyticsToggle.checked = !!consent?.analytics;
  }
  if (marketingToggle) {
    marketingToggle.checked = !!consent?.marketing;
  }

  if (banner) {
    banner.hidden = true;
  }

  modal?.classList.remove('is-hidden');
}

function closeModal() {
  const modal = document.getElementById('cookie-preferences');
  const banner = document.getElementById('cookie-banner');

  if (hasConsentDecision()) {
    removeBannerUi();
    return;
  }

  modal?.classList.add('is-hidden');

  if (banner) {
    banner.hidden = false;
  }
}

function saveConsent(consent) {
  const previousConsent = readConsent();
  const finalConsent = writeConsent(consent);
  applyConsent(finalConsent);
  removeBannerUi();
  // Remove already loaded analytics tags after consent is withdrawn.
  if ((previousConsent?.analytics && !finalConsent.analytics) ||
      (previousConsent?.marketing && !finalConsent.marketing)) window.location.reload();
}

function openCookieSettings(lang = null) {
  const resolvedLang = getActiveLang(lang);

  if (!listenersBound) {
    bindGlobalListeners();
  }

  initialized = true;
  mountUi(resolvedLang, {
    force: true,
    openPreferences: true,
    hideBanner: true,
  });
}

function syncCookieBannerLanguage(lang = null) {
  if (!initialized) return;

  const hasUi =
    document.getElementById('cookie-banner') ||
    document.getElementById('cookie-preferences');

  if (!hasUi) return;

  mountUi(getActiveLang(lang), {
    force: true,
  });
}

function bindGlobalListeners() {
  if (listenersBound) return;
  listenersBound = true;

  document.addEventListener('click', (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;

    if (target.closest('[data-open-cookie-settings]')) {
      e.preventDefault();
      openCookieSettings();
      return;
    }

    if (target.closest('#cookie-banner [data-action="accept-all"]')) {
      saveConsent({ analytics: true, marketing: true });
      return;
    }

    if (target.closest('#cookie-banner [data-action="reject"]')) {
      saveConsent({ analytics: false, marketing: false });
      return;
    }

    if (target.closest('#cookie-banner [data-action="settings"]')) {
      openModal();
      return;
    }

    if (target.matches('#cookie-preferences [data-close="true"]')) {
      closeModal();
      return;
    }

    if (target.closest('#cookie-preferences [data-action="accept-all"]')) {
      saveConsent({ analytics: true, marketing: true });
      return;
    }

    if (target.closest('#cookie-preferences [data-action="reject"]')) {
      saveConsent({ analytics: false, marketing: false });
      return;
    }

    if (target.closest('#cookie-preferences [data-action="save"]')) {
      const analytics = document.getElementById('cookie-analytics-toggle')?.checked;
      const marketing = document.getElementById('cookie-marketing-toggle')?.checked;
      saveConsent({ analytics: !!analytics, marketing: !!marketing });
    }
  });
}

function initCookieBanner({ lang = null } = {}) {
  // Consent defaults must exist before any optional Google tag can load.
  // Calling this from the visible consent bootstrap also makes the ordering
  // explicit for standalone pages and resilient to future bundle splitting.
  initializeConsentMode();
  bindGlobalListeners();
  initialized = true;

  const existingConsent = readConsent();
  if (existingConsent) {
    applyConsent(existingConsent);
    if (!existingConsent.marketingRenewalRequired) return;
  }

  mountUi(lang);
}

export { initCookieBanner, syncCookieBannerLanguage, openCookieSettings, openModal };
