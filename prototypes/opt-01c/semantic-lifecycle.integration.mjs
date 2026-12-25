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
const hash='a'.repeat(64),basePages={
 'https://ajsee.cz/events':{hash,date:'2026-12-14'},
 'https://ajsee.cz/':{hash,date:'2026-12-14'},
 'https://ajsee.cz/blog/editorial-fixture/':{hash,date:'2026-12-13'},
 'https://ajsee.cz/udalosti/tip-editorial-fixture/':{hash,date:null}
};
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

import {renderCatalogRecord} from '../../shared/event-details/catalog-publication.js';
import {fingerprint} from '../../scripts/build-indexnow.mjs';
import {validateHistoryTransition} from './semantic-history.mjs';
function release(p,previous,clock,id){
 const pages={...Object.fromEntries(Object.entries(basePages).map(([u,v])=>[u,v.hash]))};
 const shell='<!doctype html><html lang="cs"><head><!--AJSEE_EVENT_HEAD--></head><body><!--AJSEE_EVENT_BODY--></body></html>';
 for(const r of p.snapshot.records){
  const page=renderCatalogRecord(shell,r,p.manifest.entries.find(a=>a.id===r.id),clock);
  if(page.indexable)pages[registryUrl(r)]=fingerprint(page.html,registryUrl(r));
 }
 const observedAt=clock.toISOString();
 const state=nextHistory(previous,{version:2,deployId:id,observedAt,pages:Object.fromEntries(Object.entries(pages).map(([u,hash])=>[u,{hash,date:null}])),cityRegistry:p.snapshot.cityRegistry},{id,publishedAt:observedAt}).state;
 const files={'history.json':JSON.stringify(state),'registry.json':JSON.stringify(p.snapshot.cityRegistry),'indexnow-manifest.json':JSON.stringify({version:1,pages})};
 const result=validateHistoryTransition({'history.json':JSON.stringify(previous)},files,{observedAt,publicationId:id,renderedPages:pages});
 return {state,files,result,pages};
}
test('daily rotation and changed content use real renderer fingerprints and preserve identity',()=>{
 const first=plan(),a=release(first,initial,now,'first'),clock=new Date(+now+86400000),d=data(clock);
 for(const c of d.cities)c.items=[c.inventory[1]];
 for(const feed of Object.values(d.feeds))for(const r of feed.events)r.description.cs=desc+' Aktualizovaný program je uveden pořadatelem.';
 const second=plan(d,a.state,clock),b=release(second,a.state,clock,'second');
 assert.equal(second.stats.new,6);assert.equal(second.stats.retained,6);
 assert.equal(b.state.cityDetailRoutes.length,12);
 for(const r of first.snapshot.cityRegistry.entries){assert.deepEqual(second.snapshot.cityRegistry.entries.find(x=>x.id===r.id),r);assert.ok(b.result.changed.includes(registryUrl(r)));}
 const bad=structuredClone(second.snapshot.cityRegistry);bad.entries.pop();
 assert.throws(()=>validateHistoryTransition(a.files,{...b.files,'registry.json':JSON.stringify(bad)},{observedAt:clock.toISOString(),publicationId:'second',renderedPages:b.pages}));
});
test('held and expired events leave index but retain permanent route history',()=>{
 const first=plan(),a=release(first,initial,now,'first'),clock=new Date(+now+86400000),d=data(clock),target=d.cities[0].items[0].id;
 d.feeds.smsticket.events.find(x=>x.id===target).description.cs='Krátké';
 const held=plan(d,a.state,clock),b=release(held,a.state,clock,'held');
 assert.equal(held.snapshot.records.find(r=>r.id===target).state,'held');
 assert.ok(!Object.hasOwn(b.pages,registryUrl({id:target})));
 assert.ok(b.result.changed.includes(registryUrl({id:target})));
 const late=new Date(cityArchiveEnd(a.state.cityRegistry.entries[0].baseline)+90*86400000),expired=plan(data(late),b.state,late),c=release(expired,b.state,late,'expired');
 assert.equal(c.state.cityRegistry.entries.length,0);
 assert.deepEqual(c.state.cityDetailRoutes,a.state.cityDetailRoutes);
 const outage=data(clock);outage.cities[0].sources.ticketmaster=null;
 assert.throws(()=>plan(outage,a.state,clock),/source unavailable/);
});

import {createSemanticPublication} from './semantic-publication.mjs';
test('semantic history gate is mandatory at CAS boundary; failed candidates remain invisible',async()=>{
 const first=plan(),a=release(first,initial,now,'first'),clock=new Date(+now+86400000),d=data(clock);
 for(const c of d.cities)c.items=[c.inventory[1]];
 const second=plan(d,a.state,clock),b=release(second,a.state,clock,'second');
 const map=new Map();let pointer=null,calls=0,allow=true;
 const blobs={getWithMetadata:async k=>map.has(k)?{data:map.get(k)}:null,setJSON:async(k,v)=>{if(map.has(k))return {modified:false};map.set(k,v);return {modified:true};}};
 const redis={get:async()=>pointer,eval:async(_s,_k,[old,value])=>{calls++;if(JSON.stringify(pointer??{id:null,revision:0})!==old)return 0;pointer=JSON.parse(value);return 1;}};
 const opts={blobs,redis,key:'opt-01e3g-test:semantic-boundary:active',validateBaseline:async()=>true,validateLocalized:async()=>allow,renderEvidence:async()=>({observedAt:clock.toISOString(),publicationId:'second',renderedPages:b.pages})};
 assert.throws(()=>createSemanticPublication({...opts,validateLocalized:undefined}),/Mandatory/);
 const p=createSemanticPublication(opts);
 const files=(r,planned)=>({...Object.fromEntries(['approvals','full-sources','title-sources','localized-release'].map(n=>[n+'.json','{}'])),'catalog.json':JSON.stringify(planned.snapshot),'refresh-status.json':'{"version":1}','sitemap.xml':'<urlset/>',...r.files});
 const base=await p.stage(files(a,first));assert.equal(await p.activate(base,{id:null,revision:0}),true);
 const expected=await p.pointer(),candidate=files(b,second);
 const bad=await p.stage({...candidate,'history.json':a.files['history.json']},base);
 await assert.rejects(p.activate(bad,expected));assert.deepEqual(await p.pointer(),expected);assert.equal(calls,1);
 const good=await p.stage(candidate,base);allow=false;
 await assert.rejects(p.activate(good,expected),/SEO rejected/);assert.equal(calls,1);
 allow=true;assert.equal(await p.activate(good,expected),true);
 assert.equal(await p.activate(good,expected),false);assert.equal(calls,2);
 assert.equal((await p.read()).id,good);assert.equal(p.rollback,undefined);
});

