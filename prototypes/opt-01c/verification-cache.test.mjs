import test from 'node:test';
import assert from 'node:assert/strict';
import {hash,PAGE_URLS,DEPENDENTS,parseManifest} from './page-storage.mjs';
import {createVerificationCache,DEFAULT_VERIFICATION_CACHE,MAX_VERIFICATION_CACHE} from './verification-cache.mjs';
import {createChunkedPublication} from './chunked.mjs';
import {cloudVerificationBenchmark,isE16Preview} from './verification-cloud.mjs';
const names=['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'];
const sample=()=>Object.fromEntries(names.map(n=>[n,n.endsWith('.xml')?'<urlset/>':'{}']));
const html=()=>Object.fromEntries(PAGE_URLS.map((url,i)=>[url,'<html><main>'+i+' '+url+' '+('Příliš žluťoučký kůň 😀'.repeat(5000))+'</main></html>']));
const asset=h=>JSON.stringify({version:1,html:h});
const files=h=>({...sample(),[DEPENDENTS]:asset(h)});
function fixture(verificationCacheBytes=0,validateSEO=async()=>true){
 const data=new Map(),reads=[],writes=[];let active=null,cas=0;
 const options={blobs:{getWithMetadata:async(k,o)=>{
  assert.equal(o.consistency,'strong');reads.push(k);return data.has(k)?{data:data.get(k)}:null;
 },setJSON:async(k,v,o)=>{
  assert.equal(o.onlyIfNew,true);writes.push(k);
  if(data.has(k))return {modified:false};data.set(k,v);return {modified:true};
 }},redis:{get:async()=>active,eval:async(_s,_k,[old,next])=>{
  cas++;if(JSON.stringify(active??{id:null,revision:0})!==old)return 0;active=JSON.parse(next);return 1;
 }},key:'opt-01e3g-test:f4e16-cache-fixture:active',compressDependentPages:true,verificationCacheBytes,validateSEO};
 return {data,reads,writes,p:createChunkedPublication(options),reset(){reads.length=0;writes.length=0;},cas:()=>cas,options};
}
test('verified operation cache is byte and entry bounded, LRU, no miss or corruption cache',async()=>{
 const raw=v=>Buffer.from(v).toString('base64'),key=v=>'block/'+hash(v);
 const data=new Map([['aaaa',raw('aaaa')],['bbbb',raw('bbbb')],['cccc',raw('cccc')]].map(([v,r])=>[key(v),r]));
 const calls=[],cache=createVerificationCache(async k=>{calls.push(k);return data.get(k);},{maxBytes:16,maxEntries:2});
 assert.equal(await cache.read(key('aaaa')),raw('aaaa'));await cache.read(key('bbbb'));
 await cache.read(key('aaaa'));await cache.read(key('cccc'));
 assert.equal(cache.usage().entries,2);assert.equal(cache.usage().bytes,16);
 await cache.read(key('bbbb'));assert.equal(calls.length,4); // B was evicted.
 const missing=key('dddd');await cache.read(missing);await cache.read(missing);assert.equal(calls.filter(k=>k===missing).length,2);
 data.set(missing,'YQ==');await assert.rejects(cache.read(missing),/integrity/i);
 data.set(missing,raw('dddd'));assert.equal(await cache.read(missing),raw('dddd'));
 assert.throws(()=>createVerificationCache(async()=>null,{maxBytes:MAX_VERIFICATION_CACHE+1}),/Invalid/);
 const tooLarge=createVerificationCache(async()=>raw('aaaa'),{maxBytes:4});
 await tooLarge.read(key('aaaa'));assert.deepEqual(tooLarge.usage(),{entries:0,bytes:0});
});
test('fresh per-operation strong reads reduce duplicate staging/activation reads without changing stored bytes',async()=>{
 const h=html(),url=PAGE_URLS[0],next={...h,[url]:h[url].replace('</main>',' Nová cena</main>')};
 async function run(cache){
  const f=fixture(cache),a=await f.p.stage(files(h)),seedGets=f.reads.length;
  assert.equal(await f.p.activate(a,{id:null,revision:0}),true);
  f.reset();const b=await f.p.stage(files(next),a),stageGets=f.reads.length,changedWrites=[...f.writes];
  assert.equal(changedWrites.length,2);assert.equal((await f.p.pointer()).id,a);
  f.reset();assert.equal(await f.p.activate(b,{id:a,revision:1}),true);const activateGets=f.reads.length;
  const counts=new Map();for(const k of f.reads)counts.set(k,(counts.get(k)||0)+1);
  if(cache===DEFAULT_VERIFICATION_CACHE)assert.ok([...counts.values()].every(n=>n===1));
  assert.equal((await f.p.read()).files[DEPENDENTS],asset(next));
  return {a,b,seedGets,stageGets,activateGets,entries:[...f.data],changedWrites};
 }
 const before=await run(0),after=await run(DEFAULT_VERIFICATION_CACHE),evicted=await run(32);
 assert.equal(before.a,after.a);assert.equal(before.b,after.b);assert.deepEqual(before.entries,after.entries);
 assert.deepEqual(before.changedWrites,after.changedWrites);
 assert.ok(after.seedGets<before.seedGets&&after.stageGets<before.stageGets&&after.activateGets<before.activateGets);
 assert.equal(evicted.a,after.a);assert.equal(evicted.b,after.b);assert.deepEqual(evicted.entries,after.entries);
 console.log(JSON.stringify({before:{seed:before.seedGets,stage:before.stageGets,activate:before.activateGets},after:{seed:after.seedGets,stage:after.stageGets,activate:after.activateGets}}));
});
test('stage cache cannot conceal later corruption in a shared or changed candidate block',async()=>{
 const h=html();let validation=0;
 const f=fixture(DEFAULT_VERIFICATION_CACHE,async(next,prev)=>{
  validation++;next.files[DEPENDENTS]='callback-local edit';if(prev)prev.files['catalog.json']='callback-local edit';
  return true;
 });
 const a=await f.p.stage(files(h));await f.p.activate(a,{id:null,revision:0});
 const next={...h,[PAGE_URLS[0]]:h[PAGE_URLS[0]]+' new'};
 const b=await f.p.stage(files(next),a),p=await f.p.pointer();
 const entry=parseManifest(f.data.get('manifest/'+b)).entries.get(DEPENDENTS);
 for(const index of [0,1]){
  const key='block/'+entry.pages[index].parts[0],saved=f.data.get(key);
  f.data.set(key,'YQ==');await assert.rejects(f.p.activate(b,p),/integrity/i);assert.equal(validation,1);
  f.data.delete(key);await assert.rejects(f.p.activate(b,p),/Missing/);assert.equal(f.cas(),1);
  f.data.set(key,saved);assert.deepEqual(await f.p.pointer(),p);
 }
 assert.equal(await f.p.activate(b,p),true);assert.equal(validation,2);
 assert.equal((await f.p.read()).files[DEPENDENTS],asset(next));assert.equal((await f.p.read()).files['catalog.json'],'{}');
 f.reset();assert.equal(await f.p.activate(a,p),false);assert.equal(f.reads.length,0);
});

