import test from 'node:test';
import assert from 'node:assert/strict';
import { planAutomaticCityPublication } from '../scripts/plan-automatic-city-publication.mjs';
import { cityDetailSlug,cityArchiveEnd } from '../shared/event-details/city-detail-publication.js';
import { catalogCurrent } from '../shared/event-details/catalog-publication.js';
import { automaticCityEnabled,effectiveCatalogManifest } from '../shared/city-automatic-manifest.js';
import { registryUrl,transitionCityRegistry,validateCityRegistry } from '../shared/city-identity-registry.js';
import { nextHistory,validateHistory } from '../shared/sitemap-history.js';
import { createHistoryRecorder } from '../netlify/functions/register-sitemap-history.js';
import { createEventDetailPage } from '../netlify/functions/event-detail-page.js';
const now=new Date('2026-12-15T12:00:00Z');
const stamp=now.toISOString(),providers=['smsticket','colosseumticket','ticketmaster'];
const policy={version:1,productionEnabled:true,ownerConfirmed:true,confirmedAt:'2026-12-15T00:00:00Z',providers:Object.fromEntries(providers.map(p=>[p,{descriptions:true,artwork:true}]))};
const committed={version:2,enabled:true,entries:[]},disabled={...committed,enabled:false};
const hash='a'.repeat(64),basePages={'https://ajsee.cz/events':{hash,date:null}};
const initial={version:2,deployId:'base',publishedAt:'2026-12-15T10:00:00Z',pages:basePages,retired:{}};
const citiesInfo=[['praha','Praha','CZ'],['brno','Brno','CZ'],['ostrava','Ostrava','CZ'],['plzen','Plzeň','CZ'],['zlin','Zlín','CZ'],['bratislava','Bratislava','SK']];
const desc='Večer nabídne živou hudbu a pestrý program. Návštěvníci uslyší známé skladby v podání hudebního souboru, který představí také další část svého repertoáru v samostatném koncertním vystoupení.';
function data(clock=now){
  const observedAt=clock.toISOString();
  const cities=citiesInfo.map(([city,actualCity,country])=>{
    const provider=country==='SK'?'colosseumticket':'smsticket';
    const items=[0,1].map(i=>({id:provider+'-'+city+'-'+i,provider,city,actualCity,country,title:'Koncert '+actualCity+' '+i,venue:'Sál',category:'concert',date:'2027-01-10',time:'19:00',startDate:'2027-01-10T19:00:00+01:00',observedAt,tickets:provider==='smsticket'?'https://www.smsticket.cz/event?a_box=test':'https://colosseumticket.sk/event?a_box=test',price:null}));
    return {slug:city,items:[items[0]],inventory:items,sources:Object.fromEntries(providers.map(p=>[p,observedAt]))};
  });
  const feeds=Object.fromEntries(providers.map(p=>[p,{events:cities.flatMap(c=>c.inventory).filter(x=>x.provider===p).map(x=>({id:x.id,partner:p,description:{cs:desc},image:p==='smsticket'?'https://www.smsticket.cz/cdn/events/a.jpg':'https://www.datocms-assets.com/123/photo.jpg'}))}]));
  return {cities,feeds};
}
function plan({cities,feeds}=data(),history=initial,clock=now,p=policy,options={}){
  return planAutomaticCityPublication(cities,feeds,p,history,clock,options);
}
function publish(p,previous=initial,clock=now,id='first'){
  const pages={...basePages};
  for(const r of p.snapshot.records)if(catalogCurrent(r,p.manifest.entries.find(a=>a.id===r.id),clock))pages[registryUrl(r)]={hash,date:null};
  return nextHistory(previous,{version:2,deployId:id,observedAt:clock.toISOString(),pages,cityRegistry:p.snapshot.cityRegistry},{id,publishedAt:clock.toISOString()}).state;
}
test('automatic production requires three explicit gates, and rehearsal never grants real approvals',()=>{
  assert.equal(automaticCityEnabled(disabled,{...policy,productionEnabled:false}),false);
  assert.throws(()=>automaticCityEnabled(disabled,policy,now));
  assert.throws(()=>plan(data(),initial,now,{...policy,productionEnabled:false}));
  const rehearsal=plan(data(),initial,now,{...policy,productionEnabled:false},{rehearsal:true});
  assert.equal(rehearsal.stats.new,6);
  assert.throws(()=>effectiveCatalogManifest(committed,rehearsal.snapshot,policy,now));
  const result=plan();
  assert.equal(result.stats.current,6);
  assert.ok(result.manifest.entries.every(a=>a.automatic===true&&a.editorialApproved===false&&a.identityReviewed===false));
  assert.equal(effectiveCatalogManifest(committed,result.snapshot,policy,now),result.manifest);
  assert.throws(()=>effectiveCatalogManifest(disabled,result.snapshot,{...policy,productionEnabled:false}));
});
test('daily rotation adds qualified new selections, preserves previous URLs and refreshes source content for off-selection records',()=>{
  const first=plan(),history=publish(first),tomorrow=new Date(+now+86400000),d=data(tomorrow);
  for(const c of d.cities)c.items=[c.inventory[1]];
  for(const feed of Object.values(d.feeds))for(const r of feed.events)r.description.cs=desc+' Aktualizovaný program je uveden pořadatelem.';
  const second=plan(d,history,tomorrow);
  assert.equal(second.stats.new,6);assert.equal(second.stats.retained,6);assert.equal(second.stats.offSelection,6);assert.equal(second.stats.current,12);
  for(const r of first.snapshot.cityRegistry.entries){
    assert.deepEqual(second.snapshot.cityRegistry.entries.find(x=>x.id===r.id),r);
    const record=second.snapshot.records.find(x=>x.id===r.id);
    assert.ok(record.event.partnerContent.description.includes('Aktualizovaný'));
    assert.equal(record.slug,cityDetailSlug(r.id));
  }
  const next=publish(second,history,tomorrow,'second');
  assert.equal(next.cityRegistry.entries.length,12);
  assert.equal(next.cityDetailRoutes.length,12);
  assert.ok(!JSON.stringify(next.cityRegistry).includes('Aktualizovaný'));
  assert.ok(!JSON.stringify(next.cityRegistry).includes('https://'));
});
test('missing, changed or insufficient content holds a known URL without stale offers; fresh matching facts restore it',()=>{
  const first=plan(),history=publish(first),clock=new Date(+now+86400000),d=data(clock);
  const target=d.cities[0].items[0].id;
  d.feeds.smsticket.events.find(x=>x.id===target).description.cs='Krátké';
  const held=plan(d,history,clock);
  assert.equal(held.snapshot.records.find(r=>r.id===target).state,'held');
  assert.equal(held.manifest.entries.find(a=>a.id===target).partnerContent,undefined);
  assert.equal(held.snapshot.records.find(r=>r.id===target).event,null);
  const heldHistory=publish(held,history,clock,'held');
  const later=new Date(+clock+86400000),fresh=data(later);
  const changed=structuredClone(fresh);changed.cities[0].items[0].venue='Jiný sál';
  assert.equal(plan(changed,heldHistory,later).snapshot.records.find(r=>r.id===target).state,'held');
  const missing=structuredClone(fresh);missing.cities[0].inventory=missing.cities[0].inventory.slice(1);missing.cities[0].items=missing.cities[0].inventory;
  assert.equal(plan(missing,heldHistory,later).snapshot.records.find(r=>r.id===target).state,'held');
  const restored=plan(fresh,heldHistory,later);
  assert.equal(restored.snapshot.records.find(r=>r.id===target).state,'current');
  assert.equal(restored.snapshot.records.find(r=>r.id===target).slug,cityDetailSlug(target));
  const outage=data(later);outage.cities[0].sources.ticketmaster=null;
  assert.throws(()=>plan(outage,heldHistory,later),/source unavailable/);
});
test('registry transition rejects unknown, altered, dropped or content-bearing identities; rollback retains the floor',()=>{
  const first=plan(),history=publish(first);
  const clock=new Date(+now+86400000);
  const candidate=structuredClone(history.cityRegistry);candidate.entries.pop();
  assert.throws(()=>transitionCityRegistry(history,candidate,basePages,clock),/lost or changed/);
  const altered=structuredClone(history.cityRegistry);altered.entries[0].baseline.venue='Other venue';
  assert.throws(()=>transitionCityRegistry(history,altered,basePages,clock),/lost or changed/);
  const leaked=structuredClone(history.cityRegistry);leaked.entries[0].image='https://example.test/a.jpg';
  assert.throws(()=>validateCityRegistry(leaked,clock));
  assert.throws(()=>transitionCityRegistry(null,first.snapshot.cityRegistry,basePages,clock),/not in published sitemap/);
  const rollback=nextHistory(history,{version:2,deployId:'rollback',observedAt:clock.toISOString(),pages:basePages},{id:'rollback',publishedAt:clock.toISOString()}).state;
  assert.deepEqual(rollback.cityRegistry,history.cityRegistry);
  assert.deepEqual(rollback.cityDetailRoutes,history.cityDetailRoutes);
  assert.throws(()=>validateHistory({...rollback,cityDetailRoutes:[]}));
});
test('expiry prunes only minimal history records, retains permanent route identity and forbids silent ID reuse',()=>{
  const first=plan(),history=publish(first),late=new Date(cityArchiveEnd(history.cityRegistry.entries[0].baseline)+90*86400000);
  const d=data(late);
  for(const c of d.cities)for(const item of c.inventory){item.date='2028-01-10';item.startDate='2028-01-10T19:00:00+01:00';}
  const expired=plan(d,history,late);
  assert.equal(expired.stats.expired,6);assert.equal(expired.stats.new,0);assert.equal(expired.stats.withdrawn,6);
  const next=publish(expired,history,late,'expired');
  assert.equal(next.cityRegistry.entries.length,0);assert.equal(next.cityDetailRoutes.length,6);
});
test('real GET and HEAD use gated automatic snapshot, with held or archived noindex and expired tombstone',async()=>{
  const first=plan(),id=first.manifest.entries[0].id,url=registryUrl({id});
  const shell='<!doctype html><html lang="cs"><head><!--AJSEE_EVENT_HEAD--></head><body><!--AJSEE_EVENT_BODY--></body></html>';
  const handler=(snapshot,clock,publication=committed,p=policy)=>createEventDetailPage({publication,policy:p,now:()=>clock,loadAsset:async name=>name==='catalog.json'?JSON.stringify(snapshot):shell});
  for(const method of ['GET','HEAD']){
    const response=await handler(first.snapshot,now)(new Request(url,{method}));
    assert.equal(response.status,200);assert.equal(response.headers.get('X-Robots-Tag'),null);
    if(method==='HEAD')assert.equal(response.body,null);
    else assert.match(await response.text(),/detail-cta/);
  }
  const end=cityArchiveEnd(first.manifest.entries[0].baseline);
  const archive=await handler(first.snapshot,new Date(end))(new Request(url));
  assert.equal(archive.status,200);assert.equal(archive.headers.get('X-Robots-Tag'),'noindex, follow');
  assert.ok(!(await archive.text()).includes('detail-cta'));
  assert.equal((await handler(first.snapshot,new Date(end+90*86400000))(new Request(url))).status,410);
  assert.equal((await handler(first.snapshot,now,disabled,{...policy,productionEnabled:false})(new Request(url))).status,503);
  assert.equal((await handler({version:1,records:[],retiredSlugs:[cityDetailSlug(id)]},now,disabled,{...policy,productionEnabled:false})(new Request(url))).status,410);
});

