import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import pilot from '../content/event-detail-pilot.json' with { type: 'json' };
import COPY from '../content/event-detail-copy.json' with { type: 'json' };
import { advanceOccurrence, resolveEvent, localDateTime, PRICE_TTL_MS, LANGUAGES, detailPath, pageCacheSeconds, mergeEventSnapshots } from '../shared/event-details/state.js';
import { renderEventPage, isEventDetailIndexable } from '../shared/event-details/page.js';
import { collectEventDetails } from '../shared/event-details/sources.js';
import { createEventDetailPage } from '../netlify/functions/event-detail-page.js';
import { createEventDetailRefresh } from '../netlify/functions/event-detail-refresh.js';
import { eventDetailHref, EVENT_DETAIL_ROUTES } from '../src/event-detail-routes.js';
import { FEATURED_EVENT_STORE, publishFeaturedPages } from '../shared/event-details/featured.js';
import { renderSharedEventCard } from '../src/event-card.js';

const now = new Date('2026-10-21T10:00:00Z'), event = pilot.events[0];
const record = (seed = event, overrides = {}) => ({ id: seed.id, partner: seed.partner, datetime: seed.startDate.slice(0,19), venue: seed.venue, price: { min: 720, currency:'CZK' }, ...overrides });
const snapshot = (seed = event, row = record(seed)) => ({ version:1, generatedAt:now.toISOString(), events:[advanceOccurrence(seed,null,row,now.toISOString())] });
const shell = lang => `<!doctype html><html lang="${lang}"><head><!--AJSEE_EVENT_HEAD--></head><body data-page="event-detail"><header class="site-header"></header><!--AJSEE_EVENT_BODY--><footer></footer></body></html>`;

test('an exact occurrence advances its date and records its original date across DST', () => {
  const row=advanceOccurrence(event,null,record(event,{datetime:'2027-04-25T16:00:00'}),now.toISOString());
  assert.equal(row.startDate,'2027-04-25T16:00:00+02:00'); assert.equal(row.status,'rescheduled'); assert.equal(row.previousStartDate,event.startDate);
  assert.equal(localDateTime('2026-12-13T16:00:00'),'2026-12-13T16:00:00+01:00');
  assert.equal(localDateTime('2027-03-28T02:30:00'),null); assert.equal(localDateTime('2026-10-25T02:30:00'),null);
  assert.equal(localDateTime('2026-10-25T02:30:00+02:00'),'2026-10-25T02:30:00+02:00');
  assert.equal(localDateTime('2027-02-31T14:00:00'),null);
  const returned=advanceOccurrence(event,row,record(),now.toISOString());assert.equal(returned.status,'scheduled');assert.equal(returned.previousStartDate,undefined);
});

test('missing, offsale and mismatched records cannot claim cancellation or another occurrence', () => {
  const old=snapshot().events[0];
  for(const row of [null,record(event,{id:'another-occurrence'})]) {
    const next=advanceOccurrence(event,old,row,now.toISOString()); assert.equal(next.startDate,old.startDate);assert.equal(next.status,'scheduled');assert.equal(next.lastVerifiedAt,old.lastVerifiedAt);
  }
  assert.equal(advanceOccurrence(event,old,record(event,{saleStatus:'offsale'}),now.toISOString()).status,'scheduled');
  const cancelled=advanceOccurrence(event,old,record(event,{saleStatus:'canceled',datetime:''}),now.toISOString());
  assert.equal(cancelled.status,'cancelled');assert.equal(advanceOccurrence(event,cancelled,null,now.toISOString()).status,'cancelled');
});

test('price expiry applies at request time and an empty new price cannot revive an older one', () => {
  const saved=snapshot(); assert.equal(resolveEvent(event,saved,now).price.minimum,720);
  assert.equal(resolveEvent(event,saved,new Date(+now+PRICE_TTL_MS+1)).price,null);
  const next=advanceOccurrence(event,saved.events[0],record(event,{price:null}),now.toISOString()); assert.equal(next.price,null);
  assert.equal(advanceOccurrence(event,null,record(event,{price:{min:0,currency:'CZK'}}),now.toISOString()).price,null);
  assert.equal(resolveEvent(event,{version:1,events:[{...saved.events[0],lastVerifiedAt:'2099-01-01T00:00:00Z'}]},now).price,null);
  assert.equal(resolveEvent(event,saved,now).tickets,event.tickets);
});

