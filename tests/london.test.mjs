import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import aliases from '../content/london/aliases.json' with { type: 'json' };
import config from '../content/london/config.json' with { type: 'json' };
import descriptions from '../content/london/descriptions.json' with { type: 'json' };
import hooks from '../content/london/hooks.json' with { type: 'json' };
import { BODY_TOKEN, HEAD_TOKEN } from '../shared/event-details/page.js';
import { normalizeProduct, ownLink, readCatalogue, validCatalogue, withFreshPrices } from '../shared/london/catalogue.js';
import { normalizeDetail, readDetails, REFRESH_PER_BUILD } from '../shared/london/details.js';
import { LONDON_COPY } from '../shared/london/copy.js';
import { onTicketmasterUk, readLive, selectLive } from '../shared/london/live.js';
import { isLondonTheatre, mapTicketmasterEvent } from '../src/adapters/ticketmaster.js';
import { londonIndex, londonMatches } from '../shared/london/search.js';
import { installLondon, renderLondon, renderShow, showSlugs } from '../shared/london/page.js';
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
  const doc = parse().window.document, links = [...doc.querySelectorAll('.ldn-buy')];
  assert.ok(links.length > shows.length);
  for (const link of links) {
    const url = new URL(link.href), id = link.dataset.eventId.replace('todaytix-', '');
    assert.equal(url.origin + url.pathname, `https://ajsee.tixculture.com/london/shows/${id}-show-${id}`);
    assert.ok(link.rel.includes('sponsored') && link.dataset.partner === 'todaytix');
  }
  assert.equal(doc.querySelectorAll('[data-ldn-list]>li').length, shows.length);
  assert.equal(doc.querySelector('.ldn-pick').getAttribute('href'), '/destinace/londyn/show/'.replace('show', showSlugs(catalogue.products).get(302)));
  assert.equal(doc.querySelector('.ldn b'), null);
  assert.deepEqual([...doc.querySelectorAll('.ldn-pick strong')].map(x => x.textContent), ['The Lion King', 'ABBA Voyage', 'London Eye', 'Come Alive!']);
});

test('visitors can search, filter, sort and show more', () => {
  const dom = parse(), doc = dom.window.document;
  installLondon(doc);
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
    assert.match(parse({ lang, config: { ...config, published: false } }).window.document.querySelector('meta[name=robots]').content, /noindex/);
    const indexed = parse({ lang, config: { ...config, published: true } }).window.document;
    assert.equal(indexed.querySelectorAll('link[hreflang]').length, 7);
  }
  if (!config.published) assert.equal(await buildLondon({ env: { CONTEXT: 'production' }, load: async () => { throw Error('must not load'); } }), null);
});

const lion = { id: 302, about: '__The King__ of musicals.<br>\n\n' + 'A long and complete sentence about the story and its music. '.repeat(5) + '\n\n- 1 May 2pm\n\n**Dates:**', runTimeAndIntermission: '2hr 30min. Incl. 1 intermission.', ageLabel: 'Ages 6+', closingDate: '2027-09-26',
  venue: { streetAddress1: '21 Wellington Street', city: 'London', postalCode: 'WC2E 7RQ', nearestPublicTransport: 'Covent Garden' }, heroImage: { file: { url: '//images.ctfassets.net/a/b.jpg', details: { image: { width: 1440, height: 580 } } } } };

test('show details keep plain sentences and exact facts only', () => {
  const detail = normalizeDetail(lion, now.toISOString());
  assert.equal(detail.about.length, 2);
  assert.equal(detail.about[0], 'The King of musicals.');
  assert.deepEqual([detail.minutes, detail.age, detail.closes, detail.station], [150, 6, '2027-09-26', 'Covent Garden']);
  assert.equal(detail.address, '21 Wellington Street, London WC2E 7RQ');
  for (const [text, minutes] of [['90 minutes', 90], ['2 hours', 120], ['2h 15m', 135], ['1hr 5mins', 65], ['TBC', 0], ['', 0]]) assert.equal(normalizeDetail({ runTimeAndIntermission: text }).minutes, minutes, text);
});

