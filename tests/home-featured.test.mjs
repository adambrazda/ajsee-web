import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { entryFunction } from './helpers/entry-function.mjs';
import { isHomeDiscovery } from '../src/home-discovery.js';
import { selectHomeFeaturedEvents, buildHomeFeaturedPool, isHomeFeaturedEligible, homeFeaturedBucket } from '../src/home-featured-selection.js';
import { collectHomeFeaturedSources, createHomeFeaturedSnapshot, normalizeHomeFeaturedLocalEvent, fetchHomeFeaturedJson } from '../shared/home-featured-source.js';
import { renderHomeFeaturedMarkup, loadHomeFeaturedSnapshot } from '../src/home-featured.js';
import { createHomeFeaturedHandler } from '../netlify/functions/home-featured.js';
import { createHomeFeaturedRefresh } from '../netlify/functions/home-featured-refresh.js';
import { FEATURED_EVENT_STORE, prepareHomeFeaturedPublication, publishFeaturedPages } from '../shared/event-details/featured.js';

const now = new Date('2099-01-01T12:00:00Z');
const make = (id, bucket = 'concert', extra = {}) => ({ id, title: 'Event ' + id, partner: 'smsticket',
  date: '2099-01-10', time: '19:00', datetime: '2099-01-10T19:00:00',
  location: { city: 'Brno', country: 'CZ' }, venue: { name: 'Venue', city: 'Brno' },
  image: 'https://www.smsticket.cz/cdn/events/image.jpg',
  types: [bucket === 'concert' ? 'Koncert' : bucket === 'stage' ? 'Divadlo' : bucket === 'festival' ? 'Festival' : 'Sport'],
  categories: [bucket === 'stage' ? 'Představení' : bucket === 'sport' ? 'Sport' : 'Hudba'],
  tickets: 'https://www.smsticket.cz/vstupenky/' + id + '?a_box=preserved',
  taxonomy: { domains: [bucket === 'stage' ? 'stage' : bucket === 'sport' ? 'sport' : 'music'],
    eventTypes: [bucket === 'festival' ? 'festival' : bucket], genres: bucket === 'festival' ? ['rock'] : [] }, ...extra });

test('recommendations are distinct titles and balance the available live categories', () => {
  const events = [make('c1'), make('c2'), make('s1', 'stage'), make('s2', 'stage'), make('sport', 'sport'),
    make('f', 'festival'), make('repeat', 'concert', { title: 'EVENT C1', location: { city: 'Praha', country: 'CZ' } })];
  const chosen = selectHomeFeaturedEvents(events, {}, { now });
  assert.equal(chosen.length, 6);
  assert.equal(new Set(chosen.map(event => String(event.title).toLowerCase())).size, 6);
  assert.deepEqual(chosen.map(homeFeaturedBucket), ['concert', 'concert', 'stage', 'stage', 'sport', 'festival']);
  assert.equal(chosen[0], events[0]);
  assert.ok(chosen.every(event => event.tickets.endsWith('a_box=preserved')));
});

test('redaction selects the next eligible performance and automatically drops an expired pin', () => {
  const pin = { provider: 'colosseumticket', providerEventId: 'pin' };
  const base = { partner: 'colosseumticket', providerEventId: 'pin', title: 'Pinned show', tickets: 'https://colosseumticket.cz/cs/udalost/pin?a_box=keep' };
  const events = [make('expired', 'stage', { ...base, date: '2099-01-01', datetime: '2099-01-01T19:00:00' }),
    make('next', 'stage', { ...base, date: '2099-01-04', datetime: '2099-01-04T19:00:00' }), make('later', 'stage', { ...base, date: '2099-01-06', datetime: '2099-01-06T19:00:00' }),
    ...Array.from({ length: 7 }, (_, index) => make('regular' + index))];
  const pool = buildHomeFeaturedPool(events, { editorial: [pin] }, { now });
  assert.equal(selectHomeFeaturedEvents(pool, {}, { now })[0].id, 'next');
  assert.equal(selectHomeFeaturedEvents(pool, {}, { now: new Date('2099-01-05T12:00:00Z') })[0].id, 'later');
});

