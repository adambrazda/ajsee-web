import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { TITLE_COPY, TITLE_LANGS } from '../shared/title-pages-copy.js';
import { BODY_TOKEN, HEAD_TOKEN } from '../shared/event-details/page.js';
import { readFingerprint } from '../scripts/build-indexnow.mjs';
import { config, withAliases } from '../scripts/build-title-pages.mjs';
import { GONE_ROUTE, installStockExpiry, installTitleFind, partnerText, renderGonePage, renderTitleList, renderTitlePage, selectTitlePages, splitLead, titleSlug } from '../shared/title-pages.js';

const now = new Date('2026-12-23T12:00:00Z');
const shell = `<!doctype html><html lang="cs"><head>${HEAD_TOKEN}</head><body data-page="event-detail">${BODY_TOKEN}</body></html>`;
const event = (id, title, date, extra = {}) => ({
  id: 'colosseumticket-' + id, partner: 'colosseumticket', title: { cs: title }, date, time: '19:00:00', datetime: date + 'T19:00:00',
  timezone: 'Europe/Prague', image: 'https://example.com/a.jpg', description: { cs: 'Popis představení od prodejce. '.repeat(5) },
  location: { city: 'Ostrava', country: 'CZ' }, venue: { name: 'Divadlo Jiřího Myrona' }, price: { min: 300, max: 900, currency: 'CZK' },
  tickets: 'https://colosseumticket.cz/cs/akce/' + id + '?a_box=test', taxonomy: { domains: ['stage'], eventTypes: ['theatre'], genres: [] }, ...extra
});
const select = (events, at = now, slug = 'ostrava') => selectTitlePages(events, config, { now: at }).find(city => city.slug === slug);
const parse = html => new JSDOM(html).window.document;

test('repeated dates share one permanent page and one-off events get their own', () => {
  const city = select([event('b', 'Zítra', '2027-02-02'), event('a1', 'Elisabeth', '2027-01-13'), event('a2', 'Elisabeth', '2027-01-12')]);
  assert.deepEqual(city.titles.map(t => [t.slug, t.rows.map(r => r.date)]), [['elisabeth', ['2027-01-12', '2027-01-13']], ['zitra', ['2027-02-02']]]);
});

test('the address stays the same when dates change, disappear and return', () => {
  assert.equal(select([event('x', 'Zítra', '2027-02-02')]).titles[0].slug, select([event('y', 'ZÍTRA', '2027-09-09')]).titles[0].slug);
  assert.equal(titleSlug('Příběh & láska: 2. díl!'), 'pribeh-a-laska-2-dil');
});

test('past, foreign-city, undescribed and unlinked events get no page', () => {
  const city = select([event('p', 'Minulé', '2026-12-01'), event('b', 'Brno', '2027-01-10', { location: { city: 'Brno', country: 'CZ' } }),
    event('d', 'Bez popisu', '2027-01-10', { description: { cs: 'Krátké' } }), event('l', 'Bez odkazu', '2027-01-10', { tickets: '' })]);
  assert.equal(city.titles.length, 0);
});

test('page is indexable, sells through sponsored links and avoids misleading counts', () => {
  const city = select(['12', '13', '14', '15', '16'].map(d => event('e' + d, 'Elisabeth', '2027-01-' + d)));
  const doc = parse(renderTitlePage(shell, city, city.titles[0], { now }));
  assert.equal(doc.querySelector('link[rel=canonical]').href, 'https://ajsee.cz/akce/ostrava/elisabeth/');
  assert.equal(doc.querySelector('meta[name=robots]'), null);
  assert.equal(doc.querySelectorAll('h1').length, 1);
  assert.equal(doc.querySelectorAll('.title-buy').length, 5);
  assert.ok([...doc.querySelectorAll('.title-buy')].every(a => a.rel.includes('sponsored') && a.dataset.eventId));
  assert.doesNotMatch(doc.querySelector('header').textContent, /\d+\s*termín|2027/);
  const graph = JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent)['@graph'];
  assert.equal(graph.filter(x => x['@type'] === 'Event').length, 5);
});

