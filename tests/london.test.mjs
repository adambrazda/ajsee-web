import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import config from '../content/london/config.json' with { type: 'json' };
import hooks from '../content/london/hooks.json' with { type: 'json' };
import { BODY_TOKEN, HEAD_TOKEN } from '../shared/event-details/page.js';
import { normalizeProduct, ownLink, readCatalogue, validCatalogue, withFreshPrices } from '../shared/london/catalogue.js';
import { LONDON_COPY } from '../shared/london/copy.js';
import { installLondon, renderLondon } from '../shared/london/page.js';
import { TITLE_LANGS } from '../shared/title-pages-copy.js';
import { buildLondon, loadCatalogue } from '../scripts/build-london.mjs';

const now = new Date('2026-12-24T18:00:00Z');
const asset = name => ({ file: { url: '//images.ctfassets.net/space/' + name + '/a.jpg' } });
const raw = (id, title, category = 'musicals', extra = {}) => ({ id, displayName: title, slug: 'show-' + id, locationSeoName: 'london', venue: 'Lyceum Theatre', category: { slug: category },
  images: { productMedia: { posterImage: asset('p' + id), posterImageSquare: asset('s' + id) } }, lowPriceForRegularTickets: { currency: 'GBP', value: 42 }, maxDiscountPercentage: 0, ...extra });
const shows = [raw(302, 'The Lion King'), raw(25118, 'ABBA Voyage', 'concerts'), raw(22807, 'London Eye Standard Experience', 'landmarks'), raw(37379, 'Come Alive! The Greatest Showman Circus Spectacular'),
  raw(5, 'Oh, <b>Mary</b>!', 'plays', { lowPriceForRegularTickets: { currency: 'GBP', value: 25 }, maxDiscountPercentage: 48 }), ...Array.from({ length: 60 }, (_, i) => raw(1000 + i, 'Play ' + i, 'plays'))];
const html = pageProps => `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps } })}</script>`;
const calls = [];
const fetchFn = async url => {
  const { pathname, searchParams } = new URL(url), page = Number(searchParams.get('page') || 1);
  calls.push(pathname + page);
  const list = rows => html({ productList: { results: { shows: rows.slice((page - 1) * 54, page * 54) } } });
  const text = pathname.endsWith('all-shows-lon') ? list(shows) : pathname.endsWith('family-theatre') ? list([shows[0]]) :
    html({ wlHomePageData: { content: [{ contentModelType: 'productBanner', linkOverride: '/london/category/sale', imageOrVideo: { media: asset('wide') }, mobileImage: { media: asset('tall') } }] }, dynamicProductLists: [{ title: 'Must-see musicals', results: { shows: [{ id: 302 }, { id: 25118 }, { id: 37379 }, { id: 9 }] } }] });
  return new Response(text);
};
const catalogue = await readCatalogue({ fetchFn, now, wait: async () => {} });
const shell = `<!doctype html><html><head>${HEAD_TOKEN}</head><body data-page="event-detail">${BODY_TOKEN}</body></html>`;
const parse = (options = {}, data = catalogue) => new JSDOM(renderLondon(shell, data, { config, hooks, ...options }));

test('the whole offer is read in the order of the white-label site with few requests', () => {
  assert.deepEqual(catalogue.products.map(p => p.id), shows.map(s => s.id));
  assert.equal(calls.length, 4);
  assert.deepEqual(catalogue.lists, { musical: [302, 25118, 37379] });
  assert.equal(catalogue.products[0].family, true);
  assert.ok(validCatalogue(catalogue, now));
});

test('foreign links, images and incomplete products are refused', () => {
  assert.equal(ownLink('https://www.todaytix.com/london/category/sale'), '');
  assert.equal(normalizeProduct(raw(1, 'X', 'plays', { images: { productMedia: { posterImage: { file: { url: 'https://evil.example/a.jpg' } } } } })), null);
  assert.equal(normalizeProduct(raw(1, 'X', 'plays', { slug: '../x' })), null);
  assert.equal(normalizeProduct(raw(22807, 'London Eye Standard Experience', 'landmarks', { slug: null })).url, 'https://ajsee.tixculture.com/london/shows/22807-london-eye-standard-experience');
});