test('CDN caching cannot extend the verified price or a past event into the next calendar day', () => {
  const current = resolveEvent(event, snapshot(), now);
  assert.equal(pageCacheSeconds(current, now), 300);
  assert.equal(pageCacheSeconds(current, new Date(+now + PRICE_TTL_MS - 2000)), 2);
  assert.equal(pageCacheSeconds({ ...current, price: null }, new Date('2026-12-13T23:59:58+01:00')), 2);
  assert.equal(pageCacheSeconds({ ...current, price: null }, new Date('2027-03-28T23:59:58+02:00')), 2);
});

test('a later partial refresh cannot roll a fresh build occurrence back to an older retained price or date', () => {
  const seed=snapshot();
  const saved={...snapshot(),generatedAt:'2026-10-21T11:00:00Z',events:[{...snapshot().events[0],startDate:'2026-12-12T16:00:00+01:00',lastVerifiedAt:'2026-10-21T06:00:00Z',price:{minimum:500,currency:'CZK',observedAt:'2026-10-21T06:00:00Z'}}]};
  const merged=mergeEventSnapshots(seed,saved,pilot.events,now);
  assert.equal(resolveEvent(event,merged,now).startDate,event.startDate);
  assert.equal(resolveEvent(event,merged,now).price.minimum,720);
  saved.events[0]={...saved.events[0],lastVerifiedAt:'2026-10-21T10:01:00Z',status:'cancelled'};
  assert.equal(resolveEvent(event,mergeEventSnapshots(seed,saved,pilot.events,now),now).status,'cancelled');
});

for(const lang of LANGUAGES) test(`${lang}: HTML, metadata, language links and schema describe the same fresh occurrence`, () => {
  const moved=record(event,{datetime:'2027-04-25T16:00:00'}), html=renderEventPage(shell(lang),event,snapshot(event,moved),{lang,now});
  const dom=new JSDOM(html),doc=dom.window.document;
  assert.equal(doc.body.firstElementChild.className,'ajsee-skip-link');
  assert.equal(doc.body.firstElementChild.getAttribute('href'),'#main');
  assert.equal(doc.querySelector('main').getAttribute('tabindex'),'-1');
  assert.equal(doc.querySelectorAll('.ajsee-skip-link, .skip-link').length,1);
  assert.equal(doc.documentElement.lang,lang);assert.equal(doc.querySelectorAll('h1').length,1);assert.ok(doc.querySelector('h1').textContent.includes(event.title));
  assert.equal(doc.querySelector('time').dateTime,'2027-04-25T16:00:00+02:00');
  assert.equal(doc.querySelector('link[rel=canonical]').href,'https://ajsee.cz'+detailPath(event.slug,lang));
  assert.equal(doc.querySelectorAll('link[hreflang]').length,7);assert.equal(doc.querySelectorAll('.detail-languages a').length,6);
  assert.equal(doc.querySelector('meta[name=robots]'),null);
  assert.equal(doc.querySelector('.detail-cta').getAttribute('href'),event.tickets);assert.equal(doc.querySelector('.detail-cta').dataset.eventId,event.id);
  const graph=JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent)['@graph'];
  assert.equal(graph[0].startDate,doc.querySelector('time').dateTime);assert.equal(graph[0].previousStartDate,event.startDate);
  assert.equal(graph[0].offers.price,720);assert.equal(graph[0].offers.availability,undefined);assert.equal(graph[0].inLanguage,undefined);
  assert.equal(graph[1].inLanguage,lang);assert.ok(doc.querySelector('.detail-status').textContent.includes(COPY[lang].labels.rescheduled.split('{')[0]));
  const stale=new JSDOM(renderEventPage(shell(lang),event,snapshot(),{lang,now:new Date(+now+PRICE_TTL_MS+1)}));
  assert.equal(JSON.parse(stale.window.document.querySelector('script[type="application/ld+json"]').textContent)['@graph'][0].offers,undefined);
  assert.equal(stale.window.document.querySelector('.detail-price-note'),null);
  assert.equal(stale.window.document.querySelector('.detail-price').textContent.replaceAll('\u00a0',' '),COPY[lang].labels.unknownPrice);
  for(const related of doc.querySelectorAll('.detail-related-card a')) assert.ok(related.getAttribute('href').startsWith(lang==='cs'?'/':'/'+lang+'/'));
  dom.window.close();stale.window.close();
});

