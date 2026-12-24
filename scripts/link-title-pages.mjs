// Last build step, after every check of the occurrence pages has passed: city
// cards open the permanent title page, and the superseded one-date pages leave
// the public sitemap. The detail function answers their old addresses with a
// 301 for as long as the title page exists.
import { access, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { CITY_LANGS, cityLocaleCopy, cityLocalePath } from './city-locale-copy.mjs';
import { fingerprint } from './build-indexnow.mjs';
import { MANIFEST, ORIGIN, validatePages } from '../shared/indexnow.js';
import { detailPath } from '../shared/event-details/state.js';
import { CANDIDATE_XML } from '../shared/sitemap-candidate.js';
import { titleRouteFor, TITLE_ROUTES_ASSET, TITLE_ROUTES_SOURCE } from '../shared/title-routes.js';

const DETAIL = /^\/(?:(?:en|de|sk|pl|hu)\/)?udalosti\/(akce-[a-f0-9]{24})\/$/;
const FOREIGN = /^https:\/\/ajsee\.cz\/(en|de|sk|pl|hu)\/udalosti\/(akce-[a-f0-9]{24})\/$/;

// An occurrence with a published translation keeps its page until the title page
// is itself translated into all of those languages.
export function planTitleRoutes(records, byEvent, locs) {
  const published = [...locs].map(url => url.match(FOREIGN)).filter(Boolean);
  return Object.fromEntries(records.flatMap(({ id, slug }) => {
    const [city, title, languages] = byEvent[id] || [];
    return title && published.every(([, lang, other]) => other !== slug || languages.includes(lang)) ? [[slug, [city, title]]] : [];
  }));
}

export function linkCityPage(html, city, lang, routes) {
  const dom = new JSDOM(html);
  try {
    const doc = dom.window.document, detail = lang === 'cs' ? 'Detail události' : cityLocaleCopy(lang, city).localizedDetail;
    let linked = 0;
    for (const link of doc.querySelectorAll('[data-city-events] a[href]')) {
      const slug = link.getAttribute('href').match(DETAIL)?.[1];
      if (!slug || !routes[slug]) continue;
      const extra = link.closest('[data-city-additional-events]');
      // The A-Z list below already offers every other title and date.
      if (extra) { link.closest('li').remove(); continue; }
      link.setAttribute('href', titleRouteFor(routes[slug], lang));
      link.removeAttribute('hreflang');
      if (link.matches('.detail-text-link')) {
        const heading = link.closest('[data-city-category]').querySelector('h3').textContent.trim();
        link.textContent = detail;
        link.setAttribute('aria-label', detail + ' · ' + heading);
        linked++;
      }
    }
    for (const extra of doc.querySelectorAll('[data-city-additional-events]')) {
      const left = extra.querySelectorAll('li').length, summary = extra.querySelector('summary');
      if (left) summary.textContent = summary.textContent.replace(/\d+/, left); else extra.remove();
    }
    return { html: dom.serialize(), linked };
  } finally { dom.window.close(); }
}

export function withoutUrls(xml, gone) {
  let removed = 0;
  const next = xml.replace(/\s*<url>[\s\S]*?<\/url>/g, entry => {
    if (!gone.has(entry.match(/<loc>([^<]*)<\/loc>/)[1].trim())) return entry;
    removed++;
    return '';
  });
  return { xml: next, removed };
}

export async function linkTitlePages() {
  const json = async path => JSON.parse(await readFile(path, 'utf8'));
  const { records } = await json('dist/event-detail-assets/catalog.json');
  const xml = await readFile('dist/sitemap.xml', 'utf8');
  const locs = new Set([...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map(match => match[1].trim()));
  const routes = planTitleRoutes(records, await json(TITLE_ROUTES_SOURCE), locs);
  for (const target of new Set(Object.values(routes).flatMap(route => CITY_LANGS.map(lang => titleRouteFor(route, lang))))) await access('dist' + target + 'index.html');
  const index = await json(MANIFEST);
  let linked = 0;
  for (const city of new Set(Object.values(routes).map(([city]) => city))) for (const lang of CITY_LANGS) {
    const path = cityLocalePath(city, lang), file = 'dist' + path + 'index.html';
    const page = linkCityPage(await readFile(file, 'utf8'), city, lang, routes);
    linked += page.linked;
    await writeFile(file, page.html);
    if (index.pages[ORIGIN + path]) index.pages[ORIGIN + path] = fingerprint(page.html, ORIGIN + path);
  }
  const gone = new Set(Object.keys(routes).flatMap(slug => CITY_LANGS.map(lang => ORIGIN + detailPath(slug, lang))));
  const sitemap = withoutUrls(xml, gone);
  if (sitemap.removed !== [...gone].filter(url => locs.has(url)).length) throw Error('Unexpected sitemap entries');
  for (const url of gone) delete index.pages[url];
  validatePages(index.pages);
  await writeFile('dist/sitemap.xml', sitemap.xml);
  // The hourly health check compares the public file with its verified copy.
  await writeFile(CANDIDATE_XML, withoutUrls(await readFile(CANDIDATE_XML, 'utf8'), gone).xml);
  await writeFile(MANIFEST, JSON.stringify(index));
  await writeFile('dist/event-detail-assets/' + TITLE_ROUTES_ASSET, JSON.stringify(routes));
  console.log('[title routes]', JSON.stringify({ occurrences: records.length, redirected: Object.keys(routes).length, linkedCards: linked, sitemap: locs.size - sitemap.removed }));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await linkTitlePages();
