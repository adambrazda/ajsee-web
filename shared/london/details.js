// Running time, age, address and description of each show. Every build reads
// only a part, so the white-label site sees a small, steady number of requests.
import { pageData, SOURCE } from './catalogue.js';

export const DETAILS_PER_BUILD = 160;
// Shows read together also expire together. Known ones are therefore renewed in
// small nightly parts, and a slow seller can never use up the build time.
export const REFRESH_PER_BUILD = 40, DETAILS_TIME = 90000;
const FRESH = 7 * 86400000, KEEP = 60 * 86400000;
const day = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value : '';
const line = value => String(value ?? '').replace(/\s+/g, ' ').trim();

// Seller texts are light Markdown: only plain sentences are kept. Lists of
// single dates (audio described, captioned) are out of date too easily.
export function plainParagraphs(text) {
  return String(text || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/__|\*\*|[*#>`\\]/g, '')
    .split(/\n+/).map(line).filter(Boolean)
    // A sentence broken over two lines belongs together.
    .reduce((parts, part) => { const last = parts.at(-1); if (last?.length >= 45 && /[\p{L},]$/u.test(last) && !/^-\s/.test(last) && !/^-\s/.test(part)) parts[parts.length - 1] += ' ' + part; else parts.push(part); return parts; }, [])
    .filter(part => !/^-\s/.test(part) && (part.length >= 45 || /[.!?…]$/.test(part)) && !/:$/.test(part)).slice(0, 10);
}

export function normalizeDetail(product, observedAt) {
  const venue = product?.venue || {}, time = line(product?.runTimeAndIntermission).match(/^(?:(\d+)\s*h(?:r|rs|our|ours)?)?\.?\s*(?:(\d+)\s*m(?:in|ins|inutes)?)?\b/i);
  const minutes = time ? Number(time[1] || 0) * 60 + Number(time[2] || 0) : 0, age = line(product?.ageLabel).match(/(\d+)\s*\+/);
  const hero = product?.heroImage?.file, size = hero?.details?.image;
  let image = '';
  try { const url = new URL(hero?.url, SOURCE); if (url.hostname === 'images.ctfassets.net' && size?.width >= 1000) image = 'https://' + url.hostname + url.pathname; } catch { /* the poster is used instead */ }
  return { observedAt, about: plainParagraphs(product?.about), note: plainParagraphs(product?.importantInformation).slice(0, 3), minutes: minutes > 0 && minutes < 900 ? minutes : 0,
    age: age ? Number(age[1]) : 0, closes: day(product?.closingDate), image,
    address: [venue.streetAddress1, [venue.city, venue.postalCode].map(line).filter(Boolean).join(' ')].map(line).filter(Boolean).join(', '), station: line(venue.nearestPublicTransport) };
}

export async function readDetails(products, previous, { fetchFn = fetch, now = new Date(), limit = DETAILS_PER_BUILD, refresh = REFRESH_PER_BUILD, clock = Date.now, wait = ms => new Promise(done => setTimeout(done, ms)), log = console } = {}) {
  const items = {}, age = id => +now - Date.parse(items[id]?.observedAt || 0);
  for (const { id } of products) {
    const old = previous?.version === 1 && previous.items?.[id];
    if (old && Array.isArray(old.about) && +now - Date.parse(old.observedAt) < KEEP) items[id] = old;
  }
  // Missing ones first, in the order of the offer; then the oldest.
  const due = products.filter(({ id }) => age(id) > FRESH).sort((a, b) => Number(Boolean(items[a.id])) - Number(Boolean(items[b.id])) || age(b.id) - age(a.id) || a.order - b.order);
  const missing = due.filter(({ id }) => !items[id]), known = due.filter(({ id }) => items[id]).slice(0, refresh), started = clock();
  let failures = 0;
  for (const { id, url } of [...missing, ...known].slice(0, limit)) {
    if (failures >= 3 || clock() - started > DETAILS_TIME) break;
    try {
      await wait(250);
      const response = await fetchFn(url, { headers: { Accept: 'text/html', 'User-Agent': 'AJSEE-site-build/1.0 (+https://ajsee.cz)' }, signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw Error('HTTP ' + response.status);
      const product = pageData(await response.text()).product;
      if (Number(product?.id) !== id) throw Error('Unexpected product');
      items[id] = normalizeDetail(product, now.toISOString());
      failures = 0;
    } catch (error) { failures++; log.warn('[london] detail unavailable', id, error.message); }
  }
  return { version: 1, items };
}
