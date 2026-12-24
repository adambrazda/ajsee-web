import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { linkCityPage, planTitleRoutes, withoutUrls } from '../scripts/link-title-pages.mjs';
import { titleRouteOf } from '../shared/title-routes.js';
import { createEventDetailPage } from '../netlify/functions/event-detail-page.js';

const slug = n => 'akce-' + String(n).repeat(24);
const card = (n, href = `/udalosti/${slug(n)}/`) => `<article data-city-category="stage"><h3><a href="${href}" hreflang="cs">Titul ${n}</a></h3><a class="detail-text-link" href="${href}" hreflang="cs" aria-label="x">x</a></article>`;
const page = extras => `<main><section data-city-events>${card(1)}${card(2)}<article data-city-category="stage"><h3>Přímý</h3><a class="detail-text-link" href="https://partner.example/" data-partner="smsticket">Vstupenky</a></article><details data-city-additional-events><summary>Zobrazit další termíny (${extras.length})</summary><ul>${extras.map(n => `<li><a href="/udalosti/${slug(n)}/">T</a></li>`).join('')}</ul></details></section></main>`;
const routes = { [slug(1)]: ['ostrava', 'elisabeth'], [slug(3)]: ['ostrava', 'elisabeth'] };

test('city cards open the title page in the visitor language; other links stay', () => {
  const { html, linked } = linkCityPage(page([3, 4]), 'ostrava', 'en', routes);
  const doc = new JSDOM(html).window.document, links = [...doc.querySelectorAll('[data-city-category] a')];
  assert.equal(linked, 1);
  assert.deepEqual(links.map(a => a.getAttribute('href')), ['/en/akce/ostrava/elisabeth/', '/en/akce/ostrava/elisabeth/', `/udalosti/${slug(2)}/`, `/udalosti/${slug(2)}/`, 'https://partner.example/']);
  assert.equal(links[1].textContent, 'Event details');
  assert.equal(links[1].hasAttribute('hreflang'), false);
  assert.equal(doc.querySelector('summary').textContent, 'Zobrazit další termíny (1)');
  assert.equal(new JSDOM(linkCityPage(page([3]), 'ostrava', 'cs', routes).html).window.document.querySelector('details'), null);
});

test('a published translation is replaced only by an equally translated title page', () => {
  const records = [1, 2, 3].map(n => ({ id: 'e' + n, slug: slug(n) }));
  const plan = planTitleRoutes(records, { e1: ['brno', 'a', ['cs']], e2: ['brno', 'b', ['cs']], e3: ['ostrava', 'c', ['cs', 'en', 'de']] },
    new Set([2, 3].map(n => `https://ajsee.cz/de/udalosti/${slug(n)}/`)));
  assert.deepEqual(plan, { [slug(1)]: ['brno', 'a'], [slug(3)]: ['ostrava', 'c'] });
});

test('only superseded addresses leave the sitemap', () => {
  const entry = path => `\n  <url>\n    <loc>https://ajsee.cz${path}</loc>\n  </url>`;
  const xml = `<urlset>${entry('/a/')}${entry('/b/')}${entry('/c/')}\n</urlset>`;
  assert.deepEqual(withoutUrls(xml, new Set(['https://ajsee.cz/b/', 'https://ajsee.cz/zz/'])), { xml: `<urlset>${entry('/a/')}${entry('/c/')}\n</urlset>`, removed: 1 });
});

test('old addresses answer 301 in the same language and a damaged map changes nothing', async () => {
  const handler = map => createEventDetailPage({ loadAsset: async name => { if (name === 'title-routes.json') { if (map === null) throw Error('missing'); return map; } return name === 'catalog.json' ? '{"version":1,"records":[]}' : ''; } });
  const get = (map, path, method = 'GET') => handler(map)(new Request('https://ajsee.cz' + path, { method }), {});
  const cs = await get(JSON.stringify(routes), `/udalosti/${slug(1)}/`);
  assert.deepEqual([cs.status, cs.headers.get('location')], [301, '/akce/ostrava/elisabeth/']);
  assert.equal((await get(JSON.stringify(routes), `/hu/udalosti/${slug(1)}`)).headers.get('location'), '/hu/akce/ostrava/elisabeth/');
  for (const map of [null, '<html>', '{}', JSON.stringify({ [slug(1)]: ['x', '//evil.example'] })]) assert.equal((await get(map, `/udalosti/${slug(1)}/`)).headers.get('location'), null);
  assert.equal(titleRouteOf('{}', 'constructor', 'cs'), null);
});
