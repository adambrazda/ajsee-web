// Static title pages for selected cities. Uses the feeds synchronised earlier in
// the same build; no provider requests, no storage writes.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import config from '../content/title-pages.json' with { type: 'json' };
import { normalizeHomeFeaturedLocalEvent } from '../shared/home-featured-source.js';
import { cityBookingDeadline, cityCategory } from './build-city-catalog-preview.mjs';
import { addHeaderLanguages } from './build-localized-city-pages.mjs';
import { TITLE_COPY, TITLE_LANGS } from '../shared/title-pages-copy.js';
import { goneRoute, LIST_SLUG, renderGonePage, renderTitleList, renderTitlePage, selectTitlePages, SWITCH_TOKEN, titleRoute } from '../shared/title-pages.js';

async function write(route, html) {
  await mkdir('dist' + route, { recursive: true });
  await writeFile('dist' + route + 'index.html', html);
}

export async function buildTitlePages({ now = new Date() } = {}) {
  const events = [];
  for (const provider of ['smsticket', 'colosseumticket']) {
    const feed = JSON.parse(await readFile(`public/data/${provider}-events.json`, 'utf8'));
    events.push(...feed.events.map(normalizeHomeFeaturedLocalEvent));
  }
  const cities = selectTitlePages(events, config, { now, categoryOf: cityCategory, deadlineOf: cityBookingDeadline });
  const shells = new Map();
  for (const lang of TITLE_LANGS) {
    const dom = new JSDOM(await readFile(`dist/event-detail-assets/${lang}.txt`, 'utf8'));
    try {
      addHeaderLanguages(dom.window.document, { lang, label: TITLE_COPY[lang].language, path: code => SWITCH_TOKEN + code });
      shells.set(lang, dom.serialize());
    } finally { dom.window.close(); }
    await write(goneRoute(lang), renderGonePage(shells.get(lang), cities, { lang }));
  }
  for (const city of cities) {
    if (!city.titles.length) throw Error('No title pages for ' + city.slug);
    for (const lang of TITLE_LANGS) {
      const shell = shells.get(lang), t = TITLE_COPY[lang];
      for (const page of city.titles) await write(titleRoute(city, page.slug, lang), renderTitlePage(shell, city, page, { now, lang }));
      await write(titleRoute(city, LIST_SLUG, lang), renderTitleList(shell, city, { lang }));
      // The city page keeps its curated selection and only changes where its last button leads.
      const file = `dist${lang === 'cs' ? '' : '/' + lang}/akce/${city.slug}/index.html`;
      const dom = new JSDOM(await readFile(file, 'utf8'));
      try {
        const doc = dom.window.document, link = doc.querySelectorAll('.city-all-events a[data-landing-catalogue]');
        if (link.length !== 1 || doc.querySelector('[data-title-list]')) throw Error('Unexpected city page: ' + file);
        // One exit to the full offer; the list itself links on to the date search.
        link[0].setAttribute('href', titleRoute(city, LIST_SLUG, lang));
        link[0].setAttribute('data-title-list', '');
        link[0].textContent = t.allIn(t.place[city.slug]);
        await writeFile(file, dom.serialize());
      } finally { dom.window.close(); }
    }
    console.log('[title pages]', JSON.stringify({ city: city.slug, titles: city.titles.length, dates: city.titles.reduce((n, page) => n + page.rows.length, 0) }));
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await buildTitlePages();
