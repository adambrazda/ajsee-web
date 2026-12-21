import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {PAGE_URLS,DEPENDENTS,CODEC,hash,parseManifest,encodePage,decodePage,MAX_PAGE} from './page-storage.mjs';
import {createChunkedPublication,stageSequential} from './chunked.mjs';
import {createShadowReader} from './shadow-reader.mjs';
import {planRetention} from './retention.mjs';

const names=['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'];
const sample=()=>Object.fromEntries(names.map(n=>[n,n.endsWith('.xml')?'<urlset/>':'{}']));
const html=()=>Object.fromEntries(PAGE_URLS.map((url,i)=>[url,'<!doctype html><html><main>'+i+' '+url+' '+('Příliš žluťoučký kůň 😀 " & < >. '.repeat(4000))+'</main></html>']));
const asset=h=>JSON.stringify({version:1,html:h});
const files=h=>({...sample(),[DEPENDENTS]:asset(h)});
function fixture(){
 const data=new Map(),reads=[],writes=[];let active=null,cases=0;
 const blobs={getWithMetadata:async k=>{reads.push(k);return data.has(k)?{data:data.get(k)}:null;},setJSON:async(k,v)=>{
  if(data.has(k))return {modified:false};data.set(k,v);writes.push(k);return {modified:true};
 }};
 const redis={get:async()=>active,eval:async(_s,_k,[old,next])=>{
  cases++;if(JSON.stringify(active??{id:null,revision:0})!==old)return 0;active=JSON.parse(next);return 1;
 }};
 const options={blobs,redis,key:'opt-01e3g-test:page-storage-fixture:active',validateSEO:async()=>true};
 const legacy=createChunkedPublication(options),modern=createChunkedPublication({...options,compressDependentPages:true});
 const reader=createShadowReader({blobs,readPointer:modern.pointer,cacheBytes:0});
 return {data,reads,writes,legacy,modern,reader,options,cases:()=>cases};
}
const pageEntry=(f,id)=>parseManifest(f.data.get('manifest/'+id)).entries.get(DEPENDENTS);
test('V2-to-V3 migration preserves bytes, pinned legacy reads and single-page read',async()=>{
 const h=html(),f=fixture(),a=await f.legacy.stage(files(h));
 assert.equal(parseManifest(f.data.get('manifest/'+a)).version,2);
 assert.equal(await f.legacy.activate(a,{id:null,revision:0}),true);
 const old=await f.reader.open(),url=PAGE_URLS[0];
 assert.equal(await old.readPage(url),h[url]);
 const b=await f.modern.stage(files(h),a);
 assert.equal(parseManifest(f.data.get('manifest/'+b)).version,3);
 assert.equal(pageEntry(f,b).codec,CODEC);
 assert.equal((await f.modern.read()).id,a);assert.equal(await f.modern.activate(b,{id:a,revision:1}),true);
 assert.equal((await f.legacy.read()).files[DEPENDENTS],asset(h));
 assert.equal((await f.modern.read()).files[DEPENDENTS],asset(h));
 f.reads.length=0;const session=await f.reader.open();assert.equal(await session.readPage(url),h[url]);
 const page=pageEntry(f,b).pages[0];assert.deepEqual(f.reads,['manifest/'+b,...page.parts.map(p=>'block/'+p)]);
 assert.ok(page.compressedBytes<page.bytes);
 assert.equal(await session.read(DEPENDENTS),asset(h));
 assert.equal(await old.readPage(url),h[url]);await assert.rejects(session.readPage('https://ajsee.cz/unlisted'),/Unknown/);
 // One changed page: unchanged content-addressed pages and non-page assets are reused.
 const next={...h,[url]:h[url].replace('</main>',' Nová cena</main>')};f.writes.length=0;
 const c=await f.modern.stage(files(next),b);
 const cEntry=pageEntry(f,c),bEntry=pageEntry(f,b);
 assert.deepEqual(cEntry.pages.slice(1),bEntry.pages.slice(1));
 assert.notDeepEqual(cEntry.pages[0].parts,bEntry.pages[0].parts);
 assert.deepEqual(f.writes,[...cEntry.pages[0].parts.map(p=>'block/'+p),'manifest/'+c]);
 assert.equal(await f.modern.activate(c,{id:b,revision:2}),true);
 assert.equal(await session.readPage(url),h[url]);assert.equal(await (await f.reader.open()).readPage(url),next[url]);
 // Physical legacy adapter supports rollback, semantic wrapper intentionally
 // exposes only a validated forward restore.
 assert.equal(await f.modern.rollback(b,{id:c,revision:3}),true);
 assert.equal((await f.modern.pointer()).revision,4);
 assert.equal((await f.modern.read()).files[DEPENDENTS],asset(h));
});
test('invalid input, corrupt/missing compressed blocks and semantic rejection do not change pointer',async()=>{
 const f=fixture(),h=html(),a=await f.modern.stage(files(h));await f.modern.activate(a,{id:null,revision:0});
 const before=await f.modern.pointer(),url=PAGE_URLS[0],bad={...h};delete bad[url];let attempted=0;
 await assert.rejects(stageSequential(files(bad),a,async()=>attempted++,{compressDependentPages:true}),/coverage/);assert.equal(attempted,0);
 const extra={...h,'https://ajsee.cz/unknown/':'<main>extra</main>'};
 await assert.rejects(f.modern.stage(files(extra),a),/coverage/);
 await assert.rejects(f.modern.stage({...files(h),[DEPENDENTS]:' '+asset(h)},a),/Noncanonical/);
 await assert.rejects(f.modern.stage(files({...h,[url]:'\ud800'}),a),/Invalid dependent page/);
 const n={...h,[url]:h[url]+' changed'},b=await f.modern.stage(files(n),a);
 const denied=createChunkedPublication({...f.options,compressDependentPages:true,validateSEO:async()=>false});
 await assert.rejects(denied.activate(b,before),/SEO rejected/);
 const key='block/'+pageEntry(f,b).pages[0].parts[0],saved=f.data.get(key);
 f.data.set(key,'YQ==');await assert.rejects(f.modern.activate(b,before),/integrity/i);
 f.data.delete(key);await assert.rejects(f.modern.activate(b,before),/Missing/);
 assert.deepEqual(await f.modern.pointer(),before);assert.equal(f.cases(),1);
 f.data.set(key,saved);assert.equal(await f.modern.activate(b,before),true);
 assert.equal(await f.modern.activate(a,before),false);
});
test('bounded decompression and multi-block compressed page integrity',async()=>{
 const url=PAGE_URLS[0],body=randomBytes(1500000).toString('base64');
 const {page,blocks}=encodePage(url,body);
 assert.ok(blocks.length>1);const compressed=Buffer.concat(blocks.map(([,b])=>b));
 assert.equal(decodePage(page,compressed),body);
 assert.throws(()=>decodePage({...page,bytes:64},compressed),/decode rejected/);
 assert.throws(()=>decodePage({...page,hash:'0'.repeat(64)},compressed),/integrity/i);
 assert.throws(()=>decodePage(page,compressed.subarray(0,20)),/integrity/i);
 assert.throws(()=>encodePage(url,'x'.repeat(MAX_PAGE+1)),/Invalid/);
 const f=fixture(),h={...html(),[url]:body},a=await f.modern.stage(files(h));await f.modern.activate(a,{id:null,revision:0});
 assert.equal(await (await f.reader.open()).readPage(url),body);
 // Rehashing an edited manifest cannot hide a false output bound or logical hash.
 const m=JSON.parse(f.data.get('manifest/'+a)),dep=m.entries.find(e=>e.name===DEPENDENTS);
 dep.pages[0].bytes=64;
 const raw=JSON.stringify(m),id=hash(raw);f.data.set('manifest/'+id,raw);
 await assert.rejects(f.modern.readVerified(id),/decode rejected/);
 const original=f.data.get('manifest/'+a);
 for(const edit of [
  x=>x.entries.find(e=>e.name===DEPENDENTS).pages.pop(),
  x=>x.entries.find(e=>e.name===DEPENDENTS).pages[1].url=PAGE_URLS[0],
  x=>x.entries.find(e=>e.name===DEPENDENTS).codec='unsupported',
  x=>x.entries.find(e=>e.name===DEPENDENTS).pages[0].compressedBytes=0
 ]){const tampered=JSON.parse(original);edit(tampered);assert.throws(()=>parseManifest(JSON.stringify(tampered)),/Invalid/);}
 const broken=JSON.parse(original);broken.entries.find(e=>e.name===DEPENDENTS).hash='f'.repeat(64);
 const forged=JSON.stringify(broken),forgedId=hash(forged);f.data.set('manifest/'+forgedId,forged);
 await assert.rejects(f.modern.readVerified(forgedId),/Dependent asset integrity/);
});
test('mixed V2/V3 retention protects parent and shared compressed blocks',async()=>{
 const f=fixture(),h=html(),a=await f.legacy.stage(files(h)),b=await f.modern.stage(files(h),a);
 const c=await f.modern.stage(files({...h,[PAGE_URLS[0]]:h[PAGE_URLS[0]]+' new'}),b);
 const d=await f.modern.stage(files({...h,[PAGE_URLS[1]]:h[PAGE_URLS[1]]+' staged'}),c);
 const day=86400000,now=30*day;
 const inventory={now,active:{id:c,revision:3},backups:[],complete:true,quiescent:true,
  manifests:[a,b,c,d].map((id,i)=>({id,manifest:f.data.get('manifest/'+id),createdAt:i===3?now-1000:day,state:i===3?'staged':'published'})),
  blocks:[...f.data].filter(([key])=>key.startsWith('block/')).map(([key,value])=>({id:key.slice(6),value,createdAt:day}))};
 const plan=planRetention(inventory);
 assert.deepEqual(plan.keepManifests,[b,c,d].sort());assert.deepEqual(plan.deleteManifests,[a]);
 for(const id of [b,c,d])for(const p of pageEntry(f,id).pages)for(const h of p.parts)assert.ok(!plan.deleteBlocks.includes(h));
 const missing=pageEntry(f,c).pages[0].parts[0];
 assert.throws(()=>planRetention({...inventory,blocks:inventory.blocks.filter(b=>b.id!==missing)}),/Missing block/);
 assert.ok(planRetention({...inventory,backups:[a]}).keepManifests.includes(a));
});
