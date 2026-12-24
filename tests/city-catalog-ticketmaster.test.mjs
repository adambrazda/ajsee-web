import test from 'node:test';
import assert from 'node:assert/strict';
import { CITIES,selectCityCatalog } from '../scripts/build-city-catalog-preview.mjs';
import { collectCityTicketmaster } from '../scripts/collect-city-ticketmaster.mjs';
import { exactCrossProviderOccurrenceKey } from '../src/event-cross-provider-merge.js';
const now=new Date('2026-12-14T22:00:00Z'),env={CONTEXT:'deploy-preview',AJSEE_TM_QUOTA_MODE:'enforce',TM_API_KEY:'synthetic-test'};
const raw={id:'fixture',name:'Koncert',url:'https://www.ticketmaster.cz/event/123',dates:{start:{localDate:'2027-01-10',localTime:'19:00:00',dateTime:'2027-01-10T18:00:00Z'},status:{code:'onsale'}},
  classifications:[{segment:{name:'Music'},genre:{name:'Rock'}}],images:[{url:'https://example.test/cover.jpg',ratio:'16_9',width:640,height:360}],
  priceRanges:[{min:25,max:40,currency:'EUR'}],_embedded:{venues:[{name:'Sál',city:{name:'Bratislava'},country:{countryCode:'SK'}}]}};
const response=(rows,total=rows.length)=>({ok:true,status:200,json:async()=>({_embedded:{events:rows},page:{totalElements:total}})});
test('guarded build acquisition is bounded, market scoped and preserves partial results',async()=>{
  const calls=[];
  const feed=await collectCityTicketmaster(CITIES,{env,now,fetchGuarded:async(url,init,options)=>{
    calls.push(url);assert.equal(options.lane,'public');assert.ok(init.signal);return response(url.searchParams.get('countryCode')==='SK'?[raw]:[],url.searchParams.get('countryCode')==='SK'?101:0);
  }});
  assert.equal(calls.length,6);assert.equal(feed.requests,6);
  assert.equal(feed.coverage.bratislava.state,'partial');assert.equal(feed.events.length,1);
  assert.equal(feed.events[0].partner,'ticketmaster');
  assert.match(feed.events[0].tickets,/^\/\.netlify\/functions\/tmOutbound\?/);
  const city=selectCityCatalog({ticketmaster:feed},{now})[5];
  assert.equal(city.items.length,1);assert.equal(city.byProvider.ticketmaster,1);assert.equal(city.items[0].price.currency,'EUR');
  assert.equal(new URL(city.items[0].tickets,'https://ajsee.cz').searchParams.get('eid'),'fixture');
});
test('disabled protection and rate-limit denial never start additional upstream calls',async()=>{
  let calls=0;
  const no=await collectCityTicketmaster(CITIES,{env:{...env,AJSEE_TM_QUOTA_MODE:'off'},now,fetchGuarded:async()=>{calls++;}});
  assert.equal(no.requests,0);assert.equal(calls,0);
  const limited=await collectCityTicketmaster(CITIES,{env,now,fetchGuarded:async()=>{calls++;return {ok:false,status:429};}});
  assert.equal(calls,1);assert.equal(limited.requests,1);
  assert.ok(Object.values(limited.coverage).every(c=>c.state==='unavailable'));
});
test('Ticketmaster duplicate screening does not change legacy local merging semantics',async()=>{
  const feed=await collectCityTicketmaster([CITIES[5]],{env,now,fetchGuarded:async()=>response([raw])});
  const tm=feed.events[0];
  const local={id:'smsticket-fixture',partner:'smsticket',title:{cs:'Koncert'},date:'2027-01-10',time:'19:00',datetime:'2027-01-10T19:00:00',location:{city:'Bratislava',country:'SK'},venue:{name:'Sál',city:'Bratislava'},image:'https://example.test/cover.jpg',tickets:'https://www.smsticket.cz/event?a_box=test',categories:['Hudba'],category:'music'};
  assert.equal(exactCrossProviderOccurrenceKey(tm),'');
  const sms={events:[local],count:1,syncedAt:now.toISOString(),lastSyncAttemptAt:now.toISOString(),lastSyncStatus:'ok'};
  const city=selectCityCatalog({ticketmaster:feed,smsticket:sms},{now})[5];
  assert.equal(city.duplicateHolds,2);assert.equal(city.items.length,0);
  const stale={...feed,coverage:{bratislava:{state:'ok',observedAt:'2026-12-13T10:00:00Z'}}};
  assert.equal(selectCityCatalog({ticketmaster:stale,smsticket:sms},{now})[5].items[0].provider,'smsticket');
});

