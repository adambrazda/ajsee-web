// Shared static navigation, language-aware links and the mobile drawer.
import { buildLocalizedPath } from './utils/localized-path.js';

window.__ajsee = window.__ajsee || {};
const G = window.__ajsee;
G.flags = G.flags || {};

const qs = (selector, root = document) => root.querySelector(selector);
const qsa = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const supportedLanguages = ['cs', 'en', 'de', 'sk', 'pl', 'hu'];
const languagePrefix = /^\/(cs|en|de|sk|pl|hu)(?=\/|$)/i;
const localizedLinks = '.main-nav > ul a, .logo-link[href], .footer-navigation a[href]';
const sectionLinks = {
  'blog-detail': 'nav-reviews',
  'review-detail': 'nav-reviews',
  'event-detail': 'nav-events',
  'london-musicals': 'nav-london'
};

function normalizeLang(value) {
  const lang = String(value || '').trim().toLowerCase();
  return supportedLanguages.includes(lang) ? lang : null;
}

function detectLang(fallback = 'cs') {
  const queryLang = new URLSearchParams(location.search).get('lang');
  const pathLang = location.pathname.match(languagePrefix)?.[1];
  return normalizeLang(queryLang) || normalizeLang(pathLang) || normalizeLang(fallback) || 'cs';
}

function navPath(pathname) {
  return pathname
    .replace(languagePrefix, '')
    .replace(/\/index\.html$/i, '/')
    .replace(/\.html$/i, '')
    .replace(/\/+$/, '') || '/';
}

function updateHeaderOffset() {
  const header = qs('.site-header');
  const height = header ? Math.ceil(header.getBoundingClientRect().height) : 80;
  document.documentElement.style.setProperty('--header-offset', Math.max(56, height + 8) + 'px');
}