test('invalid, started, canceled, postponed, undated and supplementary listings never become tips', () => {
  for (const extra of [{ datetime: '2099-01-01T11:00:00', date: '2099-01-01' },
    { saleStatus: 'cancelled' }, { saleStatus: 'canceled' }, { saleStatus: 'postponed' },
    { dateAvailability: { dateTBA: true } }, { title: 'Parking pass' }, { image: '' },
    { tickets: 'https://smsticket.cz/vstupenky/1' }, { tickets: 'javascript:alert(1)' },
    { tickets: 'https://other.test/?a_box=keep' }, { location: { country: 'CZ' } }]) {
    assert.equal(isHomeFeaturedEligible(make('bad', 'concert', extra), { now }), false, JSON.stringify(extra));
  }
  assert.equal(isHomeFeaturedEligible(make('valid'), { now }), true);
  assert.equal(homeFeaturedBucket(make('dolls', 'festival', { taxonomy: { domains: ['experience'], eventTypes: ['festival'] } })), '');
});

test('unknown sales availability never becomes a sold-out claim, and offsale remains neutral', () => {
  assert.equal(isHomeFeaturedEligible(make('neutral', 'concert', { saleStatus: 'offsale', availability: null, seats: 0 }), { now }), true);
  const { markup } = renderHomeFeaturedMarkup({ policy: {}, events: [make('neutral', 'concert', { saleStatus: 'offsale', seats: 0 })] }, 'cs', { now });
  assert.doesNotMatch(markup, /event-sold-badge|Vyprodáno/);
});

test('an anomalous one-crown tariff is excluded from recommendations and normal source ranges remain intact', () => {
  assert.equal(isHomeFeaturedEligible(make('special', 'concert', { price: { min: 1, max: 2590, currency: 'CZK' } }), { now }), false);
  const event = normalizeHomeFeaturedLocalEvent(make('ordinary', 'concert', { partner: 'colosseumticket',
    tickets: 'https://colosseumticket.cz/cs/udalost/ordinary?a_box=keep', priceFrom: '890 - 2590 Kč',
    price: { min: 890, max: 2590, currency: 'CZK' }, priceOptions: [{ amount: 890, currency: 'CZK' }] }));
  const { markup } = renderHomeFeaturedMarkup({ events: [event], policy: {} }, 'cs', { now });
  assert.ok(markup.includes('890') && markup.includes('2&nbsp;590') || markup.includes('2 590'));
  assert.doesNotMatch(markup, /Od 890/);
});

test('foreign quota is respected without starving an available domestic category', () => {
  const foreign = [make('foreign1', 'sport', { location: { city: 'Vienna', country: 'AT' }, homeFeatured: { providerRelevance: 1 } }),
    make('foreign2', 'festival', { location: { city: 'Vienna', country: 'AT' }, homeFeatured: { providerRelevance: 1 } })];
  const events = [...foreign, make('localfestival', 'festival'), make('localmusic'), make('localmusic2'), make('localstage', 'stage'), make('localstage2', 'stage')];
  const chosen = selectHomeFeaturedEvents(events, { maxForeign: 1 }, { now });
  assert.equal(chosen.filter(event => event.location.country !== 'CZ').length, 1);
  assert.ok(chosen.some(event => event.id === 'localfestival'));
});

test('Ticketmaster cards retain the server outbound route and provider a_box links stay exact', () => {
  const destination = 'https://ticketmaster.cz/event/test?camefrom=preserved';
  const event = make('tm', 'concert', { partner: 'ticketmaster', tickets: '/.netlify/functions/tmOutbound?to=' + encodeURIComponent(destination) });
  const { markup } = renderHomeFeaturedMarkup({ events: [event, make('sms')], policy: {} }, 'en', { now });
  const dom = new JSDOM(markup, { url: 'https://ajsee.test/' });
  const tm = dom.window.document.querySelector('[data-partner="ticketmaster"]');
  const sms = dom.window.document.querySelector('[data-partner="smsticket"]');
  assert.equal(new URL(tm.href).pathname, '/.netlify/functions/tmOutbound');
  assert.equal(new URL(tm.href).searchParams.get('to'), destination);
  assert.equal(sms.getAttribute('href'), 'https://www.smsticket.cz/vstupenky/sms?a_box=preserved');
  for (const link of [tm, sms]) assert.ok(link.relList.contains('sponsored'));
  dom.window.close();
});

