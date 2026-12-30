import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { compileAsync } from 'sass-embedded';
import postcss from 'postcss';
import { CONSENT_KEY } from '../src/utils/analytics-config.js';
import { renderSiteFooter } from '../scripts/render-site-footer.mjs';

const bundle = await build({
  stdin: {
    contents: `import './src/identity-init.js';
      import { initCookieBanner } from './src/utils/cookie-banner.js';
      import { initNav } from './src/nav-core.js';
      window.testInitCookieBanner = initCookieBanner;
      window.testInitNav = initNav;`,
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
  },
  bundle: true,
  format: 'iife',
  write: false,
  define: { 'import.meta.env': '{}' },
});
const script = bundle.outputFiles[0].text;
const titles = {
  cs: 'Používáme cookies', en: 'We use cookies', de: 'Wir verwenden Cookies',
  sk: 'Používame cookies', pl: 'Używamy plików cookies', hu: 'Sütiket használunk',
};

async function page(template, lang, consent = null) {
  const html = renderSiteFooter(fs.readFileSync(new URL('../' + template, import.meta.url), 'utf8'));
  const path = template === 'index.html' ? '/' : template === 'accommodation.html' ? '/accommodation/' : '/londynske-muzikaly/';
  const dom = new JSDOM(html, { url: `https://ajsee.cz${path}?lang=${lang}`, runScripts: 'outside-only' });
  if (consent !== null) dom.window.localStorage.setItem(CONSENT_KEY, JSON.stringify({ analytics: consent }));
  dom.window.eval(script);
  if (dom.window.document.readyState === 'loading') {
    await new Promise(resolve => dom.window.document.addEventListener('DOMContentLoaded', resolve, { once: true }));
  }
  return dom;
}

for (const template of ['index.html', 'londynske-muzikaly/index.html', 'accommodation.html']) {
  for (const [lang, title] of Object.entries(titles)) {
    test(`${template}: direct arrival in ${lang} can reject, reopen and choose analytics independently`, async () => {
      const dom = await page(template, lang);
      try {
        const win = dom.window;
        const doc = win.document;
        assert.equal(doc.querySelector('#cookie-banner-title').textContent, title);
        assert.equal(doc.querySelectorAll('script[src*="googletagmanager.com"]').length, 0);
        const consentDefaults = Array.from(win.dataLayer || []).filter((entry) =>
          entry?.[0] === 'consent' && entry?.[1] === 'default'
        );
        assert.equal(consentDefaults.length, 1);
        assert.deepEqual(
          { ...consentDefaults[0][2] },
          {
            analytics_storage: 'denied',
            ad_storage: 'denied',
            ad_user_data: 'denied',
            ad_personalization: 'denied',
          }
        );
        doc.querySelector('#cookie-banner [data-action="reject"]').click();
        assert.equal(JSON.parse(win.localStorage.getItem(CONSENT_KEY)).analytics, false);
        assert.equal(JSON.parse(win.localStorage.getItem(CONSENT_KEY)).marketing, false);
        assert.equal(doc.querySelector('#cookie-banner'), null);
        doc.querySelector('[data-open-cookie-settings]').click();
        assert.equal(doc.querySelector('#cookie-preferences').classList.contains('is-hidden'), false);
        assert.equal(doc.querySelector('#cookie-analytics-toggle').checked, false);
        assert.equal(doc.querySelector('#cookie-marketing-toggle').checked, false);
        doc.querySelector('#cookie-analytics-toggle').click();
        doc.querySelector('#cookie-preferences [data-action="save"]').click();
        assert.equal(JSON.parse(win.localStorage.getItem(CONSENT_KEY)).analytics, true);
        assert.equal(JSON.parse(win.localStorage.getItem(CONSENT_KEY)).marketing, false);
        assert.equal(doc.querySelector('#cookie-preferences'), null);
        assert.equal(doc.querySelectorAll('script[src*="googletagmanager.com"]').length, 1);
        assert.ok(doc.querySelector('script[src*="googletagmanager.com/gtag/js"]'));
        for (const script of doc.querySelectorAll('script[src*="googletagmanager.com"]')) script.onload?.();
        await new Promise(resolve => win.setTimeout(resolve, 0));
      } finally { dom.window.close(); }
    });
  }
}