import {createSemanticRefresh} from './monotonic-refresh.mjs';
test('daily coordinator publishes legitimate rotation only through semantic CAS gate',async()=>{
 const first=plan(),a=release(first,initial,now,'first'),clock=new Date(+now+86400000),d=data(clock);
 for(const c of d.cities)c.items=[c.inventory[1]];
 const second=plan(d,a.state,clock),b=release(second,a.state,clock,'second');
 const map=new Map();let pointer=null,allow=false,calls=0;
 const blobs={getWithMetadata:async k=>map.has(k)?{data:map.get(k)}:null,setJSON:async(k,v)=>{if(map.has(k))return {modified:false};map.set(k,v);return {modified:true};}};
 const redis={get:async()=>pointer,eval:async(_s,_k,[old,value])=>{calls++;if(JSON.stringify(pointer??{id:null,revision:0})!==old)return 0;pointer=JSON.parse(value);return 1;}};
 const storage={blobs,redis,key:'opt-01e3g-test:semantic-daily-fixture:active',validateBaseline:async()=>true,validateLocalized:async()=>allow,renderEvidence:async()=>({observedAt:clock.toISOString(),publicationId:'second',renderedPages:b.pages})};
 const p=createSemanticPublication(storage);
 const files=(r,planned)=>({...Object.fromEntries(['approvals','full-sources','title-sources','localized-release'].map(n=>[n+'.json','{}'])),'catalog.json':JSON.stringify(planned.snapshot),'refresh-status.json':'{"version":1}','sitemap.xml':'<urlset/>',...r.files});
 const base=await p.stage(files(a,first));assert.equal(await p.activate(base,{id:null,revision:0}),true);
 const run='a'.repeat(32),opts={storage,clock:()=>+clock,prepare:async()=>files(b,second),validate:async()=>true};
 const phases=[];
 const c=createSemanticRefresh({...opts,onProgress:({phase})=>phases.push(phase)}),before=await c.pointer();
 await assert.rejects(c.refresh(run),/SEO rejected/);assert.deepEqual(await c.pointer(),before);assert.equal(calls,1);
 assert.deepEqual(phases,['staged-assets-released','activation-inputs-verified','activation-history-verified']);
 // Abort at every new phase must leave the active pointer and ledger untouched.
 for(const phase of phases){
  const aborted=createSemanticRefresh({...opts,onProgress:p=>{if(p.phase===phase)throw Error('E30 observer abort');}});
  await assert.rejects(aborted.refresh(run),/E30 observer abort/);
  assert.deepEqual(await aborted.pointer(),before);assert.equal(calls,1);
  assert.equal((await aborted.inspect(run)).completed,false);
 }
 let advancingClock=+clock;
 const expired=createSemanticRefresh({...opts,clock:()=>advancingClock,onProgress:p=>{if(p.phase==='staged-assets-released')advancingClock+=86400000;}});
 await assert.rejects(expired.refresh(run),/Refresh window changed/);
 assert.deepEqual(await expired.pointer(),before);assert.equal(calls,1);
 allow=true;
 const bad=createSemanticRefresh({...opts,prepare:async()=>({...files(b,second),'history.json':a.files['history.json']})});
 await assert.rejects(bad.refresh(run));assert.equal(calls,1);
 assert.equal((await c.refresh(run)).status,'activated');
 assert.equal((await c.refresh(run)).status,'already-covered');
 assert.equal((await c.inspect(run)).completed,true);
 assert.equal((await c.pointer()).revision,2);
 await assert.rejects(c.restore(base),/Unsafe restore/);
 assert.equal((await c.pointer()).revision,2);
 assert.equal(c.rollback,undefined);
});