test('an unavailable provider is disclosed in the snapshot while other sources remain usable', async () => {
  const feed = { events: Array.from({ length: 8 }, (_, index) => make('sms' + index)), syncedAt: now.toISOString() };
  const requested = [];
  const sources = await collectHomeFeaturedSources({ localFeeds: { smsticket: feed }, now,
    fetchJson: async url => { requested.push(String(url)); throw new Error('Unavailable'); } });
  const snapshot = createHomeFeaturedSnapshot(sources, {}, { now });
  assert.equal(snapshot.sources.smsticket.state, 'ok');
  assert.equal(snapshot.sources.colosseumticket.state, 'unavailable');
  assert.ok(snapshot.events.length >= 6);
  assert.ok(requested.some(url => url.includes('startDateTime=2099-01-02T12%3A00%3A00Z')));
  assert.ok(requested.every(url => !url.includes('apikey=')));
});

test('fresh inline recommendations need no network at all', async () => {
  const snapshot = { version: 1, generatedAt: now.toISOString(), policy: {}, events: [make('one')] };
  const dom = new JSDOM('<script id="home-featured-data" type="application/json"></script>');
  dom.window.document.querySelector('script').textContent = JSON.stringify(snapshot);
  const result = await loadHomeFeaturedSnapshot(dom.window.document, { now: +now,
    fetchImpl: () => { throw new Error('Initial homepage must not fetch a source'); } });
  assert.deepEqual(result, snapshot);
  dom.window.close();
});

test('homepage recommendations return before the complete listing fetch, while active search uses it', async () => {
  for (const filters of [{ category: 'all', maxPrice: null }, { city: 'Hodonín' }]) {
    const dom = new JSDOM('<h2 data-home-events-title></h2><div id="eventsList"></div>');
    let listingRequests = 0;
    const render = entryFunction('home-entry.js', 'renderEvents', {
      _lastSearchResult: null, _lastFetchSig: '', homeSearchRequested: false,
      document: dom.window.document, window: dom.window, isHome: () => true, isHomeDiscovery,
      t: (key, fallback) => fallback, setBusy() {}, loadHomeFeaturedSnapshot: async () => ({ events: [], policy: {} }),
      renderHomeFeaturedMarkup: () => ({ events: [], markup: '' }), ensureSharedEventGridStyles() {}, esc: String,
      wireHomeEventCards() {}, wireSharedEventImageFraming() {}, wireSharedEventCardAnalytics() {},
      buildApiFilters: value => value, makeFetchSig: () => 'search', pagination: { page: 1, perPage: 12 },
      fetchHomeEventsForRender: async () => { listingRequests++; throw new Error('Stop after observing the search request'); }
    });
    await render('cs', filters);
    assert.equal(listingRequests, filters.city ? 1 : 0);
    dom.window.close();
  }
});

