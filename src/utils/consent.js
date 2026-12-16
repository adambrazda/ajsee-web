import { CONSENT_KEY, GA4_MEASUREMENT_ID, GTM_ENABLED, GTM_ID, META_CONSENT_REQUIRED, MARKETING_CONSENT_VERSION, marketingConsentGranted } from './analytics-config.js';

const ANALYTICS_READY_EVENT = 'ajsee_analytics_ready';

const defaultConsent = {
  necessary: true,
  analytics: false,
  marketing: false,
  updatedAt: null,
};

// Both the independent early entry and the main page graph may initialize
// consent. Share in-memory state per document, never across page navigations.
function runtime() {
  return window.__AJSEE_CONSENT_RUNTIME_V1__ ||= {
    ga4ScriptLoaded: false,
    ga4ScriptLoadingPromise: null,
    ga4Configured: false,
    ga4PageViewSentFor: '',
    ga4ReadyNotified: false,
    gtmLoaded: false,
    gtmLoadingPromise: null,
    lastGtmConsent: null,
    lastGoogleConsent: null,
  };
}

function isProdHttps() {
  return (
    location.protocol === 'https:' &&
    !/localhost|127\.0\.0\.1|0\.0\.0\.0/i.test(location.hostname)
  );
}

function writeDebug(payload = {}) {
  const debugPayload = {
    ...(window.__AJSEE_ANALYTICS_DEBUG__ || {}),
    ...(window.__AJSEE_CONSENT_DEBUG__ || {}),
    ...payload,
    checkedAt: new Date().toISOString(),
    page: document.body?.dataset?.page || null,
    hostname: location.hostname,
    href: location.href,
    protocol: location.protocol,
    measurementId: GA4_MEASUREMENT_ID,
  };

  try {
    window.__AJSEE_ANALYTICS_DEBUG__ = debugPayload;
    window.__AJSEE_CONSENT_DEBUG__ = debugPayload;
  } catch {
    // noop
  }
}

function readConsent() {
  try {
    const raw = localStorage.getItem(CONSENT_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw);

    return {
      ...defaultConsent,
      ...parsed,
      necessary: true,
      marketing: marketingConsentGranted(parsed),
      marketingRenewalRequired: parsed?.marketing === true && !marketingConsentGranted(parsed),
    };
  } catch {
    return null;
  }
}

function writeConsent(consent) {
  const payload = {
    ...defaultConsent,
    ...consent,
    necessary: true,
    analytics: !!consent?.analytics,
    marketing: consent?.marketing === true,
    ...(META_CONSENT_REQUIRED ? { marketingVersion: MARKETING_CONSENT_VERSION } : {}),
    updatedAt: new Date().toISOString(),
  };

  try {
    localStorage.setItem(CONSENT_KEY, JSON.stringify(payload));
  } catch {
    // noop
  }

  return payload;
}

function hasConsentDecision() {
  const consent = readConsent();
  return !!consent && !consent.marketingRenewalRequired;
}

function hasAnalyticsConsent() {
  const consent = readConsent();
  return consent?.analytics === true;
}

function hasMarketingConsent() {
  const consent = readConsent();
  return consent?.marketing === true;
}

function ensureDataLayerAndGtag() {
  window.dataLayer = window.dataLayer || [];

  if (typeof window.gtag !== 'function') {
    window.gtag = function gtag() {
      window.dataLayer.push(arguments);
    };
  }

  return window.gtag;
}

function googleConsentSettings(consent = readConsent()) {
  const analyticsGranted = consent?.analytics === true;
  const marketingGranted = consent?.marketing === true;

  return {
    analytics_storage: analyticsGranted ? 'granted' : 'denied',
    ad_storage: marketingGranted ? 'granted' : 'denied',
    ad_user_data: marketingGranted ? 'granted' : 'denied',
    // The banner offers campaign measurement only.
    ad_personalization: 'denied',
  };
}

function setGoogleConsent(consent = readConsent(), command = 'update') {
  const gtag = ensureDataLayerAndGtag();
  const consentSettings = googleConsentSettings(consent);
  const signature = JSON.stringify(consentSettings);
  const state = runtime();
  if (state.lastGoogleConsent !== signature) {
    gtag('consent', command, consentSettings);
    state.lastGoogleConsent = signature;
  }

  writeDebug({
    googleConsentUpdated: true,
    analyticsStorage: consentSettings.analytics_storage,
    adStorage: consentSettings.ad_storage,
    adUserData: consentSettings.ad_user_data,
    adPersonalization: consentSettings.ad_personalization,
  });
}