test('HTML and schema remove purchase offers for cancelled, postponed and past occurrences', () => {
  for(const [status,date] of [['cancelled',now],['postponed',now],['scheduled',new Date('2027-01-01T10:00:00Z')]]) {
    const saved=snapshot();saved.events[0].status=status;
    const dom=new JSDOM(renderEventPage(shell('en'),event,saved,{lang:'en',now:date})),doc=dom.window.document;
    assert.equal(doc.querySelector('.detail-cta'),null);assert.ok(doc.querySelector('.detail-status'));
    assert.equal(doc.querySelector('meta[name=robots]')?.content,status==='scheduled'?'noindex, follow':undefined);
    const graph=JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent)['@graph'];
    assert.equal(graph[0].offers,undefined);
    assert.equal(graph.some(node=>node['@type']==='Event'),status!=='scheduled');
    dom.window.close();
  }
});

test('server page survives a Blob outage, respects HEAD, and rejects unknown routes and methods', async () => {
  const handler=createEventDetailPage({now:()=>now,getStoreFn:()=>({get:async()=>{throw Error('offline');}}),loadAsset:async name=>name==='seed.json'?JSON.stringify(snapshot()):shell(name.slice(0,2))});
  const url='https://ajsee.cz/en/udalosti/'+event.slug+'/';
  const response=await handler(new Request(url));assert.equal(response.status,200);assert.equal(response.headers.get('Content-Language'),'en');
  assert.ok((await response.text()).includes('Tickets at ColosseumTicket'));
  assert.equal((await handler(new Request(url,{method:'HEAD'}))).body,null);
  assert.equal((await handler(new Request(url,{method:'POST'}))).status,405);
  assert.equal((await handler(new Request('https://ajsee.cz/udalosti/not-a-pilot/'))).status,404);
  assert.equal((await handler(new Request('https://ajsee.cz/.netlify/functions/event-detail-page?slug='+event.slug))).status,404);
  assert.equal((await handler(new Request(url.slice(0,-1)))).status,301);
});

test('a refresh advances a healthy provider while an unavailable provider retains its own occurrence', async () => {
  const sms=pilot.events.find(item=>item.id==='smsticket-76162'), tm=pilot.events.find(item=>item.partner==='ticketmaster');
  const fillers=Array.from({length:100},(_,i)=>({...record(sms),id:'smsticket-filler-'+i}));
  const feeds={smsticket:{syncedAt:now.toISOString(),events:[...fillers,record(sms)]},colosseumticket:{generatedAt:'2026-05-01T00:00:00Z',events:[record()]}};
  let requests=0;
  const result=await collectEventDetails(pilot.events,{now,localFeeds:feeds,previous:snapshot(),fetchImpl:async()=>{requests++;throw Error('outage');}});
  assert.equal(requests,1);assert.equal(result.sources.colosseumticket.state,'unavailable');assert.equal(result.events.find(item=>item.id===event.id).price.minimum,720);
  assert.equal(result.events.find(item=>item.id===sms.id).sourceState,'ok');assert.equal(result.events.find(item=>item.id===tm.id).status,'scheduled');
  assert.equal(result.events.find(item=>item.id==='smsticket-68785').status,'scheduled');
});