test('details are read gradually, kept between builds and never block the page', async () => {
  let count = 0;
  const read = async url => { count++; return new Response(html({ product: { ...lion, id: Number(url.match(/shows\/(\d+)/)[1]) } })); };
  const options = { now, limit: 10, wait: async () => {}, log: { warn() {} } };
  const first = await readDetails(catalogue.products, null, { ...options, fetchFn: read });
  assert.deepEqual([count, Object.keys(first.items).length], [10, 10]);
  const second = await readDetails(catalogue.products, first, { ...options, fetchFn: read });
  assert.equal(Object.keys(second.items).length, 20);
  count = 0;
  const failed = await readDetails(catalogue.products, second, { ...options, fetchFn: async () => { count++; throw Error('down'); } });
  assert.deepEqual([count, Object.keys(failed.items).length], [3, 20]);
});

test('shows read together are renewed in small parts within a fixed time', async () => {
  const products = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, order: i, url: 'https://example.com/shows/' + (i + 1) }));
  const old = { version: 1, items: Object.fromEntries(products.slice(0, 95).map(({ id }) => [id, { observedAt: new Date(+now - 8 * 86400000).toISOString(), about: [] }])) };
  const seen = [], read = async url => { const id = Number(url.match(/(\d+)$/)[1]); seen.push(id); return new Response(html({ product: { ...lion, id } })); };
  const options = { now, wait: async () => {}, log: { warn() {} }, fetchFn: read };
  const next = await readDetails(products, old, options);
  assert.deepEqual([seen.length, seen.slice(0, 5), Object.keys(next.items).length], [45, [96, 97, 98, 99, 100], 100]);
  // The whole offer is renewed within a week.
  assert.ok(REFRESH_PER_BUILD * 7 > 235);
  seen.length = 0; let time = 0;
  const slow = await readDetails(products, old, { ...options, clock: () => (time += 20000) });
  assert.deepEqual([seen.length, Object.keys(slow.items).length], [4, 99]);
});

test('a show page sells the right show and is indexed only in languages with its own text', () => {
  const live = { ...config, published: true }, detail = normalizeDetail(lion, now.toISOString()), [known, , , , other] = catalogue.products;
  assert.ok(Object.values(hooks).every(text => TITLE_LANGS.every(lang => text[lang]?.length > 30)));
  for (const lang of TITLE_LANGS) {
    const doc = new JSDOM(renderShow(shell, catalogue, known, { lang, config: live, hooks, detail })).window.document;
    assert.equal(doc.querySelector('.detail-lead').textContent, hooks[302][lang]);
    assert.equal(doc.querySelectorAll('link[hreflang]').length, 7);
    const link = new URL(doc.querySelector('.detail-cta').href);
    assert.equal(link.origin + link.pathname, 'https://ajsee.tixculture.com/london/shows/302-show-302');
    assert.equal(doc.querySelectorAll('.detail-affiliate-note').length, 1);
    const plain = new JSDOM(renderShow(shell, catalogue, other, { lang, config: live, hooks, detail })).window.document;
    assert.equal(Boolean(plain.querySelector('meta[name=robots]')), lang !== 'en');
    assert.equal(new JSDOM(renderShow(shell, catalogue, other, { lang, config: live, hooks })).window.document.querySelector('.detail-title').textContent, 'Oh, <b>Mary</b>!');
  }
});

test('a show page carries our translation of the description, English the original', () => {
  const others = TITLE_LANGS.filter(lang => lang !== 'en'), show = catalogue.products[0];
  assert.deepEqual(Object.keys(hooks).filter(id => !descriptions[id]), []);
  for (const text of Object.values(descriptions)) for (const lang of others) assert.ok(text[lang].length === 2 && text[lang].every(part => part.length > 15 && !/[<>|]/.test(part)));
  const detail = { ...normalizeDetail(lion, now.toISOString()), about: ['Original text.'], note: ['Strobe lights.'] };
  for (const lang of TITLE_LANGS) {
    const text = (options = {}) => [...new JSDOM(renderShow(shell, catalogue, show, { lang, config, hooks, detail, ...options })).window.document.querySelectorAll('.detail-editorial p')].map(p => p.textContent);
    const shown = text({ descriptions });
    assert.equal(shown.includes('Original text.'), lang === 'en');
    assert.ok(shown.includes('Strobe lights.') && text().includes('Original text.'));
    if (lang !== 'en') assert.deepEqual(shown.slice(0, 2), descriptions[show.id][lang]);
  }
});