test('expired dates are not rendered and supplied text cannot inject markup', () => {
  const city = select([event('a', 'Hra <img src=x>', '2027-01-12', { description: { cs: '</script><b>x</b> '.repeat(10) } }), event('b', 'Hra <img src=x>', '2027-01-20')]);
  const doc = parse(renderTitlePage(shell, city, city.titles[0], { now: new Date('2027-01-15T12:00:00Z') }));
  assert.equal(doc.querySelectorAll('.title-buy').length, 1);
  assert.equal(doc.querySelector('h1 img, .detail-editorial b'), null);
});

test('the A-Z list links every title; ended titles answer 404', async () => {
  const city = select([event('a', 'Čert', '2027-01-12'), event('b', 'Chaplin', '2027-01-12'), event('c', 'Hamlet', '2027-01-12'), event('d', '1984', '2027-01-12')]);
  const doc = parse(renderTitleList(shell, city));
  assert.deepEqual([...doc.querySelectorAll('.title-az h2')].map(h => h.textContent), ['0–9', 'C', 'H', 'CH']);
  assert.equal(doc.querySelectorAll('.title-az a').length, city.titles.length);
  assert.match(parse(renderGonePage(shell, [city])).querySelector('meta[name=robots]').content, /noindex/);
  const redirects = await readFile(new URL('../public/_redirects', import.meta.url), 'utf8');
  for (const { slug } of config.cities.filter(c => c.enabled)) for (const prefix of ['', '/en', '/de', '/sk', '/pl', '/hu']) assert.match(redirects, new RegExp(`^${prefix}/akce/${slug}/\\*\\s+${prefix}${GONE_ROUTE}\\s+404$`, 'm'));
});

test('a Colosseum venue without a country still belongs to its market; sold-out dates do not', () => {
  assert.equal(select([event('n', 'Anna', '2027-01-12', { sourceMarket: 'CZ', location: { city: 'Ostrava' } })]).titles.length, 1);
  assert.equal(select([event('s', 'Anna', '2027-01-12', { saleStatus: 'soldout' })]).titles.length, 0);
});

test('a generic name used for different events gives separate pages', () => {
  const city = select([event('g1', 'Vánoční koncert', '2027-01-12', { providerEventId: '1' }),
    event('g2', 'Vánoční koncert', '2027-01-13', { providerEventId: '2', venue: { name: 'Gong' }, description: { cs: 'Úplně jiný program. '.repeat(6) } })]);
  assert.deepEqual(city.titles.map(t => t.slug).sort(), ['vanocni-koncert-divadlo-jiriho-myrona', 'vanocni-koncert-gong']);
});

test('partner text loses broken fragments and yields an opening sentence', () => {
  const full = 'Romantický i tragický život rakouské císařovny Elisabeth zvané Sisi na pozadí dramatických událostí mocnářství.';
  assert.equal(partnerText(full + ' v muzikálu'), full);
  assert.equal(partnerText('? Sobota 26. 12.\nVečer plný hudby.'), 'Sobota 26. 12.\nVečer plný hudby.');
  assert.deepEqual(splitLead(full + ' Druhá věta.'), { lead: full, paragraphs: ['Druhá věta.'] });
});

