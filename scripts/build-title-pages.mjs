// Static title pages for selected cities. Uses the feeds synchronised earlier in
// the same build; no provider requests, no storage writes.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import autoTranslation from '../content/title-auto-translation.json' with { type: 'json' };
import settings from '../content/title-pages.json' with { type: 'json' };
import stages from '../content/title-translations/ostrava-ndm.json' with { type: 'json' };
import en from '../content/title-translations/ostrava-ndm.en.json' with { type: 'json' };
import de from '../content/title-translations/ostrava-ndm.de.json' with { type: 'json' };
import sk from '../content/title-translations/ostrava-ndm.sk.json' with { type: 'json' };
import pl from '../content/title-translations/ostrava-ndm.pl.json' with { type: 'json' };
import hu from '../content/title-translations/ostrava-ndm.hu.json' with { type: 'json' };
import { normalizeHomeFeaturedLocalEvent } from '../shared/home-featured-source.js';
import { cityBookingDeadline, cityCategory } from './build-city-catalog-preview.mjs';
import { finalizeSeoHtml } from './finalize-seo.mjs';
import { CITY_TICKETMASTER_CACHE } from './build-city-publication.mjs';
import { addHeaderLanguages } from './build-localized-city-pages.mjs';
import { TITLE_COPY, TITLE_LANGS } from '../shared/title-pages-copy.js';
import { attachTranslations, TITLE_TRANSLATION_HANDOFF, TITLE_TRANSLATION_JOBS, translationJobs } from '../shared/translations/title-translations.js';
import { TITLE_ROUTES_SOURCE } from '../shared/title-routes.js';
import { goneRoute, indexableLanguages, LIST_SLUG, renderGonePage, repertoire, renderTitleList, renderTitlePage, selectTitlePages, sourceLanguage, SWITCH_TOKEN, titleRoute } from '../shared/title-pages.js';

export const config = { ...settings, repertoires: [repertoire(stages, { en, de, sk, pl, hu })] };

async function write(route, html) {
  await mkdir('dist' + route, { recursive: true });
  await writeFile('dist' + route + 'index.html', html);
}

export function withAliases(redirects, cities) {
  for (const city of cities) {
    const rule = redirects.split('\n').find(line => line.startsWith(`/akce/${city.slug}/* `));
    if (!rule) throw Error('Missing 404 rule for ' + city.slug);
    const lines = city.aliases.map(([from, to]) => `${titleRoute(city, from)} ${titleRoute(city, to)} 302`);
    redirects = redirects.replace(rule, () => [...lines, rule].join('\n'));
  }
  return redirects;
}

export async function buildTitlePages({ now = new Date() } = {}) {
  const events = [];
  for (const provider of ['smsticket', 'colosseumticket']) {
    const feed = JSON.parse(await readFile(`public/data/${provider}-events.json`, 'utf8'));
    events.push(...feed.events.map(normalizeHomeFeaturedLocalEvent));
  }
  // City offers already fetched by this very build; an older cache is ignored.
  const cached = await readFile(CITY_TICKETMASTER_CACHE, 'utf8').then(JSON.parse).catch(() => null);
  if (cached && Math.abs(+now - Date.parse(cached.observedAt)) < 2 * 3600000) events.push(...cached.events);
  else console.warn('[title pages] Ticketmaster city offer unavailable; lists contain local sellers only');
  const cities = selectTitlePages(events, config, { now, categoryOf: cityCategory, deadlineOf: cityBookingDeadline });
  if (autoTranslation.enabled) {
    const jobs = translationJobs(cities, { languages: autoTranslation.languages, sourceOf: sourceLanguage, now });
    await mkdir('generated/title-translations', { recursive: true });
    await writeFile(TITLE_TRANSLATION_JOBS, JSON.stringify({ version: 1, jobs }));
    const attached = attachTranslations(cities, await readFile(TITLE_TRANSLATION_HANDOFF, 'utf8').then(JSON.parse).catch(() => null));
    console.log('[title translations]', JSON.stringify({ texts: jobs.length, characters: jobs.reduce((sum, job) => sum + job.texts.join('').length, 0), attached }));
  }
  const shells = new Map();
  for (const lang of TITLE_LANGS) {
    const dom = new JSDOM(await readFile(`dist/event-detail-assets/${lang}.txt`, 'utf8'));
    try {
      addHeaderLanguages(dom.window.document, { lang, label: TITLE_COPY[lang].language, path: code => SWITCH_TOKEN + code });
      // Brand and accessibility markup once per language instead of once per page.
      shells.set(lang, finalizeSeoHtml(dom.serialize()));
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
    console.log('[title pages]', JSON.stringify({ city: city.slug, listed: city.listed.length, titles: city.titles.length, dates: city.titles.reduce((n, page) => n + page.rows.length, 0) }));
  }
  // Read by the last build step, which links the city cards to these pages.
  await mkdir('generated', { recursive: true });
  await writeFile(TITLE_ROUTES_SOURCE, JSON.stringify(Object.fromEntries(cities.flatMap(city => city.titles.flatMap(page => page.rows.map(row => [row.id, [city.slug, page.slug, indexableLanguages(page, city)]]))))));
  // Former addresses of namesakes, ahead of the city's 404 rule.
  const redirects = await readFile('dist/_redirects', 'utf8');
  await writeFile('dist/_redirects', withAliases(redirects, cities));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await buildTitlePages();