test('returning visitor can reopen preferences without showing the banner or enabling analytics', async () => {
  const dom = await page('accommodation.html', 'en', false);
  try {
    const doc = dom.window.document;
    assert.equal(doc.querySelector('#cookie-banner'), null);
    doc.querySelector('[data-open-cookie-settings]').click();
    assert.equal(doc.querySelector('#cookie-modal-title').textContent, 'Cookie settings');
    assert.equal(doc.querySelector('#cookie-analytics-toggle').checked, false);
    assert.equal(doc.querySelector('#cookie-marketing-toggle').checked, false);
    assert.equal(doc.querySelectorAll('script[src*="googletagmanager.com"]').length, 0);
  } finally { dom.window.close(); }
});

test('regular page bootstrap and language changes keep a single working consent interface', async () => {
  const dom = await page('accommodation.html', 'cs');
  try {
    const win = dom.window;
    const doc = win.document;
    win.testInitCookieBanner({ lang: 'cs' });
    win.testInitCookieBanner({ lang: 'cs' });
    assert.equal(
      Array.from(win.dataLayer || []).filter((entry) =>
        entry?.[0] === 'consent' && entry?.[1] === 'default'
      ).length,
      1
    );
    assert.equal(doc.querySelectorAll('#cookie-banner').length, 1);
    assert.equal(doc.querySelectorAll('#cookie-preferences').length, 1);
    doc.querySelector('[data-open-cookie-settings]').click();
    doc.querySelector('#cookie-analytics-toggle').click();
    win.dispatchEvent(new win.CustomEvent('ajsee:lang-changed', { detail: { lang: 'en' } }));
    assert.equal(doc.querySelector('#cookie-modal-title').textContent, 'Cookie settings');
    assert.equal(doc.querySelector('#cookie-preferences').classList.contains('is-hidden'), false);
    assert.equal(doc.querySelector('#cookie-analytics-toggle').checked, true);
    assert.equal(doc.querySelectorAll('#cookie-banner').length, 1);
    assert.equal(doc.querySelectorAll('#cookie-preferences').length, 1);
  } finally { dom.window.close(); }
});

for (const [lang, title] of Object.entries(titles)) {
  test(`${lang}: late bootstrap preserves the banner and an open, unsaved preference`, async () => {
    const dom = await page('accommodation.html', lang);
    try {
      const win = dom.window;
      const doc = win.document;
      const banner = doc.querySelector('#cookie-banner');
      const description = doc.querySelector('#cookie-banner-desc');
      const modal = doc.querySelector('#cookie-preferences');
      const observer = new win.MutationObserver(() => {});
      observer.observe(doc.body, { childList: true, subtree: true, characterData: true });

      win.testInitCookieBanner({ lang });
      win.dispatchEvent(new win.CustomEvent('ajsee:lang-changed', { detail: { lang } }));
      assert.equal(doc.querySelector('#cookie-banner'), banner);
      assert.equal(doc.querySelector('#cookie-banner-desc'), description);
      assert.equal(observer.takeRecords().length, 0, 'unchanged copy must not rebuild or rewrite the UI');
      observer.disconnect();
      assert.equal(doc.querySelector('#cookie-banner-title').textContent, title);

      banner.querySelector('[data-action="settings"]').click();
      const toggle = doc.querySelector('#cookie-analytics-toggle');
      toggle.click();
      toggle.focus();

      win.testInitCookieBanner({ lang });
      const nextLang = lang === 'en' ? 'cs' : 'en';
      win.dispatchEvent(new win.CustomEvent('ajsee:lang-changed', { detail: { lang: nextLang } }));
      win.testInitCookieBanner({ lang: nextLang });

      assert.equal(doc.querySelector('#cookie-preferences'), modal);
      assert.equal(doc.querySelector('#cookie-analytics-toggle'), toggle);
      assert.equal(modal.classList.contains('is-hidden'), false);
      assert.equal(banner.hidden, true);
      assert.equal(toggle.checked, true);
      assert.equal(doc.activeElement, toggle);
      assert.equal(doc.querySelector('#cookie-banner-title').textContent, titles[nextLang]);
      assert.equal(new URL(banner.querySelector('a').href).searchParams.get('lang'), nextLang === 'cs' ? null : nextLang);
      assert.equal(doc.querySelectorAll('script[src*="googletagmanager.com"]').length, 0);

      modal.querySelector('[data-action="save"]').click();
      assert.equal(JSON.parse(win.localStorage.getItem(CONSENT_KEY)).analytics, true);
      assert.equal(doc.querySelector('#cookie-banner'), null);
      assert.equal(doc.querySelector('#cookie-preferences'), null);
    } finally { dom.window.close(); }
  });
}

