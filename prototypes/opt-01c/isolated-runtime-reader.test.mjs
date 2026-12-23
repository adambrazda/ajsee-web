import test from 'node:test';
import assert from 'node:assert/strict';
import {createIsolatedRuntimeReader} from './isolated-runtime-reader.mjs';
const namespace='opt-01e3g-test:integration-123';
test('invalid namespaces are denied before storage access',()=>{
 const deny=()=>assert.fail('unexpected I/O');
 for(const n of [undefined,'production','opt-01e3g-test:../production',namespace+':active'])
  assert.throws(()=>createIsolatedRuntimeReader({namespace:n,blobs:{getWithMetadata:deny},redis:{get:deny}}),/Invalid isolated/);
});
test('reader uses only scoped pointer and strong manifest read',async()=>{
 const calls=[],id='a'.repeat(64);
 const reader=createIsolatedRuntimeReader({namespace,
  redis:{async get(key){calls.push(key);return JSON.stringify({id,revision:1});}},
  blobs:{async getWithMetadata(key,opts){calls.push([key,opts]);return null;}}
 });
 assert.deepEqual(Object.keys(reader),['open']);
 await assert.rejects(reader.open(),/Missing or oversized object/);
 assert.deepEqual(calls,[namespace+':active',[namespace+'/manifest/'+id,{type:'json',consistency:'strong'}]]);
});
test('invalid pointer prevents blob access',async()=>{
 const reader=createIsolatedRuntimeReader({namespace,redis:{async get(){return null;}},blobs:{getWithMetadata(){assert.fail('unexpected blob read');}}});
 await assert.rejects(reader.open(),/Invalid pointer/);
});

test('chunked writer and scoped reader share active release and immutable blocks',async()=>{
 const {createChunkedPublication}=await import('./chunked.mjs');
 const objects=new Map(), pointers=new Map();
 const blobs={
  async getWithMetadata(key){return objects.has(key)?{data:objects.get(key)}:null;},
  async setJSON(key,value,condition){
   assert.deepEqual(condition,{onlyIfNew:true});
   if(objects.has(key))return {modified:false};
   objects.set(key,value);return {modified:true};
  }
 };
 const redis={
  async get(key){return pointers.get(key)??null;},
  async eval(_script,[key],[expected,next]){
   assert.equal(key,namespace+':active');
   if(JSON.stringify(pointers.get(key)??{id:null,revision:0})!==expected)return 0;
   pointers.set(key,JSON.parse(next));return 1;
  }
 };
 const publication=createChunkedPublication({
  blobs:{getWithMetadata:(key,opts)=>blobs.getWithMetadata(namespace+'/'+key,opts),
   setJSON:(key,value,opts)=>blobs.setJSON(namespace+'/'+key,value,opts)},
  redis,key:namespace+':active',validateSEO:async()=>true
 });
 const files=Object.fromEntries(['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'].map(name=>[name,name.endsWith('.xml')?'<urlset/>':'{}']));
 const first=await publication.stage(files);
 assert.equal(await publication.activate(first,{id:null,revision:0}),true);
 const reader=createIsolatedRuntimeReader({blobs,redis,namespace});
 const pinned=await reader.open();
 assert.equal(pinned.id,first);
 assert.equal(await pinned.read('catalog.json'),'{}');
 const second=await publication.stage({...files,'catalog.json':'{"version":2}'},first);
 assert.equal(await publication.activate(second,{id:first,revision:1}),true);
 assert.equal(await pinned.read('catalog.json'),'{}');
 const latest=await reader.open();
 assert.equal(latest.revision,2);
 assert.equal(await latest.read('catalog.json'),'{"version":2}');
 assert.ok([...objects.keys()].every(key=>key.startsWith(namespace+'/')));
});

test('semantic runtime publishes only validated baseline into scoped storage',async()=>{
 const {createIsolatedRuntimePublication}=await import('./isolated-runtime-publication.mjs');
 const objects=new Map();let pointer=null,cas=0,allow=false;
 const blobs={
  async getWithMetadata(key){assert.ok(key.startsWith(namespace+'/'));return objects.has(key)?{data:objects.get(key)}:null;},
  async set(key,value,condition){assert.ok(key.startsWith(namespace+'/'));assert.deepEqual(condition,{onlyIfNew:true});if(objects.has(key))return {modified:false};objects.set(key,JSON.parse(value));return {modified:true};}
 };
 const redis={async get(key){assert.equal(key,namespace+':active');return pointer;},async eval(_script,[key],[expected,next]){assert.equal(key,namespace+':active');assert.deepEqual(JSON.parse(expected),pointer??{id:null,revision:0});cas++;pointer=JSON.parse(next);return 1;}};
 const runtime=createIsolatedRuntimePublication({blobs,redis,namespace,renderEvidence:async()=>assert.fail('unexpected transition'),validateLocalized:async()=>false,validateBaseline:async()=>allow});
 const files=Object.fromEntries(['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'].map(name=>[name,name.endsWith('.xml')?'<urlset/>':'{}']));
 const id=await runtime.publication.stage(files);
 await assert.rejects(runtime.publication.activate(id,{id:null,revision:0}),/SEO rejected/);
 assert.equal(cas,0);
 await assert.rejects(runtime.open(),/Invalid pointer/);
 allow=true;
 assert.equal(await runtime.publication.activate(id,{id:null,revision:0}),true);
 assert.equal(cas,1);
 assert.equal(await (await runtime.open()).read('catalog.json'),'{}');
 assert.equal(runtime.publication.rollback,undefined);
});
