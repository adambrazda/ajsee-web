import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { selectEventLandings, renderEventLanding } from '../scripts/event-landing-pages.mjs';
import { installLandingExpiry } from '../shared/event-landing-expiry.js';
import { BODY_TOKEN, HEAD_TOKEN } from '../shared/event-details/page.js';

const now = new Date('2026-12-01T10:00:00Z');
const shell = `<html lang="cs"><head>${HEAD_TOKEN}</head><body data-page="event-detail">${BODY_TOKEN}</body></html>`;
const occurrence = (id, city, category, extra = {}) => ({
  id, title: '<' + id + '>', partner: 'smsticket', category, date: '2026-12-10',
  taxonomy: { domains: [{ concert: 'music', theatre: 'stage', sport: 'sport' }[category]], eventTypes: [category] },
  location: { city, country: 'CZ' }, venue: { name: 'Sál', city },
  tickets: 'https://www.smsticket.cz/vstupenky/' + id + '?a_box=preserved',
  image: 'https://www.smsticket.cz/cdn/events/event.jpg', ...extra
});

test('pilot pages expose city and category specific events, actual dates and affiliate URLs in HTML', () => {
  const listings = selectEventLandings([
    occurrence('koncert', 'Praha 9', 'concert'), occurrence('hra', 'Brno', 'theatre'), occurrence('sport', 'Praha', 'sport'),
    occurrence('wrong-country', 'Praha', 'concert', { location: { city: 'Praha', country: 'SK' } }),
    occurrence('past', 'Praha', 'concert', { date: '2026-11-30' }),
    occurrence('unapproved', 'Praha', 'concert', { tickets: 'https://example.com' })
  ], now);
  assert.deepEqual(listings.slice(0,3).map(page => page.results.map(event => event.id)), [['koncert'], ['hra'], ['sport']]);
  const { window } = new JSDOM(renderEventLanding(shell, listings[0], { now }));
  const doc = window.document;
  assert.equal(doc.body.dataset.page, 'event-landing');
  assert.equal(doc.querySelector('h1').textContent, 'Koncerty v Praze');
  assert.equal(doc.querySelector('link[rel="canonical"]').href, 'https://ajsee.cz/akce/koncerty-praha/');
  const ticket = doc.querySelector('[data-partner]');
  assert.ok(ticket.relList.contains('sponsored'));
  assert.equal(new URL(ticket.href).searchParams.get('a_box'), 'preserved');
  assert.equal(doc.querySelector('article h3').textContent, '<koncert>');
  assert.equal(doc.querySelector('article time').dateTime, '2026-12-10');
  const filters = new URL(doc.querySelector('a[href^="/events?"]').getAttribute('href'), 'https://ajsee.cz').searchParams;
  assert.equal(filters.get('city'), 'Praha');
  assert.equal(filters.get('cityCc'), 'CZ');
  assert.equal(filters.get('category'), 'concert');
  window.close();
});

test('an empty category keeps its original information and a working catalogue link', () => {
  const [page] = selectEventLandings([], now);
  const { window } = new JSDOM(renderEventLanding(shell, page, { now }));
  const doc = window.document;
  assert.match(doc.querySelector('.detail-status').textContent, /momentálně/);
  assert.equal(doc.querySelectorAll('article').length, 0);
  assert.ok(doc.querySelector('a[href^="/events?"]'));
  window.close();
});

test('expiry is the verified local start or Prague midnight for date-only records, including DST', () => {
  for (const [day, expected] of [['2026-12-10','2026-12-09T23:00:00.000Z'],['2027-03-29','2027-03-28T22:00:00.000Z']]) {
    const [page] = selectEventLandings([occurrence('date-only','Praha','concert',{date:day})],new Date(new Date(day+'T00:00:00Z').getTime()-86400000));
    assert.equal(new Date(page.results[0].expiresAt).toISOString(),expected);
  }
  const [page] = selectEventLandings([occurrence('timed','Praha','concert',{time:'19:30',datetime:'2026-12-10T18:30:00Z'})],now);
  assert.equal(new Date(page.results[0].expiresAt).toISOString(),'2026-12-10T18:30:00.000Z');
  const html = renderEventLanding(shell,page,{now:new Date('2026-12-10T18:30:00Z')});
  const dom = new JSDOM(html);
  assert.equal(dom.window.document.querySelectorAll('article').length,0);
  assert.ok(dom.window.document.querySelector('[data-landing-empty]'));
  dom.window.close();
});

