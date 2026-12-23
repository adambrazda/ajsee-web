import test from 'node:test';
import assert from 'node:assert/strict';
import {writeLegacySchedulerClaim,writeLegacySitemapHistory,conditionalWrite} from '../shared/storage/conditional-write-candidate.js';
const deploy={context:'production',published:true,state:'ready',id:'a'.repeat(24),publishedAt:'2026-12-23T04:00:00Z'};
const data={slot:Date.parse('2026-12-23T03:37:00Z'),runId:'a'.repeat(32),claimedAt:'2026-12-23T03:38:00Z'};
function memory(name,key){
 let entry=null,n=0;
 return {getStoreFn(options){
  assert.deepEqual(options,{name,consistency:'strong'});
  return {async set(k,body,opts){
   assert.equal(k,key);
   if(entry?opts.onlyIfMatch!==entry.etag:opts.onlyIfNew!==true)return {modified:false};
   entry={data:body,metadata:opts.metadata,etag:String(++n)};
   return {modified:true,etag:entry.etag};
  },async getWithMetadata(k){assert.equal(k,key);return entry;}};
 },read:()=>entry};
}
function active(t){
 const old=process.env.AJSEE_LEGACY_CATALOG_MODE;
 const protectedOld=process.env.AJSEE_PROTECTED_WRITE_MODE;
 process.env.AJSEE_LEGACY_CATALOG_MODE='active';
 process.env.AJSEE_PROTECTED_WRITE_MODE='hold';
 t.after(()=>{if(old===undefined)delete process.env.AJSEE_LEGACY_CATALOG_MODE;else process.env.AJSEE_LEGACY_CATALOG_MODE=old;
 if(protectedOld===undefined)delete process.env.AJSEE_PROTECTED_WRITE_MODE;else process.env.AJSEE_PROTECTED_WRITE_MODE=protectedOld;});
}
test('scheduler claim uses fixed destination while protected writes remain held',async t=>{
 active(t);
 const m=memory('daily-production-refresh-v1','latest');
 assert.equal((await writeLegacySchedulerClaim({deploy,getStoreFn:m.getStoreFn,data,create:true})).status,'COMMITTED');
 assert.deepEqual(JSON.parse(m.read().data),data);
 assert.equal((await conditionalWrite({})).status,'UNKNOWN');
});
test('invalid scheduler slot or ETag fails before opening store',async t=>{
 active(t);
 const getStoreFn=()=>{throw Error('unexpected store');};
 await assert.rejects(writeLegacySchedulerClaim({deploy,getStoreFn,data:{...data,slot:data.slot+1},create:true}),/Invalid legacy scheduler claim/);
 await assert.rejects(writeLegacySchedulerClaim({deploy,getStoreFn,data,previousEtag:' '}),/Invalid legacy scheduler claim/);
});
test('two consecutive history publications preserve unchanged dates',async t=>{
 active(t);
 const m=memory('sitemap-history-v1','published');
 const pages={'https://ajsee.cz/':{hash:'a'.repeat(64),date:'2026-12-22'}};
 const manifest={version:2,deployId:deploy.id,observedAt:'2026-12-23T03:50:00Z',pages};
 assert.equal((await writeLegacySitemapHistory({deploy,getStoreFn:m.getStoreFn,manifest,previous:null,operationId:'first',create:true})).status,'COMMITTED');
 const previous=JSON.parse(m.read().data);
 const nextDeploy={...deploy,id:'b'.repeat(24),publishedAt:'2026-12-24T04:00:00Z'};
 const nextManifest={...manifest,deployId:nextDeploy.id,observedAt:'2026-12-24T03:50:00Z'};
 assert.equal((await writeLegacySitemapHistory({deploy:nextDeploy,getStoreFn:m.getStoreFn,manifest:nextManifest,previous,operationId:'second',previousEtag:m.read().etag})).status,'COMMITTED');
 assert.equal(JSON.parse(m.read().data).pages['https://ajsee.cz/'].date,'2026-12-22');
});