import {createDailyCatalogPipeline} from './daily-catalog-pipeline.mjs';
test('daily pipeline rejects missing partner before artifact preparation',async()=>{
 const first=plan(),a=release(first,initial,now,'first'),clock=new Date(+now+86400000);
 const map=new Map();let pointer=null,calls=0;
 const blobs={getWithMetadata:async k=>map.has(k)?{data:map.get(k)}:null,setJSON:async(k,v)=>{if(map.has(k))return {modified:false};map.set(k,v);return {modified:true};}};
 const redis={get:async()=>pointer,eval:async(_s,_k,[old,value])=>{calls++;if(JSON.stringify(pointer??{id:null,revision:0})!==old)return 0;pointer=JSON.parse(value);return 1;}};
 const storage={blobs,redis,key:'opt-01e3g-test:daily-pipeline-fixture:active'};
 const p=createSemanticPublication({...storage,validateBaseline:async()=>true,validateLocalized:async()=>false,renderEvidence:async()=>assert.fail('unexpected rendering')});
 const files={...Object.fromEntries(['full-sources','title-sources','localized-release'].map(n=>[n+'.json','{}'])),'approvals.json':JSON.stringify(first.manifest),'catalog.json':JSON.stringify(first.snapshot),'refresh-status.json':'{"version":1}','sitemap.xml':baselineSitemap(a.state),...a.files};
 const base=await p.stage(files);assert.equal(await p.activate(base,{id:null,revision:0}),true);
 const before=await p.pointer(),input=data(clock);delete input.feeds.ticketmaster;
 const opts={storage,clock:()=>+clock,policy,loadSources:async()=>input,buildArtifacts:async()=>assert.fail('unexpected artifact preparation'),renderEvidence:async()=>assert.fail('unexpected rendering'),rebuild:async()=>assert.fail('unexpected rebuild'),validateBaseline:async()=>true,validate:async()=>true};
 const pipeline=createDailyCatalogPipeline(opts);
 await assert.rejects(pipeline.refresh('b'.repeat(32)),/Missing provider: ticketmaster/);
 assert.deepEqual(await pipeline.pointer(),before);assert.equal(calls,1);
 const localized=createDailyCatalogPipeline({...opts,loadSources:async()=>data(clock),localization:{deployId:'abcdefghijkl',translationPolicy:{} }});
 await assert.rejects(localized.refresh('b'.repeat(32)),/Full SMS source map required/);
 assert.deepEqual(await localized.pointer(),before);assert.equal(calls,1);
 const mismatch=createDailyCatalogPipeline({...opts,loadSources:async()=>data(clock),buildArtifacts:async()=>files});
 await assert.rejects(mismatch.refresh('b'.repeat(32)),/Planner artifact mismatch/);
 assert.deepEqual(await pipeline.pointer(),before);assert.equal(calls,1);
});

import {buildDailyArtifacts,buildDailyArtifactsAsync} from './daily-artifacts.mjs';
import {dailyCatalogOwnership,composeDailySiteSEO,catalogSitemapXml} from './site-seo.mjs';
function baselineSitemap(history){
 return '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">'+Object.entries(history.pages).map(([url,entry])=>'<url><loc>'+url+'</loc>'+(entry.date?'<lastmod>'+entry.date+'</lastmod>':'')+'</url>').join('')+'</urlset>';
}
import {catalogSeoCluster} from '../../shared/translations/catalog-seo.js';
test('daily planner through artifact generation and semantic activation',async()=>{
 const first=plan(),a=release(first,initial,now,'first'),clock=new Date(+now+86400000),d=data(clock);
 for(const c of d.cities)c.items=[c.inventory[1]];
 const map=new Map();let pointer=null,calls=0;
 const blobs={getWithMetadata:async k=>map.has(k)?{data:map.get(k)}:null,setJSON:async(k,v)=>{if(map.has(k))return {modified:false};map.set(k,v);return {modified:true};}};
 const redis={get:async()=>pointer,eval:async(_s,_k,[old,value])=>{calls++;if(JSON.stringify(pointer??{id:null,revision:0})!==old)return 0;pointer=JSON.parse(value);return 1;}};
 const storage={blobs,redis,key:'opt-01e3g-test:daily-artifact-fixture:active'};
 const p=createSemanticPublication({...storage,validateBaseline:async()=>true,validateLocalized:async()=>false,renderEvidence:async()=>assert.fail('unexpected rendering')});
 const protectedFiles=Object.fromEntries(['full-sources','title-sources','localized-release'].map(n=>[n+'.json','{}']));
 const baseFiles={...protectedFiles,'approvals.json':JSON.stringify(first.manifest),'catalog.json':JSON.stringify(first.snapshot),'refresh-status.json':'{"version":1}','sitemap.xml':baselineSitemap(a.state),...a.files};
 const base=await p.stage(baseFiles);assert.equal(await p.activate(base,{id:null,revision:0}),true);
 function evidence(previous){
  const planned=plan(d,JSON.parse(previous['history.json']),clock);
  const html={},affiliate={},clusters=[];
  for(const r of planned.snapshot.records){
   const approval=planned.manifest.entries.find(x=>x.id===r.id);
   if(!catalogCurrent(r,approval,clock))continue;
   const cluster=catalogSeoCluster(r.slug,new Map([['cs',{}]]));clusters.push(cluster);
   const url=cluster.sitemapCandidates[0].loc;
   const shell='<!doctype html><html lang="cs"><head><!--AJSEE_EVENT_HEAD--></head><body><!--AJSEE_EVENT_BODY--></body></html>';
   html[url]=renderCatalogRecord(shell,r,approval,clock).html;
   affiliate[url]=[d.cities.flatMap(c=>c.inventory).find(x=>x.id===r.id).tickets];
  }
  const files=buildDailyArtifacts({planned,previous,observedAt:clock.toISOString(),publicationId:'second',html,clusters,protectedFiles});
  return {files,html,clusters,affiliate,renderedPages:JSON.parse(files['indexnow-manifest.json']).pages,renderedHistoryPages:Object.fromEntries(Object.entries(JSON.parse(files['history.json']).pages).map(([url,value])=>[url,value.hash]))};
 }
 const opts={storage,clock:()=>+clock,policy,loadSources:async()=>d,buildArtifacts:async({previous})=>evidence(previous).files,renderEvidence:async(_next,previous)=>{const e=evidence(previous);return {html:e.html,renderedPages:e.renderedPages,renderedHistoryPages:e.renderedHistoryPages,observedAt:clock.toISOString(),publicationId:'second'};},rebuild:async previous=>evidence(previous),validateBaseline:async()=>false,validate:async()=>true};
 const pipeline=createDailyCatalogPipeline(opts);
 const run='c'.repeat(32);
 const before=await pipeline.pointer();
 const broken=createDailyCatalogPipeline({...opts,buildArtifacts:async({previous})=>{
  const e=evidence(previous);
  return {...e.files,'sitemap.xml':catalogSitemapXml(e.clusters)};
 }});
 await assert.rejects(broken.refresh(run),/Full-site sitemap mismatch/);
 assert.deepEqual(await pipeline.pointer(),before);
 assert.equal(calls,1);
 const brokenDate=createDailyCatalogPipeline({...opts,buildArtifacts:async({previous})=>{
  const e=evidence(previous);
  return {...e.files,'sitemap.xml':e.files['sitemap.xml'].replace('2026-12-14','2026-12-15')};
 }});
 await assert.rejects(brokenDate.refresh(run),/Full-site sitemap mismatch/);
 assert.deepEqual(await pipeline.pointer(),before);
 assert.equal(calls,1);
 assert.equal((await pipeline.refresh(run)).status,'activated');
 assert.equal((await pipeline.pointer()).revision,2);assert.equal(calls,2);
 assert.equal((await pipeline.refresh(run)).status,'already-covered');
 assert.equal((await pipeline.inspect(run)).completed,true);
 const active=await p.read(),history=JSON.parse(active.files['history.json']),indexnow=JSON.parse(active.files['indexnow-manifest.json']).pages;
 assert.equal(history.cityDetailRoutes.length,12);
 for(const [url,entry] of Object.entries(a.state.pages)){
  if(!Object.hasOwn(basePages,url))continue;
  assert.deepEqual(history.pages[url],entry);
  assert.equal(indexnow[url],entry.hash);
  assert.ok(active.files['sitemap.xml'].includes('<loc>'+url+'</loc>'+(entry.date?'<lastmod>'+entry.date+'</lastmod>':'')));
 }
 assert.equal(Object.keys(indexnow).length,Object.keys(basePages).length+12);
});

