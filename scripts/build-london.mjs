// The London page: our whole TodayTix white-label offer in the AJSEE design.
// Until "published" is set, it exists only in deploy previews.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import aliases from '../content/london/aliases.json' with { type: 'json' };
import config from '../content/london/config.json' with { type: 'json' };
import descriptions from '../content/london/descriptions.json' with { type: 'json' };
import hooks from '../content/london/hooks.json' with { type: 'json' };
import { readCatalogue, validCatalogue, withFreshPrices } from '../shared/london/catalogue.js';
import { readDetails } from '../shared/london/details.js';
import { readLive } from '../shared/london/live.js';
import { londonRoute, renderLondon, renderShow, showLanguages, showSlugs } from '../shared/london/page.js';
import { londonIndex } from '../shared/london/search.js';
import { SWITCH_TOKEN } from '../shared/title-pages.js';
import { TITLE_COPY, TITLE_LANGS } from '../shared/title-pages-copy.js';
import { addHeaderLanguages } from './build-localized-city-pages.mjs';
import { finalizeSeoHtml } from './finalize-seo.mjs';

const DATA = '/data/london-catalogue.json', DETAILS = '/data/london-details.json', LIVE = '/data/london-live.json';
// The pull request preview keeps what earlier builds have read until the live
// site publishes its own copy for the first time.
const PREVIEW = 'https://deploy-preview-389--ajsee-demo.netlify.app';
export async function previousData(file, { env = process.env, fetchFn = fetch } = {}) {
  for (const origin of env.CONTEXT === 'deploy-preview' ? [PREVIEW, 'https://ajsee.cz'] : ['https://ajsee.cz', PREVIEW]) {
    const data = await fetchFn(origin + file, { cache: 'no-store', signal: AbortSignal.timeout(10000) }).then(response => response.ok ? response.json() : null).catch(() => null);
    if (data?.version === 1) return data;
  }
  return null;
}
export async function loadCatalogue({ now = new Date(), read = readCatalogue, fetchFn = fetch, log = console } = {}) {
  try {
    const catalogue = await read({ now });
    if (!validCatalogue(catalogue, now)) throw Error('Invalid catalogue');
    return catalogue;
  } catch (error) {
    // One bad night must not take the page away: the last published offer stays.
    log.error('[london] white-label offer unavailable:', error.message);
    const response = await fetchFn('https://ajsee.cz' + DATA, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
    const previous = response.ok ? await response.json() : null;
    if (!validCatalogue(previous, now)) throw Error('No usable London offer');
    return previous;
  }
}

export async function buildLondon({ now = new Date(), env = process.env, load = loadCatalogue, details = readDetails, previous = previousData, readEvents = readLive } = {}) {
  if (!config.published && env.CONTEXT !== 'deploy-preview') { console.log('[london] not published yet'); return null; }
  const catalogue = await load({ now }), shown = withFreshPrices(catalogue, now);
  const texts = await details(catalogue.products, await previous(DETAILS, { env }), { now }), slugs = showSlugs(shown.products);
  const live = await readEvents({ env, now, previous: () => previous(LIVE, { env }) });
  for (const lang of TITLE_LANGS) {
    const dom = new JSDOM(await readFile(`dist/event-detail-assets/${lang}.txt`, 'utf8'));
    let shell;
    try {
      addHeaderLanguages(dom.window.document, { lang, label: TITLE_COPY[lang].language, path: code => SWITCH_TOKEN + code });
      shell = finalizeSeoHtml(dom.serialize());
    } finally { dom.window.close(); }
    const directory = 'dist' + londonRoute(config.route, lang);
    await mkdir(directory, { recursive: true });
    await writeFile(directory + 'index.html', renderLondon(shell, shown, { lang, config, hooks, aliases, live, now }));
    for (const product of shown.products) {
      await mkdir(directory + slugs.get(product.id), { recursive: true });
      await writeFile(directory + slugs.get(product.id) + '/index.html', renderShow(shell, shown, product, { lang, config, hooks, descriptions, slugs, detail: texts.items[product.id] }));
    }
  }
  await mkdir('dist/data', { recursive: true });
  for (const lang of TITLE_LANGS) await writeFile(`dist/data/london-search-${lang}.json`, JSON.stringify(londonIndex(shown.products, { lang, slugs, hooks, aliases, details: texts.items })));
  await writeFile('dist' + DATA, JSON.stringify(catalogue));
  await writeFile('dist' + DETAILS, JSON.stringify(texts));
  await writeFile('dist' + LIVE, JSON.stringify(live));
  console.log('[london]', JSON.stringify({ products: catalogue.products.length, described: Object.keys(texts.items).length, indexed: shown.products.reduce((n, p) => n + showLanguages(p, texts.items[p.id], hooks).length, 0), priced: shown.products.filter(p => p.price).length, onSale: shown.products.filter(p => p.save).length, lists: Object.keys(catalogue.lists), banner: Boolean(shown.banner), concerts: live.items.filter(item => item.kind === 'concert').length, sport: live.items.filter(item => item.kind === 'sport').length, observedAt: catalogue.observedAt }));
  return catalogue;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await buildLondon();