test('actual history recorder accepts registry only on verified production deploy and uses atomic storage',async()=>{
  const result=plan(),pages={...basePages};
  for(const r of result.snapshot.records)pages[registryUrl(r)]={hash,date:null};
  const manifest={version:2,deployId:'first',observedAt:stamp,pages,proposed:pages,baselineDeployId:'base',
    activation:{mode:'history',floorDeployId:'base',storedFloorDeployId:'base'},cityRegistry:result.snapshot.cityRegistry};
  let written=null,loads=0,writes=0;
  const store={getWithMetadata:async()=>({data:initial,etag:'prior'}),set:async(key,body,options)=>{
    const {metadata,...condition}=options;assert.deepEqual(condition,{onlyIfMatch:'prior'});assert.ok(metadata.ajseeOperationId);written=JSON.parse(body);writes++;return {modified:true,etag:'next'};
  }};
  const deploy={context:'production',state:'ready',id:'first',publishedAt:stamp};
  const recorder=createHistoryRecorder({getStoreFn:()=>store,loadManifest:async()=>{loads++;return JSON.stringify(manifest);},log:{info(){},warn(){},error(){}}});
  assert.equal((await recorder({deploy:{...deploy,context:'deploy-preview'}})).status,'skipped-unpublished');
  assert.equal(loads,0);assert.equal(writes,0);
  assert.equal((await recorder({deploy})).status,'recorded');
  assert.equal(writes,1);assert.deepEqual(written.cityRegistry,result.snapshot.cityRegistry);
  const unsafe=createHistoryRecorder({getStoreFn:()=>store,loadManifest:async()=>JSON.stringify({...manifest,activation:null})});
  await assert.rejects(unsafe({deploy}),/verified publication activation/);
  assert.equal(writes,1);
});