test('scheduled snapshot persistence is separate from page reads', async () => {
  let written;
  const fn=createEventDetailRefresh({now:()=>now,getStoreFn:()=>({getWithMetadata:async()=>null,set:async(key,value)=>{assert.equal(key,'current');written=JSON.parse(value);return {modified:true,etag:'saved'};}}),collect:async events=>({version:1,generatedAt:now.toISOString(),events:events.map(item=>advanceOccurrence(item,null,null,now.toISOString()))})});
  await fn(null,{deploy:{context:'production',published:true}});assert.equal(written.events.length,4);
});

test('the homepage link can enhance into a modal while ordinary cards open only the modal', () => {
  assert.deepEqual(Object.keys(EVENT_DETAIL_ROUTES).sort(),pilot.events.map(item=>item.id).sort());
  for(const lang of LANGUAGES) for(const seed of pilot.events) {
    const dom=new JSDOM(renderSharedEventCard({event:seed,locale:lang,modalId:seed.id,titleRaw:seed.title,titleHtml:seed.title,detailHref:eventDetailHref(seed,lang)}));
    assert.equal(dom.window.document.querySelector('.event-title-action').getAttribute('href'),eventDetailHref(seed,lang));
    assert.equal(dom.window.document.querySelectorAll('a.js-event-detail').length,2);dom.window.close();
    const catalogue = new JSDOM(renderSharedEventCard({event:seed,locale:lang}));
    assert.equal(catalogue.window.document.querySelectorAll('button.js-event-detail').length,2);
    catalogue.window.close();
  }
  assert.equal(eventDetailHref({id:'colosseumticket-5470841-other-date'}),'');
  assert.equal(new JSDOM(renderSharedEventCard({event:{id:'other'}})).window.document.querySelectorAll('button.js-event-detail').length,2);
});

test('a published tip remains reachable after rotation and an unpublished detail returns 404', async () => {
  const tip = {
    id: 'smsticket-test', slug: 'tip-0123456789abcdef0123', featured: true, title: 'Letní koncert',
    category: 'concert', startDate: '2026-12-13', status: 'scheduled',
    venue: { name: 'Sál', city: 'Praha', country: 'CZ' }, partner: 'smsticket',
    tickets: 'https://www.smsticket.cz/vstupenky/test?a_box=kept',
    descriptions: {}, image: { url: 'https://ajsee.cz/existing.webp', alt: 'Letní koncert' },
    lastVerifiedAt: now.toISOString(), price: null
  };
  const saved = new Map();
  const store = {
    getWithMetadata: async slug => saved.has(slug) ? { data: saved.get(slug), etag: 'current' } : null,
    get: async slug => saved.get(slug) || null,
    set: async (slug, body) => { saved.set(slug, JSON.parse(body)); return { modified: true, etag:'current' }; }
  };
  await publishFeaturedPages(store, [tip]);
  const moved = { ...tip, startDate: '2026-12-27', lastVerifiedAt: new Date(+now + 60000).toISOString() };
  await publishFeaturedPages(store, [moved]);
  await publishFeaturedPages(store, [tip]);
  assert.equal(saved.get(tip.slug).status, 'rescheduled');
  assert.equal(saved.get(tip.slug).previousStartDate, tip.startDate);
  const handler = createEventDetailPage({
    now: () => new Date('2026-12-31T12:00:00Z'),
    getStoreFn: ({ name }) => { assert.equal(name, FEATURED_EVENT_STORE); return store; },
    loadAsset: async name => name === 'featured.json' ? '[]' : shell(name.slice(0, 2))
  });
  const response = await handler(new Request('https://ajsee.cz' + detailPath(tip.slug)));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('X-Robots-Tag'),'noindex, follow');
  const doc = new JSDOM(await response.text()).window.document;
  assert.equal(doc.querySelector('meta[name=robots]').content,'noindex, follow');
  assert.equal(doc.querySelector('time').getAttribute('datetime'), moved.startDate);
  assert.match(doc.querySelector('.detail-status').textContent, /v\sminulosti/);
  assert.equal(doc.querySelector('.detail-cta'), null);
  doc.defaultView.close();
  assert.equal((await handler(new Request('https://ajsee.cz/udalosti/tip-0123456789abcdef0124/'))).status, 404);
});

