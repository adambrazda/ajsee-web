import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchEvents } from '../src/adapters/ticketmaster.js';
import { legacyHandler as handler } from '../netlify/functions/ticketmasterEvents.js';
import { matchesEventDiscoveryFilters } from '../src/taxonomy/event-filtering.js';

test('GB discovery uses the working locale while preserving city, category, currency and affiliate routing', async t => {
  const original = globalThis.fetch;
  const key = process.env.TM_API_KEY;
  const mode = process.env.AJSEE_TM_QUOTA_MODE;
  process.env.TM_API_KEY = 'fixture-gb-locale-key';
  process.env.AJSEE_TM_QUOTA_MODE = 'off';
  t.after(() => {
    globalThis.fetch = original;
    if (key === undefined) delete process.env.TM_API_KEY; else process.env.TM_API_KEY = key;
    if (mode === undefined) delete process.env.AJSEE_TM_QUOTA_MODE; else process.env.AJSEE_TM_QUOTA_MODE = mode;
    globalThis.__ajsee_tm_events_response_cache?.clear();
  });
  const requests = [];
  globalThis.fetch = async input => {
    const url = new URL(String(input), 'https://ajsee.test');
    if (url.pathname === '/.netlify/functions/ticketmasterEvents') {
      const r = await handler({ httpMethod: 'GET', headers: {}, rawUrl: url.href,
        queryStringParameters: Object.fromEntries(url.searchParams) });
      return new Response(r.body, { status: r.statusCode, headers: r.headers });
    }
    if (!url.pathname.endsWith('/events.json')) throw new Error('Unexpected mocked route');
    requests.push(url);
    const q = url.searchParams;
    // Reproduce the observed UK Music failure, including the successful HTTP status.
    if (q.get('segmentName') === 'Music' && q.get('locale') === 'en-gb') {
      return Response.json({page:{number:0,totalPages:0,totalElements:0}});
    }
    const segment = q.get('segmentName') || (q.get('classificationName') === 'Theatre' ? 'Arts & Theatre' : 'Music');
    const event = {
      id: 'gb-locale-' + (segment === 'Music' ? 'music' : segment === 'Sports' ? 'sport' : 'theatre'),
      name: 'Fixture live event',
      url: 'https://www.ticketmaster.co.uk/event/gb-locale-fixture',
      classifications: [{segment:{name:segment},genre:{name:segment === 'Music' ? 'Rock' : segment === 'Sports' ? 'Football' : 'Theatre'}}],
      dates:{start:{localDate:'2099-12-13',localTime:'19:00:00',dateTime:'2099-12-13T19:00:00Z'}},
      priceRanges:[{min:25,max:40,currency:'GBP'}],
      _embedded:{venues:[{name:'Fixture Venue',city:{name:q.get('city')},country:{countryCode:'GB'}}]}
    };
    return Response.json({_embedded:{events:[event]},page:{number:0,size:Number(q.get('size')),totalPages:1,totalElements:1}});
  };
  for (const locale of ['cs','en','de','sk','pl','hu']) {
    const result = await fetchEvents({locale,filters:{city:'Londýn',cityCountryCode:'GB',category:'concert',size:3,paginationMode:'cursor'}});
    assert.ok(result.some(e => e.id === 'ticketmaster-gb-locale-music'), locale);
    assert.ok(result.every(e => matchesEventDiscoveryFilters(e,{category:'concert'}) && e.location.country === 'GB'), locale);
    assert.ok(result.every(e => e.priceOptions[0]?.currency === 'GBP' && e.title[locale] === 'Fixture live event'), locale);
    assert.ok(result.every(e => {
      const url = new URL(e.tickets,'https://ajsee.test');
      return url.pathname === '/.netlify/functions/tmOutbound' && url.searchParams.get('cc') === 'GB';
    }), locale);
  }
  assert.ok(requests.some(url => url.searchParams.get('city') === 'London' && url.searchParams.get('segmentName') === 'Music'));
  assert.ok(requests.every(url => url.searchParams.get('locale') === 'en' && url.searchParams.get('countryCode') === 'GB'));
  // London theatre is sold only through TodayTix; other British cities keep theirs.
  for (const [city, category] of [['London','sport'],['London','theatre'],['London','all'],['Manchester','theatre']]) {
    const result = await fetchEvents({locale:'cs',filters:{city,cityCountryCode:'GB',category,size:3,paginationMode:'cursor'}});
    assert.equal(result.length > 0, city !== 'London' || category !== 'theatre', city + ' ' + category);
    assert.ok(city !== 'London' || result.every(e => e.category !== 'theatre'));
    if (city === 'London' && category === 'theatre') assert.equal(result.pageInfo.hasMore, false);
    assert.ok(result.every(e => matchesEventDiscoveryFilters(e,{category}) && e.location.country === 'GB'),category);
  }
  assert.ok(requests.some(url => url.searchParams.get('segmentName') === 'Sports'));
  assert.ok(requests.some(url => url.searchParams.get('segmentName') === 'Arts & Theatre'));
  assert.ok(requests.every(url => url.searchParams.get('locale') === 'en' && url.searchParams.get('countryCode') === 'GB'));
});