import {prepareDailyLocalization} from './daily-source-adapter.mjs';
import translationPolicy from '../../content/city-translation-policy.json' with {type:'json'};
test('daily coordinator carries reconstructed localization into artifact preparation',async()=>{
 const first=plan(),a=release(first,initial,now,'first'),clock=new Date(+now+86400000),d=data(clock);
 d.fullSms=new Map(d.feeds.smsticket.events.map(r=>[r.id,desc.repeat(8)]));
 const map=new Map();let pointer=null,calls=0;
 const blobs={getWithMetadata:async k=>map.has(k)?{data:map.get(k)}:null,setJSON:async(k,v)=>{if(map.has(k))return {modified:false};map.set(k,v);return {modified:true};}};
 const redis={get:async()=>pointer,eval:async(_s,_k,[old,value])=>{calls++;if(JSON.stringify(pointer??{id:null,revision:0})!==old)return 0;pointer=JSON.parse(value);return 1;}};
 const storage={blobs,redis,key:'opt-01e3g-test:daily-localized-fixture:active'};
 const p=createSemanticPublication({...storage,validateBaseline:async()=>true,validateLocalized:async()=>false,renderEvidence:async()=>assert.fail('unexpected rendering')});
 const initialInput=data();initialInput.fullSms=new Map(initialInput.feeds.smsticket.events.map(r=>[r.id,desc.repeat(8)]));
 const config={deployId:'abcdefghijkl',translationPolicy};
 const seed=await prepareDailyLocalization({planned:first,previous:{'localized-release.json':'{"version":1,"migration":[]}'},input:initialInput,now,...config});
 const baseFiles={...seed.protectedFiles,'approvals.json':JSON.stringify(first.manifest),'catalog.json':JSON.stringify(first.snapshot),'refresh-status.json':'{"version":1}','sitemap.xml':baselineSitemap(a.state),...a.files};
 const base=await p.stage(baseFiles);assert.equal(await p.activate(base,{id:null,revision:0}),true);
 let prepared=false;
 const pipeline=createDailyCatalogPipeline({storage,clock:()=>+clock,policy,loadSources:async()=>d,localization:config,buildArtifacts:async({localization})=>{
  assert.ok(localization);assert.equal(localization.summary.translationCalls,0);
  assert.equal(JSON.parse(localization.protectedFiles['localized-release.json']).version,1);
  assert.ok(localization.protectedFiles['runtime-release.json']);
  prepared=true;
  return {...baseFiles,...localization.protectedFiles,'runtime-release.json':'{}'};
 },renderEvidence:async()=>assert.fail('unexpected rendering'),rebuild:async()=>assert.fail('unexpected rebuild'),validateBaseline:async()=>false,validate:async()=>true});
 await assert.rejects(pipeline.refresh('d'.repeat(32)),/Localization artifact mismatch: runtime-release.json/);
 assert.equal(prepared,true);assert.equal(calls,1);assert.equal((await pipeline.pointer()).id,base);
 // Independently reconstruct the candidate at the semantic boundary.
 async function evidence(previous,planned=plan(d,JSON.parse(previous['history.json']),clock),localization=null){
  const local=localization??await prepareDailyLocalization({planned,previous,input:d,now:clock,...config});
  const html={},affiliate={},clusters=[];
  for(const record of planned.snapshot.records){
   const approval=planned.manifest.entries.find(x=>x.id===record.id);
   if(!catalogCurrent(record,approval,clock))continue;
   const cluster=catalogSeoCluster(record.slug,new Map([['cs',{}]]));
   const verified=local.clusters.get(record.slug);
   if(verified)assert.deepEqual(verified.sitemapCandidates,cluster.sitemapCandidates);
   clusters.push(cluster);
   const url=cluster.sitemapCandidates[0].loc;
   const shell='<!doctype html><html lang="cs"><head><!--AJSEE_EVENT_HEAD--></head><body><!--AJSEE_EVENT_BODY--></body></html>';
   html[url]=renderCatalogRecord(shell,record,approval,clock).html;
   affiliate[url]=[d.cities.flatMap(c=>c.inventory).find(x=>x.id===record.id).tickets];
  }
  const files=buildDailyArtifacts({planned,previous,observedAt:clock.toISOString(),publicationId:'localized-second',html,clusters,protectedFiles:local.protectedFiles});
  return {files,html,clusters,affiliate,renderedPages:JSON.parse(files['indexnow-manifest.json']).pages,renderedHistoryPages:Object.fromEntries(Object.entries(JSON.parse(files['history.json']).pages).map(([url,value])=>[url,value.hash]))};
 }
 const good=createDailyCatalogPipeline({storage,clock:()=>+clock,policy,loadSources:async()=>d,localization:config,
  buildArtifacts:async({previous,planned,localization})=>(await evidence(previous,planned,localization)).files,
  renderEvidence:async(_next,previous)=>{const e=await evidence(previous);return {html:e.html,renderedPages:e.renderedPages,renderedHistoryPages:e.renderedHistoryPages,observedAt:clock.toISOString(),publicationId:'localized-second'};},
  rebuild:async previous=>evidence(previous),validateBaseline:async()=>false,validate:async()=>true});
 const run='d'.repeat(32);
 assert.equal((await good.refresh(run)).status,'activated');
 assert.equal(calls,2);assert.equal((await good.pointer()).revision,2);
 const active=await p.read();
 const expected=await evidence(baseFiles);
 for(const name of ['localized-release.json','full-sources.json','title-sources.json','runtime-release.json','sitemap.xml','indexnow-manifest.json','history.json'])assert.equal(active.files[name],expected.files[name]);
 assert.equal((await good.refresh(run)).status,'already-covered');
 assert.equal(calls,2);
});

