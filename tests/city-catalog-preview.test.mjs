import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { CITIES,cityCategory,selectCityCatalog,renderCityPage,cityNavigation,ROOT } from '../scripts/build-city-catalog-preview.mjs';
const now=new Date('2026-12-14T22:00:00Z'),stamp=now.toISOString();
const row=(i,city='Praha',country='CZ',provider='smsticket')=>({id:provider+'-'+i,partner:provider,sourceMarket:country,title:{cs:'Koncert '+i},date:'2027-01-10',time:'19:00',datetime:'2027-01-10T19:00:00',location:{city,country},venue:{name:'Sál',city},image:'https://example.test/a.jpg',tickets:'https://www.'+(provider==='smsticket'?'smsticket':'colosseumticket')+'.cz/event?a_box=test',categories:['Hudba'],category:'music'});
const sms=events=>({events,count:events.length,syncedAt:stamp,lastSyncAttemptAt:stamp,lastSyncStatus:'ok'});
const col=events=>({events,count:events.length,generatedAt:stamp,markets:{CZ:{market:'CZ',sourceUrl:'https://example.test/cz',count:1,generatedAt:stamp},SK:{market:'SK',sourceUrl:'https://example.test/sk',count:1,generatedAt:stamp}}});
test('six city pages have a separate 50-event limit, soft category quotas and deterministic chronological ordering',()=>{
  const events=CITIES.flatMap(c=>Array.from({length:60},(_,i)=>{
    const date=new Date(Date.parse('2026-12-15T00:00:00Z')+i*86400000).toISOString().slice(0,10);
    return {...row(c.slug+'-'+i,c.name,c.country),date,datetime:date+'T19:00:00'};
  }));
  const result=selectCityCatalog({smsticket:sms(events),colosseumticket:col([])},{now});
  assert.equal(result.length,6);
  assert.ok(result.every(c=>c.items.length===50&&c.counts.concert===50&&c.counts.stage===0));
  assert.equal(new Set(result.flatMap(c=>c.items.map(x=>x.id))).size,300);
  assert.deepEqual(result,selectCityCatalog({smsticket:sms(events.toReversed()),colosseumticket:col([])},{now}));
});
test('category policy puts music festivals in concerts, opera and ballet in theatre and excludes workshops',()=>{
  assert.equal(cityCategory({title:'Festival',taxonomy:{domains:['music'],eventTypes:['festival']}}),'concert');
  for(const genre of ['opera','ballet','musical','drama'])assert.equal(cityCategory({title:genre,taxonomy:{domains:['stage'],genres:[genre],eventTypes:['theatre']}}),'stage');
  assert.equal(cityCategory({title:'Workshop',taxonomy:{domains:['stage'],eventTypes:['workshop']}}),'');
  assert.equal(cityCategory({title:'GENERÁLNÍ ZK. A3',taxonomy:{domains:['music'],eventTypes:['concert']}}),'');
});
test('exact country and market freshness, suspected duplicates and local EUR are checked',()=>{
  const a=row('a','Bratislava','SK','colosseumticket');a.price={min:25,max:30,currency:'EUR'};
  const b={...row('b','Praha'),title:{cs:'Same'}},c={...row('c','Praha','CZ','colosseumticket'),title:{cs:'Same'}};
  const feeds={smsticket:sms([b,row('wrong','Bratislava','CZ')]),colosseumticket:col([a,c])};
  let result=selectCityCatalog(feeds,{now});
  assert.equal(result[0].duplicateHolds,2);
  assert.equal(result[0].items.length,0);
  assert.equal(result[5].items[0].price.currency,'EUR');
  feeds.colosseumticket.markets.SK.generatedAt='2026-12-13T10:00:00Z';
  result=selectCityCatalog(feeds,{now});assert.equal(result[5].items.length,0);
});
test('city HTML exposes actual links and filters, no canonical or index permission',()=>{
  const cities=selectCityCatalog({smsticket:sms([row('a')]),colosseumticket:col([])},{now});
  const shell='<!doctype html><html lang="cs"><head><!--AJSEE_EVENT_HEAD--></head><body><!--AJSEE_EVENT_BODY--></body></html>';
  const dom=new JSDOM(renderCityPage(shell,cities[0]));
  const doc=dom.window.document;
  assert.equal(doc.querySelector('meta[name=robots]').content,'noindex, nofollow');
  assert.equal(doc.querySelector('link[rel=canonical]'),null);
  assert.equal(doc.querySelectorAll('[data-city-category]').length,1);
  assert.equal(doc.querySelectorAll('[data-city-filters] input[type=radio]').length,4);
  assert.ok(doc.querySelector('[data-city-category] a').getAttribute('href').startsWith(ROOT+'detail/'));
  assert.ok(doc.querySelector('[data-landing-catalogue]').getAttribute('href').includes('cityCc=CZ'));
  assert.equal((cityNavigation(cities).match(/<h3>/g)||[]).length,6);
  dom.window.close();
});