test('late translated copy updates in place without losing an unsaved preference or focus', async () => {
  const dom = await page('accommodation.html', 'cs');
  try {
    const win = dom.window;
    const doc = win.document;
    const banner = doc.querySelector('#cookie-banner');
    const description = doc.querySelector('#cookie-banner-desc');
    banner.querySelector('[data-action="settings"]').click();
    const toggle = doc.querySelector('#cookie-analytics-toggle');
    toggle.click();
    toggle.focus();
    win.translations = { 'cookie-banner': { desc: 'Aktualizované vysvětlení z načteného překladu.' } };

    win.testInitCookieBanner({ lang: 'cs' });

    assert.equal(doc.querySelector('#cookie-banner'), banner);
    assert.equal(doc.querySelector('#cookie-banner-desc'), description);
    assert.equal(description.textContent, win.translations['cookie-banner'].desc);
    assert.equal(doc.querySelector('#cookie-preferences').classList.contains('is-hidden'), false);
    assert.equal(toggle.checked, true);
    assert.equal(doc.activeElement, toggle);
    assert.equal(doc.querySelectorAll('script[src*="googletagmanager.com"]').length, 0);
  } finally { dom.window.close(); }
});


test('parsed body can show consent before DOMContentLoaded or locale downloads', async () => {
  for (const [lang, title] of Object.entries(titles)) {
    const dom = new JSDOM('<!doctype html><html lang="' + lang + '"><body></body></html>', {
      url: 'https://ajsee.cz/' + (lang === 'cs' ? '' : lang + '/'),
      runScripts: 'outside-only',
    });
    try {
      const win = dom.window;
      const doc = win.document;
      assert.equal(doc.readyState, 'loading');
      assert.equal(win.translations, undefined);
      win.eval(script);
      assert.equal(doc.readyState, 'loading');
      assert.equal(doc.querySelector('#cookie-banner-title')?.textContent, title);
      const locale = JSON.parse(fs.readFileSync(new URL('../src/locales/' + lang + '.json', import.meta.url), 'utf8'));
      const banner = doc.querySelector('#cookie-banner');
      const modal = doc.querySelector('#cookie-preferences');
      for (const node of doc.querySelectorAll('[data-cookie-text]')) {
        assert.equal(node.textContent, locale['cookie-banner'][node.dataset.cookieText], lang);
      }
      assert.equal(doc.querySelectorAll('script[src*="googletagmanager.com"]').length, 0);
      win.translations = locale;
      const observer = new win.MutationObserver(() => {});
      observer.observe(doc.body, { childList: true, subtree: true, characterData: true });
      win.testInitCookieBanner({ lang });
      assert.equal(doc.querySelector('#cookie-banner'), banner);
      assert.equal(doc.querySelector('#cookie-preferences'), modal);
      assert.equal(observer.takeRecords().length, 0, 'dictionary must not visibly rewrite identical copy');
      observer.disconnect();
      banner.querySelector('[data-action="reject"]').click();
      win.testInitCookieBanner({ lang });
      assert.equal(doc.querySelector('#cookie-banner'), null);
      assert.equal(doc.querySelectorAll('script[src*="googletagmanager.com"]').length, 0);
      assert.equal(JSON.parse(win.localStorage.getItem(CONSENT_KEY)).analytics, false);
     } finally {
      // Let DOMContentLoaded and consent Promise.allSettled continuations finish
      // while the document is still alive. Closing JSDOM synchronously here
      // causes writeDebug() to access an already disposed window.document.
      await new Promise(resolve => dom.window.setTimeout(resolve, 0));
      dom.window.close();
    }
  }
});

