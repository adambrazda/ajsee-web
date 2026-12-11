import test from 'node:test';
import assert from 'node:assert/strict';
import { legacyHandler as city, CITY_MAX_CALLS, CITY_MAX_IN_FLIGHT, CITY_CACHE_ENTRIES, CITY_CACHE_BYTES } from '../netlify/functions/ticketmasterCitySuggest.js';
import { legacyHandler as events, EVENTS_CACHE_ENTRIES, EVENTS_CACHE_BYTES } from '../netlify/functions/ticketmasterEvents.js';
import { storeBoundedCache, touchCache } from '../shared/bounded-ticketmaster-cache.js';
import { suggestCities } from '../src/city/suggestClient.js';

const req = (keyword, extra = {}) => ({ httpMethod: 'GET', headers: {},
  queryStringParameters: { keyword, ...extra } });
const venue = (name, countryCode = 'CZ') => ({ city: { name }, country: { countryCode },
  location: { latitude: '49.5', longitude: '16.5' } });
const venues = (...rows) => Response.json({ _embedded: { venues: rows } });
const items = r => JSON.parse(r.body).items;
function fixture(t, fetcher) {
  const old = globalThis.fetch;
  const keys = ['TM_API_KEY', 'TICKETMASTER_API_KEY'];
  const values = keys.map(k => process.env[k]);
  keys.forEach(k => { process.env[k] = 'fixture-stage-b-key'; });
  globalThis.fetch = fetcher;
  globalThis.__tm_city_cache.clear();
  globalThis.__ajsee_tm_events_response_cache.clear();
  Object.assign(globalThis.__ajsee_tm_events_rate_limit_state, { until: 0, reason: '', rateLimit: {} });
  t.after(() => {
    globalThis.fetch = old;
    keys.forEach((k,i) => { if (values[i] === undefined) delete process.env[k]; else process.env[k] = values[i]; });
    globalThis.__tm_city_cache.clear();
    globalThis.__ajsee_tm_events_response_cache.clear();
    Object.assign(globalThis.__ajsee_tm_events_rate_limit_state, { until: 0, reason: '', rateLimit: {} });
    suggestCities.__cache?.clear();
  });
}

test('known cities and exact countries use zero upstream requests and preserve coordinates and market', async t => {
  let calls = 0;
  fixture(t, async () => { calls++; return venues(); });
  for (const [keyword, cc] of [['Londýn','GB'], ['Vídeň','AT'], ['Paříž','FR'], ['Praha','CZ'], ['Warszawa','PL'], ['Salzburg','AT'], ['Salcburk','AT']]) {
    const r = await city(req(keyword, { locale: 'cs', countryCode: cc }));
    assert.equal(r.statusCode, 200);
    assert.ok(items(r).some(x => x.type === 'city' && x.countryCode === cc && Number.isFinite(x.lat) && Number.isFinite(x.lon)));
  }
  assert.equal(items(await city(req('France')))[0].type, 'country');
  assert.equal(items(await city(req('London', { countryCode: 'CZ' }))).length, 0);
  assert.equal(items(await city(req('Salzburg', { countryCode: 'CZ' }))).length, 0);
  assert.equal(calls, 0);
});

test('unknown city query has at most four upstream calls and preserves events fallback', async t => {
  const calls = [];
  fixture(t, async input => {
    const u = new URL(input);
    calls.push(u);
    return u.pathname.endsWith('/events.json')
      ? Response.json({ _embedded: { events: [{ _embedded: { venues: [venue('Fixtureville')] } }] } })
      : venues();
  });
  const result = await city(req('Fixtureville', { locale: 'cs' }));
  assert.equal(result.headers['x-ajsee-city-status'], 'complete');
  assert.equal(calls.length, CITY_MAX_CALLS);
  assert.ok(calls[0].searchParams.has('city'));
  assert.ok(calls[1].searchParams.has('keyword'));
  assert.ok(calls[2].pathname.endsWith('/events.json'));
  assert.ok(items(result).some(x => x.city === 'Fixtureville'));
  await city(req('Fixtureville', { locale: 'cs' }));
  assert.equal(calls.length, CITY_MAX_CALLS);
});

