import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { legacyHandler as events } from '../netlify/functions/ticketmasterEvents.js';
import { legacyHandler as city } from '../netlify/functions/ticketmasterCitySuggest.js';
import { validTicketmasterEventsQuery, validTicketmasterCityQuery } from '../shared/ticketmaster-api-security.js';

const key = 'fixture-private-key-for-api-security';
const request = (queryStringParameters = {}, headers = {}, httpMethod = 'GET', endpoint = 'ticketmasterEvents') => ({
  httpMethod, headers, queryStringParameters,
  rawUrl: 'https://deploy-preview-361--ajsee-demo.netlify.app/.netlify/functions/' + endpoint + '?' +
    new URLSearchParams(queryStringParameters)
});
const body = response => JSON.parse(response.body);
const payload = { _embedded: { events: [{ id: 'fixture-event' }] }, page: { totalPages: 1 } };
function fixture(t, fetcher) {
  const originalFetch = globalThis.fetch;
  const old = [process.env.TM_API_KEY, process.env.TICKETMASTER_API_KEY];
  process.env.TM_API_KEY = key;
  process.env.TICKETMASTER_API_KEY = key;
  globalThis.fetch = fetcher;
  globalThis.__ajsee_tm_events_response_cache?.clear();
  globalThis.__tm_city_cache?.clear();
  Object.assign(globalThis.__ajsee_tm_events_rate_limit_state, { until: 0, reason: '', rateLimit: {} });
  t.after(() => {
    globalThis.fetch = originalFetch;
    for (const [i, name] of ['TM_API_KEY', 'TICKETMASTER_API_KEY'].entries()) {
      if (old[i] === undefined) delete process.env[name]; else process.env[name] = old[i];
    }
    globalThis.__ajsee_tm_events_response_cache?.clear();
    globalThis.__tm_city_cache?.clear();
    Object.assign(globalThis.__ajsee_tm_events_rate_limit_state, { until: 0, reason: '', rateLimit: {} });
  });
}