test('accommodation in London is offered by TrustedStays, but not with trips elsewhere', () => {
  for (const lang of TITLE_LANGS) {
    const link = parse({ lang }).window.document.querySelector('.ldn-stay a');
    assert.equal(new URL(link.href).hostname, 'www.trustedstays.co.uk');
    assert.ok(link.rel.includes('sponsored') && link.dataset.partner === 'trustedstays' && LONDON_COPY[lang].stay.text.includes('London'));
  }
  const show = address => new JSDOM(renderShow(shell, catalogue, catalogue.products[0], { config, hooks, detail: { ...normalizeDetail(lion, now.toISOString()), address } })).window.document;
  assert.equal(show('21 Wellington Street, London WC2E 7RQ').querySelectorAll('.detail-stay a').length, 1);
  assert.equal(show('First Direct Arena, Leeds').querySelector('.detail-stay'), null);
});

test('a place outside London is not presented as London', () => {
  const page = address => new JSDOM(renderShow(shell, catalogue, catalogue.products[0], { config, hooks, detail: { ...normalizeDetail(lion, now.toISOString()), address } })).window.document.title;
  assert.match(page('Castle Hill, Windsor SL4 1NJ'), /^The Lion King – /);
  assert.match(page('21 Wellington Street, London WC2E 7RQ'), /^The Lion King Londýn – /);
});

test('shows with the same name keep separate addresses', () => {
  const slugs = showSlugs([{ id: 1, url: 'https://x/shows/1-hamlet' }, { id: 2, url: 'https://x/shows/2-hamlet' }, { id: 3, url: 'https://x/shows/3-evita' }]);
  assert.deepEqual([...slugs.values()], ['hamlet-1', 'hamlet-2', 'evita']);
});

const ticket = (id, name, segment, extra = {}) => ({ id, name, url: 'https://www.ticketmaster.co.uk/event/' + id, classifications: [{ primary: true, segment: { name: segment } }],
  dates: { start: { localDate: '2027-02-0' + (extra.day || 1), localTime: '19:30:00', dateTime: `2027-02-0${extra.day || 1}T19:30:00Z` }, status: { code: 'onsale' } }, images: [{ url: 'https://s1.ticketm.net/dam/a/1_RETINA_LANDSCAPE_16_9.jpg', width: 1136, height: 639, ratio: '16_9' }],
  _embedded: { venues: [{ name: 'The O2', city: { name: extra.city || 'London' }, country: { countryCode: 'GB' } }] } });