if(process.env.EVENT_DETAIL_BUILT==='1') test('published detail pages are localized in first HTML, discoverable and packaged for server rendering',async()=>{
  const sitemap=await fs.readFile('dist/sitemap.xml','utf8');
  const featured = JSON.parse(await fs.readFile('dist/event-detail-assets/featured.json','utf8'));
  assert.ok(featured.length > 0 && featured.length <= 6);
  for(const lang of LANGUAGES){
    assert.ok((await fs.readFile('dist/event-detail-assets/'+lang+'.txt','utf8')).includes('<!--AJSEE_EVENT_BODY-->'));
    for (const event of featured) {
      const url = detailPath(event.slug, lang);
      assert.ok(!sitemap.includes('<loc>https://ajsee.cz'+url+'</loc>'));
      assert.match(await fs.readFile('dist'+url+'index.html','utf8'),/<h1 class="detail-title">/);
    }
    for(const seed of pilot.events){
      const path=detailPath(seed.slug,lang),dom=new JSDOM(await fs.readFile('dist'+path+'index.html','utf8')),doc=dom.window.document;
      assert.equal(sitemap.includes('<loc>https://ajsee.cz'+path+'</loc>'),!doc.querySelector('meta[name=robots]'));assert.equal(doc.documentElement.lang,lang);
      assert.equal(doc.querySelectorAll('link[hreflang]').length,7);assert.equal(doc.querySelectorAll('.detail-languages').length,1);
      if (doc.querySelector('.detail-cta')) assert.equal(doc.querySelector('.detail-cta').getAttribute('href'),seed.tickets);
      assert.equal(doc.querySelector('.detail-lead').textContent.replaceAll('\u00a0',' '),COPY[lang].events[seed.id].introduction);
      dom.window.close();
    }
  }
});

test('indexation retains editorial future occurrences and explicit status notices; excludes provider tips and completed occurrences',()=>{
  const past=new Date('2027-01-01T10:00:00Z');
  assert.equal(isEventDetailIndexable(event,now),true);
  assert.equal(isEventDetailIndexable({...event,featured:true},now),false);
  assert.equal(isEventDetailIndexable(event,past),false);
  for(const status of ['cancelled','postponed']) {
    assert.equal(isEventDetailIndexable({...event,status},now),true);
    assert.equal(isEventDetailIndexable({...event,status},past),true);
    assert.equal(isEventDetailIndexable({...event,status,featured:true},now),false);
  }
  assert.equal(isEventDetailIndexable({...event,status:'rescheduled',startDate:'2027-04-25T16:00:00+02:00'},past),true);
  assert.equal(isEventDetailIndexable({...event,endDate:'2027-01-02'},past),true);
});

test('server GET and HEAD share indexation policy and noindex does not disable a future tip purchase',async()=>{
  const tip={id:'smsticket-test-future',slug:'tip-0123456789abcdef0123',featured:true,title:'Future tip',category:'concert',
    startDate:'2026-12-13',status:'scheduled',venue:{name:'Sál',city:'Praha',country:'CZ'},
    partner:'smsticket',tickets:'https://www.smsticket.cz/vstupenky/test?a_box=kept',descriptions:{},
    image:{url:'https://ajsee.cz/existing.webp',alt:'Future tip'},lastVerifiedAt:now.toISOString(),price:null};
  let current=now;
  const handler=createEventDetailPage({now:()=>current,getStoreFn:()=>({get:async()=>null}),
    loadAsset:async name=>name==='seed.json'?JSON.stringify(snapshot()):name==='featured.json'?JSON.stringify([tip]):shell(name.slice(0,2))});
  for(const lang of LANGUAGES){
    const url='https://ajsee.cz'+detailPath(tip.slug,lang);
    const response=await handler(new Request(url));
    assert.equal(response.status,200);assert.equal(response.headers.get('X-Robots-Tag'),'noindex, follow');
    const dom=new JSDOM(await response.text());
    assert.equal(dom.window.document.querySelector('meta[name=robots]').content,'noindex, follow');
    assert.equal(dom.window.document.querySelector('.detail-cta').getAttribute('href'),tip.tickets);
    dom.window.close();
    assert.equal((await handler(new Request(url,{method:'HEAD'}))).headers.get('X-Robots-Tag'),'noindex, follow');
  }
  const url='https://ajsee.cz'+detailPath(event.slug);
  assert.equal((await handler(new Request(url,{method:'HEAD'}))).headers.get('X-Robots-Tag'),null);
  current=new Date('2027-01-01T10:00:00Z');
  assert.equal((await handler(new Request(url,{method:'HEAD'}))).headers.get('X-Robots-Tag'),'noindex, follow');
});

