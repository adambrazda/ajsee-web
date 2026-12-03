import { validatePages } from './indexnow.js';

export const HISTORY_STORE = 'sitemap-history-v1';
export const HISTORY_KEY = 'published';
export const HISTORY_MANIFEST = 'generated/sitemap-history/manifest.json';

export function pragueDay(value) {
  const date = new Date(value);
  if (!Number.isFinite(+date)) throw Error('Invalid publication timestamp');
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Prague', dateStyle: 'short' }).format(date);
}

function validateEntries(pages, day) {
  if (!pages || typeof pages !== 'object' || Array.isArray(pages)) throw Error('Invalid history pages');
  validatePages(Object.fromEntries(Object.entries(pages).map(([url, entry]) => {
    if (!entry || typeof entry !== 'object') throw Error('Invalid history entry');
    const date = entry.date;
    if (date !== null && (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        date > day || pragueDay(date + 'T12:00:00Z') !== date)) throw Error('Invalid history date: ' + url);
    return [url, entry.hash];
  })));
  return pages;
}

// Initial import never claims that an undated page was modified today.
// Later observations are dates of published build changes, not feed timestamps.
export function nextHistory(previous, manifest, { id, publishedAt }) {
  if (typeof id !== 'string' || !id || typeof publishedAt !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T/.test(publishedAt)) throw Error('Missing published deploy identity');
  const day = pragueDay(publishedAt);
  if (manifest.version !== 1) throw Error('Unsupported sitemap history manifest');
  const current = validateEntries(manifest.pages, day);
  if (previous) {
    if (previous.version !== 1 || typeof previous.deployId !== 'string' ||
        typeof previous.publishedAt !== 'string') throw Error('Invalid stored history');
    validateEntries(previous.pages, pragueDay(previous.publishedAt));
    if (previous.deployId === id || Date.parse(previous.publishedAt) >= Date.parse(publishedAt)) return null;
  }
  const pages = {};
  const counts = { initial: 0, unchanged: 0, changed: 0, added: 0, removed: 0 };
  for (const [url, entry] of Object.entries(current)) {
    const old = previous?.pages[url];
    if (!previous) { pages[url] = entry; counts.initial++; }
    else if (old?.hash === entry.hash) { pages[url] = old; counts.unchanged++; }
    else {
      pages[url] = { hash: entry.hash, date: day };
      counts[old ? 'changed' : 'added']++;
    }
  }
  if (previous) counts.removed = Object.keys(previous.pages).filter(url => !Object.hasOwn(current, url)).length;
  return { state: { version: 1, deployId: id, publishedAt, pages }, counts };
}
