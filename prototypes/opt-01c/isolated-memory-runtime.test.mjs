import test from 'node:test';
import assert from 'node:assert/strict';
import {PAGE_URLS} from './page-storage.mjs';
import {createIsolatedMemoryRuntime,MODES,SITE,pathFor,storeName} from './isolated-memory-runtime.mjs';
import {cloudVerificationBenchmark} from './verification-cloud.mjs';
const html=Object.fromEntries(PAGE_URLS.map((url,i)=>[url,'<main>'+i+' Příliš žluťoučký kůň 😀</main>']));
const deploy='a'.repeat(24),commit='b'.repeat(40),origin='https://'+deploy+'--ajsee-demo.netlify.app';
const context={site:{id:SITE,name:'ajsee-demo'},deploy:{id:deploy,context:'deploy-preview',published:false}};
function memoryStore(){
 const map=new Map();
 return {map,store:{getWithMetadata:async(k,o)=>{assert.equal(o.consistency,'strong');return map.has(k)?{data:map.get(k)}:null;},setJSON:async(k,v,o)=>{assert.equal(o.onlyIfNew,true);if(map.has(k))return {modified:false};map.set(k,v);return {modified:true};},delete:async k=>{map.delete(k);}}};
}
const request=(mode,method='GET',host=origin)=>new Request(host+pathFor(mode),{method,...(method==='POST'?{headers:{origin:host,'content-type':'application/x-www-form-urlencoded'},body:'action=run'}:{})});
test('separate mode stores and claims, preview identity, wrong marker and path rejected; resulting releases and storage I/O match',async()=>{
 const results={};
 for(const mode of MODES){
  const f=memoryStore(),other=MODES.find(m=>m!==mode);
  f.map.set('marker',{version:1,mode:other,site:SITE,deployId:deploy,commit,expires:2000});
  f.map.set('fixture',{version:1,mode,deployId:deploy,commit,html});
  let opens=0,runs=0;
  const handler=createIsolatedMemoryRuntime({mode,clock:()=>1000,openStore:o=>{assert.equal(o.name,storeName(mode));opens++;return f.store;},benchmark:async args=>{runs++;assert.equal(args.onlyMode,mode);return cloudVerificationBenchmark(args);}});
  assert.equal((await handler(request(other),context)).status,404);
  assert.equal((await handler(request(mode,'GET','https://ajsee.cz'),context)).status,404);
  assert.equal((await handler(request(mode),{...context,deploy:{...context.deploy,published:true}})).status,404);
  assert.equal(opens,0);
  assert.equal((await handler(request(mode,'POST'),context)).status,404);assert.equal(runs,0);
  f.map.get('marker').mode=mode;
  assert.equal((await handler(request(mode),context)).status,200);assert.equal(runs,0);
  const responses=await Promise.all([handler(request(mode,'POST'),context),handler(request(mode,'POST'),context)]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  const report=await responses.find(r=>r.status===200).json();assert.equal(report.mode,mode);assert.equal(report.fixtureDeleted,true);assert.equal(runs,1);
  assert.deepEqual(Object.keys(report.benchmark.modes),[mode]);assert.equal(report.benchmark.cleanup.createdOrAttempted,report.benchmark.cleanup.cleaned);
  assert.deepEqual([...f.map.keys()].sort(),['claim','marker','report']);assert.equal((await handler(request(mode),context)).status,200);
  results[mode]=report.benchmark;
 }
 assert.equal(results.e16.fixtureHash,results.e17.fixtureHash);assert.deepEqual(results.e16.releaseIds,results.e17.releaseIds);
 for(const phase of ['stage','activate','selective'])for(const field of ['gets','sets','readBytes','writeBytes'])assert.equal(results.e16.modes.e16[phase][field],results.e17.modes.e17[phase][field]);
});
test('invalid mode is refused before opening storage',async()=>{
 assert.throws(()=>createIsolatedMemoryRuntime({mode:'arbitrary'}),/Invalid runtime mode/);
 await assert.rejects(cloudVerificationBenchmark({onlyMode:'e16',memoryMode:false}),/Explicit deploy-only/);
});
