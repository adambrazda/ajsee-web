import test from 'node:test';
import assert from 'node:assert/strict';
import { planAutomaticCityPublication } from '../../scripts/plan-automatic-city-publication.mjs';
import { cityDetailSlug,cityArchiveEnd } from '../../shared/event-details/city-detail-publication.js';
import { catalogCurrent } from '../../shared/event-details/catalog-publication.js';
import { automaticCityEnabled,effectiveCatalogManifest } from '../../shared/city-automatic-manifest.js';
import { registryUrl,transitionCityRegistry,validateCityRegistry } from '../../shared/city-identity-registry.js';
import { nextHistory,validateHistory } from '../../shared/sitemap-history.js';
import { createHistoryRecorder } from '../../netlify/functions/register-sitemap-history.js';
import { createEventDetailPage } from '../../netlify/functions/event-detail-page.js';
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

import {JSDOM} from 'jsdom';
import {renderCatalogRecord} from '../../shared/event-details/catalog-publication.js';
import {fingerprint} from '../../scripts/build-indexnow.mjs';
import {changedUrls} from '../../shared/indexnow.js';
import {createChunkedPublication} from './chunked.mjs';
import {localizeCityPage} from '../../scripts/build-localized-city-pages.mjs';
import {CITY_LANGS,cityLocalePath} from '../../scripts/city-locale-copy.mjs';
import {CITIES} from '../../scripts/build-city-catalog-preview.mjs';
const shell=lang=>'<!doctype html><html lang="'+lang+'"><head><!--AJSEE_EVENT_HEAD--></head><body><header class="site-header"><div class="header-inner"><nav class="main-nav"><ul></ul></nav></div></header><!--AJSEE_EVENT_BODY--></body></html>';
const xml=urls=>'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+urls.map(u=>'<url><loc>'+u+'</loc></url>').join('')+'</urlset>';
const names=['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'];
function projection(f){
 const snapshot=JSON.parse(f['catalog.json']),manifest=JSON.parse(f['approvals.json']);
 assert.deepEqual(effectiveCatalogManifest(committed,snapshot,policy,now),manifest);
 assert.deepEqual(validateCityRegistry(JSON.parse(f['registry.json'])),validateCityRegistry(snapshot.cityRegistry));
 const history=validateHistory(JSON.parse(f['history.json']));
 assert.deepEqual(history.cityRegistry,snapshot.cityRegistry);
 const pages={};
 for(const record of snapshot.records){
  const approval=manifest.entries.find(a=>a.id===record.id);
  const page=renderCatalogRecord(shell('cs'),record,approval,now);
  assert.equal(page.indexable,true);
  pages[registryUrl(record)]=fingerprint(page.html,registryUrl(record));
 }
 const cities=JSON.parse(f['full-sources.json']).cities;
 const localized={};
 for(const lang of CITY_LANGS)for(const city of cities){
  const c={...CITIES.find(x=>x.slug===city.slug),...city,counts:{concert:city.items.length,stage:0,sport:0}};
  const url='https://ajsee.cz'+cityLocalePath(city.slug,lang);
  const html=localizeCityPage(shell(lang),c,{lang,approvedDetails:new Map(snapshot.records.map(r=>[r.id,'/udalosti/'+r.slug+'/'])),additionalDetails:[]});
  const dom=new JSDOM(html);
  try{assert.equal(dom.window.document.querySelector('link[rel=canonical]').href,url);assert.equal(dom.window.document.querySelectorAll('head link[hreflang]').length,7);}finally{dom.window.close();}
  localized[url]=html;pages[url]=fingerprint(html,url);
 }
 return {pages,localized};
}
function assets(){
 const input=data(),p=plan(input),f=Object.fromEntries(names.map(n=>[n,'{}']));
 f['catalog.json']=JSON.stringify(p.snapshot);f['approvals.json']=JSON.stringify(p.manifest);
 f['registry.json']=JSON.stringify(p.snapshot.cityRegistry);f['history.json']=JSON.stringify(publish(p));
 f['full-sources.json']=JSON.stringify(input);
 const {pages,localized}=projection(f);
 f['localized-release.json']=JSON.stringify(localized);f['sitemap.xml']=xml(Object.keys(pages));f['indexnow-manifest.json']=JSON.stringify({version:1,pages});
 return f;
}
function gate(next,prev){
 const f=next.files,{pages,localized}=projection(f);
 assert.deepEqual(JSON.parse(f['localized-release.json']),localized);
 assert.deepEqual(JSON.parse(f['indexnow-manifest.json']).pages,pages);
 assert.equal(f['sitemap.xml'],xml(Object.keys(pages)));
 if(prev)assert.deepEqual(changedUrls(JSON.parse(prev.files['indexnow-manifest.json']).pages,pages),[]);
 return true;
}
test('automatic V2 registry, 36 city locale pages, sitemap and fingerprints survive storage and rollback',async()=>{
 const data=new Map();let pointer=null;
 const p=createChunkedPublication({key:'opt-01e3g-test:seo-v2-fixture:active',validateSEO:gate,
 blobs:{async getWithMetadata(k){return data.has(k)?{data:data.get(k)}:null;},async setJSON(k,v){if(data.has(k))return {modified:false};data.set(k,v);return {modified:true};}},
 redis:{async get(){return pointer;},async eval(s,k,[old,next]){if(JSON.stringify(pointer??{id:null,revision:0})!==old)return 0;pointer=JSON.parse(next);return 1;}}});
 const f=assets(),a=await p.stage(f);assert.equal(await p.activate(a,await p.pointer()),true);
 assert.deepEqual({...((await p.read()).files)},f);
 const old=await p.pointer();
 for(const name of ['registry.json','localized-release.json','history.json','indexnow-manifest.json']){
  const bad={...f,[name]:'{}'},b=await p.stage(bad,a);
  await assert.rejects(p.activate(b,old));assert.deepEqual(await p.pointer(),old);
 }
 const b=await p.stage(f,a);assert.equal(await p.activate(b,old),true);
 assert.equal(await p.rollback(a,await p.pointer()),true);
 assert.deepEqual({...((await p.read()).files)},f);
 const snapshot=JSON.parse(f['catalog.json']),publication=JSON.parse(f['approvals.json']);
 const options={policy,runtimeEnv:{},now:()=>new Date('2028-01-01T00:00:00Z'),loadAsset:async name=>name==='catalog.json'?JSON.stringify(snapshot):shell('cs'),getStoreFn:()=>{throw Error('Offline fixture: storage forbidden');}};
 // Automatic publication expects the committed empty V2 activation, not the effective snapshot approvals.
 const handle=createEventDetailPage({...options,publication:committed});
 const invalid=createEventDetailPage({...options,publication});
 assert.equal((await invalid(new Request(registryUrl(snapshot.records[0])))).status,503);
 for(const method of ['GET','HEAD']){
  const response=await handle(new Request(registryUrl(snapshot.records[0]),{method}));
  assert.equal(response.status,410);
  assert.equal((await handle(new Request('https://ajsee.cz/udalosti/akce-000000000000000000000000/',{method}))).status,404);
 }
});