function setCurrentMarketingConsent(consent) {
  // GTM can read this value when evaluating an event queued before it loaded.
  document.documentElement.setAttribute(
    'data-ajsee-marketing-consent', consent?.marketing === true ? 'granted' : 'denied'
  );
}

function ensureGoogleConsentDefaults() {
  const gtag = ensureDataLayerAndGtag();
  if (window.__AJSEE_GOOGLE_CONSENT_DEFAULTS__) return;
  window.__AJSEE_GOOGLE_CONSENT_DEFAULTS__ = true;
  setCurrentMarketingConsent(defaultConsent);
  const settings = googleConsentSettings(defaultConsent);
  gtag('consent', 'default', settings);
  // A denied default already expresses the effective state. Do not send
  // an identical update merely because a saved rejection was restored.
  runtime().lastGoogleConsent = JSON.stringify(settings);
}

function initializeConsentMode() {
  ensureGoogleConsentDefaults();
}

function getExistingScriptByContains(partialSrc) {
  return Array.from(document.scripts || []).find((script) =>
    String(script.src || '').includes(partialSrc)
  );
}

function loadScript(src, id, containsCheck) {
  return new Promise((resolve, reject) => {
    if (!src) {
      reject(new Error('Missing script src'));
      return;
    }

    const existingById = id ? document.getElementById(id) : null;
    if (existingById) {
      resolve(existingById);
      return;
    }

    const existingByContains = containsCheck ? getExistingScriptByContains(containsCheck) : null;
    if (existingByContains) {
      resolve(existingByContains);
      return;
    }

    const script = document.createElement('script');
    if (id) script.id = id;
    script.async = true;
    script.src = src;

    script.onload = () => resolve(script);
    script.onerror = () => {
      script.remove();
      reject(new Error(`Failed to load script: ${src}`));
    };

    document.head.appendChild(script);
  });
}

function sendGA4PageView() {
  const gtag = ensureDataLayerAndGtag();

  const pageKey = `${location.pathname}${location.search}`;
  if (runtime().ga4PageViewSentFor === pageKey) return;

  runtime().ga4PageViewSentFor = pageKey;

  gtag('event', 'page_view', {
    page_title: document.title,
    page_location: location.href,
    page_path: location.pathname + location.search,
    send_to: GA4_MEASUREMENT_ID,
  });

  writeDebug({
    pageViewSent: true,
    pageViewSentFor: pageKey,
  });
}

function sendGA4ReadyEvent() {
  const gtag = ensureDataLayerAndGtag();

  gtag('event', ANALYTICS_READY_EVENT, {
    analytics_init_source: 'consent_js_direct_ga4',
    page_title: document.title,
    page_location: location.href,
    page_path: location.pathname + location.search,
    send_to: GA4_MEASUREMENT_ID,
  });

  writeDebug({
    readyEventSent: true,
    readyEventName: ANALYTICS_READY_EVENT,
  });
}

function ensureGA4Configured() {
  const gtag = ensureDataLayerAndGtag();
  if (!runtime().ga4Configured) {
    gtag('js', new Date());

    // Page view posíláme ručně níže, aby bylo jasné, kdy a co odchází.
    gtag('config', GA4_MEASUREMENT_ID, {
      send_page_view: false,
      page_title: document.title,
      page_location: location.href,
      page_path: location.pathname + location.search,
    });

    runtime().ga4Configured = true;
  }
}

function configureGA4() {
  ensureGA4Configured();
  sendGA4PageView();

  if (runtime().ga4ReadyNotified) return;
  sendGA4ReadyEvent();
  runtime().ga4ReadyNotified = true;

  try {
    window.dispatchEvent(new CustomEvent('ajsee:analytics-ready', {
      detail: {
        measurementId: GA4_MEASUREMENT_ID,
        eventName: ANALYTICS_READY_EVENT,
      },
    }));
  } catch {
    // noop
  }
}

