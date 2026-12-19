import test from 'node:test';
import assert from 'node:assert/strict';
import {candidate} from './publication.mjs';
import {createHybridPublication,CAS_LUA} from './hybrid.mjs';
const names=['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'];
const sample=(n,parent=null)=>candidate(Object.fromEntries(names.map(k=>[k,k.endsWith('.xml')?'<urlset/>':JSON.stringify({n})])),parent);
function fixture(){
 const data=new Map(),state=new Map();
 const blobs={async getWithMetadata(k){return data.has(k)?{data:structuredClone(data.get(k))}:null;},async setJSON(k,v){if(data.has(k))return {modified:false};data.set(k,structuredClone(v));return {modified:true};}};
 // Contract double, NOT execution of Lua or a real Redis server.
 const redis={async get(k){return state.get(k)??null;},async eval(script,[k],[expected,next]){assert.equal(script,CAS_LUA);const a=JSON.parse(state.get(k)??'{"id":null,"revision":0}'),b=JSON.parse(expected);if(a.id!==b.id||a.revision!==b.revision)return 0;state.set(k,next);return 1;}};
 const options={blobs,redis,key:'opt-01e3-test:isolated-fixture:active',validateSEO:async()=>true};
 return {data,state,options,p:createHybridPublication(options)};
}
async function seed(p){const a=sample(1);await p.stage(a);assert.equal(await p.read(),null);assert.equal(await p.activate(a.id,await p.pointer()),true);return a;}
test('staging invisible, persistent read across adapters',async()=>{const {p,options}=fixture();const a=await seed(p);assert.equal((await createHybridPublication(options).read()).id,a.id);});
test('concurrent activation, stale writer, monotonic rollback',async()=>{const {p,options}=fixture();const a=await seed(p),old=await p.pointer(),b=sample(2,a.id),c=sample(3,a.id);await p.stage(b);await p.stage(c);const q=createHybridPublication(options);const results=await Promise.all([p.activate(b.id,old),q.activate(c.id,old)]);assert.equal(results.filter(Boolean).length,1);const now=await p.pointer();assert.equal(now.id,results[0]?b.id:c.id);assert.equal(now.revision,2);assert.equal(await p.activate(b.id,old),false);assert.equal(await p.rollback(a.id,now),true);assert.deepEqual(await p.pointer(),{id:a.id,revision:3});});
test('SEO rejection and corrupt release leave pointer unchanged',async()=>{const {p,options,data}=fixture();const a=await seed(p),old=await p.pointer(),b=sample(2,a.id);await p.stage(b);const q=createHybridPublication({...options,validateSEO:async()=>false});await assert.rejects(q.activate(b.id,old),/SEO rejected/);data.get('release/'+b.id).files['sitemap.xml']='corrupt';await assert.rejects(p.activate(b.id,old),/Integrity/);assert.deepEqual(await p.pointer(),old);});
test('outage fails closed and ambiguous CAS is not retried',async()=>{const {p,options}=fixture();const a=await seed(p),old=await p.pointer(),b=sample(2,a.id);await p.stage(b);const q=createHybridPublication({...options,redis:{...options.redis,async get(){throw Error('offline');}}});await assert.rejects(q.read(),/offline/);let calls=0;const r=createHybridPublication({...options,redis:{...options.redis,async eval(...args){calls++;await options.redis.eval(...args);throw Error('ambiguous');}}});await assert.rejects(r.activate(b.id,old),/ambiguous/);assert.equal(calls,1);assert.equal((await p.pointer()).id,b.id);});
test('rejects non-test key and missing SEO gate',()=>{const {options}=fixture();assert.throws(()=>createHybridPublication({...options,key:'active'}));assert.throws(()=>createHybridPublication({...options,validateSEO:null}));});
test('missing blob prevents activation',async()=>{const {p}=fixture();const a=await seed(p),old=await p.pointer();await assert.rejects(p.activate(sample(2,a.id).id,old),/Missing release/);assert.deepEqual(await p.pointer(),old);});