test('identical concurrent queries share upstream work; country scope order is canonical', async t => {
  let calls = 0;
  fixture(t, async () => { calls++; await new Promise(r => setTimeout(r, 5)); return venues(venue('Shareville')); });
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) =>
    city(req('Shareville', { size: '1', countryCode: i % 2 ? 'SK,CZ' : 'CZ,SK' }))));
  assert.equal(calls, 1);
  assert.ok(results.every(r => items(r)[0].city === 'Shareville'));
  await city(req('Shareville', { size: '1', countryCode: 'SK' }));
  assert.ok(calls > 1, 'different scope is not coalesced');
});

test('per-instance unique concurrent work is capped and overflow returns partial fallback', async t => {
  let release;
  const gate = new Promise(r => { release = r; });
  let calls = 0;
  fixture(t, async input => {
    calls++;
    await gate;
    return venues(venue(new URL(input).searchParams.get('city')));
  });
  const pending = Array.from({ length: CITY_MAX_IN_FLIGHT }, (_, i) => city(req('Loadville'+i, { size: '1' })));
  let settled;
  try {
    // The handler reserves its in-flight slot synchronously, but starts fetch
    // through nested microtasks (collect and withRequestDeadline).
    // Let all scheduled transport starts execute before asserting the count.
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls, CITY_MAX_IN_FLIGHT);
    const overflow = await city(req('Overflowville', { size: '1' }));
    assert.equal(overflow.headers['x-ajsee-city-status'], 'partial');
    assert.equal(calls, CITY_MAX_IN_FLIGHT, 'overflow must not call upstream');
  } finally {
    // Always drain outstanding work before fixture teardown, even if an
    // assertion fails. Otherwise the next test inherits occupied slots.
    release();
    settled = await Promise.allSettled(pending);
  }
  for (const [i, result] of settled.entries()) {
    assert.equal(result.status, 'fulfilled');
    assert.equal(result.value.headers['x-ajsee-city-status'], 'complete');
    assert.equal(items(result.value)[0].city, 'Loadville'+i);
  }
});

test('stalled response body is bounded, aborts, and incomplete lookup can recover', async t => {
  let signal;
  let calls = 0;
  fixture(t, async (_input, options) => {
    calls++; signal = options.signal;
    return { ok: true, status: 200, json: () => new Promise(() => {}) };
  });
  const start = performance.now();
  const r = await city(req('Stallville'));
  assert.equal(r.headers['x-ajsee-city-status'], 'partial');
  assert.ok(signal.aborted);
  assert.ok(performance.now() - start < 1800);
  assert.equal(calls, 1);
  globalThis.fetch = async () => venues(venue('Stallville'));
  assert.ok(items(await city(req('Stallville', { size: '1' }))).length);
  globalThis.fetch = async () => venues(venue('Stallville'));
  assert.ok(items(await city(req('Stallville'))).length, 'same query can recover');
});

test('partial results survive upstream failure and are not cached as complete', async t => {
  let calls = 0;
  fixture(t, async () => ++calls === 1 ? venues(venue('Partialville')) : new Response('', { status: 503 }));
  const r = await city(req('Partialville'));
  assert.equal(r.headers['x-ajsee-city-status'], 'partial');
  assert.ok(items(r).some(x => x.city === 'Partialville'));
  globalThis.fetch = async () => { calls++; return venues(venue('Partialville')); };
  assert.equal((await city(req('Partialville'))).headers['x-ajsee-city-status'], 'complete');
  assert.ok(calls > 2);
});

test('empty remote results are retryable, and invalid coordinates are not published', async t => {
  let calls = 0;
  fixture(t, async () => { calls++; return venues({ ...venue('Emptyville'), location: { latitude: '91', longitude: '0' } }); });
  const a = await city(req('Emptyville'));
  assert.deepEqual(items(a), []);
  const before = calls;
  globalThis.fetch = async () => { calls++; return venues(venue('Emptyville')); };
  assert.ok(items(await city(req('Emptyville'))).length);
  assert.ok(calls > before);
});