test('static HTML retains future links, runtime removes expired cards and preserves catalogue, focus and empty state',()=>{
  const [page] = selectEventLandings([
    occurrence('early','Praha','concert',{date:'2026-12-10',time:'19:00',datetime:'2026-12-10T18:00:00Z'}),
    occurrence('later','Praha','concert',{date:'2026-12-10',time:'20:00',datetime:'2026-12-10T19:00:00Z'})
  ],now);
  const dom = new JSDOM(renderEventLanding(shell,page,{now}),{url:'https://ajsee.cz/akce/koncerty-praha/',runScripts:'outside-only'});
  const doc=dom.window.document;
  let current=Date.parse('2026-12-10T17:59:59Z'), scheduled,delay;
  const stop=installLandingExpiry(doc,{now:()=>current,schedule:(fn,ms)=>{scheduled=fn;delay=ms;return 1;},cancel(){}});
  assert.equal(delay,1000);
  const first=doc.querySelector('article a');first.focus();
  current+=1000;scheduled();
  assert.equal(doc.querySelectorAll('article').length,1);
  assert.equal(doc.activeElement,doc.querySelector('[data-landing-catalogue]'));
  assert.equal(new URL(doc.querySelector('article a').href).searchParams.get('a_box'),'preserved');
  current=Date.parse('2026-12-10T19:00:00Z');dom.window.dispatchEvent(new dom.window.Event('pageshow'));
  assert.equal(doc.querySelectorAll('article').length,0);
  assert.ok(doc.querySelector('[data-landing-empty]'));
  assert.equal(doc.querySelector('[data-landing-note]'),null);
  assert.ok(doc.querySelector('[data-landing-catalogue]'));
  stop();dom.window.close();
});

test('serialized browser script removes expired cards immediately on direct arrival',()=>{
  const [page]=selectEventLandings([occurrence('past-at-load','Praha','concert')],now);
  const dom=new JSDOM(renderEventLanding(shell,page,{now}),{runScripts:'dangerously',
    beforeParse(window){window.Date.now=()=>Date.parse('2026-12-12T00:00:00Z');}});
  assert.equal(dom.window.document.querySelectorAll('article').length,0);
  assert.ok(dom.window.document.querySelector('[data-landing-empty]'));
  dom.window.close();
});

test('sports landing excludes social and instructional events and ticket package variants',()=>{
  const sport=(id,title,types=[],extra={})=>occurrence(id,'Praha','sport',{
    title,taxonomy:{domains:['sport'],eventTypes:types},...extra});
  const candidates=[
    sport('ball','Veslařský ples',['gala']),
    sport('gala','Sportovní galavečer',['gala']),
    sport('ski','Kurz servisu lyží',['workshop']),
    sport('yoga','Jóga s brunchem'),
    sport('package','HC Sparta Praha x Kladno – balíček s burgerem',['competition']),
    sport('unknown','Sportovní zážitek'),
    sport('hockey','HC Sparta Praha x Kladno',['competition']),
    sport('fmx','FMX Gladiator Games',['show']),
    sport('box','BOX Lucerna'),
    sport('tennis','Tenisový turnaj',['competition']),
  ];
  const page=selectEventLandings(candidates,now).find(p=>p.category==='sport');
  assert.deepEqual(new Set(page.results.map(e=>e.id)),new Set(['hockey','fmx','box','tennis']));
  assert.ok(page.results.every(e=>new URL(e.href).searchParams.get('a_box')==='preserved'));
});
test('sports landing merges exact same-time same-venue variants, preserves separate sessions and unknown times',()=>{
  const sport=(id,extra={})=>occurrence(id,'Praha','sport',{
    title:'HC Sparta Praha – Kladno',time:'19:00',datetime:'2026-12-10T18:00:00Z',
    taxonomy:{domains:['sport'],eventTypes:['competition']},...extra});
  const page=selectEventLandings([
    sport('a'),sport('b',{title:'HC Sparta Praha - Kladno'}),
    sport('later',{time:'20:00',datetime:'2026-12-10T19:00:00Z'}),
    sport('other-venue',{venue:{name:'Jiná hala',city:'Praha'}}),
    sport('unknown-1',{time:'',datetime:'2026-12-11',date:'2026-12-11'}),
    sport('unknown-2',{time:'',datetime:'2026-12-11',date:'2026-12-11'}),
  ],now).find(p=>p.category==='sport');
  assert.deepEqual(new Set(page.results.map(e=>e.id)),new Set(['a','later','other-venue','unknown-1','unknown-2']));
});

test('sports landing keeps one explicit series pass and nearest round before filling the limit with different events',()=>{
  const sport=(id,title,date,time='14:00',extra={})=>occurrence(id,'Praha','sport',{
    title,date,time,datetime:time?date+'T'+time:date,
    taxonomy:{domains:['sport'],eventTypes:['competition']},...extra});
  const name='Prague International Chess Festival 2027';
  const events=[
    sport('pass',name+' – Full Pass','2027-02-17',''),
    ...Array.from({length:8},(_,i)=>sport('round'+(i+1),name+' – Round '+(i+1),'2027-02-'+(17+i))),
    sport('fmx1','FMX Gladiator Games','2026-12-19','13:30'),
    sport('fmx2','FMX Gladiator Games','2026-12-19','19:00'),
    sport('hockey','HC Sparta Praha x Rytíři Kladno','2026-12-20'),
    sport('box','BOX Lucerna','2026-12-30'),
    sport('another','Different chess festival – Round 1','2027-02-26'),
    sport('later','Tenisový turnaj','2027-03-01'),
  ];
  const page=selectEventLandings(events,now).find(p=>p.category==='sport');
  assert.deepEqual(new Set(page.results.map(e=>e.id)),new Set(['pass','round1','fmx1','fmx2','hockey','box','another','later']));
  assert.ok(page.results.every(e=>new URL(e.href).searchParams.get('a_box')==='preserved'));
  const next=selectEventLandings(events,new Date('2027-02-17T15:00:00Z')).find(p=>p.category==='sport');
  assert.ok(next.results.some(e=>e.id==='round2'));
  assert.ok(!next.results.some(e=>e.id==='round1'||e.id==='pass'));
});