test('the opening sentence skips slogans, credits and purchase calls', () => {
  assert.equal(splitLead('CAMPUS BALL OSTRAVA\nPLES PRO VŠECHNY GENERACE\nVečer, kde si každý najde svůj rytmus – a kde se různé generace potkají na jednom parketu.').lead,
    'Večer, kde si každý najde svůj rytmus – a kde se různé generace potkají na jednom parketu.');
  assert.equal(splitLead('Zakoupením vstupenky budete součástí splněného přání!\nZažijte večer, který pomáhá, večer plný hudby různých žánrů.').lead, 'Zažijte večer, který pomáhá, večer plný hudby různých žánrů.');
  assert.match(splitLead(partnerText('Josefina Dusk\nproměňuje pocity úzkosti a paniky v hravě dystopický, hutný techno pop.')).lead, /^Josefina Dusk proměňuje/);
  assert.equal(splitLead('Je to večer s osvědčenými hity F. Sinatry, M. Chladila a dalších. Druhá věta.').lead, 'Je to večer s osvědčenými hity F. Sinatry, M. Chladila a dalších.');
  assert.equal(splitLead('TOMEŠOU 2: The best of Pavel Tomeš (stand up speciál).\nTomešou je celovečerní one man show Pavla Tomeše.', 'TOMEŠOU 2: The best of Pavel Tomeš (stand-up speciál)').lead, 'Tomešou je celovečerní one man show Pavla Tomeše.');
  assert.equal(splitLead('Lineup:\n18:00 - Otevření klubu').lead, '');
});

test('dress rehearsals get no page', () => {
  assert.equal(select([event('r', 'GENERÁLNÍ ZK. A3: Prokofjev', '2027-01-12')]).titles.length, 0);
});

test('the list can be searched without accents and filtered by kind', () => {
  const city = select([event('a', 'Rusalka', '2027-01-12'), event('b', 'Čert', '2027-01-12', { taxonomy: { domains: ['stage'], eventTypes: ['theatre'], genres: ['musical'] } })]);
  const dom = new JSDOM(renderTitleList(shell, city)), doc = dom.window.document;
  assert.ok(doc.querySelector('[data-title-find]').hidden);
  installTitleFind(doc);
  const visible = () => [...doc.querySelectorAll('.title-az li')].filter(row => !row.hidden).map(row => row.querySelector('a').textContent);
  const type = value => { doc.querySelector('input[type=search]').value = value; doc.querySelector('form').dispatchEvent(new dom.window.Event('input')); };
  type('cert'); assert.deepEqual(visible(), ['Čert']);
  type('xyz'); assert.equal(doc.querySelector('[data-title-none]').hidden, false);
  type(''); doc.querySelector('input[value=musical]').checked = true; doc.querySelector('form').dispatchEvent(new dom.window.Event('change'));
  assert.deepEqual(visible(), ['Čert']);
});