test('both public proxies reject foreign and null origins and cross-site browser requests before upstream', async t => {
  fixture(t, async () => { assert.fail('Unexpected upstream request'); });
  for (const handler of [events, city]) {
    for (const headers of [{ Origin: 'https://other.example' }, { origin: 'null' },
      { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' },
      { origin: 'https://ajsee.cz' }]) {
      for (const method of ['GET', 'OPTIONS']) {
        const response = await handler(request({ keyword: 'London' }, headers, method));
        assert.equal(response.statusCode, 403);
        assert.equal(response.headers['access-control-allow-origin'], undefined);
      }
    }
  }
});

test('same-origin preview, direct server calls, and preflight retain their contracts without wildcard CORS', async t => {
  fixture(t, async () => Response.json(payload));
  for (const handler of [events, city]) {
    const q = { keyword: 'France' };
    const headers = { origin: 'https://deploy-preview-361--ajsee-demo.netlify.app', 'sec-fetch-site': 'same-origin' };
    for (const h of [headers, {}]) {
      const res = await handler(request(q, h));
      assert.equal(res.statusCode, 200);
      assert.equal(res.headers['access-control-allow-origin'], undefined);
      assert.equal(res.headers['cache-control'], 'no-store');
    }
    const options = await handler(request(q, headers, 'OPTIONS'));
    assert.equal(options.statusCode, 204);
    assert.equal(options.headers['access-control-allow-origin'], undefined);
    assert.equal((await handler(request(q, headers, 'POST'))).statusCode, 405);
  }
});

test('public diagnostic flags cannot bypass a populated cache or expose debug payloads', async t => {
  let calls = 0;
  fixture(t, async () => { calls++; return Response.json(payload); });
  await events(request({ keyword: 'fixture-cache' }));
  for (const flag of ['forceUpstream', 'bypassCache', 'noCache', 'debug', 'ajseeDebug']) {
    const r = await events(request({ keyword: 'fixture-cache', [flag]: '1' }));
    assert.equal(r.statusCode, 200);
    assert.equal(r.headers['x-ajsee-cache'], 'fresh');
    assert.equal(body(r)._ajseeDebug, undefined);
  }
  assert.equal(calls, 1);
});

test('public diagnostic flags cannot bypass a provider cooldown after 429', async t => {
  let calls = 0;
  fixture(t, async () => { calls++; return new Response('private upstream details', { status: 429, headers: { 'Retry-After': '60' } }); });
  const first = await events(request({ keyword: 'limit-first' }));
  assert.equal(first.headers['x-ajsee-rate-limit-active'], '1');
  for (const flag of ['forceUpstream', 'bypassCache', 'noCache', 'debug', 'ajseeDebug']) {
    const r = await events(request({ keyword: 'limit-next', [flag]: '1' }));
    assert.equal(body(r)._ajseeProxy.upstreamStatus, 429);
    assert.equal(r.headers['x-ajsee-rate-limit-active'], '1');
    assert.ok(!r.body.includes('private upstream details'));
  }
  assert.equal(calls, 1);
});

test('invalid inputs are rejected before consuming Ticketmaster quota', async t => {
  fixture(t, async () => { assert.fail('Unexpected upstream request'); });
  for (const q of [{ size: '201' }, { page: '20', size: '50' }, { page: '-1' },
    { latlong: '91,14' }, { latlong: ',14' }, { radius: '999999' }, { unit: 'invalid' },
    { dateFrom: '2026-02-30' }, { dateFrom: '2026-12-12', dateTo: '2026-12-11' },
    { localStartDateTime: '2099-01-01T25:00:00,9999-12-31T23:59:59' },
    { keyword: 'a'.repeat(201) }, { countryCode: 'CZ<script>' }, { locale: 'invalid' }]) {
    assert.equal((await events(request(q))).statusCode, 400, JSON.stringify(q));
  }
  for (const q of [{ keyword: 'a'.repeat(161) }, { size: 'NaN' }, { countryCode: 'not-a-code' }]) {
    assert.equal((await city(request(q))).statusCode, 400);
  }
});

test('valid global search, local date boundaries, multilingual cities, cursor and fractional radius are preserved', () => {
  for (const q of [{ keyword: 'Céline Dion', locale: '*' }, { city: 'Łódź', countryCode: 'PL', locale: 'pl-pl' },
    { page: '19', size: '50', paginationMode: 'cursor', includeTBA: 'yes', includeTBD: 'yes',
      localStartDateTime: '2099-01-01T00:00:00,9999-12-31T23:59:59', startDateTime: '2099-01-01T18:00:00.000Z' },
    { latlong: '48.849,17.132', radius: '300', unit: 'km' }, { latlong: '0,0', radius: '6.3', unit: 'miles' },
    { dateFrom: '15.6.2099', dateTo: '2099-06-16' }]) assert.ok(validTicketmasterEventsQuery(q), JSON.stringify(q));
  assert.ok(validTicketmasterCityQuery({ keyword: 'Paříž', locale: 'cs', size: '100', countryCode: 'CZ,SK,FR,GB' }));
});

test('upstream failures expose only safe errors, including the pagination recovery code', async t => {
  fixture(t, async () => Response.json({ errors: [{ code: 'DIS1035', message: key }, { code: key }] }, { status: 400 }));
  const r = await events(request({ keyword: 'paging-error' }));
  assert.equal(r.statusCode, 400);
  assert.deepEqual(body(r).errors, [{ code: 'DIS1035' }]);
  assert.ok(!r.body.includes(key));
  globalThis.fetch = async () => { throw new Error('https://upstream.example/?apikey=' + key); };
  const failed = await events(request({ keyword: 'network-error' }));
  assert.equal(failed.statusCode, 500);
  assert.ok(!failed.body.includes(key));
  globalThis.fetch = async () => Response.json({ message: key });
  const echoed = await events(request({ keyword: 'echoed-secret' }));
  assert.equal(echoed.statusCode, 502);
  assert.ok(!echoed.body.includes(key));
});

test('cache separates local country filtering even when upstream city URLs are identical', async t => {
  let calls = 0;
  fixture(t, async () => { calls++; return Response.json({ _embedded: { events: ['CZ', 'SK'].map(countryCode => ({
    id: countryCode, _embedded: { venues: [{ country: { countryCode } }] }
  })) }, page: { totalPages: 1 } }); });
  for (const cc of ['CZ', 'SK']) {
    const r = await events(request({ city: 'Shared fixture city', countryCode: cc, countryStrategy: 'local' }));
    assert.deepEqual(body(r)._embedded.events.map(x => x.id), [cc]);
  }
  assert.equal(calls, 2);
});

test('historical diagnostic uses environment credentials and function wildcard CORS is removed', () => {
  const diagnostic = readFileSync(new URL('../src/ticketmaster-test.js', import.meta.url), 'utf8');
  assert.match(diagnostic, /const API_KEY = process\.env\.TM_API_KEY \|\| process\.env\.TICKETMASTER_API_KEY/);
  assert.doesNotMatch(diagnostic, /const API_KEY\s*=\s*['"]/);
  const toml = readFileSync(new URL('../netlify.toml', import.meta.url), 'utf8');
  assert.doesNotMatch(toml, /for = "\/\.netlify\/functions\/\*"[\s\S]{0,150}Access-Control-Allow-Origin\s*=\s*"\*"/);
});
