// The complete offer of our own TodayTix white-label site, read once per build.
// Only the data its pages already carry is used; every sale stays there.
export const SOURCE = 'https://ajsee.tixculture.com';
export const PRICE_MAX_AGE = 36 * 3600000;
export const DATA_MAX_AGE = 14 * 86400000;
const GROUPS = {
  musical: ['musicals'], play: ['plays'], opera: ['opera', 'ballet', 'dance'],
  show: ['concerts', 'cabaret', 'circus-and-magic', 'comedy-shows']
};
export const groupOf = slug => Object.keys(GROUPS).find(key => GROUPS[key].includes(slug)) || 'attraction';
const LISTS = { 'unmissable entertainment': 'featured', 'must-see musicals': 'musical', 'gripping plays': 'play', 'family shows': 'family' };
const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();

export function pageData(html) {
  const match = String(html).match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!match) throw Error('White-label page without data');
  const data = JSON.parse(match[1])?.props?.pageProps;
  if (!data) throw Error('Unexpected white-label data');
  return data;
}
const image = asset => {
  try {
    const url = new URL(asset?.file?.url, SOURCE);
    return url.protocol === 'https:' && url.hostname === 'images.ctfassets.net' ? url.origin + url.pathname : '';
  } catch { return ''; }
};
const amount = price => price?.currency === 'GBP' && Number.isFinite(price.value) && price.value > 0 ? price.value : null;

export function normalizeProduct(raw, order = 0) {
  const id = Number(raw?.id), media = raw?.images?.productMedia || {};
  const title = clean(raw?.displayName || raw?.name), poster = image(media.posterImage);
  // Where the data carry no slug, the white-label site derives it from the title.
  const slug = String(raw?.slug || title.toLowerCase().replace(/[^a-z0-9]/g, '-'));
  if (!Number.isSafeInteger(id) || id <= 0 || !title || !poster || raw.locationSeoName !== 'london' || !/^[a-z0-9-]+$/.test(slug)) return null;
  const price = amount(raw.lowPriceForRegularTickets), save = Number(raw.maxDiscountPercentage);
  return { id, title, venue: clean(raw.venue), group: groupOf(raw.category?.slug), order, poster, square: image(media.posterImageSquare) || poster,
    url: `${SOURCE}/london/shows/${id}-${slug}`, message: clean(raw.salesMessage),
    price, save: price && Number.isInteger(save) && save > 0 && save < 100 ? save : 0, offer: clean(raw.promotion?.label) };
}

// A white-label link is accepted only when it stays on our own site.
export function ownLink(value) {
  try {
    const url = new URL(value, SOURCE);
    return url.origin === SOURCE && url.pathname.startsWith('/london/') ? url.origin + url.pathname : '';
  } catch { return ''; }
}

export function normalizeHome(data, known) {
  const content = Array.isArray(data?.wlHomePageData?.content) ? data.wlHomePageData.content : [];
  const banner = content.filter(item => item?.contentModelType === 'productBanner').map(item => ({
    link: ownLink(item.linkOverride), wide: image(item.imageOrVideo?.media), square: image(item.mobileImage?.media)
  })).find(item => item.link && item.wide && item.square) || null;
  const lists = {};
  for (const item of [...(data?.dynamicProductLists || []), ...content]) {
    const key = LISTS[clean(item?.title).toLowerCase()];
    const ids = (item?.results?.shows || []).map(show => Number(show?.id)).filter(id => known.has(id));
    if (key && ids.length && !lists[key]) lists[key] = [...new Set(ids)];
  }
  return { banner, lists };
}

// About nine sequential requests a day; the site is asked politely and once.
export async function readCatalogue({ fetchFn = fetch, now = new Date(), wait = ms => new Promise(done => setTimeout(done, ms)) } = {}) {
  const read = async path => {
    await wait(400);
    const response = await fetchFn(SOURCE + path, { redirect: 'error', headers: { Accept: 'text/html', 'User-Agent': 'AJSEE-site-build/1.0 (+https://ajsee.cz)' }, signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw Error(`White-label site answered HTTP ${response.status} for ${path}`);
    return pageData(await response.text());
  };
  const category = async slug => {
    const rows = new Map();
    for (let page = 1; page <= 12; page++) {
      const shows = (await read(`/london/category/${slug}${page > 1 ? '?page=' + page : ''}`)).productList?.results?.shows || [];
      const before = rows.size;
      for (const show of shows) if (!rows.has(show.id)) rows.set(show.id, show);
      if (rows.size === before || shows.length < 40) break;
    }
    return rows;
  };
  const products = [...(await category('all-shows-lon')).values()].map(normalizeProduct).filter(Boolean);
  if (products.length < 50) throw Error('Suspiciously small white-label offer: ' + products.length);
  const known = new Set(products.map(product => product.id));
  const family = new Set((await category('family-theatre')).keys());
  const { banner, lists } = normalizeHome(await read('/'), known);
  return { version: 1, observedAt: now.toISOString(), banner, lists, products: products.map(product => ({ ...product, family: family.has(product.id) })) };
}

export function validCatalogue(value, now = new Date()) {
  const age = +now - Date.parse(value?.observedAt);
  return value?.version === 1 && age > -300000 && age < DATA_MAX_AGE && Array.isArray(value.products) && value.products.length >= 50 &&
    value.products.every(p => Number.isSafeInteger(p.id) && p.title && ownLink(p.url) === p.url && image({ file: { url: p.poster } }) === p.poster);
}
// Prices and discounts are shown only while they are fresh.
export const withFreshPrices = (catalogue, now = new Date()) => +now - Date.parse(catalogue.observedAt) < PRICE_MAX_AGE ? catalogue
  : { ...catalogue, banner: null, products: catalogue.products.map(product => ({ ...product, price: null, save: 0, offer: '' })) };
