// Static title pages for selected cities. Uses the feeds synchronised earlier in
// the same build; no provider requests, no storage writes.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import config from '../content/title-pages.json' with { type: 'json' };
import { normalizeHomeFeaturedLocalEvent } from '../shared/home-featured-source.js';
import { cityBookingDeadline, cityCategory } from './build-city-catalog-preview.mjs';
import { GONE_ROUTE, LIST_SLUG, renderGonePage, renderTitleList, renderTitlePage, selectTitlePages, titleRoute } from '../shared/title-pages.js';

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
  const shell = await readFile('dist/event-detail-assets/cs.txt', 'utf8');
  await write(GONE_ROUTE, renderGonePage(shell, cities));
  for (const city of cities) {
    if (!city.titles.length) throw Error('No title pages for ' + city.slug);
    for (const page of city.titles) await write(titleRoute(city, page.slug), renderTitlePage(shell, city, page, { now }));
    await write(titleRoute(city, LIST_SLUG), renderTitleList(shell, city));
    // The city page keeps its curated selection and only changes where its last button leads.
    const file = `dist/akce/${city.slug}/index.html`;
    const dom = new JSDOM(await readFile(file, 'utf8'));
    try {
      const doc = dom.window.document, link = doc.querySelectorAll('.city-all-events a[data-landing-catalogue]');
      if (link.length !== 1 || doc.querySelector('[data-title-list]')) throw Error('Unexpected city page: ' + city.slug);
      // One exit to the full offer; the list itself links on to the date search.
      link[0].setAttribute('href', titleRoute(city, LIST_SLUG));
      link[0].setAttribute('data-title-list', '');
      link[0].textContent = `Všechny akce v ${city.locative}`;
      await writeFile(file, dom.serialize());
    } finally { dom.window.close(); }
    console.log('[title pages]', JSON.stringify({ city: city.slug, titles: city.titles.length, dates: city.titles.reduce((n, page) => n + page.rows.length, 0) }));
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await buildTitlePages();