test('daily full-site ownership refuses a mismatched baseline registry or editorial URL',()=>{
 const first=plan(),a=release(first,initial,now,'first');
 const previous={...a.files,'sitemap.xml':baselineSitemap(a.state)};
 const owned=dailyCatalogOwnership(previous);
 assert.equal(owned.length,6);
 assert.ok(owned.every(url=>!Object.hasOwn(basePages,url)));
 assert.throws(()=>dailyCatalogOwnership({...previous,'registry.json':'{"version":1,"entries":[]}'}),/Baseline registry mismatch/);
 const foreign='https://ajsee.cz/blog/injected/';
 const cluster={sitemapCandidates:[{loc:foreign,alternates:[]}]};
 assert.throws(()=>composeDailySiteSEO({previous,registry:first.snapshot.cityRegistry,observedAt:now.toISOString(),html:{},clusters:[cluster]}),/Daily catalog scope mismatch/);
 const corrupt=structuredClone(a.state);
 corrupt.pages['https://ajsee.cz/en/udalosti/akce-'+'f'.repeat(24)+'/']={hash,date:null};
 assert.throws(()=>dailyCatalogOwnership({...previous,'history.json':JSON.stringify(corrupt)}),/Unowned baseline catalog route/);
});
test('all catalog details may leave sitemap after verified expiry without removing unrelated pages',()=>{
 const first=plan(),a=release(first,initial,now,'first');
 const clock=new Date(cityArchiveEnd(a.state.cityRegistry.entries[0].baseline)+90*86400000);
 const expired=plan(data(clock),a.state,clock);
 assert.equal(expired.snapshot.cityRegistry.entries.length,0);
 const previous={...a.files,'sitemap.xml':baselineSitemap(a.state)};
 const protectedFiles=Object.fromEntries(['full-sources','title-sources','localized-release'].map(n=>[n+'.json','{}']));
 const files=buildDailyArtifacts({planned:expired,previous,observedAt:clock.toISOString(),publicationId:'expired',html:{},clusters:[],protectedFiles});
 assert.deepEqual(JSON.parse(files['history.json']).pages,Object.fromEntries(Object.keys(basePages).map(url=>[url,a.state.pages[url]])));
 assert.deepEqual(JSON.parse(files['indexnow-manifest.json']).pages,Object.fromEntries(Object.keys(basePages).map(url=>[url,a.state.pages[url].hash])));
 assert.deepEqual(JSON.parse(files['history.json']).cityDetailRoutes,a.state.cityDetailRoutes);
 assert.ok(!files['sitemap.xml'].includes('/udalosti/akce-'));
});

test('daily full-site composition handles all six locale routes and exact eligibility removal',()=>{
 const first=plan(),a=release(first,initial,now,'first'),record=first.snapshot.records[0];
 const previous={...a.files,'sitemap.xml':baselineSitemap(a.state)};
 const langs=['cs','en','de','sk','pl','hu'],all=catalogSeoCluster(record.slug,new Map(langs.map(l=>[l,{}])));
 function variant(eligible){
  const cluster=catalogSeoCluster(record.slug,new Map(eligible.map(l=>[l,{}])));
  const html=Object.fromEntries(all.sitemapCandidates.map(x=>[x.loc,'<!doctype html><html lang="'+x.language+'"><head><title>Fixture</title><link rel="canonical" href="'+x.loc+'"/>'+(eligible.includes(x.language)?cluster.alternates.map(a=>'<link rel="alternate" hreflang="'+a.language+'" href="'+a.url+'"/>').join(''):'<meta name="robots" content="noindex,follow"/>')+'</head><body><main><h1>Fixture</h1></main></body></html>']));
  return {html,clusters:[cluster]};
 }
 const clock=new Date(+now+86400000),observedAt=clock.toISOString();
 const registry=first.snapshot.cityRegistry;
 const six=composeDailySiteSEO({previous,registry,observedAt,...variant(langs)});
 for(const candidate of all.sitemapCandidates)assert.ok(Object.hasOwn(six.pages,candidate.loc));
 const history=nextHistory(a.state,{version:2,deployId:'six',observedAt,pages:Object.fromEntries(Object.entries(six.pages).map(([url,hash])=>[url,{hash,date:null}])),cityRegistry:registry},{id:'six',publishedAt:observedAt}).state;
 const nextBaseline={...previous,'history.json':JSON.stringify(history),'sitemap.xml':six.xml,'indexnow-manifest.json':JSON.stringify({version:1,pages:six.pages})};
 const two=composeDailySiteSEO({previous:nextBaseline,registry,observedAt:new Date(+clock+86400000).toISOString(),...variant(['cs','de'])});
 for(const candidate of all.sitemapCandidates)assert.equal(Object.hasOwn(two.pages,candidate.loc),['cs','de'].includes(candidate.language));
 for(const [url,entry] of Object.entries(basePages))assert.equal(two.pages[url],entry.hash);
 assert.equal(Object.keys(two.pages).length,Object.keys(basePages).length+2);
});