test('returning visitors with a stored rejection do not mount a banner before DOMContentLoaded', async () => {
  const dom = new JSDOM('<!doctype html><html lang="cs"><body></body></html>', {
    url: 'https://ajsee.cz/', runScripts: 'outside-only',
  });
  try {
    const win = dom.window;
    win.localStorage.setItem(CONSENT_KEY, JSON.stringify({ analytics: false, marketing: false }));
    win.eval(script);
    assert.equal(win.document.readyState, 'loading');
    assert.equal(win.document.querySelector('#cookie-banner'), null);
    assert.equal(win.document.querySelectorAll('script[src*="googletagmanager.com"]').length, 0);
   } finally {
      // Let DOMContentLoaded and consent Promise.allSettled continuations finish
      // while the document is still alive. Closing JSDOM synchronously here
      // causes writeDebug() to access an already disposed window.document.
      await new Promise(resolve => dom.window.setTimeout(resolve, 0));
      dom.window.close();
    }
});

test('page entries initialize the consent UI before waiting on translation dictionaries', () => {
  for (const file of ['home-entry', 'events-entry', 'main', 'faq-entry', 'about-entry', 'partners-entry', 'blog-detail-entry', 'microguides-entry', 'blog-entry']) {
    const source = fs.readFileSync(new URL('../src/' + file + '.js', import.meta.url), 'utf8');
    const start = source.search(/async function (?:bootstrapMain|boot\w+Entry|initBlogPage)\(\)/);
    assert.ok(start >= 0, file);
    const boot = source.slice(start);
    const init = boot.search(/\b(?:syncCookieBanner|initCookieBanner)\(/);
    const translations = boot.search(/await (?:ensureTranslations|applyTranslations)\(/);
    const sync = boot.search(/\bsyncCookieBannerLanguage\(/);
    assert.ok(init >= 0 && translations > init && sync > translations, file);
  }
});


const earlyBundle = await build({
  stdin: {
    contents: "import './src/cookie-early.js'; window.testLateIdentity = () => import('./src/identity-init.js');",
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
  },
  bundle: true, format: 'iife', write: false,
  define: { 'import.meta.env': '{}' },
});

for (const page of ['home', 'events']) for (const [lang, title] of Object.entries(titles)) {
  test('independent ' + page + ' consent: ' + lang, async () => {
    const dom = new JSDOM('<!doctype html><html lang="' + lang + '"><body data-page="' + page + '"><a href="#" data-open-cookie-settings>Settings</a></body></html>', {
      url: 'https://ajsee.cz/' + (lang === 'cs' ? '' : lang + '/') + (page === 'events' ? 'events/' : ''),
      runScripts: 'outside-only',
    });
    try {
      const win = dom.window;
      const doc = win.document;
      win.eval(earlyBundle.outputFiles[0].text);
      const banner = doc.querySelector('#cookie-banner');
      assert.equal(banner.querySelector('h2').textContent, title);
      assert.equal(doc.querySelectorAll('script[src*="googletagmanager.com"]').length, 0);
      assert.equal(win.__AJSEE_CONSENT_DEBUG__?.source === 'identity-init.js', false);
      banner.querySelector('[data-action="settings"]').click();
      const toggle = doc.querySelector('#cookie-analytics-toggle');
      toggle.click();
      toggle.focus();
      await win.testLateIdentity();
      assert.equal(doc.querySelector('#cookie-banner'), banner);
      assert.equal(doc.querySelectorAll('#cookie-preferences').length, 1);
      assert.equal(toggle.checked, true);
      assert.equal(doc.activeElement, toggle);
      doc.querySelector('#cookie-preferences [data-action="save"]').click();
      assert.equal(JSON.parse(win.localStorage.getItem(CONSENT_KEY)).analytics, true);
      assert.equal(JSON.parse(win.localStorage.getItem(CONSENT_KEY)).marketing, false);
      assert.equal(doc.querySelectorAll('script[src*="googletagmanager.com"]').length, 1);
      for (const script of doc.querySelectorAll('script[src*="googletagmanager.com"]')) script.onload?.();
      await new Promise(resolve => win.setTimeout(resolve, 0));
      const events = Array.from(win.dataLayer).filter(entry => entry?.[0] === 'event' && entry?.[1] === 'page_view');
      assert.equal(events.length, 1);
      assert.equal(Array.from(win.dataLayer).filter(entry => entry?.[0] === 'consent' && entry?.[1] === 'default').length, 1);
      assert.equal(Array.from(win.dataLayer).filter(entry => entry?.[0] === 'consent' && entry?.[1] === 'update').length, 1);
      assert.equal(Array.from(win.dataLayer).filter(entry => entry?.[0] === 'config').length, 1);
      assert.equal(doc.querySelector('#cookie-banner'), null);
    } finally {
      await new Promise(resolve => dom.window.setTimeout(resolve, 0));
      dom.window.close();
    }
  });
}

// Actual consent UI and navigation in one window; compiled CSS is tested
// separately. JSDOM cannot verify physical layout or touch hit testing.
for (const template of ['index.html', 'londynske-muzikaly/index.html']) {
  test(`${template}: opening the mobile drawer before a cookie decision preserves the undecided state`, async () => {
    const dom = await page(template, 'cs');
    try {
      const win = dom.window, doc = win.document;
      win.requestAnimationFrame = callback => win.setTimeout(callback, 0);
      const button = doc.querySelector('.hamburger-btn');
      const banner = doc.querySelector('#cookie-banner');
      const close = doc.querySelector('.menu-close');
      assert.ok(button && banner && close);
      button.style.display = 'flex';
      const source = fs.readFileSync(new URL('../src/styles/partials/_cookie-consent.scss', import.meta.url), 'utf8');
      const rule = source.match(/body\.nav-open \.cookie-banner\s*\{[^}]+\}/)?.[0];
      assert.ok(rule);
      const style = doc.createElement('style'); style.textContent = rule; doc.head.appendChild(style);
      win.testInitNav({ lang: 'cs' });
      assert.notEqual(win.getComputedStyle(banner).display, 'none');
      for (const dismiss of [() => close.click(), () => doc.querySelector('.menu-overlay-bg').click(), () => doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))]) {
        button.click();
        // Let queued focus restoration and background observers run while open.
        await new Promise(resolve => win.setTimeout(resolve, 0));
        assert.ok(doc.body.classList.contains('nav-open'));
        assert.ok(banner.hasAttribute('inert'));
        assert.equal(win.getComputedStyle(banner).display, 'none');
        assert.equal(banner.hidden, false, 'do not change consent-owned visibility');
        assert.equal(win.localStorage.getItem(CONSENT_KEY), null);
        assert.equal(doc.querySelectorAll('script[src*="googletagmanager.com"]').length, 0);
        dismiss();
        assert.ok(!doc.body.classList.contains('nav-open'));
        assert.equal(doc.querySelector('#cookie-banner'), banner);
        assert.ok(!banner.hasAttribute('inert'));
        assert.notEqual(win.getComputedStyle(banner).display, 'none');
        assert.equal(win.localStorage.getItem(CONSENT_KEY), null);
      }
      banner.querySelector('[data-action="reject"]').click();
      assert.equal(JSON.parse(win.localStorage.getItem(CONSENT_KEY)).analytics, false);
      assert.equal(JSON.parse(win.localStorage.getItem(CONSENT_KEY)).marketing, false);
      // Rejection schedules consent promise continuations even with both tags
      // denied. Keep the document alive until they settle.
      await new Promise(resolve => win.setTimeout(resolve, 0));
      button.click();
      await new Promise(resolve => win.setTimeout(resolve, 0));
      close.click();
      assert.equal(doc.querySelector('#cookie-banner'), null, 'do not resurrect a dismissed banner');
      assert.equal(doc.querySelectorAll('script[src*="googletagmanager.com"]').length, 0);
    } finally {
      // Match the existing asynchronous consent tests: flush queued work
      // before JSDOM clears window.document. Do not suppress rejections.
      await new Promise(resolve => dom.window.setTimeout(resolve, 0));
      dom.window.close();
    }
  });
}