import {chunkCandidate} from './chunked.mjs';
import {createShadowReader} from './shadow-reader.mjs';
import {performance} from 'node:perf_hooks';
test('shadow reader feeds actual city renderers and detail handler; baseline remains authoritative',async()=>{
 const f=assets(),candidate=chunkCandidate(f),store=new Map(),calls=[];
 store.set('manifest/'+candidate.id,candidate.manifest);
 for(const [h,v] of candidate.blocks)store.set('block/'+h,v);
 const reader=createShadowReader({blobs:{async getWithMetadata(k){calls.push(k);return store.has(k)?{data:store.get(k)}:null;}},readPointer:async()=>({id:candidate.id,revision:1})});
 const t=performance.now(),session=await reader.open(),loaded={};
 for(const n of names)loaded[n]=await session.read(n);
 const cold=performance.now()-t,coldCalls=calls.length;
 const warmStart=performance.now(),warm=await reader.open();
 for(const n of names)assert.equal(await warm.read(n),f[n]);
 const warmMs=performance.now()-warmStart;
 assert.deepEqual(projection(loaded),projection(f));
 assert.deepEqual(JSON.parse(loaded['localized-release.json']),projection(f).localized);
 const snapshot=JSON.parse(f['catalog.json']);
 const opts={policy,publication:committed,runtimeEnv:{},getStoreFn:()=>{throw Error('Offline storage forbidden');}};
 const handler=(load,clock)=>createEventDetailPage({...opts,now:()=>clock,loadAsset:n=>n==='catalog.json'?load(n):shell(n.replace('.txt',''))});
 const baseline=n=>f[n],shadow=n=>session.read(n);
 async function response(h,url,method){const r=await h(new Request(url,{method}));return {status:r.status,headers:[...r.headers],body:await r.text()};}
 for(const clock of [now,new Date('2028-01-01T00:00:00Z')]){
  const a=handler(baseline,clock),b=handler(shadow,clock);
  for(const record of snapshot.records)for(const method of ['GET','HEAD']){
   const url=registryUrl(record),expected=await response(a,url,method);
   assert.deepEqual(await response(b,url,method),expected);
   assert.equal(expected.status,clock===now?200:410);
   if(clock===now&&method==='GET'){
    const dom=new JSDOM(expected.body);
    try{assert.ok([...dom.window.document.querySelectorAll('a[href]')].some(x=>x.href.includes('a_box=test')));}finally{dom.window.close();}
   }
  }
  for(const method of ['GET','HEAD'])assert.deepEqual(await response(b,'https://ajsee.cz/udalosti/akce-000000000000000000000000/',method),await response(a,'https://ajsee.cz/udalosti/akce-000000000000000000000000/',method));
 }
 const url=registryUrl(snapshot.records[0]),a=handler(baseline,now);
 const expected=await response(a,url,'GET');
 const unavailable=createShadowReader({blobs:{},readPointer:async()=>{throw Error('offline');}});
 // Shadow failure is observed separately; the authoritative response is never replaced.
 let shadowFailed=false;
 try{await unavailable.open();}catch{shadowFailed=true;}
 assert.equal(shadowFailed,true);assert.deepEqual(await response(a,url,'GET'),expected);
 console.log(JSON.stringify({coldMs:cold,warmMs,coldBlobReads:coldCalls,warmBlobReads:calls.length-coldCalls,scope:'offline-map-double'}));
});