test('bounded cache evicts LRU, expired entries and oversized values', () => {
  const map = new Map(), policy = { maxEntries: 2, maxBytes: 240, expired: x => x.exp === 0 };
  storeBoundedCache(map, 'a', { exp: 1, body: 'a' }, policy);
  storeBoundedCache(map, 'b', { exp: 1, body: 'b' }, policy);
  touchCache(map, 'a', map.get('a'));
  storeBoundedCache(map, 'c', { exp: 1, body: 'c' }, policy);
  assert.deepEqual([...map.keys()], ['a','c']);
  storeBoundedCache(map, 'huge', { exp: 1, body: 'x'.repeat(1000) }, policy);
  assert.equal(map.has('huge'), false);
  map.get('a').exp = 0;
  storeBoundedCache(map, 'd', { exp: 1, body: 'd' }, policy);
  assert.equal(map.has('a'), false);
  assert.ok([...map.values()].reduce((s,x)=>s+x.cacheBytes,0) <= policy.maxBytes);
});

test('both server caches are wired to their bounded policies and event stale fallback survives fresh miss', async t => {
  fixture(t, async () => Response.json({ page: { totalPages: 0 } }));
  for (let i=0; i<EVENTS_CACHE_ENTRIES+3; i++) await events(req('Cacheevent'+i));
  const map = globalThis.__ajsee_tm_events_response_cache;
  assert.equal(map.size, EVENTS_CACHE_ENTRIES);
  assert.ok([...map.values()].reduce((s,x)=>s+x.cacheBytes,0) <= EVENTS_CACHE_BYTES);
  for (const entry of map.values()) entry.ts -= 6 * 60_000;
  globalThis.fetch = async () => new Response('', { status: 503 });
  const r = await events(req('Cacheevent'+(EVENTS_CACHE_ENTRIES+2)));
  assert.equal(r.headers['x-ajsee-cache'], 'stale-if-error');
  assert.equal(r.statusCode, 200);
  globalThis.fetch = async input => venues(venue(new URL(input).searchParams.get('city')));
  for (let i=0; i<CITY_CACHE_ENTRIES+3; i++) await city(req('Cachetown'+i, { size: '1' }));
  const cityCache = globalThis.__tm_city_cache;
  assert.equal(cityCache.size, CITY_CACHE_ENTRIES);
  assert.ok([...cityCache.values()].reduce((s,x)=>s+x.cacheBytes,0) <= CITY_CACHE_BYTES);
});

test('browser does not cache partial or empty remote payloads', async t => {
  let calls = 0;
  fixture(t, async input => {
    if (String(input) === '/data/event-cities.json') return Response.json({ items: [] });
    calls++;
    if (calls === 1) return Response.json({ items: [{ city: 'Clientville', countryCode: 'CZ' }] }, { headers: { 'x-ajsee-city-status': 'partial' } });
    if (calls === 2) return Response.json({ items: [] });
    return Response.json({ items: [{ city: 'Clientville', countryCode: 'CZ' }] });
  });
  const q = { keyword: 'Clientville', locale: 'cs', countryCodes: ['CZ'] };
  await suggestCities(q);
  await suggestCities(q);
  await suggestCities(q);
  await suggestCities(q);
  assert.equal(calls, 3);
});

test('429 stops the city lookup and new upstream work while local results remain available', async t => {
  let calls = 0;
  fixture(t, async () => { calls++; return new Response('', { status: 429, headers: { 'Retry-After': '60' } }); });
  assert.equal((await city(req('Limitville'))).headers['x-ajsee-city-status'], 'partial');
  assert.equal((await city(req('Anotherville'))).headers['x-ajsee-city-status'], 'partial');
  assert.equal(calls, 1);
  assert.ok(items(await city(req('London'))).some(x=>x.countryCode === 'GB'));
  assert.equal(calls, 1);
});