test('five musical city pages use explicit taxonomy and country; Slovak affiliate links are retained',()=>{
  const make=(id,city,country='CZ',extra={})=>occurrence(id,city,'theatre',{
    taxonomy:{domains:['stage'],eventTypes:['theatre'],genres:['musical']},location:{city,country},...extra});
  const sk='https://www.colosseumticket.sk/sk/event/test?a_box=preserved';
  const events=[make('praha','Praha'),make('brno','Brno'),make('ostrava','Ostrava'),make('plzen','Plzeň'),
    make('bratislava','Bratislava','SK',{partner:'colosseumticket',tickets:sk}),
    make('wrong-country','Bratislava','CZ'),make('wrong-city','Pardubice'),
    make('drama','Brno','CZ',{taxonomy:{domains:['stage'],eventTypes:['theatre'],genres:['drama']}}),
    make('family','Plzeň','CZ',{category:'family',taxonomy:{domains:['stage'],eventTypes:['musical']}}),
    make('unsafe','Bratislava','SK',{partner:'colosseumticket',tickets:'https://colosseumticket.sk.evil.example/?a_box=preserved'}),
    make('missing-affiliate','Bratislava','SK',{partner:'colosseumticket',tickets:'https://www.colosseumticket.sk/sk/event/test'}),
    make('old','Praha','CZ',{date:'2026-11-30'})];
  const listings=selectEventLandings(events,now);
  const expected={praha:['praha'],brno:['brno'],ostrava:['ostrava'],plzen:['family','plzen'],bratislava:['bratislava']};
  for(const [city,ids] of Object.entries(expected)){
    const page=listings.find(x=>x.slug==='muzikaly-'+city);
    assert.deepEqual(page.results.map(x=>x.id).sort(),ids.sort());
    const dom=new JSDOM(renderEventLanding(shell,page,{now})),doc=dom.window.document;
    assert.equal(doc.querySelector('link[rel=canonical]').href,'https://ajsee.cz/akce/muzikaly-'+city+'/');
    assert.equal(doc.querySelector('meta[name=robots]'),null);
    const link=doc.querySelector('[data-landing-catalogue]');
    const query=new URL(link.getAttribute('href'),'https://ajsee.cz').searchParams;
    assert.equal(query.get('cityCc'),city==='bratislava'?'SK':'CZ');
    assert.equal(query.get('category'),'theatre');assert.match(link.textContent,/všechna divadelní/);
    if(city==='bratislava'){assert.equal(doc.querySelector('[data-partner]').href,sk);assert.ok(doc.querySelector('[data-partner]').relList.contains('sponsored'));}
    dom.window.close();
  }
  assert.ok(listings.find(x=>x.slug==='divadlo-brno').results.some(x=>x.id==='drama'));
});
test('musical recommendations prefer variety and retain at most three dates per production',()=>{
  const make=(id,title,date)=>occurrence(id,'Plzeň','theatre',{title,date,taxonomy:{domains:['stage'],eventTypes:['musical']}});
  const candidates=[...Array.from({length:10},(_,i)=>make('a'+i,'Muzikál A','2026-12-'+(10+i))),
    make('b','Muzikál B','2026-12-27'),make('c','Muzikál C','2026-12-28')];
  const page=selectEventLandings(candidates,now).find(x=>x.slug==='muzikaly-plzen');
  assert.deepEqual(page.results.map(x=>x.id),['a0','a1','a2','b','c']);
});
test('new empty or expired landings stay accessible but are not indexable; existing landings retain policy',()=>{
  const empty=selectEventLandings([],now);
  for(const page of empty){
    const dom=new JSDOM(renderEventLanding(shell,page,{now})),doc=dom.window.document;
    assert.equal(doc.querySelector('meta[name=robots]')?.content,page.requireUpcoming?'noindex, follow':undefined);
    assert.ok(doc.querySelector('[data-landing-empty]'));assert.ok(doc.querySelector('[data-landing-catalogue]'));dom.window.close();
  }
  const item=occurrence('future','Plzeň','theatre',{taxonomy:{domains:['stage'],eventTypes:['musical']}});
  const page=selectEventLandings([item],now).find(x=>x.slug==='muzikaly-plzen');
  const doc=new JSDOM(renderEventLanding(shell,page,{now:new Date('2026-12-12T00:00:00Z')})).window.document;
  assert.equal(doc.querySelector('meta[name=robots]').content,'noindex, follow');assert.equal(doc.querySelectorAll('article').length,0);doc.defaultView.close();
});