function loadGA4Direct() {
  if (!isProdHttps()) {
    writeDebug({
      analyticsRequested: true,
      analyticsSkipped: true,
      reason: 'not-production-https',
      source: 'direct-ga4',
    });

    return Promise.resolve(false);
  }

  if (!hasAnalyticsConsent()) return Promise.resolve(false);
  window[`ga-disable-${GA4_MEASUREMENT_ID}`] = false;
  setGoogleConsent(readConsent());
  // Queue config before any click can arrive while the remote script loads.
  ensureGA4Configured();

  if (runtime().ga4ScriptLoaded) {
    configureGA4();

    writeDebug({
      analyticsRequested: true,
      analyticsLoaded: true,
      analyticsAlreadyLoaded: true,
      source: 'direct-ga4',
    });

    return Promise.resolve(true);
  }

  if (runtime().ga4ScriptLoadingPromise) return runtime().ga4ScriptLoadingPromise;

  const src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA4_MEASUREMENT_ID)}`;

  writeDebug({
    analyticsRequested: true,
    analyticsLoading: true,
    source: 'direct-ga4',
    scriptSrc: src,
  });

  runtime().ga4ScriptLoadingPromise = loadScript(
    src,
    `ajsee-ga4-${GA4_MEASUREMENT_ID}`,
    `googletagmanager.com/gtag/js?id=${GA4_MEASUREMENT_ID}`
  )
    .then(() => {
      runtime().ga4ScriptLoaded = true;
      if (!hasAnalyticsConsent()) return false;
      configureGA4();

      writeDebug({
        analyticsRequested: true,
        analyticsLoaded: true,
        analyticsLoading: false,
        source: 'direct-ga4',
      });

      return true;
    })
    .catch((error) => {
      runtime().ga4ScriptLoaded = false;
      runtime().ga4ScriptLoadingPromise = null;

      writeDebug({
        analyticsRequested: true,
        analyticsLoaded: false,
        analyticsLoading: false,
        source: 'direct-ga4',
        error: String(error?.message || error),
      });

      return false;
    });

  return runtime().ga4ScriptLoadingPromise;
}

function queueGtmConsentUpdate() {
  const { analytics_storage, ad_storage } = googleConsentSettings();
  if (runtime().lastGtmConsent?.analytics_consent === analytics_storage &&
      runtime().lastGtmConsent?.marketing_consent === ad_storage) return;

  runtime().lastGtmConsent = {
    event: 'ajsee_consent_updated',
    analytics_consent: analytics_storage,
    marketing_consent: ad_storage,
  };
  window.dataLayer.push(runtime().lastGtmConsent);
}

function loadGTM() {
  if (!GTM_ENABLED) return Promise.resolve(false);

  if (!hasMarketingConsent()) {
    if (runtime().lastGtmConsent) queueGtmConsentUpdate();
    return Promise.resolve(false);
  }

  if (!isProdHttps()) {
    writeDebug({
      gtmRequested: true,
      gtmSkipped: true,
      reason: 'not-production-https',
      source: 'gtm',
    });

    return Promise.resolve(false);
  }

  if (runtime().gtmLoaded || runtime().gtmLoadingPromise) {
    queueGtmConsentUpdate();
    return runtime().gtmLoadingPromise || Promise.resolve(true);
  }

  const existingScript = getExistingScriptByContains(`googletagmanager.com/gtm.js?id=${GTM_ID}`);

  if (existingScript) {
    runtime().gtmLoaded = true;
    queueGtmConsentUpdate();

    writeDebug({
      gtmRequested: true,
      gtmLoaded: true,
      source: 'gtm-existing-script',
      gtmId: GTM_ID,
    });

    return Promise.resolve(true);
  }

  if (!runtime().lastGtmConsent) {
    window.dataLayer.push({ event: 'gtm.js', 'gtm.start': Date.now() });
  }
  // Queue the trigger before the next interaction, even while GTM downloads.
  queueGtmConsentUpdate();

  const src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(GTM_ID)}`;

  writeDebug({
    gtmRequested: true,
    gtmLoading: true,
    source: 'gtm',
    gtmId: GTM_ID,
  });

  runtime().gtmLoadingPromise = loadScript(src, `ajsee-gtm-${GTM_ID}`, `googletagmanager.com/gtm.js?id=${GTM_ID}`)
    .then(() => {
      runtime().gtmLoaded = true;

      writeDebug({
        gtmRequested: true,
        gtmLoaded: true,
        gtmLoading: false,
        source: 'gtm',
        gtmId: GTM_ID,
      });

      return hasMarketingConsent();
    })
    .catch((error) => {
      runtime().gtmLoaded = false;

      writeDebug({
        gtmRequested: true,
        gtmLoaded: false,
        gtmLoading: false,
        source: 'gtm',
        gtmId: GTM_ID,
        error: String(error?.message || error),
      });

      return false;
    })
    .finally(() => {
      runtime().gtmLoadingPromise = null;
    });

  return runtime().gtmLoadingPromise;
}

