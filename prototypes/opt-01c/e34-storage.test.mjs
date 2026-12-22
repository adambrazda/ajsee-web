import test from 'node:test';
import assert from 'node:assert/strict';
import {createDeployProbe} from './e34-storage.mjs';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';

test('E34 scopes every operation, verifies stale ETags and removes only owned data',async()=>{
 const data=new Map([['unrelated','untouched']]);
 let serial=0;
 const store={
  async getWithMetadata(k,o){assert.equal(o.consistency,'strong');return data.get(k)??null;},
  async set(k,body,o){
   const v=JSON.parse(body);
   if(o.onlyIfNew?data.has(k):data.get(k)?.etag!==o.onlyIfMatch)return {modified:false};
   data.set(k,{data:v,etag:String(++serial)});return {modified:true};
  },
  async delete(k){assert.match(k,/^e34\/[a-f0-9-]+\//);data.delete(k);}
 };
 const stats={},probe=createDeployProbe(store,stats);
 const dir=await mkdtemp(join(tmpdir(),'e34-test-'));
 try{
  const path=join(dir,'seed.json');
  const hash=v=>createHash('sha256').update(v).digest('hex');
  const manifest='{"entries":[]}',pointer={id:hash(manifest),revision:4};
  const ids=n=>Array.from({length:6},(_,i)=>'smsticket-e18-test-'+(i+n));
  await writeFile(path,JSON.stringify({nextDay:3,version:1,cas:4,evidenceBuilds:9,pointer,replacementIds:ids(1),driftIds:ids(10),objects:[['manifest/'+pointer.id,manifest]]}));
  await probe.seed(path);
  await assert.rejects(probe.handle({op:'read',key:'../other'}),/key/);
  const next=JSON.stringify({parent:pointer.id}),value={id:hash(next),revision:5};
  const key='manifest/'+value.id;
  await assert.rejects(probe.handle({op:'write',key,value:'bad'}),/object/);
  await probe.handle({op:'write',key,value:next});
  assert.deepEqual(await probe.handle({op:'pointer'}),pointer);
  assert.equal(await probe.handle({op:'swap',expected:pointer,value}),1);
  assert.equal(stats.staleRejected,true);
  assert.equal(stats.duplicateRejected,true);
  await assert.rejects(probe.handle({op:'swap',expected:pointer,value}),/unexpected-swap/);
  assert.deepEqual(await probe.handle({op:'pointer'}),value);
 }finally{await probe.cleanup();await rm(dir,{recursive:true,force:true});}
 assert.equal(stats.removed,3);
 assert.deepEqual([...data.keys()],['unrelated']);
});

test('E34 conditional JSON serialization preserves strings and refuses absent or ambiguous preconditions',async()=>{
 const {writeConditional}=await import('./e34-conditional.mjs');
 let calls=0;
 const store={async set(key,body,options){
  calls++;assert.equal(JSON.parse(body),'abc');assert.deepEqual(options,{onlyIfNew:true});
  return {};
 }};
 for(const condition of [{},{onlyIfNew:false},{onlyIfMatch:''},{onlyIfMatch:'v1',onlyIfNew:true}]){
  await assert.rejects(writeConditional(store,'k','abc',condition),/precondition/);
 }
 assert.equal(calls,0);
 await assert.rejects(writeConditional(store,'k','abc',{onlyIfNew:true}),/uncertain/);
});