test('explicit cancellation or postponement preserves the last confirmed date and venue, not placeholder changes',()=>{
  const prior=advanceOccurrence(event,null,record(event,{datetime:'2027-04-25T16:00:00'}),now.toISOString());
  for(const saleStatus of ['cancelled','postponed']){
    const row=advanceOccurrence(event,prior,record(event,{saleStatus,datetime:'2028-01-01T10:00:00',venue:{name:'Placeholder',city:'Other',address:{street:'Other'}}}),now.toISOString());
    assert.equal(row.status,saleStatus);
    assert.equal(row.startDate,prior.startDate);
    assert.deepEqual(row.venue,prior.venue);
    assert.equal(row.previousStartDate,undefined);
    assert.equal(row.price,null);
  }
  const postponed=advanceOccurrence(event,prior,record(event,{saleStatus:'postponed'}),now.toISOString());
  const moved=advanceOccurrence(event,postponed,record(event,{saleStatus:'onsale',datetime:'2027-05-01T17:00:00'}),now.toISOString());
  assert.equal(moved.status,'rescheduled');
  assert.equal(moved.startDate,'2027-05-01T17:00:00+02:00');
});
test('all six languages expose explicit status notices to crawlers on GET and HEAD without a purchase offer',async()=>{
  for(const status of ['cancelled','postponed']){
    const saved=snapshot();
    saved.events[0]={...saved.events[0],status,previousStartDate:'2026-10-01T19:00:00+02:00'};
    const handler=createEventDetailPage({now:()=>now,getStoreFn:()=>({get:async()=>null}),
      loadAsset:async name=>name==='seed.json'?JSON.stringify(saved):shell(name.slice(0,2))});
    for(const lang of LANGUAGES){
      const url='https://ajsee.cz'+detailPath(event.slug,lang);
      const response=await handler(new Request(url));
      assert.equal(response.status,200);assert.equal(response.headers.get('X-Robots-Tag'),null);
      const dom=new JSDOM(await response.text()),doc=dom.window.document;
      assert.equal(doc.querySelector('meta[name=robots]'),null);
      assert.equal(doc.querySelector('.detail-cta'),null);
      assert.ok(doc.querySelector('.detail-status').textContent.trim());
      assert.equal(doc.querySelector('link[rel=canonical]').href,url);
      const schema=JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent)['@graph'].find(node=>node['@type']==='Event');
      assert.equal(schema.eventStatus,'https://schema.org/'+(status==='cancelled'?'EventCancelled':'EventPostponed'));
      assert.equal(schema.startDate,event.startDate);
      assert.equal(schema.offers,undefined);assert.equal(schema.previousStartDate,undefined);
      assert.equal(schema.location.name,event.venue.name);
      dom.window.close();
      const head=await handler(new Request(url,{method:'HEAD'}));
      assert.equal(head.status,200);assert.equal(head.headers.get('X-Robots-Tag'),null);
    }
  }
});