test('Slovak Colosseum seller links are eligible only in the verified Slovak market and diagnostics distinguish selection',()=>{
  const a=row('sk','Bratislava','SK','colosseumticket');
  a.tickets='https://colosseumticket.sk/event?a_box=test';
  a.price={min:25,max:30,currency:'EUR'};
  const b=row('cz','Praha','CZ','colosseumticket');
  b.tickets=a.tickets;
  const cities=selectCityCatalog({colosseumticket:col([a,b])},{now});
  assert.equal(cities[5].items[0].tickets,a.tickets);
  assert.equal(cities[5].eligibleByProviderCategory.colosseumticket.concert,1);
  assert.equal(cities[5].items[0].price.currency,'EUR');
  assert.equal(cities[0].items.length,0);
  assert.equal(cities[0].rejectedByProvider.colosseumticket.eventOrAffiliateEligibility,1);
});

test('rendered city filters switch categories, live counts and empty state after actual clicks',()=>{
  const shell='<!doctype html><html lang="cs"><head><!--AJSEE_EVENT_HEAD--></head><body><!--AJSEE_EVENT_BODY--></body></html>';
  const original=selectCityCatalog({smsticket:sms([row('a')]),colosseumticket:col([])},{now})[0];
  const item=original.items[0];
  const city={...original,counts:{concert:1,stage:1,sport:0},items:[item,{...item,slug:'tip-00000000000000000000',title:'Divadlo',category:'stage',expiresAt:+now+1000}]};
  let clock=+now;
  const dom=new JSDOM(renderCityPage(shell,city),{runScripts:'dangerously',beforeParse(window){window.Date.now=()=>clock;}});
  try{
    const doc=dom.window.document;
    const select=key=>doc.querySelector('label[for="city-filter-'+key+'"]').click();
    const visible=()=>[...doc.querySelectorAll('[data-city-category]')].filter(card=>!card.hidden&&card.style.display!=='none').map(card=>card.dataset.cityCategory);
    const count=()=>doc.querySelector('[data-city-count]').textContent;
    assert.deepEqual(visible(),['concert','stage']);
    select('stage');assert.deepEqual(visible(),['stage']);assert.equal(count(),'Zobrazené termíny: 1');
    assert.equal(doc.querySelector('#city-filter-stage').checked,true);
    select('concert');assert.deepEqual(visible(),['concert']);
    select('sport');assert.deepEqual(visible(),[]);assert.equal(count(),'Zobrazené termíny: 0');assert.equal(doc.querySelector('[data-city-empty]').hidden,false);
    select('all');assert.deepEqual(visible(),['concert','stage']);assert.equal(doc.querySelector('[data-city-empty]').hidden,true);
    clock+=2000;dom.window.dispatchEvent(new dom.window.Event('pageshow'));
    assert.deepEqual(visible(),['concert']);assert.equal(count(),'Zobrazené termíny: 1');
    assert.equal(doc.querySelector('[data-city-filter-count="stage"]').textContent,' (0)');
    select('stage');assert.deepEqual(visible(),[]);assert.equal(doc.querySelector('[data-city-empty]').hidden,false);
    select('all');assert.deepEqual(visible(),['concert']);
  }finally{dom.window.close();}
});
test('all six cities use natural Czech place forms and distinct original visitor introductions',()=>{
  const shell='<!doctype html><html lang="cs"><head><!--AJSEE_EVENT_HEAD--></head><body><!--AJSEE_EVENT_BODY--></body></html>';
  const cities=selectCityCatalog({}, {now});
  const headings=['v Praze','v Brně','v Ostravě','v Plzni','ve Zlíně','v Bratislavě'];
  assert.equal(new Set(cities.map(city=>city.introduction)).size,6);
  assert.equal(new Set(cities.map(city=>city.teaser)).size,6);
  for(const [i,city] of cities.entries()){
    const dom=new JSDOM(renderCityPage(shell,city));
    try{
      const doc=dom.window.document;
      assert.equal(doc.querySelector('h1').textContent,'Co zažít '+headings[i]);
      assert.equal(doc.querySelector('[data-landing-catalogue]').textContent,'Zobrazit kompletní nabídku '+headings[i]);
      assert.equal(doc.querySelector('[data-city-introduction]').textContent,city.introduction);
      assert.ok(city.introduction.length>80);
      assert.equal(doc.querySelector('[data-city-filters] input:checked').value,'all');
      assert.equal(doc.querySelector('[data-city-filters]').hidden,false);
    }finally{dom.window.close();}
  }
  const nav=new JSDOM(cityNavigation(cities));
  try{assert.deepEqual([...nav.window.document.querySelectorAll('.city-teaser')].map(x=>x.textContent),cities.map(c=>c.teaser));}
  finally{nav.window.close();}
});