test('concerts and sport come from Ticketmaster; London theatre never does', async () => {
  const raw = [ticket('A', 'Band', 'Music', { day: 3 }), ticket('B', 'Band', 'Music', { day: 2 }), ticket('C', 'Band - VIP Package', 'Music'), ticket('D', 'Hamlet', 'Arts & Theatre'), ticket('E', 'Other', 'Music', { city: 'Leeds' }), ticket('F', 'Singer', 'Music', { day: 4 }), ticket('G', '<i>Trio</i>', 'Music', { day: 5 })];
  const items = selectLive(raw, 'concert', now);
  assert.deepEqual(items.map(item => item.id), ['ticketmaster-B', 'ticketmaster-F', 'ticketmaster-G']);
  assert.equal(isLondonTheatre(mapTicketmasterEvent(raw[3], 'en')), true);
  assert.equal(isLondonTheatre(mapTicketmasterEvent(raw[0], 'en')), false);
  assert.equal(isLondonTheatre(mapTicketmasterEvent(ticket('J', 'Abba Voyage - Dance Floor', 'Music'), 'en')), true);
  assert.equal(isLondonTheatre(mapTicketmasterEvent(ticket('I', 'London Eye', 'Miscellaneous'), 'en')), true);
  assert.equal(isLondonTheatre(mapTicketmasterEvent(ticket('H', 'Hamlet', 'Arts & Theatre', { city: 'Leeds' }), 'en')), false);
  const env = { CONTEXT: 'production', AJSEE_TM_QUOTA_MODE: 'enforce', TM_API_KEY: 'x' }, quiet = { warn() {} };
  const live = await readLive({ env, now, log: quiet, fetchGuarded: async url => Response.json({ _embedded: { events: url.searchParams.get('segmentId').endsWith('J') ? raw : [] } }) });
  assert.equal(live.items.length, 3);
  assert.equal(await readLive({ env, now, log: quiet, previous: async () => live, fetchGuarded: async () => new Response('', { status: 503 }) }), live);
  const doc = parse({ live, now }).window.document, cards = [...doc.querySelectorAll('.ldn-live li')];
  assert.equal(cards.length, 3);
  assert.ok(cards.every(card => card.querySelector('a').rel.includes('sponsored') && card.querySelector('time')) && !doc.querySelector('.ldn-live i'));
  assert.equal(parse({ live, now: new Date('2027-01-10') }).window.document.querySelector('.ldn-live'), null);
});

test('London concerts and sport lead only to shops where our commission applies', () => {
  const link = target => '/.netlify/functions/tmOutbound?cc=GB&to=' + encodeURIComponent('https://ticketmaster.evyy.net/c/1/2/3?utm_medium=affiliate&u=' + encodeURIComponent(target));
  for (const [href, own] of [[link('https://www.ticketmaster.co.uk/a/event/1'), true], [link('https://www.eticketing.co.uk/saracens/1'), false], [link('https://www.universe.com/events/a'), false], ['https://www.ticketmaster.co.uk.example.com/', false], ['#', false]]) assert.equal(onTicketmasterUk(href), own, href);
});

test('the Events search finds London shows by city, wish and local title, and stays silent elsewhere', () => {
  const products = [['The Lion King', 'musical', 302, 40, true], ['The Mousetrap', 'play', 333, 25, false], ['Mamma Mia!', 'musical', 304, 90, true], ['London Eye Standard Experience', 'attraction', 22807, 30, true], ['ABBA Voyage', 'show', 25118, 20, true]]
    .map(([title, group, id, price, family]) => ({ id, title, group, price, family, venue: 'Lyceum Theatre', poster: 'https://images.ctfassets.net/a/b.jpg', url: `https://ajsee.tixculture.com/london/shows/${id}-show-${id}` }));
  const index = londonIndex(products, { lang: 'cs', slugs: showSlugs(products), hooks, aliases, details: { 333: { closes: '2027-01-10' } } });
  const names = (filters, options) => londonMatches(index, filters, options)?.items.map(item => item.title) ?? null;
  assert.equal(names({ city: 'Londýn' }).length, 5);
  assert.deepEqual(names({ city: 'London', category: 'theatre', audience: 'family' }), ['The Lion King', 'Mamma Mia!']);
  assert.deepEqual(names({ city: 'London', category: 'theatre', keyword: 'musical', searchMode: 'discovery', keywordMatch: 'soft' }).slice(0, 2).sort(), ['Mamma Mia!', 'The Lion King']);
  assert.deepEqual(names({ city: 'London', keyword: 'Lví král' }), ['The Lion King']);
  assert.deepEqual(names({ keyword: 'past na mysi' }), ['The Mousetrap']);
  assert.deepEqual(names({ keyword: 'mamma mia' }), ['Mamma Mia!']);
  assert.equal(names({ city: 'London', dateFrom: '2027-02-01' }).includes('The Mousetrap'), false);
  assert.deepEqual(names({ city: 'London', maxPrice: 750, priceCurrency: 'CZK' }, { rates: { EUR: 1, CZK: 25, GBP: 0.85 } }), ['The Mousetrap', 'ABBA Voyage']);
  assert.deepEqual(names({ city: 'London', maxPrice: 750, priceCurrency: 'CZK' }), []);
  for (const filters of [{}, { city: 'Praha', keyword: 'mamma mia' }, { keyword: 'lyceum' }, { keyword: 'jazz' }, { placeType: 'nearMe', keyword: 'mamma mia' }, { city: 'London', category: 'sport' }, { city: 'London', keyword: 'zzz' }]) assert.equal(names(filters), null, JSON.stringify(filters));
});

