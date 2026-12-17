import test from 'node:test';
import assert from 'node:assert/strict';
import {candidate,createPrototype} from './publication.mjs';
const files = (n=1) => Object.fromEntries(['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'].map(k=>[k,k.endsWith('.xml')?'<urlset/>':JSON.stringify({n})]));
test('stage invisible until activation; immutable read',()=>{
 const p=createPrototype(), c=candidate(files());p.stage(c);assert.equal(p.read(),null);
 assert.equal(p.activate(c.id,p.pointer()),true);p.read().files['catalog.json']='bad';assert.equal(p.read().id,c.id);
});
test('stale writer loses and rollback increments revision',()=>{
 const p=createPrototype(),a=candidate(files());p.stage(a);p.activate(a.id,p.pointer());
 const old=p.pointer(),b=candidate(files(2),a.id),c=candidate(files(3),a.id);
 p.stage(b);p.stage(c);assert.equal(p.activate(b.id,old),true);assert.equal(p.activate(c.id,old),false);
 assert.equal(p.rollback(a.id,p.pointer()),true);assert.equal(p.read().id,a.id);assert.equal(p.activate(c.id,old),false);
});
test('invalid, oversized and tampered candidates rejected',()=>{
 assert.throws(()=>candidate({}));assert.throws(()=>candidate({...files(),'catalog.json':'bad'}));
 assert.throws(()=>candidate({...files(),'catalog.json':JSON.stringify('x'.repeat(16*1024*1024))}));
 const p=createPrototype(),a=candidate(files());a.files['catalog.json']='{}';assert.throws(()=>p.stage(a));assert.equal(p.read(),null);
});
test('wrong baseline cannot replace active release',()=>{
 const p=createPrototype(),a=candidate(files()),b=candidate(files(2));p.stage(a);p.stage(b);p.activate(a.id,p.pointer());
 assert.throws(()=>p.activate(b.id,p.pointer()));assert.equal(p.read().id,a.id);
});
test('synthetic size and timing measurement',t=>{
 const f=files();f['catalog.json']=JSON.stringify(Array.from({length:5000},(_,i)=>({id:i,description:'x'.repeat(1800)})));
 const start=performance.now(),p=createPrototype(),a=candidate(f);p.stage(a);p.activate(a.id,p.pointer());p.read();
 t.diagnostic(JSON.stringify({bytes:a.bytes,elapsedMs:performance.now()-start,rssBytes:process.memoryUsage().rss}));
 assert.ok(a.bytes<16*1024*1024);
});