// Delete only cookies in the denied category, using visible names and known
// root/current path variants. Cannot access third-party or HttpOnly cookies.
function clearVisibleCookies(pattern) {
  try {
    const names = new Set(document.cookie.split(';').map(part => part.trim().split('=')[0])
      .filter(name => pattern.test(name)));
    if (!names.size) return;
    const host = location.hostname;
    const domains = ['', '; Domain=' + host];
    if (host === 'ajsee.cz' || host.endsWith('.ajsee.cz')) domains.push('; Domain=.ajsee.cz');
    const paths = new Set(['/']);
    const segments = location.pathname.split('/').filter(Boolean);
    let prefix = '';
    for (const segment of segments) {
      prefix += '/' + segment;
      paths.add(prefix);
      paths.add(prefix + '/');
    }
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    for (const name of names) {
      for (const path of paths) {
        for (const domain of domains) {
          document.cookie = name + '=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=' + path + domain + secure;
        }
      }
    }
  } catch { /* cookies may be unavailable */ }
}

function applyConsent(consent) {
  ensureGoogleConsentDefaults();
  if (consent) consent = {...consent,marketing:marketingConsentGranted(consent)};

  if (!consent) {
    writeDebug({
      analyticsConsent: false,
      reason: 'missing-consent',
    });

    return Promise.resolve(false);
  }

  writeDebug({
    consent,
    analyticsConsent: !!consent.analytics,
    marketingConsent: !!consent.marketing,
  });

  setCurrentMarketingConsent(consent);

  if (!consent.analytics) {
    window[`ga-disable-${GA4_MEASUREMENT_ID}`] = true;
    if (window.__ajsee) delete window.__ajsee.lastPartnerClick;
    try {
      sessionStorage.removeItem('ajsee:lastPartnerClick');
      sessionStorage.removeItem('ajsee:lastLondonMusicalsEvent');
    } catch { /* storage may be unavailable */ }
  }

  setGoogleConsent(consent);
  // Synchronous cleanup before the cookie UI reloads the document on withdrawal.
  // Also removes residual cookies on a returning visitor's saved rejection.
  if (!consent.analytics) clearVisibleCookies(/^_ga(?:_[A-Za-z0-9]+)?$/);
  if (consent.marketing !== true) {
    // Revoke only an already installed pixel, without adding any script or beacon.
    try { if (typeof window.fbq === 'function') window.fbq('consent', 'revoke'); } catch { /* tag gate and reload remain in force */ }
    clearVisibleCookies(/^(?:_gcl_[A-Za-z0-9_]+|_fbp|_fbc)$/);
  }

  const analyticsLoad = consent.analytics ? loadGA4Direct() : Promise.resolve(false);
  const gtmLoad = loadGTM();
  return Promise.allSettled([analyticsLoad, gtmLoad]).then(([analyticsResult, gtmResult]) => {
    const analyticsAllowed = hasAnalyticsConsent();
    const marketingAllowed = hasMarketingConsent();
    const analyticsLoaded = analyticsAllowed && analyticsResult.status === 'fulfilled' && analyticsResult.value === true;
    const gtmAvailable = GTM_ENABLED && marketingAllowed && gtmResult.status === 'fulfilled' && gtmResult.value === true;
    writeDebug({
      analyticsConsent: analyticsAllowed,
      marketingConsent: marketingAllowed,
      analyticsRequested: analyticsAllowed,
      analyticsLoaded,
      gtmRequested: GTM_ENABLED && marketingAllowed,
      gtmLoaded: gtmAvailable,
      source: 'apply-consent-ga4-plus-gtm',
      gtmId: GTM_ID,
      measurementId: GA4_MEASUREMENT_ID,
    });

    return analyticsLoaded || gtmAvailable;
  });
}



// Ruční diagnostika z konzole, kdyby bylo potřeba.
try {
  ensureGoogleConsentDefaults();
  window.ajseeLoadGA4Direct = loadGA4Direct;
  window.ajseeReadConsent = readConsent;
} catch {
  // noop
}

export {
  CONSENT_KEY,
  defaultConsent,
  readConsent,
  writeConsent,
  hasConsentDecision,
  hasAnalyticsConsent,
  hasMarketingConsent,
  initializeConsentMode,
  applyConsent,
  loadGTM,
  loadGA4Direct,
};