import {dependentRoutes,renderDailyDependentPages,renderDailyDependentPagesAsync,verifyDependentPages,verifyDependentPagesAsync,prepareDailyDependentHtml} from './daily-dependent-pages.mjs';
import {CITIES} from '../../scripts/build-city-catalog-preview.mjs';
import {CITY_LANGS,cityLocalePath,cityEventsPath} from '../../scripts/city-locale-copy.mjs';
import {localizeCityPage} from '../../scripts/build-localized-city-pages.mjs';
import {insertHomeCityNavigation} from '../../scripts/city-home-navigation.mjs';
import {historyFingerprint} from '../../scripts/sitemap-artifacts.mjs';
import {createEvidenceGate} from './semantic-evidence.mjs';
import {JSDOM} from 'jsdom';
import {PAGE_URLS,parseManifest} from './page-storage.mjs';
import {createChunkedPublication} from './chunked.mjs';
import {createShadowReader} from './shadow-reader.mjs';

test('daily data refresh renders all dependent routes, updates real hashes and dates, preserves unrelated pages and blocks tampering',async()=>{
 const shell=l=>'<!doctype html><html lang="'+l+'"><head><!--AJSEE_EVENT_HEAD--></head><body><header class="site-header"><div class="header-inner"><nav class="main-nav"><ul></ul></nav></div></header><!--AJSEE_EVENT_BODY--></body></html>';
 const cityShells=new Map(CITY_LANGS.map(l=>[l,shell(l)])),registry={version:1,entries:[]},stamp=now.toISOString(),clock=new Date(+now+86400000);
 const cityEvent={id:'smsticket-dependent',provider:'smsticket',slug:'tip-0123456789abcdef0123',city:'praha',country:'CZ',actualCity:'Praha',venue:'Sál',title:'Událost v katalogu',category:'concert',date:'2027-01-10',time:'19:00',startDate:'2027-01-10T19:00:00+01:00',expiresAt:+now+10*86400000,tickets:'https://www.smsticket.cz/event?a_box=test',price:null,artwork:'https://www.smsticket.cz/cdn/events/a.jpg'};
 const cityPlan={enabled:true,cities:CITIES.map(c=>({...c,items:[],counts:{concert:0,stage:0,sport:0}})),approvedDetails:new Map(),additionalDetails:new Map()};
 const baseHtml={};
 for(const r of dependentRoutes){
  if(r.kind==='guide'){baseHtml[r.url]=localizeCityPage(shell(r.lang),cityPlan.cities.find(c=>c.slug===r.city),{lang:r.lang});continue;}
  const href=l=>'https://ajsee.cz'+(r.kind==='home'?(l==='cs'?'/':'/'+l+'/'):cityEventsPath(l));
  const links=[...CITY_LANGS,'x-default'].map(l=>'<link rel="alternate" hreflang="'+l+'" href="'+href(l==='x-default'?'cs':l)+'"/>').join('');
  const tips=r.kind==='home'?'<div id="eventsList"></div><script id="home-featured-data" type="application/json">{}</script>':'<div id="eventsList"><div data-events-static><div class="events-list"></div></div></div><script id="events-static-data" type="application/json">{}</script>';
  const dom=new JSDOM('<html lang="'+r.lang+'"><head><title>Fixture</title><link rel="canonical" href="'+r.url+'"/>'+links+'</head><body><main><h1>Fixture</h1><section class="home-partners--tickets"><p>Static editorial</p></section>'+tips+'<script data-city-overview-i18n></script></main></body></html>',{url:r.url});
  try{
   const doc=dom.window.document;insertHomeCityNavigation(doc,cityPlan.cities,r.lang);
   for(const [i,card] of [...doc.querySelectorAll('.city-card')].entries())for(const a of card.querySelectorAll('.city-name-link,.city-photo-link,.city-action')){a.setAttribute('href',cityLocalePath(CITIES[i].slug,r.lang));a.hreflang=r.lang;}
   baseHtml[r.url]=dom.serialize();
  }finally{dom.window.close();}
 }
 const priorPages={...Object.fromEntries(Object.entries(baseHtml).map(([url,html])=>[url,{hash:fingerprint(html,url),date:'2026-12-14'}])),'https://ajsee.cz/blog/editorial-fixture/':{hash,date:'2026-12-13'}};
 const history={version:2,deployId:'dep-base',publishedAt:'2026-12-15T11:00:00Z',pages:priorPages,retired:{},cityRegistry:registry};
 const previous={'history.json':JSON.stringify(history),'registry.json':JSON.stringify(registry),'sitemap.xml':baselineSitemap(history),'indexnow-manifest.json':JSON.stringify({version:1,pages:Object.fromEntries(Object.entries(priorPages).map(([url,e])=>[url,e.hash]))})};
 const nextPlan=structuredClone(cityPlan);nextPlan.cities[0].items=[cityEvent];nextPlan.cities[0].counts.concert=1;
 const tips=Array.from({length:6},(_,i)=>({id:'fixture-tip-'+i,title:'Tip '+i,partner:'smsticket',date:'2027-01-10',time:'19:00',datetime:'2027-01-10T19:00:00',location:{city:'Brno',country:'CZ'},venue:{name:'Venue',city:'Brno'},image:'https://www.smsticket.cz/cdn/events/image.jpg',types:['Koncert'],categories:['Hudba'],tickets:'https://www.smsticket.cz/vstupenky/tip-'+i+'?a_box=preserved',taxonomy:{domains:['music'],eventTypes:['concert'],genres:[]}}));
 const homeSnapshot={version:1,generatedAt:clock.toISOString(),policy:{},events:tips,recommendedIds:tips.map(x=>x.id),sources:Object.fromEntries(['smsticket','colosseumticket','ticketmaster-CZ','ticketmaster-SK','ticketmaster-AT'].map(p=>[p,{state:'ok',observedAt:clock.toISOString()}]))};
 const translations=Object.fromEntries(CITY_LANGS.map(l=>[l,{}]));
 const snapshot={records:[],cityRegistry:registry};
 const args={previous,baseHtml,cityPlan:nextPlan,cityShells,homeSnapshot,translations,clusters:new Map(),snapshot,now:clock};
 const dependentHtml=renderDailyDependentPages(args);
 // E27 single-document rendering and adoption must be byte-identical to the
 // independent live-window renderer and reject tampered baselines before use.
 assert.deepEqual(await renderDailyDependentPagesAsync(args),dependentHtml);
 const tampered={...baseHtml,'https://ajsee.cz/':baseHtml['https://ajsee.cz/'].replace('Static editorial','Untrusted editorial')};
 await assert.rejects(renderDailyDependentPagesAsync({...args,baseHtml:tampered}),/Dependent baseline fingerprint mismatch/);
 await assert.rejects(renderDailyDependentPagesAsync(args,({phase})=>{if(phase==='home-render')throw Error('E27 observer abort');}),/E27 observer abort/);
 assert.equal(Object.keys(dependentHtml).length,48);
 assert.ok(dependentHtml['https://ajsee.cz/'].includes('Tip 0'));
 assert.ok(dependentHtml['https://ajsee.cz/en/akce/praha/'].includes('Událost v katalogu'));
 assert.ok(dependentHtml['https://ajsee.cz/de/'].includes('Static editorial'));
 assert.throws(()=>prepareDailyDependentHtml({previous,input:{},planned:{snapshot},now:clock}),/Missing full-site rendering sources/);
 const protectedFiles=Object.fromEntries(['full-sources','title-sources','localized-release'].map(n=>[n+'.json','{}']));
 const planned={snapshot,manifest:{version:2,enabled:true,entries:[]}};
 const options={planned,previous,observedAt:clock.toISOString(),publicationId:'dependent-next',html:{},clusters:[],protectedFiles};
 assert.throws(()=>buildDailyArtifacts(options),/Incomplete dependent HTML coverage/);
 const files=buildDailyArtifacts({...options,dependentHtml});
 assert.deepEqual(await buildDailyArtifactsAsync({...options,dependentHtml}),files);
 const pages=JSON.parse(files['indexnow-manifest.json']).pages,nextHistoryState=JSON.parse(files['history.json']);
 assert.equal(Object.keys(pages).length,49);
 for(const url of ['https://ajsee.cz/','https://ajsee.cz/en/events/','https://ajsee.cz/en/akce/praha/']){
  assert.notEqual(pages[url],priorPages[url].hash);
  assert.equal(nextHistoryState.pages[url].date,'2026-12-16');
  assert.match(files['sitemap.xml'],new RegExp('<loc>'+url+'<\\/loc><lastmod>2026-12-16<\\/lastmod>'));
 }
 assert.deepEqual(nextHistoryState.pages['https://ajsee.cz/blog/editorial-fixture/'],priorPages['https://ajsee.cz/blog/editorial-fixture/']);
 const gatePhases=[];
 const gate=createEvidenceGate({dailyCatalog:true,rebuild:async()=>({files,clusters:[],affiliate:{},dependentHtml}),onProgress:p=>gatePhases.push(p.phase)});
 const e={html:{},dependentHtml,renderedPages:pages,renderedHistoryPages:Object.fromEntries(Object.entries(nextHistoryState.pages).map(([url,v])=>[url,v.hash])),observedAt:options.observedAt,publicationId:options.publicationId};
 assert.equal(await gate(files,previous,e),true);
 assert.equal(gatePhases[0],'trusted-evidence-verified');
 assert.ok(gatePhases.indexOf('baseline-sitemap-verified')<gatePhases.indexOf('catalog-sitemap-verified'));
 assert.ok(gatePhases.indexOf('site-sitemap-composed')<gatePhases.indexOf('dependent-seo'));
 assert.ok(gatePhases.includes('dependent-seo-complete'));
 const abortGate=createEvidenceGate({dailyCatalog:true,rebuild:async()=>({files,clusters:[],affiliate:{},dependentHtml}),onProgress:p=>{if(p.phase==='trusted-evidence-verified')throw Error('E28 gate abort');}});
 await assert.rejects(abortGate(files,previous,e),/E28 gate abort/);
 // Exercise the real semantic CAS boundary over the new storage version,
 // with the exact legacy logical asset and independently rebuilt SEO proof.
 assert.deepEqual([...PAGE_URLS].sort(),dependentRoutes.map(r=>r.url).sort());
 const values=new Map();let pointer=null,cas=0;
 const blobs={getWithMetadata:async k=>values.has(k)?{data:values.get(k)}:null,setJSON:async(k,v)=>{
  if(values.has(k))return {modified:false};values.set(k,v);return {modified:true};
 }};
 const redis={get:async()=>pointer,eval:async(_s,_k,[old,value])=>{
  cas++;if(JSON.stringify(pointer??{id:null,revision:0})!==old)return 0;pointer=JSON.parse(value);return 1;
 }};
 const storage={blobs,redis,key:'opt-01e3g-test:dependent-compression-fixture:active'};
 const legacy=createChunkedPublication({...storage,validateSEO:async()=>true});
 const baseline={...files,...previous,'dependent-pages.json':JSON.stringify({version:1,html:baseHtml})};
 const legacyId=await legacy.stage(baseline);assert.equal(await legacy.activate(legacyId,{id:null,revision:0}),true);
 const semantic=createSemanticPublication({...storage,renderEvidence:async()=>e,validateLocalized:gate,validateBaseline:async()=>false});
 const candidateId=await semantic.stage(files,legacyId);
 assert.equal(parseManifest(values.get('manifest/'+candidateId)).version,3);
 assert.deepEqual(await semantic.pointer(),{id:legacyId,revision:1});
 assert.equal(await semantic.activate(candidateId,{id:legacyId,revision:1}),true);
 const active=await semantic.read();
 for(const [name,value] of Object.entries(files))assert.equal(active.files[name],value);
 const shadow=await createShadowReader({blobs,readPointer:semantic.pointer,cacheBytes:0}).open();
 for(const url of ['https://ajsee.cz/','https://ajsee.cz/en/akce/praha/','https://ajsee.cz/hu/events/'])assert.equal(await shadow.readPage(url),dependentHtml[url]);
 assert.equal(cas,2);
 await assert.rejects(gate({...files,'dependent-pages.json':'{}'},previous,e),/Dependent HTML asset mismatch/);
 await assert.rejects(gate(files,previous,{...e,dependentHtml:{...dependentHtml,'https://ajsee.cz/':dependentHtml['https://ajsee.cz/'].replace('Static editorial','Changed editorial')}}),/Independent dependent HTML mismatch/);
 const bad={...dependentHtml};delete bad['https://ajsee.cz/hu/akce/praha/'];
 assert.throws(()=>verifyDependentPages({previous,html:bad,eligible:new Set(Object.keys(pages))}),/Incomplete dependent HTML coverage/);
 const wrong={...dependentHtml,'https://ajsee.cz/en/akce/praha/':dependentHtml['https://ajsee.cz/en/akce/praha/'].replace('href="https://ajsee.cz/en/akce/praha/"','href="https://ajsee.cz/en/akce/brno/"')};
 assert.throws(()=>verifyDependentPages({previous,html:wrong,eligible:new Set(Object.keys(pages))}),/Dependent page identity/);
 await assert.rejects(verifyDependentPagesAsync({previous,html:wrong,eligible:new Set(Object.keys(pages))}),/Dependent page identity/);
 // An unchanging visible page retains its date even though the next observation is newer.
 const repeat=buildDailyArtifacts({...options,previous:files,observedAt:new Date(+clock+86400000).toISOString(),publicationId:'dependent-repeat',dependentHtml});
 assert.deepEqual(JSON.parse(repeat['history.json']).pages,nextHistoryState.pages);
});