test('all six locales name the recommendation block consistently and initial delays are removed', () => {
  for (const lang of ['cs', 'en', 'de', 'sk', 'pl', 'hu']) {
    const source = JSON.parse(readFileSync(new URL('../src/locales/' + lang + '.json', import.meta.url), 'utf8'));
    const published = JSON.parse(readFileSync(new URL('../public/locales/' + lang + '.json', import.meta.url), 'utf8'));
    for (const key of ['home.events.title', 'home.events.intro', 'home.events.searchIntro', 'home.events.empty']) {
      assert.ok(source[key]); assert.equal(source[key], published[key]);
    }
  }
  const entry = readFileSync(new URL('../src/home-entry.js', import.meta.url), 'utf8');
  assert.doesNotMatch(entry, /setTimeout\(armInitialHomeEventsRender|setTimeout\(runInitialHomeEventsRender/);
});

test('the public snapshot endpoint serves cached or bundled data without invoking provider APIs', async () => {
  const fallback = { version: 1, generatedAt: '2099-01-01T00:00:00Z', events: Array.from({ length: 6 }, (_, index) => make('a' + index)) };
  const updated = { ...fallback, generatedAt: '2099-01-02T00:00:00Z' };
  const handler = createHomeFeaturedHandler({ fallback, getStoreFn: () => ({ get: async () => updated }) });
  assert.deepEqual(await (await handler(new Request('https://ajsee.test/', { method: 'GET' }))).json(), updated);
  assert.equal((await handler(new Request('https://ajsee.test/', { method: 'POST' }))).status, 405);
  const unavailable = createHomeFeaturedHandler({ fallback, getStoreFn: () => { throw new Error('Store unavailable'); } });
  assert.deepEqual(await (await unavailable(new Request('https://ajsee.test/'))).json(), fallback);
});

test('scheduled refresh cannot replace a good cached snapshot with a failed or insufficient source collection', async () => {
  const events = Array.from({ length: 8 }, (_, index) => make('event' + index));
  const writes = [];
  const deps = { now: () => now, getStoreFn: ({ name }) => ({
    getWithMetadata: async () => null,
    setJSON: async (key, body, options) => { writes.push({ name, key, body, options }); return { modified: true }; },
    set: async (key, body, options) => { writes.push({ name, key, body:JSON.parse(body), options }); return { modified:true,etag:'new' }; }
  }) };
  await createHomeFeaturedRefresh({ ...deps, collectSources: async () => ({ events, sources: { smsticket: { state: 'unavailable' } } }) })();
  assert.equal(writes.length, 0);
  await createHomeFeaturedRefresh({ ...deps, collectSources: async () => ({ events: events.slice(0, 2), sources: { smsticket: { state: 'ok' } } }) })();
  assert.equal(writes.length, 0);
  await createHomeFeaturedRefresh({ ...deps, collectSources: async () => ({ events, sources: { smsticket: { state: 'ok' } } }) })();
  const pageWrites = writes.slice(0, -1);
  assert.ok(pageWrites.every(write => write.name === FEATURED_EVENT_STORE && write.options.onlyIfNew));
  assert.deepEqual(pageWrites.filter(write => events.some(event => event.id === write.body.id)).map(write => write.body.id),
    events.slice(0, 6).map(event => event.id));
  assert.equal(writes.at(-1).name, 'home-featured-v1');
  assert.deepEqual(writes.at(-1).body.recommendedIds, events.slice(0, 6).map(event => event.id));
});

test('only the published selection gets own links, localized on the homepage', () => {
  const events = Array.from({ length: 8 }, (_, i) => make('event' + i, 'concert', { time: '', dateAvailability: { noSpecificTime: true } }));
  const input = createHomeFeaturedSnapshot({ events, sources: { smsticket: { observedAt: now.toISOString() } } }, {}, { now });
  const { snapshot, pages } = prepareHomeFeaturedPublication(input);
  assert.equal(pages.length, 6);
  assert.equal(pages[0].startDate, '2099-01-10');
  assert.deepEqual(pages.map(page => page.id), snapshot.recommendedIds);
  assert.ok(events.slice(6).every(event => !Object.hasOwn(snapshot.detailSlugs, event.id)));
  const home = renderHomeFeaturedMarkup(snapshot, 'sk', { now });
  assert.deepEqual(home.events.map(event => event.__ajseeDetailHref), pages.map(page => '/sk/udalosti/' + page.slug + '/'));
  const catalogue = renderHomeFeaturedMarkup(snapshot, 'sk', { now, withDetailLinks: false });
  assert.ok(catalogue.events.every(event => event.__ajseeDetailHref === ''));
  assert.doesNotMatch(catalogue.markup, /href="\/sk\/udalosti\//);
});

test('editorial home tips exclude balls, workshops, non-spectator sport and ticket package variants',()=>{
  for(const [title,types] of [['Veslařský ples',['gala']],['Sportovní galavečer',['gala']],
    ['Kurz servisu lyží',['workshop']],['Jóga s brunchem',[]],['HC Sparta Praha – Kladno s burgerem',['competition']]]){
    assert.equal(isHomeFeaturedEligible(make('excluded','sport',{title,taxonomy:{domains:['sport'],eventTypes:types}}),{now}),false,title);
  }
  assert.equal(isHomeFeaturedEligible(make('ball','concert',{title:'Maturitní ples gymnázia'}),{now}),false);
  assert.equal(homeFeaturedBucket(make('box','sport',{title:'BOX Lucerna',taxonomy:{domains:['sport'],eventTypes:[]}})),'sport');
  assert.equal(homeFeaturedBucket(make('fmx','sport',{title:'FMX Gladiator Games',taxonomy:{domains:['sport'],eventTypes:['show']}})),'sport');
  assert.equal(homeFeaturedBucket(make('match','sport',{title:'HC Sparta Praha – Kladno',taxonomy:{domains:['sport'],eventTypes:['competition']}})),'sport');
});


test('featured market collection is sequential and preserves the preview public lane', async () => {
  const calls = [];
  let active = 0;
  const r = await collectHomeFeaturedSources({
    apiKey: 'fixture-key', quotaLane: 'public',
    fetchJson: async (url, opts) => {
      const u = new URL(url);
      if (u.hostname !== 'app.ticketmaster.com') return { events: [] };
      assert.equal(opts.quotaLane, 'public');
      assert.equal(active, 0);
      active++;
      calls.push(u.searchParams.get('countryCode'));
      await new Promise(resolve => setImmediate(resolve));
      active--;
      return { _embedded: { events: [] } };
    }
  });
  assert.deepEqual(calls, ['CZ','SK','AT']);
  for (const cc of calls) assert.equal(r.sources['ticketmaster-'+cc].state,'ok');
});

test('preview featured transport can wait through repeated explicit pace denials without claiming maintenance reserve', async t => {
  const old = globalThis.fetch;
  const env = { AJSEE_TM_QUOTA_MODE: 'enforce', AJSEE_TM_QUOTA_REDIS_URL: 'https://fixture.upstash.io',
    AJSEE_TM_QUOTA_REDIS_TOKEN: 'fixture-only-not-secret' };
  const names = Object.keys(env), saved = names.map(k => process.env[k]);
  Object.assign(process.env, env);
  t.after(() => {
    globalThis.fetch = old;
    names.forEach((k,i) => saved[i] === undefined ? delete process.env[k] : process.env[k] = saved[i]);
  });
  let grants = 0, upstream = 0;
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), 'https://fixture.upstash.io');
    const cmd = JSON.parse(init.body);
    assert.equal(cmd[4], 'public');
    return Response.json({ result: ++grants <= 2 ? [0,'pace',650] : [1,'granted',0] });
  };
  const response = await fetchHomeFeaturedJson('https://app.ticketmaster.com/discovery/v2/events.json?apikey=fixture-key', {
    quotaLane: 'public',
    fetchImpl: async () => { upstream++; return Response.json({ page: { totalPages: 0 } }); }
  });
  assert.equal(response.page.totalPages,0);
  assert.equal(grants,3);
  assert.equal(upstream,1);
});

 test('homepage snapshot handles uncertain acknowledgements without repeating writes', async()=>{
  const events=Array.from({length:8},(_,i)=>make('safe'+i));
  for(const scenario of ['normal','missing','lost','conflict','read-failure','newer','invalid-etag','detail-failure']){
    let entry={data:{generatedAt:'2098-01-01T00:00:00Z'},etag:'old'}, writes=0, details=0;
    if(scenario==='newer') entry.data.generatedAt='2099-01-02T00:00:00Z';
    if(scenario==='invalid-etag') entry.etag='';
    const home={async getWithMetadata(_key,opts){if(opts.type==='text'&&scenario==='read-failure')throw Error('offline');return entry;},async set(_key,body,opts){writes++;assert.equal(opts.onlyIfMatch,'old');assert.ok(details>0);if(scenario==='conflict'||scenario==='read-failure')return {modified:false};entry={data:body,metadata:opts.metadata,etag:'new'};return scenario==='normal'?{modified:true,etag:'new'}:scenario==='missing'?{modified:true,etag:''}:{modified:false};}};
    const run=createHomeFeaturedRefresh({now:()=>now,collectSources:async()=>({events,sources:{smsticket:{state:'ok'}}}),getStoreFn:({name})=>name==='home-featured-v1'?home:{async getWithMetadata(){return null;},async set(){details++;if(scenario==='detail-failure')throw Error('detail failed');return {modified:true,etag:'detail-new'};}}});
    if(['conflict','read-failure','invalid-etag','detail-failure'].includes(scenario))await assert.rejects(run(),/uncertain write|Invalid homepage snapshot ETag/);else await run();
    assert.equal(writes,['newer','invalid-etag','detail-failure'].includes(scenario)?0:1,scenario);
    if(['newer','invalid-etag'].includes(scenario))assert.equal(details,0);
  }
});

 test('featured details stop on uncertainty, recover acknowledgement and preserve newer records',async()=>{
  const page={slug:'tip-fixture',id:'fixture',startDate:'2099-01-10',status:'scheduled',lastVerifiedAt:now.toISOString(),tickets:'https://www.smsticket.cz/vstupenky/fixture?a_box=preserved'};
  for(const scenario of ['normal','lost','missing','conflict','newer','invalid','partial','rescheduled']){
    const entries=new Map(),calls=[];
    if(['newer','invalid','rescheduled'].includes(scenario))entries.set(page.slug,{data:JSON.stringify({...page,startDate:'2099-01-09',lastVerifiedAt:scenario==='newer'?'2099-01-02T00:00:00Z':'2098-01-01T00:00:00Z'}),etag:scenario==='invalid'?'':'old'});
    const store={async getWithMetadata(key,opts){const e=entries.get(key);return e?{...e,data:opts.type==='text'?e.data:JSON.parse(e.data)}:null;},async set(key,body,opts){calls.push({key,opts});if(scenario==='conflict'||(scenario==='partial'&&calls.length===2))return {modified:false};entries.set(key,{data:body,metadata:opts.metadata,etag:'new'});return scenario==='lost'?{modified:false}:scenario==='missing'?{modified:true,etag:''}:{modified:true,etag:'new'};}};
    const pages=[page,{...page,slug:'tip-second'},{...page,slug:'tip-third'}];
    if(['conflict','invalid','partial'].includes(scenario))await assert.rejects(publishFeaturedPages(store,pages),/uncertain write|Invalid featured detail ETag/);else await publishFeaturedPages(store,pages);
    assert.equal(calls.length,({conflict:1,invalid:0,partial:2,newer:2})[scenario]??3,scenario);
    if(scenario==='partial'){assert.ok(entries.has(page.slug));assert.ok(!entries.has('tip-third'));}
    if(scenario==='rescheduled'){assert.equal(calls[0].opts.onlyIfMatch,'old');const saved=JSON.parse(entries.get(page.slug).data);assert.equal(saved.previousStartDate,'2099-01-09');assert.equal(saved.status,'rescheduled');assert.equal(saved.tickets,page.tickets);}
    if(scenario==='newer')assert.equal(JSON.parse(entries.get(page.slug).data).lastVerifiedAt,'2099-01-02T00:00:00Z');
  }
});

test('featured details retry after a concurrent writer and keep the original date',async()=>{
  const page={slug:'tip-race',id:'race',startDate:'2099-01-10',status:'scheduled',lastVerifiedAt:now.toISOString()};
  let entry=null,writes=0;
  const store={
    async getWithMetadata(_key,opts){return entry?{...entry,data:opts.type==='text'?entry.data:JSON.parse(entry.data)}:null;},
    async set(_key,body,opts){
      if(++writes===1){entry={data:JSON.stringify({...page,startDate:'2099-01-09',lastVerifiedAt:'2098-01-01T00:00:00Z'}),etag:'other'};return {modified:false};}
      assert.equal(opts.onlyIfMatch,'other');entry={data:body,metadata:opts.metadata,etag:'mine'};return {modified:true,etag:'mine'};
    }
  };
  await publishFeaturedPages(store,[page]);
  assert.equal(writes,2);
  const saved=JSON.parse(entry.data);assert.equal(saved.previousStartDate,'2099-01-09');assert.equal(saved.status,'rescheduled');
});