// IDX-03A: a localized short SEO label must not replace the real event identity.
test('festival SEO title is localized and follows the resolved city/year without changing event identity', () => {
  const seed = pilot.events.find(item => item.id === 'smsticket-68785');
  const labels = {"cs":"Folk a country festival","en":"Folk & country festival","de":"Folk- und Countryfestival","sk":"Folk a country festival","pl":"Festiwal folk i country","hu":"Folk- és countryfesztivál"};
  for (const lang of LANGUAGES) {
    for (const year of [2027, 2028]) {
      const date = year + '-04-24T14:00:00';
      const city = year === 2027 ? seed.venue.city : 'Brno';
      const row = record(seed, { datetime: date, venue: { ...seed.venue, city } });
      const saved = snapshot(seed, row);
      const dom = new JSDOM(renderEventPage(shell(lang), seed, saved, { lang, now }));
      try {
        const doc = dom.window.document;
        // Hungarian year formatting includes a trailing period.
        const expected = labels[lang] + ' – ' + city + ' ' + year + (lang === 'hu' ? '.' : '') + ' | AJSEE';
        assert.equal(doc.title, expected);
        assert.ok([...doc.title].length <= 65);
        assert.equal(doc.querySelector('meta[property="og:title"]').content, expected);
        assert.equal(doc.querySelector('meta[name="twitter:title"]').content, expected);
        assert.equal(doc.querySelector('h1').textContent.replaceAll('\u00a0', ' ').trim(), seed.title);
        assert.equal(doc.querySelector('link[rel=canonical]').href, 'https://ajsee.cz'+detailPath(seed.slug,lang));
        assert.equal(doc.querySelectorAll('link[hreflang]').length, 7);
        assert.equal(doc.querySelector('.detail-cta').getAttribute('href'),seed.tickets);
        const graph = JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent)['@graph'];
        assert.equal(graph.find(node => node['@type'] === 'Event').name, seed.title);
        assert.equal(graph.find(node => node['@type'] === 'WebPage').name, expected);
        assert.equal(graph.find(node => node['@type'] === 'Event').startDate,doc.querySelector('time').dateTime);
      } finally { dom.window.close(); }
    }
  }
});

test('scheduled refresh refuses preview, stale baseline and failed baseline read before collection',async()=>{
 const context={deploy:{context:'production',published:true}};
 for(const mode of ['preview','stale','offline','invalid']){
  let calls=0;
  const fn=createEventDetailRefresh({now:()=>now,getStoreFn:()=>({getWithMetadata:async()=>{
   if(mode==='offline')throw Error('offline');
   return {etag:mode==='invalid'?'':'prior',data:snapshot()};
  }}),collect:async()=>{calls++;throw Error('unexpected collection');}});
  if(['offline','invalid'].includes(mode))await assert.rejects(fn(null,context));
  else await fn(null,mode==='preview'?{deploy:{context:'deploy-preview',published:false}}:context);
  assert.equal(calls,0);
 }
});
test('scheduled refresh protects concurrent snapshot and recovers lost acknowledgement',async()=>{
 const context={deploy:{context:'production',published:true}};
 for(const mode of ['normal','lost','conflict','before']){
  let saved=null,writes=0;
  const store={async getWithMetadata(key,opts={}){return saved?{...saved,data:opts.type==='text'?JSON.stringify(saved.data):saved.data}:null;},
   async set(key,body,opts){writes++;assert.equal(opts.onlyIfNew,true);
    if(mode==='before')throw Error('offline');
    const data=JSON.parse(body);
    saved={data:mode==='conflict'?{...data,generatedAt:new Date(+now+1000).toISOString()}:data,etag:'saved',metadata:mode==='conflict'?{}:opts.metadata};
    return mode==='normal'?{modified:true,etag:'saved'}:{modified:false};
   }};
  const fn=createEventDetailRefresh({now:()=>now,getStoreFn:()=>store,collect:async events=>({version:1,generatedAt:now.toISOString(),events:events.map(item=>advanceOccurrence(item,null,null,now.toISOString()))})});
  if(['conflict','before'].includes(mode))await assert.rejects(fn(null,context),/uncertain write/);
  else await fn(null,context);
  assert.equal(writes,1);
  if(mode==='conflict')assert.equal(saved.data.generatedAt,new Date(+now+1000).toISOString());
  if(mode==='before')assert.equal(saved,null);
 }
});