test('every ticket link leads to the same show on our white-label site and is measured', () => {
  const doc = parse().window.document, links = [...doc.querySelectorAll('.ldn-card a,.ldn-pick')];
  assert.ok(links.length > shows.length);
  for (const link of links) {
    const url = new URL(link.href), id = link.dataset.eventId.replace('todaytix-', '');
    assert.equal(url.origin + url.pathname, `https://ajsee.tixculture.com/london/shows/${id}-show-${id}`);
    assert.ok(link.rel.includes('sponsored') && link.dataset.partner === 'todaytix');
  }
  assert.equal(doc.querySelectorAll('[data-ldn-list]>li').length, shows.length);
  assert.equal(doc.querySelector('.ldn b'), null);
  assert.deepEqual([...doc.querySelectorAll('.ldn-pick strong')].map(x => x.textContent), ['The Lion King', 'ABBA Voyage', 'London Eye', 'Come Alive!']);
});

test('visitors can search, filter, sort and show more', () => {
  const dom = parse(), doc = dom.window.document;
  installLondon(doc, '', 'cs-CZ', '%');
  const form = doc.querySelector('form'), shown = () => [...doc.querySelectorAll('[data-ldn-list]>li')].filter(x => !x.hidden).map(x => x.querySelector('h3').textContent);
  const change = () => form.dispatchEvent(new dom.window.Event('input'));
  assert.equal(shown().length, 25);
  doc.querySelector('[data-ldn-more]').click();
  assert.equal(shown().length, 50);
  form.elements.q.value = 'lion'; change();
  assert.deepEqual(shown(), ['The Lion King']);
  form.elements.q.value = ''; form.elements.sale.checked = true; change();
  assert.deepEqual(shown(), ['Oh, <b>Mary</b>!']);
  form.elements.sale.checked = false; form.elements.sort.value = 'price'; change();
  assert.equal(shown()[0], 'Oh, <b>Mary</b>!');
  form.elements.kind.value = 'attraction'; change();
  assert.deepEqual(shown(), ['London Eye Standard Experience']);
});

test('old data keep the offer but lose prices; a failed night uses the last published offer', async () => {
  const later = new Date(+now + 3 * 86400000), stale = withFreshPrices(catalogue, later);
  assert.ok(stale.products.every(p => p.price === null && !p.save) && stale.banner === null);
  const quiet = { error() {} }, failing = async () => { throw Error('HTTP 503'); };
  assert.equal((await loadCatalogue({ now: later, read: failing, log: quiet, fetchFn: async () => Response.json(catalogue) })).products.length, shows.length);
  await assert.rejects(loadCatalogue({ now, read: failing, log: quiet, fetchFn: async () => new Response('', { status: 404 }) }));
});

test('all languages are complete and an unpublished page stays out of search and production', async () => {
  for (const lang of TITLE_LANGS) {
    assert.deepEqual(Object.keys(LONDON_COPY[lang]), Object.keys(LONDON_COPY.cs));
    for (const id of config.highlights) assert.ok(hooks[id][lang]);
    const doc = parse({ lang }).window.document;
    assert.equal(doc.querySelector('.ldn-pick em').textContent, hooks[302][lang]);
    assert.match(doc.querySelector('meta[name=robots]').content, /noindex/);
    const indexed = parse({ lang, config: { ...config, published: true } }).window.document;
    assert.equal(indexed.querySelectorAll('link[hreflang]').length, 7);
  }
  if (!config.published) assert.equal(await buildLondon({ env: { CONTEXT: 'production' }, load: async () => { throw Error('must not load'); } }), null);
});
