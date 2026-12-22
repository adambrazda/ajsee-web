// Synthetic offline rehearsal, not provider requests or a production storage adapter.
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {performance} from 'node:perf_hooks';
import {getHeapStatistics} from 'node:v8';
import {createDailyMemoryBudget} from './daily-memory-budget.mjs';
import {createHash} from 'node:crypto';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {CITIES,selectCityCatalog} from '../../scripts/build-city-catalog-preview.mjs';
import {CITY_LANGS,cityLocalePath,cityEventsPath} from '../../scripts/city-locale-copy.mjs';
import {localizeCityPage} from '../../scripts/build-localized-city-pages.mjs';
import {insertHomeCityNavigation} from '../../scripts/city-home-navigation.mjs';
import {fingerprint} from '../../scripts/build-indexnow.mjs';
import {planAutomaticCityPublication} from '../../scripts/plan-automatic-city-publication.mjs';
import {catalogCurrent,renderCatalogRecord} from '../../shared/event-details/catalog-publication.js';
import {catalogSeoCluster} from '../../shared/translations/catalog-seo.js';
import {createDailyCatalogPipeline} from './daily-catalog-pipeline.mjs';
import {prepareDailyLocalization} from './daily-source-adapter.mjs';
import {dependentRoutes,prepareDailyDependentHtmlAsync} from './daily-dependent-pages.mjs';
import {createSemanticPublication} from './semantic-publication.mjs';
import {buildDailyArtifactsAsync} from './daily-artifacts.mjs';
import translationPolicy from '../../content/city-translation-policy.json' with {type:'json'};

