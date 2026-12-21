// Offline, read-only capacity benchmark. Does not use any production adapters.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gzipSync,brotliCompressSync,constants} from 'node:zlib';
import {performance} from 'node:perf_hooks';
import {chunkCandidate,createChunkedPublication} from './chunked.mjs';

const CHUNK=1024*1024;
const hash=value=>createHash('sha256').update(value).digest('hex');
const bytes=value=>Buffer.byteLength(value);
const storedBytes=value=>bytes(JSON.stringify(value));
const required=['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','indexnow-manifest.json','history.json','refresh-status.json'];
const baseFiles=Object.fromEntries(required.map(n=>[n,'{}']));
baseFiles['sitemap.xml']='<urlset/>';
const asset=html=>JSON.stringify({version:1,html});
const candidateFiles=html=>({...baseFiles,'dependent-pages.json':asset(html)});
const measureMap=map=>[...map.values()].reduce((s,v)=>s+storedBytes(v),0);

function checkRoutes(html){
 const entries=Object.entries(html);
 if(entries.length!==48||entries.some(([url,body])=>new URL(url).origin!=='https://ajsee.cz'||typeof body!=='string'||!body.includes('</main>')||!body.isWellFormed()))throw Error('Expected 48 verified HTML documents');
 return entries.sort(([a],[b])=>a.localeCompare(b));
}

// Estimate a possible storage layout; not an implemented publication format.
function pageModel(html){
 const blocks=new Map(),entries=[];
 for(const [url,body] of checkRoutes(html)){
  const buffer=Buffer.from(body),parts=[];
  for(let i=0;i<buffer.length;i+=CHUNK){
   const b=buffer.subarray(i,i+CHUNK),id=hash(b);
   blocks.set(id,b.toString('base64'));parts.push(id);
  }
  entries.push({url,bytes:buffer.length,hash:hash(buffer),parts});
 }
 const manifest=JSON.stringify({version:1,entries});
 return {blocks,manifest};
}
function deltaBlocks(before,after){
 const added=new Map([...after].filter(([id])=>!before.has(id)));
 return {newBlocks:added.size,reusedBlocks:after.size-added.size,newEncodedBlockBytes:measureMap(added),totalEncodedBlockBytes:measureMap(after)};
}

function fakeAdapters(seed=new Map(),seedPointer=null){
 const values=new Map(seed);
 let active=seedPointer===null?null:structuredClone(seedPointer);
 let counts={blobGets:0,blobSets:0,blobWriteBytes:0,blobReadBytes:0,redisGets:0,redisCAS:0};
 let memory={peakRssBytes:0,peakHeapUsedBytes:0,peakExternalBytes:0};
 function sample(){
  const m=process.memoryUsage();
  memory.peakRssBytes=Math.max(memory.peakRssBytes,m.rss);
  memory.peakHeapUsedBytes=Math.max(memory.peakHeapUsedBytes,m.heapUsed);
  memory.peakExternalBytes=Math.max(memory.peakExternalBytes,m.external);
 }
 const publication=createChunkedPublication({
  blobs:{getWithMetadata:async key=>{
   counts.blobGets++;const data=values.get(key);if(data!==undefined)counts.blobReadBytes+=storedBytes(data);sample();
   return data===undefined?null:{data};
  },setJSON:async(key,value)=>{
   counts.blobSets++;counts.blobWriteBytes+=storedBytes(value);sample();
   if(values.has(key))return {modified:false};values.set(key,value);return {modified:true};
  }},
  redis:{get:async()=>{counts.redisGets++;sample();return active;},eval:async(_script,_keys,[expected,next])=>{
   counts.redisCAS++;sample();
   if(JSON.stringify(active??{id:null,revision:0})!==expected)return 0;
   active=JSON.parse(next);return 1;
  }},
  key:'opt-01e3g-test:f4e14-storage-benchmark:active',validateSEO:async()=>true
 });
 return {publication,values,async phase(fn){
  counts={blobGets:0,blobSets:0,blobWriteBytes:0,blobReadBytes:0,redisGets:0,redisCAS:0};
  memory={peakRssBytes:0,peakHeapUsedBytes:0,peakExternalBytes:0};
  sample();const start=performance.now(),value=await fn();sample();
  return {value,metrics:{...counts,...memory,ms:Math.round(performance.now()-start)}};
 }};
}
const mutation='<p data-opt-benchmark="true">Změna obsahu události – pouze umělá simulace.</p>';
function change(html,predicate){
 return Object.fromEntries(Object.entries(html).map(([url,body])=>[url,predicate(url)?body.replace('</main>',mutation+'</main>'):body]));
}
export function fixtureHtml(){
 const details={};for(const language of ['cs','en','de','sk','pl','hu']){
  const prefix=language==='cs'?'':'/'+language;
  for(const path of [prefix+'/',language==='cs'?'/events':prefix+'/events/',...['praha','brno','ostrava','plzen','zlin','bratislava'].map(city=>prefix+'/akce/'+city+'/')]){
   // Distinct deterministic multibyte content exceeding 1 MiB in total.
   const copy=Array.from({length:750},(_,i)=>hash(path+':'+i)+' událost').join(' ');
   details['https://ajsee.cz'+path]='<!doctype html><html lang="'+language+'"><head><title>Fixture</title></head><body><main>'+copy+'</main></body></html>';
  }
 }
 return details;
}