test('main selection starts tomorrow in Prague/Bratislava time; same-day live records remain eligible inventory',()=>{
  const at=new Date('2026-12-14T22:00:00Z');
  const dated=(id,date,time='23:30',city='Praha',country='CZ')=>({...row(id,city,country),date,time,datetime:date+'T'+time+':00'});
  const events=[dated('today','2026-12-14'),dated('tomorrow','2026-12-15','00:30'),dated('later','2026-12-16','19:00'),dated('sk-today','2026-12-14','23:30','Bratislava','SK')];
  const result=selectCityCatalog({smsticket:sms(events)},{now:at,includeInventory:true});
  assert.deepEqual(result[0].items.map(x=>x.id),['smsticket-tomorrow','smsticket-later']);
  assert.ok(result[0].inventory.some(x=>x.id==='smsticket-today'));
  assert.equal(result[0].items[0].expiresAt,Date.parse('2026-12-14T23:00:00Z'));
  assert.equal(result[5].items.length,0);
  assert.equal(result[5].inventory.length,1);
  const next=selectCityCatalog({smsticket:sms(events)},{now:new Date('2026-12-14T23:01:00Z'),includeInventory:true});
  assert.deepEqual(next[0].items.map(x=>x.id),['smsticket-later']);
  assert.ok(next[0].inventory.some(x=>x.id==='smsticket-tomorrow'));
});
test('confirmed sale restrictions exclude candidates; absent or ambiguous inventory stays neutral',()=>{
  const events=[
    {...row('expired'),bookingEndsAt:'2026-12-13T12:00:00'},
    {...row('closed'),bookingEndsAt:'2026-12-14T20:00:00'},
    {...row('ambiguous'),bookingEndsAt:'2026-12-14T12:00:00'},
    {...row('unknown')},
    {...row('closed-status'),saleStatus:'offsale'},
    {...row('cancelled'),saleStatus:'cancelled'},
    {...row('sold'),ticketInventory:{source:'smsticket',scope:'seller',status:'sold_out',remaining:0,observedAt:stamp}},
    {...row('stale'),ticketInventory:{source:'smsticket',scope:'seller',status:'sold_out',remaining:0,observedAt:'2026-12-13T10:00:00Z'}}
  ];
  const result=selectCityCatalog({smsticket:sms(events)},{now,includeInventory:true})[0];
  // Availability eligibility is independent of the two-per-day editorial cap.
  assert.deepEqual(result.inventory.map(x=>x.id),['smsticket-ambiguous','smsticket-stale','smsticket-unknown']);
  assert.deepEqual(result.items.map(x=>x.id),['smsticket-ambiguous','smsticket-stale']);
  // A candidate with unknown availability remains selectable on a free day.
  const spread=events.map(x=>x.id==='smsticket-unknown'?{...x,date:'2027-01-11',datetime:'2027-01-11T19:00:00'}:x);
  const spreadResult=selectCityCatalog({smsticket:sms(spread)},{now,includeInventory:true})[0];
  assert.deepEqual(spreadResult.items.map(x=>x.id),['smsticket-ambiguous','smsticket-stale','smsticket-unknown']);
  assert.equal(result.items.find(x=>x.id==='smsticket-ambiguous').expiresAt,Date.parse('2026-12-14T23:00:00Z'));
  assert.equal(result.rejectedByProvider.smsticket.confirmedSaleUnavailable,3);
  assert.equal(result.rejectedByProvider.smsticket.saleStatus,1);
});


