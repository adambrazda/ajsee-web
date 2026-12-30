// src/microguides-entry.js
// ---------------------------------------------------------
// AJSEE – lightweight entrypoint for microguides
// ---------------------------------------------------------
// Nahrazuje globální main.js na /microguides/.
// Cíl: ponechat základní runtime služby bez tahání events/blog/filter logiky.

import './identity-init.js';

import {
  applyTranslations,
  detectLang,
  t,
  patchInternalLinksWithLang
} from './i18n.js';

import {
  initCookieBanner,
  syncCookieBannerLanguage
} from './utils/cookie-banner.js';

import { initNav } from './nav-core.js';
import { initLangDropdown } from './utils/lang-dropdown.js';
import { ensureRuntimeStyles, updateHeaderOffset } from './runtime-style.js';

const SUPPORTED_LANGS = ['cs', 'en', 'de', 'sk', 'pl', 'hu'];

function normalizeLang(value, fallback = 'cs') {
  const lang = String(value || '').trim().toLowerCase().split(/[-_]/)[0];
  return SUPPORTED_LANGS.includes(lang) ? lang : fallback;
}

function getPathLang(pathname = window.location.pathname) {
  const match = String(pathname || '').match(/^\/(cs|en|de|sk|pl|hu)(?=\/|$)/i);
  return match ? normalizeLang(match[1]) : null;
}

function getCurrentLang() {
  const pathMatch = window.location.pathname.match(/^\/(cs|en|de|sk|pl|hu)(?=\/|$)/i);
  const fromPath = normalizeLang(pathMatch && pathMatch[1], '');

  const fromQuery = normalizeLang(
    new URLSearchParams(window.location.search).get('lang'),
    ''
  );

  const fromRuntimeState = normalizeLang(
    window.AJSEE_LANG ||
    detectLang() ||
    document.documentElement.getAttribute('lang'),
    ''
  );

  return fromPath || fromQuery || fromRuntimeState || 'cs';
}

function exposeI18nHelpers() {
  // Některé microguide komponenty používají window.i18n(key, fallback),
  // jiné očekávají window.i18n.t(...) nebo window.i18n.get(...).
  // main.js tu už nepoběží, proto držíme lehkou kompatibilní vrstvu.
  const i18nCompat = function i18nCompat(key, fallback) {
    return t(key, fallback);
  };

  i18nCompat.t = i18nCompat;
  i18nCompat.get = i18nCompat;

  window.i18n = window.i18n || i18nCompat;
  window.applyTranslations = window.applyTranslations || applyTranslations;
}

function syncLang(lang) {
  const currentLang = normalizeLang(lang);

  document.documentElement.setAttribute('lang', currentLang);
  window.AJSEE_LANG = currentLang;

  try {
    document.cookie = `aj_lang=${encodeURIComponent(currentLang)};path=/;max-age=${60 * 60 * 24 * 365};SameSite=Lax`;
    localStorage.setItem('ajsee.lang', currentLang);
  } catch {
    // noop
  }
}

async function bootMicroguidesEntry() {
  const currentLang = getCurrentLang();

  exposeI18nHelpers();
  syncLang(currentLang);

  ensureRuntimeStyles();
  updateHeaderOffset();

  try {
    initNav({ lang: currentLang });
  } catch {
    // The header links also work without the mobile menu script.
  }

  try {
    initCookieBanner({ lang: currentLang, source: 'microguides-entry' });
  } catch {
    // noop
  }

  try {
    await applyTranslations(currentLang);
  } catch {
    // Microguide obsah se renderuje z vlastního JSONu, takže i18n nesmí blokovat stránku.
  }

  try {
    patchInternalLinksWithLang(currentLang);
  } catch {
    // noop
  }

  try {
    syncCookieBannerLanguage(currentLang);
  } catch {
    // noop
  }

  try {
    initLangDropdown();
  } catch {
    // noop
  }

  window.addEventListener('resize', updateHeaderOffset, { passive: true });

  window.addEventListener('ajsee:lang-changed', (event) => {
    const nextLang = normalizeLang(event?.detail?.lang || getCurrentLang());

    syncLang(nextLang);

    try {
      syncCookieBannerLanguage(nextLang);
      patchInternalLinksWithLang(nextLang);
    } catch {
      // noop
    }
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootMicroguidesEntry, { once: true });
} else {
  bootMicroguidesEntry();
}