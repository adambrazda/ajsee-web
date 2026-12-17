import test from 'node:test';
import assert from 'node:assert/strict';
import {candidate} from './publication.mjs';
import {createDurablePublication} from './durable.mjs';
const names=['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'];
const files=n=>Object.fromEntries(names.map(k=>[k,k.endsWith('.xml')?'<urlset/>':JSON.stringify({n})]));
// Contract double: no network or production credentials. Shared backing simulates independent clients.
function fixture(){
 const map=new Map();let seq=0;let fail=false;
 const store={async getWithMetadata(k){if(fail)throw Error('Unavailable');return structuredClone(map.get(k)??null);},
 async setJSON(k,data,opts){if(fail)throw Error('Unavailable');const old=map.get(k);
 if(opts.onlyIfNew?!!old:!old||old.etag!==opts.onlyIfMatch)return {modified:false};
 map.set(k,{data:structuredClone(data),etag:String(++seq)});return {modified:true};}};
 return {store,map,fail:v=>{fail=v;}};
}
test('stage invisible, restart reads same active release, duplicate stage immutable',async()=>{
 const {store}=fixture(),a=candidate(files(1)),p=createDurablePublication(store);
 await p.stage(a);await p.stage(a);assert.equal(await p.read(),null);
 assert.equal(await p.activate(a.id,await p.pointer()),true);
 assert.equal((await createDurablePublication(store).read()).id,a.id);
});
test('concurrent bootstrap and activation have exactly one winner',async()=>{
 const {store}=fixture(),p=createDurablePublication(store),q=createDurablePublication(store);
 const a=candidate(files(1)),b=candidate(files(2));await p.stage(a);await q.stage(b);
 const old=await p.pointer();assert.equal((await Promise.all([p.activate(a.id,old),q.activate(b.id,old)])).filter(Boolean).length,1);
 const current=await p.pointer(),c=candidate(files(3),current.id),d=candidate(files(4),current.id);
 await p.stage(c);await q.stage(d);
 assert.equal((await Promise.all([p.activate(c.id,current),q.activate(d.id,current)])).filter(Boolean).length,1);
});
test('rollback preserves monotonic revision and rejects stale writer',async()=>{
 const {store}=fixture(),p=createDurablePublication(store),a=candidate(files(1));
 await p.stage(a);await p.activate(a.id,await p.pointer());const old=await p.pointer();
 const b=candidate(files(2),a.id);await p.stage(b);await p.activate(b.id,old);
 assert.equal(await p.rollback(a.id,await p.pointer()),true);
 assert.equal((await p.pointer()).revision,3);assert.equal(await p.activate(b.id,old),false);
});
test('missing, corrupt and wrong-parent release never changes pointer',async()=>{
 const {store,map}=fixture(),p=createDurablePublication(store),a=candidate(files(1));
 await p.stage(a);await p.activate(a.id,await p.pointer());const old=await p.pointer();
 const b=candidate(files(2),a.id);await assert.rejects(p.activate(b.id,old));
 await p.stage(b);map.get('release/'+b.id).data.files['sitemap.xml']='broken';
 await assert.rejects(p.activate(b.id,old));const c=candidate(files(3));await p.stage(c);
 await assert.rejects(p.activate(c.id,old));assert.deepEqual(await p.pointer(),old);
});
test('storage outage fails closed; previous release survives recovery',async()=>{
 const f=fixture(),p=createDurablePublication(f.store),a=candidate(files(1));
 await p.stage(a);await p.activate(a.id,await p.pointer());f.fail(true);
 await assert.rejects(p.read());await assert.rejects(p.stage(candidate(files(2),a.id)));
 f.fail(false);assert.equal((await p.read()).id,a.id);
});
test('uncertain CAS response is not treated as success',async()=>{
 const f=fixture(),p=createDurablePublication(f.store),a=candidate(files(1));await p.stage(a);
 const original=f.store.setJSON;f.store.setJSON=async(...args)=>{await original(...args);return {};};
 await assert.rejects(p.activate(a.id,await p.pointer()),/Uncertain/);
 assert.equal((await p.pointer()).id,a.id);
});
