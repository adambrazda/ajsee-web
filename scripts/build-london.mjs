// The London page: our whole TodayTix white-label offer in the AJSEE design.
// Until "published" is set, it exists only in deploy previews.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import config from '../content/london/config.json' with { type: 'json' };
import hooks from '../content/london/hooks.json' with { type: 'json' };
import { readCatalogue, validCatalogue, withFreshPrices } from '../shared/london/catalogue.js';
import { londonRoute, renderLondon } from '../shared/london/page.js';
import { SWITCH_TOKEN } from '../shared/title-pages.js';
import { TITLE_COPY, TITLE_LANGS } from '../shared/title-pages-copy.js';
import { addHeaderLanguages } from './build-localized-city-pages.mjs';
import { finalizeSeoHtml } from './finalize-seo.mjs';

const DATA = '/data/london-catalogue.json';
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

export async function buildLondon({ now = new Date(), env = process.env, load = loadCatalogue } = {}) {
  if (!config.published && env.CONTEXT !== 'deploy-preview') { console.log('[london] not published yet'); return null; }
  const catalogue = await load({ now }), shown = withFreshPrices(catalogue, now);
  for (const lang of TITLE_LANGS) {
    const dom = new JSDOM(await readFile(`dist/event-detail-assets/${lang}.txt`, 'utf8'));
    let shell;
    try {
      addHeaderLanguages(dom.window.document, { lang, label: TITLE_COPY[lang].language, path: code => SWITCH_TOKEN + code });
      shell = finalizeSeoHtml(dom.serialize());
    } finally { dom.window.close(); }
    const directory = 'dist' + londonRoute(config.route, lang);
    await mkdir(directory, { recursive: true });
    await writeFile(directory + 'index.html', renderLondon(shell, shown, { lang, config, hooks }));
  }
  await mkdir('dist/data', { recursive: true });
  await writeFile('dist' + DATA, JSON.stringify(catalogue));
  console.log('[london]', JSON.stringify({ products: catalogue.products.length, priced: shown.products.filter(p => p.price).length, onSale: shown.products.filter(p => p.save).length, lists: Object.keys(catalogue.lists), banner: Boolean(shown.banner), observedAt: catalogue.observedAt }));
  return catalogue;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await buildLondon();