function activateNavLink() {
  const currentPath = navPath(location.pathname);
  const sectionLink = sectionLinks[document.body?.dataset.page];

  qsa('.main-nav > ul a').forEach(link => {
    const current = navPath(new URL(link.href).pathname) === currentPath
      || link.dataset.i18nKey === sectionLink;
    link.classList.toggle('active', current);
    if (current) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

function updateMenuLinksWithLang(lang) {
  qsa(localizedLinks).forEach(link => {
    const url = new URL(link.href);
    if (url.origin !== window.location.origin) return;

    url.searchParams.delete('lang');
    url.searchParams.delete('locale');
    url.searchParams.delete('hl');
    const path = buildLocalizedPath(url.pathname, lang) + url.search + url.hash;
    if (link.getAttribute('href') !== path) link.setAttribute('href', path);
  });
}

function initMobileMenu() {
  const hamburger = qs('.hamburger-btn');
  const nav = qs('.main-nav');
  const overlay = qs('.menu-overlay-bg');
  const closeButton = qs('.menu-close');

  if (!hamburger || !nav || !overlay) return;

  hamburger.setAttribute('aria-controls', nav.id);
  hamburger.setAttribute('aria-expanded', 'false');

  // Keep the drawer and its click-to-dismiss overlay interactive, but
  // exclude background controls from keyboard, pointer and assistive access.
  const isolated = new Set();
  const isolateBackground = () => {
    for (let node = nav; node.parentElement; node = node.parentElement) {
      for (const sibling of node.parentElement.children) {
        if (sibling === node || sibling === overlay || sibling.contains(overlay)
            || sibling.matches('script, style, link, template') || sibling.hasAttribute('inert')) continue;
        sibling.setAttribute('inert', '');
        isolated.add(sibling);
      }
      if (node.parentElement === document.body) break;
    }
  };
  const backgroundObserver = new MutationObserver(isolateBackground);
  let previousOverflow = '';
  let previousOverflowPriority = '';
  const isMobile = () => window.getComputedStyle(hamburger).display !== 'none';
  const syncClosedNav = () => {
    if (!nav.classList.contains('open')) nav.toggleAttribute('inert', isMobile());
  };

  const openMenu = () => {
    if (!isMobile() || nav.classList.contains('open')) return;
    previousOverflow = document.body.style.getPropertyValue('overflow');
    previousOverflowPriority = document.body.style.getPropertyPriority('overflow');
    nav.removeAttribute('inert');
    nav.classList.add('open');
    overlay.classList.add('active');
    document.body.classList.add('nav-open');
    document.body.style.overflow = 'hidden';
    hamburger.setAttribute('aria-expanded', 'true');
    (closeButton || qs('a[href]', nav))?.focus({ preventScroll: true });
    isolateBackground();
    // Only observe sibling insertion along the ancestor chain, not every
    // mutation in the page. A late-mounted banner is isolated as well.
    for (let node = nav; node.parentElement; node = node.parentElement) {
      backgroundObserver.observe(node.parentElement, { childList: true });
      if (node.parentElement === document.body) break;
    }
    updateHeaderOffset();
    requestAnimationFrame(() => {
      if (nav.classList.contains('open') && !nav.contains(document.activeElement)) {
        (closeButton || qs('a[href]', nav))?.focus({ preventScroll: true });
      }
    });
  };

  const closeMenu = () => {
    if (!nav.classList.contains('open')) return;

    // A media-query change can hide the close button and reset focus to body
    // before the resize handler runs. An open drawer still owns that focus.
    const activeElement = document.activeElement;
    const restoreFocus = nav.contains(activeElement)
      || activeElement === document.body
      || activeElement === document.documentElement;
    nav.classList.remove('open');
    overlay.classList.remove('active');
    document.body.classList.remove('nav-open');
    backgroundObserver.disconnect();
    for (const element of isolated) element.removeAttribute('inert');
    isolated.clear();
    document.body.style.setProperty('overflow', previousOverflow, previousOverflowPriority);
    hamburger.setAttribute('aria-expanded', 'false');
    if (isMobile()) {
      hamburger.focus({ preventScroll: true });
    } else if (restoreFocus) {
      // The drawer became desktop navigation; the close button is now hidden.
      (qs('a[aria-current="page"]', nav) || qs('a[href]', nav))?.focus({ preventScroll: true });
    }
    syncClosedNav();
    updateHeaderOffset();
  };

  syncClosedNav();
  window.__ajseeCloseMenu = closeMenu;
  hamburger.addEventListener('click', openMenu);
  overlay.addEventListener('click', closeMenu);
  closeButton?.addEventListener('click', closeMenu);
  qsa('a[href]', nav).forEach(link => link.addEventListener('click', closeMenu));

  nav.addEventListener('keydown', event => {
    if (event.key !== 'Tab' || !nav.classList.contains('open')) return;

    const focusable = qsa('button:not([disabled]), a[href], summary', nav)
      .filter(element => {
        const closedDetails = element.closest('details:not([open])');
        return element.tabIndex >= 0
          && (!closedDetails || element === closedDetails.querySelector('summary'))
          && element.getClientRects().length > 0
          && window.getComputedStyle(element).visibility !== 'hidden';
      });
    const first = focusable[0];
    const last = focusable.at(-1);
    if (document.activeElement === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented) closeMenu();
  });
  window.addEventListener('resize', () => {
    if (!isMobile()) closeMenu();
    syncClosedNav();
  });
}

// Some static pages only have the native details element. Close it like a menu.
function initLanguageMenuDismiss() {
  const openMenus = () => qsa('.site-header details.lang-dropdown[open]');
  document.addEventListener('click', event => {
    openMenus().forEach(menu => {
      if (!menu.contains(event.target)) menu.open = false;
    });
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    openMenus().forEach(menu => {
      const focusInside = menu.contains(document.activeElement);
      menu.open = false;
      if (focusInside) qs('summary', menu)?.focus({ preventScroll: true });
    });
  });
}

function bindLanguageChanges() {
  document.addEventListener('click', event => {
    const lang = normalizeLang(event.target?.closest?.('.lang-btn[data-lang]')?.dataset.lang);
    if (!lang) return;
    try {
      localStorage.setItem('ajsee.lang', lang);
    } catch {}
  });

  let lastLang = detectLang(document.documentElement.lang);
  const refresh = nextLang => {
    lastLang = nextLang;
    updateMenuLinksWithLang(nextLang);
    activateNavLink();
  };

  new MutationObserver(() => {
    const lang = detectLang(document.documentElement.lang);
    if (lang !== lastLang) refresh(lang);
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });

  window.addEventListener('ajsee:lang-changed', event => {
    refresh(normalizeLang(event.detail?.lang) || detectLang(document.documentElement.lang));
  });
}

export function initNav({ lang = null } = {}) {
  if (G.flags.navCoreBooted) return;
  G.flags.navCoreBooted = true;

  updateHeaderOffset();
  window.addEventListener('resize', updateHeaderOffset);
  updateMenuLinksWithLang(normalizeLang(lang) || detectLang(document.documentElement.lang));
  activateNavLink();
  initMobileMenu();
  initLanguageMenuDismiss();
  bindLanguageChanges();
}

export { updateMenuLinksWithLang, activateNavLink };
