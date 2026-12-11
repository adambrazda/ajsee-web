import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchEvents } from '../src/api/eventsApi.js';
import { createEventSearchSession } from '../src/event-search-session.js';
import { legacyHandler as handler } from '../netlify/functions/ticketmasterEvents.js';
import { mapTicketmasterEvent } from '../src/adapters/ticketmaster.js';
import { eventCoordinates } from '../shared/geo/coordinates.js';

const raw = (id, city, cc, lat, lon, market = cc) => ({
  id, name: 'Fixture concert ' + id, url: 'https://www.ticketmaster.' + market.toLowerCase() + '/event/' + id,
  classifications: [{ segment: { name: 'Music' }, genre: { name: 'Rock' } }],
  dates: { start: { localDate: '2099-01-01', dateTime: '2099-01-01T19:00:00Z' } },
  _embedded: { venues: [{ name: 'Fixture Venue', city: { name: city }, country: { countryCode: cc },
    location: { latitude: lat, longitude: lon } }] }
});

test('foreign AI city radius passes adapter and real proxy without Czech market or exact-city filtering', async t => {
  const original = globalThis.fetch;
  const key = process.env.TM_API_KEY;
  process.env.TM_API_KEY = 'fixture-foreign-radius-key';
  t.after(() => {
    globalThis.fetch = original;
    if (key === undefined) delete process.env.TM_API_KEY; else process.env.TM_API_KEY = key;
    globalThis.__ajsee_tm_events_response_cache?.clear();
  });
  const inventory = [
    raw('vienna', 'Vienna', 'AT', '48.2082', '16.3738'),
    raw('neighbour', 'Schwechat', 'AT', '48.14', '16.48'),
    raw('border', 'Kittsee', 'AT', '48.09', '17.06'),
    raw('slovak', 'Devín', 'SK', '48.174', '16.98'),
    raw('far', 'Graz', 'AT', '47.07', '15.44'),
    raw('unknown', 'Vienna', 'AT', '', ''),
    raw('wrong-seller', 'Vienna', 'AT', '48.21', '16.37', 'DE')
  ];
  const requests = [];
  globalThis.fetch = async input => {
    const url = new URL(String(input), 'https://ajsee.test');
    if (url.pathname.includes('/.netlify/functions/ticketmasterEvents')) {
      const r = await handler({ httpMethod: 'GET', headers: {}, rawUrl: url.href,
        queryStringParameters: Object.fromEntries(url.searchParams) });
      return new Response(r.body, { status: r.statusCode, headers: r.headers });
    }
    if (url.pathname.endsWith('/events.json')) {
      requests.push(url);
      const q = url.searchParams;
      assert.equal(q.get('locale'), '*', 'wildcard must reach Discovery, not only the adapter');
      assert.equal(q.get('latlong'), '48.2082,16.3738');
      assert.equal(q.get('radius'), '32');
      assert.equal(q.get('unit'), 'miles');
      assert.equal(q.has('countryCode'), false);
      assert.equal(q.has('city'), false);
      return Response.json({ _embedded: { events: inventory },
        page: { number: 0, size: Number(q.get('size')), totalPages: 1, totalElements: inventory.length } });
    }
    if (/\/data\/(?:smsticket|colosseumticket)-events/.test(url.pathname)) {
      return Response.json({ events: [] });
    }
    if (url.pathname.endsWith('/event-cities.json')) return Response.json({ items: [] });
    throw new Error('Unexpected mocked route: ' + url.pathname);
  };
  // Kittsee fixture is just outside 50 km; the Slovak fixture is inside.
  const expected = new Set(['ticketmaster-vienna','ticketmaster-neighbour','ticketmaster-slovak']);
  for (const [locale, countryCode] of [['cs','CZ'], ['en','AT']]) {
    const session = createEventSearchSession({ locale, filters: { city: 'Vídeň', cityLabel: 'Vídeň',
      cityCountryCode: 'AT', countryCode, placeType: 'cityRadius', nearMeLat: 48.2082,
      nearMeLon: 16.3738, nearMeRadiusKm: 50, category: 'concert', sort: 'relevance' }, fetchBatch: fetchEvents });
    const result = await session.load(20);
    assert.deepEqual(new Set(result.events.map(x => x.id)), expected);
    assert.equal(result.incomplete, false);
    assert.equal(result.hasMore, false);
    assert.ok(result.events.every(x => x.tickets.includes('/.netlify/functions/tmOutbound?') && x.tickets === x.url));
  }
  assert.ok(requests.length >= 1);
});

test('geographic proxy ignores a leftover city/country filter while keeping exact radius and wildcard', async t => {
  const original = globalThis.fetch, key = process.env.TM_API_KEY;
  process.env.TM_API_KEY = 'fixture-foreign-radius-key';
  t.after(() => {
    globalThis.fetch = original;
    if (key === undefined) delete process.env.TM_API_KEY; else process.env.TM_API_KEY = key;
    globalThis.__ajsee_tm_events_response_cache?.clear();
  });
  const border = raw('proxy-border','Devín','SK','48.174','16.98');
  let calls = 0;
  globalThis.fetch = async input => {
    calls++;
    const q = new URL(input).searchParams;
    assert.equal(q.get('locale'), '*');
    assert.equal(q.has('city'), false);
    assert.equal(q.has('countryCode'), false);
    return Response.json({ _embedded: { events: [border] }, page: { totalPages: 1 } });
  };
  const r = await handler({ httpMethod: 'GET', headers: {}, queryStringParameters: {
    city: 'Vienna', countryCode: 'AT', countryStrategy: 'both',
    latlong: '48.2082,16.3738', radius: '50', unit: 'km', locale: '*', keyword: 'proxy-fixture'
  } });
  assert.equal(r.statusCode, 200);
  assert.equal(JSON.parse(r.body)._embedded.events[0].id, 'proxy-border');
  assert.equal(calls, 1);
});

test('Ticketmaster mapping never fabricates a coordinate from missing or invalid values', () => {
  for (const pair of [['', ''], [null, '16.3'], ['91','16.3'], ['48.2','181']]) {
    assert.equal(eventCoordinates(mapTicketmasterEvent(raw('invalid','Vienna','AT',...pair),'cs')), null);
  }
  assert.deepEqual(eventCoordinates(mapTicketmasterEvent(raw('zero','Fixture','AT','0','0'),'cs')), {lat:0,lon:0});
});
