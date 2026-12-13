import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchEvents } from '../src/adapters/ticketmaster.js';
import { legacyHandler as handler } from '../netlify/functions/ticketmasterEvents.js';
import { matchesEventDiscoveryFilters } from '../src/taxonomy/event-filtering.js';

test('German and French concert discovery use scoped locales without replacing the city or market filter', async t => {
  const original = globalThis.fetch;
  const previous = Object.fromEntries(['TM_API_KEY','AJSEE_TM_QUOTA_MODE'].map(k => [k,process.env[k]]));
  process.env.TM_API_KEY = 'fixture-europe-market-locale-key';
  process.env.AJSEE_TM_QUOTA_MODE = 'off';
  globalThis.__ajsee_tm_events_response_cache?.clear();
  t.after(() => {
    globalThis.fetch = original;
    for (const [k,v] of Object.entries(previous)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    globalThis.__ajsee_tm_events_response_cache?.clear();
  });
  const calls = [];
  const raw = (id,city,cc,segment='Music') => ({
    id, name:'Fixture live event '+id, url:'https://www.ticketmaster.'+cc.toLowerCase()+'/event/'+id,
    classifications:[{segment:{name:segment},genre:{name:segment==='Music'?'Rock':'Football'}}],
    dates:{start:{localDate:'2099-12-13',localTime:'19:00:00',dateTime:'2099-12-13T19:00:00Z'}},
    priceRanges:[{min:25,max:40,currency:'EUR'}],
    _embedded:{venues:[{name:'Fixture Venue',city:{name:city},country:{countryCode:cc}}]}
  });
  globalThis.fetch = async input => {
    const url = new URL(String(input),'https://ajsee.test');
    if (url.pathname === '/.netlify/functions/ticketmasterEvents') {
      const r = await handler({httpMethod:'GET',headers:{},rawUrl:url.href,
        queryStringParameters:Object.fromEntries(url.searchParams)});
      return new Response(r.body,{status:r.statusCode,headers:r.headers});
    }
    if (!url.pathname.endsWith('/events.json')) throw Error('Unexpected mocked route');
    const q = url.searchParams;
    calls.push(Object.fromEntries(q));
    const cc=q.get('countryCode'), locale=q.get('locale'), city=q.get('city'), segment=q.get('segmentName');
    let events=[];
    if (cc==='DE' && locale==='en' && segment==='Music') {
      events=[raw('berlin','Berlin','DE')];
    }
    // A passing fixture is a hypothesis for the unverified live FR city wildcard,
    // not evidence that the partner actually returns this exact result.
    if (cc==='FR' && locale==='*' && segment==='Music') {
      if (!city || city==='Paris') events=[raw('paris','Paris','FR'),raw('wrong-market','Paris','DE')];
      if (!city) events.push(raw('marseille','Marseille','FR'));
    }
    if (cc==='FR' && locale==='fr-fr' && segment==='Sports' && (!city || city==='Paris')) {
      events=[raw('paris-sport','Paris','FR','Sports')];
    }
    return Response.json({_embedded:{events},page:{number:0,size:Number(q.get('size')),totalPages:events.length?1:0,totalElements:events.length}});
  };
  const search = (filters) => fetchEvents({locale:'cs',filters:{size:50,paginationMode:'cursor',...filters}});
  const berlin = await search({city:'Berlin',cityCountryCode:'DE',category:'concert'});
  assert.deepEqual(berlin.map(e=>e.id),['ticketmaster-berlin']);
  assert.ok(calls.every(q=>q.countryCode==='DE'&&q.locale==='en'&&q.segmentName==='Music'&&!q.latlong));
  assert.ok(calls.some(q=>q.city==='Berlin'));
  const start = calls.length;
  const paris = await search({city:'Paris',cityCountryCode:'FR',category:'concert'});
  assert.deepEqual(paris.map(e=>e.id),['ticketmaster-paris']);
  const french = calls.slice(start);
  assert.ok(french.some(q=>q.city==='Paris'));
  assert.ok(french.every(q=>q.countryCode==='FR'&&q.locale==='*'&&q.segmentName==='Music'&&!q.latlong));
  assert.ok(paris.every(e=>e.location.country==='FR'&&matchesEventDiscoveryFilters(e,{category:'concert'})&&e.priceOptions[0].currency==='EUR'));
  assert.ok(paris.every(e=>new URL(e.tickets,'https://ajsee.test').searchParams.get('cc')==='FR'));
  const countryStart=calls.length;
  const country = await search({countryCode:'FR',category:'concert',size:3});
  assert.ok(country.some(e=>e.id==='ticketmaster-marseille'));
  assert.ok(country.every(e=>e.location.country==='FR'));
  assert.ok(calls.slice(countryStart).some(q=>q.countryCode==='FR'&&q.locale==='*'&&!q.city));
  const sportStart=calls.length;
  const sport=await search({city:'Paris',cityCountryCode:'FR',category:'sport'});
  assert.ok(sport.some(e=>e.id==='ticketmaster-paris-sport'));
  assert.ok(calls.slice(sportStart).every(q=>q.locale==='fr-fr'&&q.segmentName==='Sports'));
});