test('cloud probe is gated to exact review context and cleans only its own namespace',async()=>{
 const env={NETLIFY:'true',CONTEXT:'deploy-preview',PULL_REQUEST:'true',REVIEW_ID:'383',HEAD:'opt-01c-atomic-publication-prototype',SITE_ID:'d60f907d-3f5b-4480-aefa-1596440f31c7',DEPLOY_ID:'a'.repeat(24),COMMIT_REF:'b'.repeat(40),DEPLOY_PRIME_URL:'https://deploy-preview-383--ajsee-demo.netlify.app'};
 assert.equal(isE16Preview(env),true);
 for(const [key,value] of Object.entries({CONTEXT:'production',REVIEW_ID:'384',HEAD:'main',SITE_ID:'other',DEPLOY_ID:'',COMMIT_REF:'none',PULL_REQUEST:'false',DEPLOY_PRIME_URL:'https://ajsee.cz',NETLIFY:'false'}))assert.equal(isE16Preview({...env,[key]:value}),false);
 function storeFixture(fail=false){
  const data=new Map([['unrelated','untouched']]);let gets=0;
  const store={getWithMetadata:async(k,o)=>{
    assert.ok(k.startsWith('f4e16/'));assert.equal(o.consistency,'strong');
    if(fail&&++gets===11)throw Error('SDK unavailable');
    return data.has(k)?{data:data.get(k)}:null;
   },setJSON:async(k,v,o)=>{assert.ok(k.startsWith('f4e16/'));assert.equal(o.onlyIfNew,true);if(data.has(k))return {modified:false};data.set(k,v);return {modified:true};},
   delete:async k=>{assert.ok(k.startsWith('f4e16/'));data.delete(k);}
  };return {data,store};
 }
 const h=Object.fromEntries(PAGE_URLS.map((u,i)=>[u,'<html><main>'+i+' '+u+'</main></html>']));
 const f=storeFixture(),r=await cloudVerificationBenchmark({store:f.store,html:h});
 assert.ok(r.modes.optimized.stage.gets<r.modes.uncached.stage.gets);assert.ok(r.modes.optimized.activate.gets<r.modes.uncached.activate.gets);
 assert.equal(r.cleanup.cleaned,r.cleanup.createdOrAttempted);assert.deepEqual([...f.data],[['unrelated','untouched']]);
 const bad=storeFixture(true);await assert.rejects(cloudVerificationBenchmark({store:bad.store,html:h}),/failed in seed-base/);
 assert.deepEqual([...bad.data],[['unrelated','untouched']]);
});