test('every language has the complete interface and keeps visitors in it', () => {
  const keys = Object.keys(TITLE_COPY.cs).sort();
  const city = select([event('a', 'Elisabeth', '2027-01-12'), event('b', 'Rusalka', '2027-01-12'), event('c', 'Tosca', '2027-01-13')]);
  for (const lang of TITLE_LANGS) {
    assert.deepEqual(Object.keys(TITLE_COPY[lang]).sort(), keys);
    for (const { slug } of config.cities) assert.ok(TITLE_COPY[lang].place[slug] && TITLE_COPY[lang].city[slug]);
    const prefix = lang === 'cs' ? '' : '/' + lang, rusalka = city.titles.find(t => t.slug === 'rusalka');
    for (const html of [renderTitleList(shell, city, { lang }), renderTitlePage(shell, city, rusalka, { now, lang }), renderGonePage(shell, [city], { lang })]) {
      const doc = parse(html);
      const internal = [...doc.querySelectorAll('main a[href^="/"]')].map(a => a.getAttribute('href'));
      assert.ok(internal.length && internal.every(href => lang === 'cs' ? !/^\/(en|de|sk|pl|hu)\//.test(href) : href.startsWith(prefix + '/')), lang + ' ' + internal);
      if (!['cs', 'sk'].includes(lang)) assert.doesNotMatch(doc.querySelector('header').textContent + doc.querySelector('.detail-panel')?.textContent, /akce|Vstupenky|termíny|Koupíte/);
    }
  }
});

test('other languages are indexed only when the text itself is translated', () => {
  const city = select([event('a', 'Elisabeth', '2027-01-12'), event('b', 'Zítra', '2027-01-12')]);
  const [elisabeth, rusalka] = city.titles;
  const translated = parse(renderTitlePage(shell, city, elisabeth, { now, lang: 'en' }));
  assert.equal(translated.querySelector('link[rel=canonical]').href, 'https://ajsee.cz/en/akce/ostrava/elisabeth/');
  assert.equal(translated.querySelectorAll('link[hreflang]').length, 7);
  assert.match(translated.querySelector('.detail-lead').textContent, /^Empress Sisi/);
  const original = parse(renderTitlePage(shell, city, rusalka, { now, lang: 'en' }));
  assert.match(original.querySelector('meta[name=robots]').content, /noindex/);
  assert.equal(original.querySelector('link[rel=canonical], link[hreflang], script[type="application/ld+json"]'), null);
  assert.equal(original.querySelector('.detail-editorial p').lang, 'cs');
  assert.equal(parse(renderTitlePage(shell, city, rusalka, { now })).querySelector('link[hreflang]'), null);
  assert.equal(parse(renderTitleList(shell, city, { lang: 'de' })).querySelectorAll('link[hreflang]').length, 7);
});

const at = (city, venue, country = 'CZ') => ({ location: { city, country }, venue: { name: venue } });

test('namesakes at two theatres stay apart and their addresses keep working', () => {
  const hamlet = (id, venue, text) => event(id, 'Hamlet', '2027-01-12', { ...at('Praha', venue), providerEventId: id, description: { cs: text.repeat(6) } });
  const both = select([hamlet('1', 'Národní divadlo', 'Činohra v režii prvního. '), hamlet('2', 'Divadlo Na Jezerce', 'Komorní verze druhého. ')], now, 'praha');
  assert.deepEqual(both.titles.map(t => t.slug).sort(), ['hamlet-divadlo-na-jezerce', 'hamlet-narodni-divadlo']);
  assert.deepEqual(both.aliases, [['hamlet', 'vsechny-akce']]);
  const one = select([hamlet('1', 'Národní divadlo', 'Činohra v režii prvního. ')], now, 'praha');
  assert.deepEqual([one.titles[0].slug, one.aliases], ['hamlet', [['hamlet-narodni-divadlo', 'hamlet']]]);
  const lines = withAliases('/akce/praha/* /akce-neni-v-nabidce/ 404\n', [one]).split('\n');
  assert.deepEqual(lines.slice(0, 2), ['/akce/praha/hamlet-narodni-divadlo/ /akce/praha/hamlet/ 302', '/akce/praha/* /akce-neni-v-nabidce/ 404']);
});

test('one show offered by two sellers in the same hall is one title', () => {
  const base = { ...at('Praha', 'Barokní refektář Emauzského kláštera'), providerEventId: '1' };
  const other = { ...at('Praha', 'Barokní sál Emauzského kláštera'), partner: 'smsticket', id: 'smsticket-9', sourceId: '9', description: { cs: 'Jiný text druhého prodejce. '.repeat(5) }, tickets: 'https://www.smsticket.cz/vstupenky/9?a_box=x' };
  const city = select([event('a', 'ABBA klasicky', '2027-01-12', base), event('b', 'ABBA klasicky', '2027-02-12', other)], now, 'praha');
  assert.equal(city.titles.length, 1);
  const doc = parse(renderTitlePage(shell, city, city.titles[0], { now }));
  assert.match(doc.querySelector('.title-dates').textContent, /ColosseumTicket[\s\S]*Ticket\.cz/);
});

test('Ticketmaster events appear in the list with a direct ticket link but get no page', () => {
  const city = select([event('a', 'Rusalka', '2027-01-12', at('Praha', 'Národní divadlo')), event('t', 'Arena Show', '2027-01-12', { ...at('Praha', 'O2 arena'), partner: 'ticketmaster',
    id: 'ticketmaster-t', tickets: '/.netlify/functions/tmOutbound?to=x', description: { cs: 'Ticket limit applies to this event. '.repeat(5) } })], now, 'praha');
  assert.deepEqual([city.listed.length, city.titles.map(t => t.slug)], [2, ['rusalka']]);
  const link = [...parse(renderTitleList(shell, city)).querySelectorAll('.title-az a')].find(a => a.textContent === 'Arena Show');
  assert.ok(link.rel.includes('sponsored') && link.getAttribute('href').includes('tmOutbound') && link.dataset.partner === 'ticketmaster');
});

test('Bratislava uses euros and is indexed in Czech and in the original Slovak', () => {
  const city = select([event('s', 'Nabucco', '2027-01-12', { ...at('Bratislava', 'SND', 'SK'), price: { min: 12.5, max: 40, currency: 'EUR' }, description: { sk: 'Slávna opera o túžbe po slobode znie v historickej budove divadla. '.repeat(3) },
    tickets: 'https://colosseumticket.sk/sk/podujatie/s?a_box=test' })], now, 'bratislava');
  const page = lang => parse(renderTitlePage(shell, city, city.titles[0], { now, lang }));
  assert.match(page('cs').querySelector('.detail-price').textContent, /Od 12,5\u00a0€/);
  assert.equal(page('cs').querySelector('.detail-editorial p').lang, 'sk');
  assert.equal(page('sk').querySelector('.detail-editorial p').lang, '');
  assert.equal(page('sk').querySelectorAll('link[hreflang]').length, 3);
  assert.match(page('en').querySelector('meta[name=robots]').content, /noindex/);
});

test('the whole theatre repertoire is translated into every language', () => {
  const [{ performances, texts }] = config.repertoires;
  const slugs = Object.keys(texts.en.titles).sort();
  assert.equal(slugs.length, 42);
  for (const lang of TITLE_LANGS.filter(code => code !== 'cs')) {
    assert.deepEqual(Object.keys(texts[lang].titles).sort(), slugs);
    for (const [slug, text] of Object.entries(texts[lang].titles)) {
      assert.ok(text.lead.length >= 40 && text.lead.length <= 280 && text.paragraphs[0].length >= 80, lang + ' ' + slug);
      if (lang !== 'en') assert.notEqual(text.lead, texts.en.titles[slug].lead);
    }
    for (const kind of new Set(Object.values(performances))) assert.ok(texts[lang].performance[kind], lang + ' ' + kind);
  }
  for (const slug of [...Object.keys(performances).filter(slug => slug !== 'elisabeth'), ...Object.keys(texts.cs.titles)]) assert.ok(slugs.includes(slug), slug);
});

test('a translated title shows both names, its language, and is indexed and searchable', () => {
  const stage = { ...at('Ostrava', 'Divadlo Antonína Dvořáka') };
  const city = select([event('l', 'Labutí jezero', '2027-01-12', stage), event('n', 'Nabucco', '2027-01-13', stage)]);
  const swan = parse(renderTitlePage(shell, city, city.titles[0], { now, lang: 'en' }));
  assert.equal(swan.querySelector('h1').textContent, 'Swan Lake (Labutí jezero)');
  assert.match(swan.title, /Swan Lake \(Labutí jezero\)/);
  assert.equal(swan.querySelectorAll('link[hreflang]').length, 7);
  assert.equal(swan.querySelector('.detail-editorial [lang]'), null);
  const nabucco = lang => parse(renderTitlePage(shell, city, city.titles[1], { now, lang }));
  assert.match(nabucco('de').querySelector('.detail-facts').textContent, /Auf Italienisch, mit tschechischen und englischen Übertiteln/);
  assert.match(nabucco('cs').querySelector('.detail-facts').textContent, /Italsky, s českými a anglickými titulky/);
  assert.equal(nabucco('hu').querySelector('h1').textContent, 'Nabucco');
  assert.match(parse(renderTitleList(shell, city, { lang: 'pl' })).querySelector('.title-az').textContent, /Labutí jezeroJezioro łabędzie · Divadlo/);
  assert.doesNotMatch(parse(renderTitlePage(shell, city, city.titles[0], { now })).querySelector('main').textContent, /Swan Lake/);
});

test('a namesake outside the theatre keeps the text of its seller', () => {
  const city = select([event('r', 'Requiem', '2027-01-12', at('Ostrava', 'Kostel svatého Václava'))]);
  const doc = parse(renderTitlePage(shell, city, city.titles[0], { now, lang: 'en' }));
  assert.match(doc.querySelector('meta[name=robots]').content, /noindex/);
  assert.equal(doc.querySelector('.detail-editorial p').lang, 'cs');
});

test('a show on tour names its other towns in every language and keeps different productions apart', async () => {
  const { TITLE_COPY: copy } = await import('../shared/title-pages-copy.js');
  const at = (id, title, town, date, extra = {}) => event(id, title, date, { location: { city: town, country: 'CZ' }, venue: { name: 'Sál ' + id }, ...extra });
  const story = { cs: 'Loupežník Lotrando putuje za princeznou Zubejdou a cestou potkává drvoštěpa, doktora a sultána v pohádkovém muzikálu.' };
  const other = { cs: 'Úplně jiná inscenace souboru z Kladna vypráví detektivní příběh ztraceného náhrdelníku a podezřelého komorníka.' };
  const events = [at('p', 'Lotrando - Plzeň', 'Plzeň', '2027-06-24', { description: story }), at('k', 'Lotrando - Kuks', 'Kuks', '2027-06-20', { description: story }), at('k2', 'Lotrando - Kuks', 'Kuks', '2027-06-21', { description: story }),
    at('b', 'Lotrando | Brno', 'Brno', '2027-07-01', { description: story }), at('x', 'Lotrando', 'Kladno', '2027-05-01', { description: other }),
    at('q', 'Hamlet', 'Plzeň', '2027-06-24', { providerEventId: 'same' }), at('r', 'Hamlet', 'Lednice', '2027-06-25', { providerEventId: 'same', description: { cs: 'Krátké' } })];
  const city = select(events, now, 'plzen'), page = city.titles.find(title => title.base.startsWith('lotrando')), hamlet = city.titles.find(title => title.slug === 'hamlet');
  assert.deepEqual(page.elsewhere.map(stop => [stop.city, stop.date, stop.slug]), [['Kuks', '2027-06-20', undefined], ['Brno', '2027-07-01', 'lotrando-brno']]);
  assert.deepEqual(hamlet.elsewhere.map(stop => stop.city), ['Lednice']);
  for (const lang of TITLE_LANGS) {
    const doc = parse(renderTitlePage(shell, city, page, { now, lang })), section = doc.querySelector('[data-title-elsewhere]');
    assert.equal(section.querySelector('h2').textContent, copy[lang].elsewhere);
    const [seller, own] = section.querySelectorAll('a');
    assert.ok(seller.rel.includes('sponsored') && seller.dataset.eventCity === 'Kuks' && seller.href.includes('a_box=test'));
    assert.equal(own.getAttribute('href'), (lang === 'cs' ? '' : '/' + lang) + '/akce/brno/lotrando-brno/');
    assert.equal(section.querySelectorAll('strong')[1].textContent, copy[lang].city.brno);
    // Other towns are an offer of their own, never dates of this page.
    assert.equal(doc.querySelectorAll('[data-landing-grid] li').length, 1);
  }
  assert.equal(new Set(TITLE_LANGS.map(lang => copy[lang].elsewhere)).size, 6);
  const graph = JSON.parse(parse(renderTitlePage(shell, city, page, { now })).querySelector('script[type="application/ld+json"]').textContent)['@graph'];
  assert.equal(graph.filter(item => item['@type'] === 'Event').length, 1);
  const late = parse(renderTitlePage(shell, city, page, { now: new Date('2027-06-22T12:00:00Z') }));
  assert.deepEqual([...late.querySelectorAll('[data-title-elsewhere] strong')].map(node => node.textContent), ['Brno']);
  assert.equal(parse(renderTitlePage(shell, city, { ...page, elsewhere: [] }, { now })).querySelector('[data-title-elsewhere]'), null);
});

test('a passed date in another town disappears from an open page', async () => {
  const { installElsewhereExpiry } = await import('../shared/title-pages.js');
  const { document } = new JSDOM(`<section data-title-elsewhere><ul><li data-expires="1">a</li><li data-expires="${Date.now() + 9e6}">b</li></ul></section>`).window;
  installElsewhereExpiry(document);
  assert.equal(document.querySelectorAll('li').length, 1);
  document.querySelector('li').dataset.expires = '1';
  installElsewhereExpiry(document);
  assert.equal(document.querySelector('section').hidden, true);
});

test('free seats are shown as words; a sold-out date has no purchase link and the page survives', () => {
  const seat = (id, date, seats) => event(id, 'Mamma Mia', date, { seats, seatsObservedAt: '2026-12-23T03:40:00Z', sourceMeta: { seatsStatus: 'available' }, price: { min: 100 + seats, max: 900, currency: 'CZK' } });
  const city = select([seat('a', '2027-01-12', 0), seat('b', '2027-01-13', 7), seat('c', '2027-01-14', 30), seat('d', '2027-01-15', 90)]);
  for (const lang of TITLE_LANGS) {
    const t = TITLE_COPY[lang], doc = parse(renderTitlePage(shell, city, city.titles[0], { lang, now }));
    assert.deepEqual([...doc.querySelectorAll('.title-stock')].map(x => x.textContent), [t.stock.last, t.stock.limited, t.stock.plentiful]);
    assert.equal(doc.querySelector('.title-dates li').textContent.includes(t.stock.sold_out), true);
    assert.equal(doc.querySelector('.title-dates li:first-child a'), null);
    assert.equal(doc.querySelectorAll('.title-buy').length, 3);
    assert.match(doc.querySelector('.detail-price').textContent, /107/);
    assert.match(doc.querySelector('[data-stock-at]').textContent, /4[:.]40/);
    assert.match(doc.querySelector('script[type="application/ld+json"]').textContent, /SoldOut/);
  }
  const sold = select([seat('a', '2027-01-12', 0)]), doc = parse(renderTitlePage(shell, sold, sold.titles[0], { now }));
  assert.equal(sold.titles[0].slug, 'mamma-mia');
  assert.equal(doc.querySelectorAll('.title-buy').length, 0);
  assert.ok(doc.querySelector('.title-all-sold'));
  assert.match(doc.querySelector('.detail-ticket a').textContent, /Ověřit u Colosseum/);
  assert.equal(doc.querySelector('link[rel=canonical]').href, 'https://ajsee.cz/akce/ostrava/mamma-mia/');
});

test('the nightly change of free seats is no new content for search engines', () => {
  const page = seats => { const city = select([event('a', 'Mamma Mia', '2027-01-12', { seats, seatsObservedAt: '2026-12-23T0' + (seats % 9) + ':40:00Z', sourceMeta: { seatsStatus: 'available' } })]);
    return readFingerprint(renderTitlePage(shell, city, city.titles[0], { now }), 'https://ajsee.cz/akce/ostrava/mamma-mia/'); };
  assert.equal(page(90), page(5));
  assert.notEqual(page(90), page(0));
});

test('old free seats disappear from a page left without a nightly build', () => {
  const at = new Date(Date.now() - 27 * 3600000).toISOString(), doc = parse(`<p data-stock-note data-stock-at="${Date.parse(at)}">x</p><span data-stock-note>y</span><b>z</b>`);
  installStockExpiry(doc);
  assert.equal(doc.querySelectorAll('[data-stock-note]').length, 0);
  assert.ok(doc.querySelector('b'));
});

test('the official name of a show is displayed and its address stays', () => {
  const page = select([event('a', 'MAMMA MIA', '2027-01-12'), event('b', 'Mamma Mia!', '2027-01-13')]).titles;
  assert.deepEqual(page.map(t => [t.slug, t.title, t.rows.length]), [['mamma-mia', 'Mamma Mia!', 2]]);
  assert.equal(select([event('c', 'Mamma Mia revival', '2027-01-12')]).titles[0].title, 'Mamma Mia revival');
});