test('city detail navigation moves off-selection records into native disclosures without losing any current URL',async()=>{
  const {mkdtemp,mkdir,writeFile,readFile,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {JSDOM}=await import('jsdom');
  const {CITIES,renderCityPage}=await import('../scripts/build-city-catalog-preview.mjs');
  const {groupAdditionalCityDetails,writeCityPublication,writeCityDetailPublication}=await import('../scripts/build-city-publication.mjs');
  const {verifyCityDetailNavigation}=await import('../scripts/verify-city-detail-navigation.mjs');
  const {catalogApprovalMap}=await import('../shared/event-details/catalog-publication.js');
  const first=plan(),history=publish(first),clock=new Date(+now+86400000),d=data(clock);
  for(const c of d.cities)c.items=[c.inventory[1]];
  const second=plan(d,history,clock);
  const cities=d.cities.map(c=>({...CITIES.find(x=>x.slug===c.slug),...c,counts:{concert:1,stage:0,sport:0},items:c.items.map(x=>({...x,slug:'tip-'+cityDetailSlug(x.id).slice(5,25),expiresAt:Date.parse(x.startDate)}))}));
  const approvedDetails=new Map(cities.flatMap(c=>c.items.map(x=>[x.id,'/udalosti/'+cityDetailSlug(x.id)+'/'])));
  const groups=groupAdditionalCityDetails(cities,approvedDetails,second.manifest,second.snapshot,clock);
  assert.equal([...groups.values()].flat().length,6);
  const root=await mkdtemp(join(tmpdir(),'ajsee-city-navigation-'));
  const shell='<!doctype html><html lang="cs"><head><!--AJSEE_EVENT_HEAD--></head><body><!--AJSEE_EVENT_BODY--></body></html>';
  try{
    await mkdir(join(root,'events'));

    for(const lang of ['cs','en','de','sk','pl','hu']){
      const dir=lang==='cs'?root:join(root,lang);
      await mkdir(dir,{recursive:true});
      await writeFile(join(dir,'index.html'),'<html lang="'+lang+'"><head><title>Home</title></head><body><main><section class="home-partners--tickets"><h2>Partners</h2></section><section id="existing">Existing content</section></main></body></html>');
    }

    const events='<html><body><main><section data-event-landings><h2>Akce</h2></section></main></body></html>';
    for(const file of ['events.html','events/index.html'])await writeFile(join(root,file),events);
    await writeCityDetailPublication(root,shell,second.manifest,second.snapshot,clock);
    await writeCityPublication(root,shell,{enabled:true,cities,approvedDetails,additionalDetails:groups});
    const approvals=catalogApprovalMap(second.manifest);
    assert.deepEqual(await verifyCityDetailNavigation(root,second.snapshot.records,approvals,clock),{primary:6,additional:6,total:12,legacyList:false});
    const empty=new JSDOM(renderCityPage(shell,cities[0],{publicRoutes:true,approvedDetails}));
    try{assert.equal(empty.window.document.querySelector('[data-city-additional-events]'),null);}finally{empty.window.close();}
    const file=join(root,'akce','praha','index.html'),original=await readFile(file,'utf8');
    const dom=new JSDOM(original);
    try{
      const disclosure=dom.window.document.querySelector('details[data-city-additional-events]');
      assert.equal(disclosure.open,false);
      assert.match(disclosure.querySelector('summary').textContent,/Další akce v Praze/);
      assert.equal(disclosure.querySelectorAll('a[href]').length,1);
      disclosure.remove();
      await writeFile(file,dom.serialize());
      await assert.rejects(verifyCityDetailNavigation(root,second.snapshot.records,approvals,clock),/coverage mismatch/);
    }finally{dom.window.close();}
    await writeFile(file,original);
    // A held record may not appear in the extra list.
    const held=structuredClone(second.snapshot);
    const target=held.records.find(r=>r.id===groups.get('praha')[0].id);
    target.state='held';target.event=null;
    const clean=groupAdditionalCityDetails(cities,approvedDetails,second.manifest,held,clock);
    assert.equal(clean.get('praha').length,0);
    await assert.rejects(verifyCityDetailNavigation(root,held.records,approvals,clock),/coverage mismatch/);
  }finally{await rm(root,{recursive:true,force:true});}
});


test('previously registered same-day occurrences remain in additional links, not the tomorrow selection',async()=>{
  const {groupAdditionalCityDetails}=await import('../scripts/build-city-publication.mjs');
  const firstData=data();
  for(const city of firstData.cities)for(const item of city.inventory){
    item.date='2026-12-16';item.startDate='2026-12-16T19:00:00+01:00';
  }
  const first=plan(firstData),history=publish(first),clock=new Date('2026-12-16T12:00:00Z'),d=data(clock);
  for(const city of d.cities){
    city.inventory[0].date='2026-12-16';city.inventory[0].startDate='2026-12-16T19:00:00+01:00';
    city.items=[city.inventory[1]];
  }
  const second=plan(d,history,clock);
  const selected=new Map(d.cities.flatMap(c=>c.items.map(x=>[x.id,'/udalosti/'+cityDetailSlug(x.id)+'/'])));
  const extra=groupAdditionalCityDetails(d.cities,selected,second.manifest,second.snapshot,clock);
  assert.equal(second.stats.retained,6);
  assert.equal(second.stats.current,12);
  assert.equal([...extra.values()].flat().length,6);
  for(const city of d.cities)assert.equal(extra.get(city.slug)[0].slug,cityDetailSlug(city.inventory[0].id));
});

import {CITY_BUILD_MIN_REMAINING_MS} from '../scripts/plan-automatic-city-publication.mjs';
test('hosted build lead excludes imminent occurrences before rendering and keeps historical identity across show start',()=>{
 const first=plan(),history=publish(first),deadline=Date.parse('2027-01-10T19:00:00+01:00');
 const before=new Date(deadline-CITY_BUILD_MIN_REMAINING_MS-1),inside=new Date(deadline-5*60*1000),after=new Date(deadline+1000);
 const options={publicationLeadMs:CITY_BUILD_MIN_REMAINING_MS};
 const earlier=plan(data(before),history,before,policy,options);
 assert.equal(earlier.stats.current,6);
 const held=plan(data(inside),history,inside,policy,options);
 assert.equal(held.stats.current,0);assert.equal(held.stats.held,6);
 assert.deepEqual(held.snapshot.cityRegistry,first.snapshot.cityRegistry);
 for(const r of held.snapshot.records){
  const approval=held.manifest.entries.find(a=>a.id===r.id);
  assert.equal(r.event,null);
  assert.equal(catalogCurrent(r,approval,inside),false);
  assert.equal(catalogCurrent(r,approval,after),false);
 }
 const noNew=plan(data(inside),initial,inside,policy,options);
 assert.equal(noNew.stats.new,0);
 const ordinary=plan(data(inside),history,inside);
 assert.equal(ordinary.stats.current,6);
 assert.equal(catalogCurrent(ordinary.snapshot.records[0],ordinary.manifest.entries.find(a=>a.id===ordinary.snapshot.records[0].id),after),false);
 assert.throws(()=>plan(data(inside),history,inside,policy,{publicationLeadMs:-1}));
});