test('Prague geographic query stays within the six-request budget and excludes other cities and markets',async()=>{
  const prague={...raw,id:'prague-district',_embedded:{venues:[{name:'Arena',city:{name:'Praha 9'},country:{countryCode:'CZ'}}]}};
  const other={...raw,id:'nearby-town',_embedded:{venues:[{name:'Arena',city:{name:'Kladno'},country:{countryCode:'CZ'}}]}};
  const feed=await collectCityTicketmaster(CITIES,{env,now,fetchGuarded:async(url)=>{
    if(url.searchParams.has('latlong')){
      assert.equal(url.searchParams.get('countryCode'),'CZ');assert.equal(url.searchParams.get('radius'),'30');
      assert.equal(url.searchParams.has('city'),false);return response([prague,other,raw]);
    }
    return response([]);
  }});
  assert.equal(feed.requests,6);assert.equal(feed.events.length,1);assert.equal(feed.events[0].id,'ticketmaster-prague-district');
  assert.equal(feed.coverage.praha.rawReceived,3);assert.equal(feed.coverage.praha.received,1);
});

test('preview retains genuine Ticketmaster info and pleaseNote boundaries without additional requests or production field metadata',async()=>{
 const event={...raw,info:'Event info — with punctuation.',pleaseNote:'Original visitor note.'};
 for(const CONTEXT of ['deploy-preview','production']){
  const feed=await collectCityTicketmaster([CITIES[5]],{env:{...env,CONTEXT},allowProduction:true,now,fetchGuarded:async()=>response([event])});
  assert.equal(feed.requests,1);
  assert.deepEqual(feed.events[0].catalogTranslationFields,CONTEXT==='deploy-preview'?[event.info,event.pleaseNote]:undefined);
  assert.equal(feed.events[0].description.cs,event.info+' — '+event.pleaseNote);
 }
});

test('later pages complete the lists only, after every city has its first page, and stop on denial',async()=>{
  const full=page=>Array.from({length:100},(_,i)=>({...raw,id:'p'+page+'-'+i,_embedded:{venues:[{name:'Arena',city:{name:'Praha'},country:{countryCode:'CZ'}}]}}));
  const run=async(options,deny=99)=>{const calls=[];const feed=await collectCityTicketmaster(CITIES,{env,now,...options,fetchGuarded:async url=>{
    const page=Number(url.searchParams.get('page')||0);calls.push(page);
    if(!url.searchParams.has('latlong'))return response([]);
    return page>=deny?{ok:false,status:429}:response(full(page),1000);}});return {calls,feed};};
  const all=await run({extraPages:3});
  assert.deepEqual(all.calls,[0,0,0,0,0,0,1,2,3]);
  assert.equal(all.feed.events.length,100);assert.equal(all.feed.more.length,300);assert.equal(all.feed.coverage.praha.state,'partial');
  const denied=await run({extraPages:8},2);
  assert.deepEqual(denied.calls,[0,0,0,0,0,0,1,2]);assert.equal(denied.feed.more.length,100);assert.equal(denied.feed.events.length,100);
  assert.equal((await run({})).calls.length,6);
});
