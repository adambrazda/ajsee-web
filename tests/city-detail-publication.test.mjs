import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { CITIES } from '../scripts/build-city-catalog-preview.mjs';
import { cityBaseline,cityDetailSlug,reviewCityDetails,buildCityDetailRecords } from '../shared/event-details/city-detail-publication.js';
import { validateCatalogApprovals,catalogCurrent,catalogApprovalForSlug,renderCatalogRecord } from '../shared/event-details/catalog-publication.js';
import { createEventDetailPage } from '../netlify/functions/event-detail-page.js';
const now=new Date('2026-12-14T22:00:00Z'),stamp=now.toISOString();
const shell='<!doctype html><html lang="cs"><head><!--AJSEE_EVENT_HEAD--></head><body><!--AJSEE_EVENT_BODY--></body></html>';
const providers=['smsticket','colosseumticket','ticketmaster'];
const sources=Object.fromEntries(providers.map(p=>[p,stamp]));
function item(city,provider,i=0){
  const id=provider+'-'+city.slug+'-'+i;
  const tickets=provider==='smsticket'?'https://www.smsticket.cz/event?a_box=test':provider==='colosseumticket'?'https://colosseumticket.'+(city.country==='SK'?'sk':'cz')+'/event?a_box=test':'/.netlify/functions/tmOutbound?to=https%3A%2F%2Fwww.ticketmaster.cz%2Fevent&eid='+id;
  return {id,provider,city:city.slug,country:city.country,actualCity:city.name,venue:'Sál',title:'Koncert '+id,category:'concert',date:'2027-01-10',time:'19:00',startDate:'2027-01-10T19:00:00+01:00',observedAt:stamp,tickets,price:{minimum:25,currency:city.country==='SK'?'EUR':'CZK',observedAt:stamp,checkedAt:'2026-12-14'}};
}
const cities=CITIES.map(c=>({...c,sources,items:Array.from({length:50},(_,i)=>item(c,providers[i%3],i))}));
function approval(x){return {id:x.id,baseline:cityBaseline(x),description:('Testovací redakční obsah pro izolované ověření dat '+x.id+'. ').repeat(5).trim(),rightsRef:'TEST-ONLY',approvedAt:stamp,editorialApproved:true,rightsConfirmed:true,identityReviewed:true};}
const manifest={version:2,enabled:true,entries:cities.flatMap(c=>c.items.map(approval))};
test('city detail approval covers all 300 slots, all providers and both markets without automatic approval',()=>{
  const review=reviewCityDetails(cities);assert.equal(review.length,300);
  assert.ok(review.every(x=>x.publicationApproved===false));
  assert.equal(new Set(review.map(x=>x.slug)).size,300);
  validateCatalogApprovals(manifest);
  const snapshot=buildCityDetailRecords(manifest,cities,now);
  assert.equal(snapshot.records.length,300);assert.ok(snapshot.records.every(r=>catalogCurrent(r,catalogApprovalForSlug(manifest,r.slug),now)));
  assert.deepEqual(buildCityDetailRecords({version:2,enabled:false,entries:[]},null,now).records,[]);
  assert.throws(()=>validateCatalogApprovals({...manifest,entries:[{...manifest.entries[0],rightsConfirmed:false}]}));
});
test('city detail remains stable outside top 50, while changed, stale or absent observations suppress indexability',()=>{
  const x=cities[5].items[1],a=approval(x),m={version:2,enabled:true,entries:[a]},c={...cities[5],items:[],inventory:[x]};
  const current=buildCityDetailRecords(m,[c],now).records[0];assert.equal(current.slug,cityDetailSlug(x.id));assert.equal(catalogCurrent(current,a,now),true);
  for(const city of [{...c,inventory:[]},{...c,inventory:[{...x,title:'Changed'}]},{...c,sources:{...sources,ticketmaster:null}}]){
    const record=buildCityDetailRecords(m,[city],now).records[0];
    assert.equal(record.slug,current.slug);assert.equal(catalogCurrent(record,a,now),false);assert.equal(record.event,null);
  }
  assert.equal(catalogCurrent(current,a,new Date(+now+86400001)),false);
});
test('Slovak EUR and date-only festivals use actual schema and expiry, not a fictional time or translation',async()=>{
  const x={...cities[5].items[1],time:'',startDate:'2027-01-10',endDate:'2027-01-12'};
  const a=approval(x),m={version:2,enabled:true,entries:[a]},snapshot=buildCityDetailRecords(m,[{...cities[5],items:[x]}],now);
  const r=snapshot.records[0],page=renderCatalogRecord(shell,r,a,now),dom=new JSDOM(page.html);
  try{
    const doc=dom.window.document,schema=JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent)['@graph'][0];
    assert.equal(schema.startDate,'2027-01-10');assert.equal(schema.endDate,'2027-01-12');assert.equal(schema.offers.priceCurrency,'EUR');
    assert.equal(schema.location.address.addressCountry,'SK');assert.equal(schema.image,undefined);
    assert.equal(doc.querySelector('.detail-cta').getAttribute('href'),x.tickets);assert.equal(doc.querySelectorAll('link[hreflang]').length,0);
  }finally{dom.window.close();}
  const handler=createEventDetailPage({publication:m,policy:{productionEnabled:false},now:()=>now,loadAsset:async name=>name==='catalog.json'?JSON.stringify(snapshot):shell});
  const url='https://ajsee.cz/udalosti/'+r.slug+'/';
  assert.equal((await handler(new Request(url))).status,200);
  assert.equal((await handler(new Request(url.replace('/udalosti/','/sk/udalosti/')))).status,404);
  assert.equal((await handler(new Request(url.replace(r.slug,'akce-000000000000000000000000')))).status,404);
});

test('unapproved city detail route is inaccessible and a held approved route is noindex on GET and HEAD',async()=>{
  const x=cities[0].items[0],a=approval(x),m={version:2,enabled:true,entries:[a]};
  const snapshot=buildCityDetailRecords(m,[{...cities[0],items:[]}],now);
  const url='https://ajsee.cz/udalosti/'+cityDetailSlug(x.id)+'/';
  const handler=publication=>createEventDetailPage({publication,policy:{productionEnabled:false},now:()=>now,loadAsset:async name=>name==='catalog.json'?JSON.stringify(snapshot):shell});
  assert.equal((await handler({version:2,enabled:false,entries:[]})(new Request(url))).status,404);
  for(const method of ['GET','HEAD']){
    const res=await handler(m)(new Request(url,{method}));
    assert.equal(res.status,200);assert.equal(res.headers.get('X-Robots-Tag'),'noindex, follow');
    if(method==='GET')assert.ok(!(await res.text()).includes('detail-cta'));
    else assert.equal(res.body,null);
  }
});