test('the London row links to our own show pages and stays readable without results', async () => {
  const dom = new JSDOM('<h2>x</h2><div id="list"></div>'), before = globalThis.document;
  globalThis.document = dom.window.document;
  try {
    const { londonSection } = await import('../src/london-results.js');
    const item = { slug: 'six', title: 'SIX <b>', venue: 'Vaudeville', price: 30, poster: 'https://images.ctfassets.net/a/b.jpg' };
    for (const lang of TITLE_LANGS) {
      const section = londonSection({ items: [item], here: true }, lang, { dates: true }), prefix = lang === 'cs' ? '' : '/' + lang;
      assert.equal(section.querySelector('li a').getAttribute('href'), prefix + '/destinace/londyn/six/');
      assert.equal(section.querySelector('strong').textContent, 'SIX <b>');
      assert.equal(section.querySelector('p a').getAttribute('href'), prefix + '/destinace/londyn/');
      assert.ok(section.querySelector('h3').textContent && section.querySelector('.events-london-price').textContent.includes('£30'));
      assert.equal(londonSection({ items: [], here: true }, lang).querySelector('ul'), null);
    }
  } finally { globalThis.document = before; dom.window.close(); }
});

test('structured data describes what the page shows and claims no performance date', () => {
  const catalogue = { products: [{ id: 1, title: 'Show', venue: 'Lyceum Theatre', group: 'musical', order: 0, poster: 'https://images.ctfassets.net/6pezt69ih962/a/b/c.jpg', square: 'https://images.ctfassets.net/6pezt69ih962/a/b/c.jpg', url: 'https://ajsee.tixculture.com/london/shows/1-show', message: '', price: 20 }], lists: [], banner: null };
  const live = { ...config, published: true }, detail = { ...normalizeDetail(lion, now.toISOString()) };
  const data = html => JSON.parse(new JSDOM(html).window.document.querySelector('script[type="application/ld+json"]').textContent)['@graph'];
  const graph = data(renderShow(shell, catalogue, catalogue.products[0], { lang: 'cs', config: live, hooks: { 1: { cs: 'Věta.' } }, detail }));
  assert.deepEqual(graph.map(item => item['@type']), ['WebPage', 'BreadcrumbList']);
  assert.equal(graph[0].contentLocation.address, detail.address);
  assert.doesNotMatch(JSON.stringify(graph), /"Event"|startDate|offers/);
  const [list] = data(renderLondon(shell, catalogue, { lang: 'cs', config: live, hooks: {}, now }));
  assert.equal(list.itemListElement[0].url, graph[0].url);
});

test('ticket buttons follow the colour theme', async () => {
  const { STYLE: titles } = await import('../shared/title-pages.js').catch(() => ({}));
  const catalogue = { products: [{ id: 1, title: 'Show', venue: 'Lyceum Theatre', group: 'musical', order: 0, poster: 'https://images.ctfassets.net/6pezt69ih962/a/b/c.jpg', square: 'https://images.ctfassets.net/6pezt69ih962/a/b/c.jpg', url: 'https://ajsee.tixculture.com/london/shows/1-show', message: '', price: 20 }], lists: [], banner: null };
  const html = renderLondon(shell, catalogue, { lang: 'cs', config, hooks: {}, now }) + (titles || '');
  assert.match(html, /\.ldn-buy\{[^}]*color:var\(--detail-button/);
  assert.doesNotMatch(html, /(?:background|[;{]color):#173b47/);
});