const size=Number(process.argv[2]);
assert.ok([10,60].includes(size),'Supported synthetic inventory: 10 or 60 per city');
const mode=process.argv[3]??'control';
const budget=createDailyMemoryBudget({mode,collect:globalThis.gc,samplePeak:()=>process.resourceUsage().maxRSS*1024,heapLimitBytes:getHeapStatistics().heap_size_limit});
console.log('OPT-01F4E21_CONFIG '+JSON.stringify({mode,size,node:process.version,execArgv:process.execArgv,heapLimitBytes:getHeapStatistics().heap_size_limit}));
const now=new Date('2026-12-16T12:00:00Z'),stamp=now.toISOString(),hash='a'.repeat(64);
const providers=['smsticket','colosseumticket','ticketmaster'];
const policy={version:1,productionEnabled:true,ownerConfirmed:true,confirmedAt:'2026-12-15T00:00:00Z',providers:Object.fromEntries(providers.map(p=>[p,{descriptions:true,artwork:true}]))};
const cityConfig={version:1,enabled:true,providers:Object.fromEntries(providers.map(p=>[p,{factualListingsConfirmed:true,rightsRef:'TEST-ONLY',approvedAt:stamp}]))};
const desc='Večer nabídne živou hudbu a pestrý program. Návštěvníci uslyší známé skladby v podání hudebního souboru, který představí také další část svého repertoáru v samostatném koncertním vystoupení.';
const config={deployId:'abcdefghijkl',translationPolicy};
let externalCalls=0;
globalThis.fetch=async()=>{externalCalls++;throw Error('Network forbidden in offline capacity fixture');};
const elapsedStart=performance.now();
function baselineSitemap(history){
 return '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">'+Object.entries(history.pages).map(([url,entry])=>'<url><loc>'+url+'</loc>'+(entry.date?'<lastmod>'+entry.date+'</lastmod>':'')+'</url>').join('')+'</urlset>';
}
 const shell=l=>'<!doctype html><html lang="'+l+'"><head><!--AJSEE_EVENT_HEAD--></head><body><header class="site-header"><div class="header-inner"><nav class="main-nav"><ul></ul></nav></div></header><!--AJSEE_EVENT_BODY--></body></html>';
 const cityShells=new Map(CITY_LANGS.map(l=>[l,shell(l)])),registry={version:1,entries:[]};
 const cityPlan={enabled:true,cities:CITIES.map(c=>({...c,items:[],counts:{concert:0,stage:0,sport:0}})),approvedDetails:new Map(),additionalDetails:new Map()};
 const baseHtml={};
 let setupPages=0;
 for(const r of dependentRoutes){
  if(++setupPages%4===0)await yieldTurn();
  budget.checkpoint({phase:"setup-pages",processed:setupPages});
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
 const priorPages={};let setupHashed=0;
 for(const [url,html] of Object.entries(baseHtml)){
  priorPages[url]={hash:fingerprint(html,url),date:'2026-12-14'};
  if(++setupHashed%4===0)await yieldTurn();
  budget.checkpoint({phase:"setup-fingerprints",processed:setupHashed});
 }
 priorPages['https://ajsee.cz/blog/editorial-fixture/']={hash,date:'2026-12-13'};
 const history={version:2,deployId:'dep-base',publishedAt:'2026-12-15T11:00:00Z',pages:priorPages,retired:{},cityRegistry:registry};
 const previous={'history.json':JSON.stringify(history),'registry.json':JSON.stringify(registry),'sitemap.xml':baselineSitemap(history),'indexnow-manifest.json':JSON.stringify({version:1,pages:Object.fromEntries(Object.entries(priorPages).map(([url,e])=>[url,e.hash]))})};

const baseFiles={...previous,'dependent-pages.json':JSON.stringify({version:1,html:baseHtml}),'catalog.json':JSON.stringify({version:1,records:[],cityRegistry:registry}),'approvals.json':'{"version":2,"enabled":true,"entries":[]}','refresh-status.json':'{"version":1}','localized-release.json':'{"version":1,"migration":[]}','full-sources.json':'{}','title-sources.json':'{}'};
const rows=CITIES.flatMap(c=>Array.from({length:size},(_,i)=>{
 const partner=c.country==='SK'||i%2===1?'colosseumticket':'smsticket';
 const date=new Date(+now+(i+1)*86400000).toISOString().slice(0,10);
 return {id:partner+'-e18-'+c.slug+'-'+i,partner,sourceMarket:c.country,title:{cs:'Koncert '+c.name+' '+i},description:{cs:desc},date,time:'19:00',datetime:date+'T19:00:00',location:{city:c.name,country:c.country},venue:{name:'Sál',city:c.name},image:partner==='smsticket'?'https://www.smsticket.cz/cdn/events/a.jpg':'https://www.datocms-assets.com/123/photo.jpg',tickets:partner==='smsticket'?'https://www.smsticket.cz/event?a_box=test':'https://colosseumticket.'+c.country.toLowerCase()+'/event?a_box=test',categories:['Hudba'],category:'music',taxonomy:{domains:['music'],eventTypes:['concert'],genres:[]}};
}));
const events=p=>rows.filter(r=>r.partner===p);
const sms=events('smsticket'),col=events('colosseumticket');
const feeds={smsticket:{events:sms,count:sms.length,syncedAt:stamp,lastSyncAttemptAt:stamp,lastSyncStatus:'ok'},colosseumticket:{events:col,count:col.length,generatedAt:stamp,markets:Object.fromEntries(['CZ','SK'].map(country=>[country,{market:country,sourceUrl:'https://example.test/'+country,count:col.filter(r=>r.sourceMarket===country).length,generatedAt:stamp}]))},ticketmaster:{events:[],count:0,coverage:Object.fromEntries(CITIES.map(c=>[c.slug,{state:'ok',observedAt:stamp}]))}};
const cities=selectCityCatalog(feeds,{now,includeInventory:true});
assert.ok(cities.every(c=>c.inventory.length===size&&c.items.length===Math.min(size,50)),JSON.stringify(cities.map(c=>[c.slug,c.inventory.length,c.items.length,c.rejectedByProvider])));
const tips=sms.slice(0,6);
const homeSnapshot={version:1,generatedAt:stamp,policy:{},events:tips,recommendedIds:tips.map(x=>x.id),sources:Object.fromEntries(['smsticket','colosseumticket','ticketmaster-CZ','ticketmaster-SK','ticketmaster-AT'].map(p=>[p,{state:'ok',observedAt:stamp}]))};
const input={cities,feeds,fullSms:new Map(sms.map(r=>[r.id,desc.repeat(8)])),dependents:{cityConfig,baseHtml,cityShells,homeSnapshot,translations:Object.fromEntries(CITY_LANGS.map(l=>[l,{}]))}};
const values=new Map();let pointer=null,cas=0;
const counters={gets:0,sets:0,readBytes:0,writeBytes:0};
const bytes=v=>Buffer.byteLength(JSON.stringify(v));
const storage={key:'opt-01e3g-test:f4e18-daily-fixture:active',blobs:{
 getWithMetadata:async(k,o)=>{assert.equal(o.consistency,'strong');counters.gets++;if(!values.has(k))return null;const data=values.get(k);counters.readBytes+=bytes(data);return {data};},
 setJSON:async(k,v,o)=>{assert.equal(o.onlyIfNew,true);counters.sets++;if(values.has(k))return {modified:false};values.set(k,v);counters.writeBytes+=bytes(v);return {modified:true};}},
 redis:{get:async()=>pointer,eval:async(_s,_k,[old,value])=>{cas++;if(JSON.stringify(pointer??{id:null,revision:0})!==old)return 0;pointer=JSON.parse(value);return 1;}}};
const seed=createSemanticPublication({...storage,validateBaseline:async files=>Object.entries(baseFiles).every(([k,v])=>files[k]===v),validateLocalized:async()=>false,renderEvidence:async()=>assert.fail('unexpected seed rendering')});
budget.checkpoint({phase:'seed',processed:1});
const base=await seed.stage(baseFiles);assert.equal(await seed.activate(base,{id:null,revision:0}),true);
const before={...counters},start=performance.now(),cpu=process.cpuUsage(),rssAtRefreshStart=process.memoryUsage().rss;
let evidenceBuilds=0,context='prepare',lastPhase=null;
const memoryProfile={};
function progress({phase,processed}){
 const key=context+'/'+phase,m=process.memoryUsage(),maxRSS=process.resourceUsage().maxRSS*1024;
 budget.checkpoint({phase:key,processed});
 const row=memoryProfile[key]??={samples:0,peakRssBytes:0,peakHeapUsedBytes:0,processPeakRssBytes:0};
 row.samples++;row.peakRssBytes=Math.max(row.peakRssBytes,m.rss);row.peakHeapUsedBytes=Math.max(row.peakHeapUsedBytes,m.heapUsed);row.processPeakRssBytes=Math.max(row.processPeakRssBytes,maxRSS);
 if(lastPhase!==key||processed%48===1)console.log('OPT-01F4E20_PHASE '+JSON.stringify({phase:key,processed,rssBytes:m.rss,heapUsedBytes:m.heapUsed,processPeakRssBytes:maxRSS,elapsedMs:Math.round(performance.now()-start)}));
 lastPhase=key;
}
async function evidence(previous,planned=null,localization=null,dependentHtml=undefined){
 evidenceBuilds++;context="evidence-"+evidenceBuilds;
 progress({phase:"start",processed:1});
 planned??=planAutomaticCityPublication(cities,feeds,policy,JSON.parse(previous['history.json']),now);
 assert.equal(planned.stats.current,6*Math.min(size,50));
 const local=localization??await prepareDailyLocalization({planned,previous,input,now,...config});
 assert.equal(local.summary.translationCalls,0);
 progress({phase:"planner-localization",processed:1});
 dependentHtml??=await prepareDailyDependentHtmlAsync({previous,planned,input,localization:local,now},progress);
 assert.equal(Object.keys(dependentHtml).length,48);
 const html={},affiliate={},clusters=[];
 let rendered=0;
 for(const record of planned.snapshot.records){
  const approval=planned.manifest.entries.find(a=>a.id===record.id);
  if(!catalogCurrent(record,approval,now))continue;
  const cluster=catalogSeoCluster(record.slug,new Map([['cs',{}]]));
  const verified=local.clusters.get(record.slug);
  if(verified)assert.deepEqual(verified.sitemapCandidates,cluster.sitemapCandidates);
  clusters.push(cluster);
  const url=cluster.sitemapCandidates[0].loc;
  html[url]=renderCatalogRecord(shell('cs'),record,approval,now).html;
  affiliate[url]=[record.event.tickets];
  if(++rendered%16===0){await yieldTurn();progress({phase:"detail-render",processed:rendered});}
 }
 progress({phase:"detail-render",processed:rendered});
 const files=await buildDailyArtifactsAsync({planned,previous,observedAt:stamp,publicationId:'daily-e18-'+size,html,clusters,protectedFiles:local.protectedFiles,dependentHtml},progress);
 progress({phase:"artifacts-complete",processed:1});
 return {files,html,clusters,affiliate,dependentHtml,renderedPages:JSON.parse(files['indexnow-manifest.json']).pages,renderedHistoryPages:Object.fromEntries(Object.entries(JSON.parse(files['history.json']).pages).map(([url,value])=>[url,value.hash])),observedAt:stamp,publicationId:'daily-e18-'+size};
}
const pipeline=createDailyCatalogPipeline({storage,onProgress:progress,clock:()=>+now,policy,loadSources:async()=>input,localization:config,buildArtifacts:async({previous,planned,localization,dependentHtml})=>(await evidence(previous,planned,localization,dependentHtml)).files,renderEvidence:async(_next,previous)=>evidence(previous),rebuild:async previous=>{const e=await evidence(previous);context="final-semantic-gate";return e;},validateBaseline:async()=>false,validate:async()=>true});
const run='e'.repeat(32);
assert.equal((await pipeline.refresh(run)).status,'activated');
const refreshMs=Math.round(performance.now()-start),used=process.cpuUsage(cpu);
budget.checkpoint({phase:'post-activation-verification',processed:1});
const refreshIO=Object.fromEntries(Object.keys(counters).map(k=>[k,counters[k]-before[k]]));
assert.equal((await pipeline.pointer()).revision,2);assert.equal(cas,2);
assert.equal(evidenceBuilds,3);
assert.equal((await pipeline.refresh(run)).status,'already-covered');assert.equal(cas,2);
assert.equal((await pipeline.inspect(run)).completed,true);
const active=await seed.read(),nextHistory=JSON.parse(active.files['history.json']),pages=JSON.parse(active.files['indexnow-manifest.json']).pages;
assert.equal(nextHistory.cityDetailRoutes.length,6*Math.min(size,50));assert.equal(Object.keys(pages).length,49+6*Math.min(size,50));
assert.deepEqual(nextHistory.pages['https://ajsee.cz/blog/editorial-fixture/'],priorPages['https://ajsee.cz/blog/editorial-fixture/']);
assert.equal(externalCalls,0);
const artifactDigest=createHash('sha256').update(JSON.stringify(Object.entries(active.files).sort(([a],[b])=>a.localeCompare(b)))).digest('hex');
// E19 CI emitted these exact release digests with the same input and publication IDs.
// This detects even a one-byte difference across all logical publication artifacts.
const e19Digest={10:'d7f937269e759df2a1a29fb971ee3825c3b680eeb4155e12d9d1c3982b7282a4',60:'70e7b26d7bde244174c514496145c269c44f19796c3d2652b28fd8431c1d6cb7'}[size];
assert.equal(artifactDigest,e19Digest,'E19 exact full-release parity');
console.log('OPT-01F4E18_DAILY '+JSON.stringify({status:'pass',scope:'offline synthetic fixture, real planner/localization/renderer/SEO/semantic CAS; local storage simulation',inventoryPerCity:size,inventory:rows.length,selected:cities.reduce((n,c)=>n+c.items.length,0),details:nextHistory.cityDetailRoutes.length,dependentPages:48,indexedUrls:Object.keys(pages).length,providerRows:Object.fromEntries(providers.map(p=>[p,feeds[p].events.length])),externalCalls,translationCalls:0,cas,evidenceBuilds,refreshMs,cpuMs:Math.round((used.user+used.system)/1000),processPeakRssBytes:process.resourceUsage().maxRSS*1024,refreshIO,storedObjects:values.size,storedBytes:[...values.values()].reduce((n,v)=>n+bytes(v),0),elapsedMs:Math.round(performance.now()-elapsedStart),artifactDigest,e19ExactParity:true,rssAtRefreshStart}));
console.log('OPT-01F4E20_PROFILE '+JSON.stringify(memoryProfile));

const memoryBudget=budget.result();
console.log('OPT-01F4E21_BUDGET '+JSON.stringify({integrity:'pass',size,details:nextHistory.cityDetailRoutes.length,artifactDigest,refreshMs,...memoryBudget}));
if(mode==='phase-checkpoints')assert.equal(memoryBudget.withinBudget,true,'Process peak RSS must be below 1 GiB');