test('price verification notes distinguish IndexNow and history hashes without blocking full-site composition',()=>{
 const first=plan(),a=release(first,initial,now,'first'),record=first.snapshot.records[0],url=registryUrl(record);
 const cluster=catalogSeoCluster(record.slug,new Map([['cs',{}]]));
 const html='<html lang="cs"><head><title>Fixture</title><link rel="canonical" href="'+url+'">'+cluster.sitemapCandidates[0].alternates.map(a=>'<link rel="alternate" hreflang="'+a.language+'" href="'+a.url+'"/>').join('')+'</head><body><main><h1>Fixture</h1><p class="detail-price-note">Kontrola ceny 1</p></main></body></html>';
 const oldPages={...a.pages,[url]:fingerprint(html,url)},history=structuredClone(a.state);
 history.pages[url]={hash:historyFingerprint(html,url),date:null};
 const previous={...a.files,'history.json':JSON.stringify(history),'indexnow-manifest.json':JSON.stringify({version:1,pages:oldPages}),'sitemap.xml':baselineSitemap(history)};
 const rendered=html.replace('Kontrola ceny 1','Kontrola ceny 2');
 const composed=composeDailySiteSEO({previous,registry:first.snapshot.cityRegistry,observedAt:new Date(+now+86400000).toISOString(),html:{[url]:rendered},clusters:[cluster]});
 assert.notEqual(composed.pages[url],oldPages[url]);
 assert.equal(composed.historyPages[url],history.pages[url].hash);
 const observedAt=new Date(+now+86400000).toISOString(),publicationId='price-note-next';
 const protectedFiles=Object.fromEntries(['full-sources','title-sources','localized-release'].map(n=>[n+'.json','{}']));
 const files=buildDailyArtifacts({planned:first,previous,observedAt,publicationId,html:{[url]:rendered},clusters:[cluster],protectedFiles});
 assert.equal(JSON.parse(files['history.json']).pages[url].date,null);
 assert.throws(()=>validateHistoryTransition(previous,files,{observedAt,publicationId,renderedPages:composed.pages}),/History transition mismatch/);
 const validated=validateHistoryTransition(previous,files,{observedAt,publicationId,renderedPages:composed.pages,renderedHistoryPages:composed.historyPages});
 assert.ok(validated.changed.includes(url));
});