export async function benchmark(html,{source='fixture'}={}){
 const entries=checkRoutes(html);
 const ordered=Object.fromEntries(entries);
 const raw=asset(ordered);
 const main=chunkCandidate(candidateFiles(ordered)),pageBase=pageModel(ordered);
 const base=fakeAdapters();
 const initialStage=await base.phase(()=>base.publication.stage(candidateFiles(ordered)));
 assert.equal(initialStage.value,main.id);
 const initialActive=await base.phase(()=>base.publication.activate(main.id,{id:null,revision:0}));
 assert.equal(initialActive.value,true);
 const initialRead=await base.phase(()=>base.publication.read());
 assert.equal(initialRead.value.files['dependent-pages.json'],raw);
 const baseline={
  pages:entries.length,htmlBytes:entries.reduce((n,[,body])=>n+bytes(body),0),
  minimumPageBytes:Math.min(...entries.map(([,body])=>bytes(body))),
  maximumPageBytes:Math.max(...entries.map(([,body])=>bytes(body))),
  jsonBytes:bytes(raw),gzipBytes:gzipSync(raw,{level:6}).length,
  brotliBytes:brotliCompressSync(raw,{params:{[constants.BROTLI_PARAM_QUALITY]:4}}).length,
  dependentBlocks:JSON.parse(main.manifest).entries.find(e=>e.name==='dependent-pages.json').parts.length,
  allUniqueBlocks:main.blocks.size,storedBytesWithPlaceholders:measureMap(base.values),
  pageModelEncodedBytes:measureMap(pageBase.blocks)+storedBytes(pageBase.manifest),
  stage:initialStage.metrics,activate:initialActive.metrics,read:initialRead.metrics
 };
 const cases=[
  ['unchanged',()=>false],
  ['one-page',url=>url===entries[0][0]],
  ['six-homepages',url=>['/','/en/','/de/','/sk/','/pl/','/hu/'].includes(new URL(url).pathname)],
  ['36-city-guides',url=>new URL(url).pathname.includes('/akce/')]
 ];
 const scenarios=[];
 for(const [name,select] of cases){
  const modified=change(ordered,select);
  const changedPages=Object.keys(modified).filter(url=>modified[url]!==ordered[url]).length;
  const planned=chunkCandidate(candidateFiles(modified),main.id);
  const newModel=pageModel(modified);
  const adapters=fakeAdapters(base.values,{id:main.id,revision:1});
  const stage=await adapters.phase(()=>adapters.publication.stage(candidateFiles(modified),main.id));
  assert.equal(stage.value,planned.id);
  const activation=await adapters.phase(()=>adapters.publication.activate(planned.id,{id:main.id,revision:1}));
  assert.equal(activation.value,true);
  const read=await adapters.phase(()=>adapters.publication.read());
  assert.equal(read.value.files['dependent-pages.json'],asset(modified));
  const current=deltaBlocks(main.blocks,planned.blocks);
  const pageAddressed=deltaBlocks(pageBase.blocks,newModel.blocks);
  assert.equal(stage.metrics.blobWriteBytes,current.newEncodedBlockBytes+storedBytes(planned.manifest));
  if(changedPages===0){assert.equal(current.newBlocks,0);assert.equal(pageAddressed.newBlocks,0);}
  scenarios.push({name,changedPages,current:{...current,newManifestBytes:storedBytes(planned.manifest),
   stage:stage.metrics,activate:activation.metrics,read:read.metrics},
   pageAddressedEstimate:{...pageAddressed,newManifestBytes:newModel.manifest===pageBase.manifest?0:storedBytes(newModel.manifest)}});
 }
 assert.deepEqual(scenarios.map(s=>s.changedPages),[0,1,6,36]);
 return {version:1,source,scope:'48 HTML pages; other assets are empty placeholders; in-memory adapter; synthetic changes; no production writes',baseline,scenarios,
  processPeakRssBytes:process.resourceUsage().maxRSS*1024};
}