function mobileDrawerDeclarations(styles, selector) {
  const root = postcss.parse(styles);
  const declarations = {};
  root.walkRules(selector, rule => {
    if (rule.selector !== selector ||
        rule.parent.type !== 'atrule' || rule.parent.name !== 'media' ||
        rule.parent.params !== '(max-width: 1100px)') return;
    rule.walkDecls(declaration => {
      declarations[declaration.prop] = declaration.value;
    });
  });
  return declarations;
}

for (const stylesheet of ['partials/header.scss', 'pages/accommodation.scss']) {
  test(`${stylesheet}: closed mobile navigation stays within the viewport and cannot intercept consent controls`, async () => {
    const css = (await compileAsync(fileURLToPath(new URL('../src/styles/' + stylesheet, import.meta.url)))).css;
    const closed = mobileDrawerDeclarations(css, '.main-nav');
    const opened = mobileDrawerDeclarations(css, '.main-nav.open');
    assert.equal(closed.position, 'fixed');
    assert.equal(closed.right, '0');
    assert.equal(closed.transform, 'none');
    assert.equal(closed.opacity, '0');
    assert.equal(closed.visibility, 'hidden');
    assert.equal(closed['pointer-events'], 'none');
    assert.doesNotMatch(closed.transition, /transform/);
    assert.equal(opened.opacity, '1');
    assert.equal(opened.visibility, 'visible');
    assert.equal(opened['pointer-events'], 'auto');
    assert.equal(opened['transition-property'], 'opacity');
    assert.ok(!opened.transform || opened.transform === 'none');
  });
}