test('curation spreads dense near-term supply across 60 local days, never pads with repeated productions or more than two terms per day',()=>{
  const dated=(id,offset,title='Koncert '+id)=>{
    const date=new Date(Date.parse('2026-12-14T00:00:00Z')+offset*86400000).toISOString().slice(0,10);
    return {...row(id),title:{cs:title},date,datetime:date+'T19:00:00'};
  };
  const events=[...Array.from({length:40},(_,i)=>dated('tomorrow-'+i,1)),...Array.from({length:60},(_,i)=>dated('day-'+i,i+1)),
    dated('repeat-a',11,'Stejná inscenace'),dated('repeat-b',22,'Stejná inscenace'),dated('repeat-c',48,'Stejná inscenace'),
    dated('outside',61),dated('far',150)];
  const result=selectCityCatalog({smsticket:sms(events)},{now,includeInventory:true})[0];
  assert.equal(result.items.length,50);
  assert.ok(result.curation.buckets.every(n=>n>=8&&n<=9));
  assert.ok(result.curation.maxPerDay<=2);
  assert.equal(result.curation.distinctProductions,50);
  assert.ok(result.items.filter(x=>x.date==='2026-12-15').length<=2);
  assert.ok(!result.items.some(x=>x.id==='smsticket-outside'||x.id==='smsticket-far'));
  assert.ok(result.inventory.some(x=>x.id==='smsticket-outside'));
  assert.ok(result.inventory.some(x=>x.id==='smsticket-far'));
  assert.ok(result.items.filter(x=>x.title==='Stejná inscenace').length<=1);
  assert.deepEqual(result,selectCityCatalog({smsticket:sms(events.toReversed())},{now,includeInventory:true})[0]);
});
test('curation prefers substantive source text and approved original artwork over weak same-day alternatives and leaves sparse dates sparse',()=>{
  const desc='Večer nabídne živou hudbu a pestrý program. Návštěvníci uslyší známé skladby v podání hudebního souboru, který představí také další část svého repertoáru v samostatném koncertním vystoupení.';
  const events=[row('a-weak'),row('b-weak'),{...row('y-rich'),description:{cs:desc},image:'https://www.smsticket.cz/cdn/events/a.jpg'},
    {...row('z-rich'),description:{cs:desc},image:'https://www.smsticket.cz/cdn/events/b.jpg'}];
  const result=selectCityCatalog({smsticket:sms(events)},{now})[0];
  assert.deepEqual(result.items.map(x=>x.id),['smsticket-y-rich','smsticket-z-rich']);
  assert.equal(result.curation.withUsefulTextAndArtwork,2);
  assert.equal(result.curation.distinctDates,1);
});
test('partner coverage diagnostics are not exposed as visitor-facing warnings',()=>{
  const shell='<!doctype html><html lang="cs"><head><!--AJSEE_EVENT_HEAD--></head><body><!--AJSEE_EVENT_BODY--></body></html>';
  const city=selectCityCatalog({smsticket:sms([row('a')])},{now})[0];
  for(const state of ['partial','unavailable'])for(const publicRoutes of [true,false]){
    const dom=new JSDOM(renderCityPage(shell,{...city,ticketmasterCoverage:{state}},{publicRoutes}));
    try{
      assert.equal(dom.window.document.querySelector('[data-city-coverage]'),null);
      assert.doesNotMatch(dom.window.document.body.textContent,/Výběr akcí od Ticketmasteru|Aktuální nabídka Ticketmasteru není k dispozici/);
      assert.ok(dom.window.document.querySelector('[data-landing-catalogue]'));
    }finally{dom.window.close();}
  }
});