for (const [stylesheet, scope] of [['pages/london-musicals/_header.scss', '.page-london-musicals-todaytix '], ['partials/header.scss', '']]) {
  test(`${stylesheet}: the language menu stays next to the hamburger and the drawer ends with social links`, async () => {
    const css = (await compileAsync(fileURLToPath(new URL('../src/styles/' + stylesheet, import.meta.url)))).css;
    const root = postcss.parse(css);
    const values = (selector, property, media) => {
      const found = [];
      root.walkRules(rule => {
        if (!rule.selectors.includes(selector)) return;
        if (media ? rule.parent.params !== media : rule.parent.type !== 'root') return;
        rule.walkDecls(property, declaration => found.push(declaration.value));
      });
      return found.at(-1);
    };
    const mobile = '(max-width: 1100px)';
    const switcher = scope ? scope + '.desktop-switcher' : '.language-switcher.desktop-switcher';
    assert.equal(values(switcher, 'grid-column', mobile), '3');
    assert.notEqual(values(switcher, 'display', mobile), 'none');
    assert.equal(values(scope + '.hamburger-btn', 'grid-column', mobile), '4');
    assert.equal(values(scope ? scope + '.mobile-switcher' : '.language-switcher.mobile-switcher', 'display'), 'none');
    assert.equal(values(scope + '.nav-social', 'display'), 'none');
    const social = scope ? scope + '.main-nav .nav-social' : '.site-header .main-nav .nav-social';
    assert.equal(values(social, 'display', mobile), 'flex');
    assert.equal(values(social, 'margin-top', mobile), 'auto');
    for (const code of ['CZ', 'EN', 'DE', 'SK', 'PL', 'HU']) assert.ok(css.includes(`content: "${code}"`), code);
  });
}
