import test from 'node:test';
import assert from 'node:assert/strict';
import pilot from '../content/event-detail-pilot.json' with { type: 'json' };
import {createHash} from 'node:crypto';
import {writeLegacyHomeSnapshot,writeLegacyFeaturedPage,writeLegacyPilotSnapshot,writeLegacySchedulerClaim,writeLegacySitemapHistory,conditionalWrite} from '../shared/storage/conditional-write-candidate.js';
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

test('pilot snapshot writes only the fixed destination under HOLD',async t=>{
 active(t);
 const m=memory('event-details-v1','current');
 const snapshot={version:1,generatedAt:deploy.publishedAt,events:pilot.events.map(({id,partner})=>({id,partner}))};
 const args={deploy,getStoreFn:m.getStoreFn,data:snapshot,operationId:'pilot-first',create:true};
 assert.equal((await writeLegacyPilotSnapshot(args)).status,'COMMITTED');
 assert.deepEqual(JSON.parse(m.read().data),snapshot);
 assert.equal((await writeLegacyPilotSnapshot({...args,operationId:'pilot-conflict'})).status,'UNKNOWN');
 assert.equal((await conditionalWrite({})).status,'UNKNOWN');
});
test('pilot denies preview and invalid candidates before storage',async t=>{
 active(t);
 const getStoreFn=()=>{throw Error('unexpected store');};
 const snapshot={version:1,generatedAt:deploy.publishedAt,events:pilot.events.map(({id,partner})=>({id,partner}))};
 const args={deploy,getStoreFn,data:snapshot,operationId:'pilot-invalid',create:true};
 assert.equal((await writeLegacyPilotSnapshot({...args,deploy:{...deploy,context:'deploy-preview'}})).status,'UNKNOWN');
 for(const patch of [{version:2},{generatedAt:'invalid'},{events:[]},{events:snapshot.events.map(e=>({...e,partner:'invalid'}))}]){
  await assert.rejects(writeLegacyPilotSnapshot({...args,data:{...snapshot,...patch}}),/Invalid legacy pilot snapshot/);
 }
});

test('homepage snapshot is restricted to fixed destination and rejects invalid recommendations',async t=>{
 active(t);
 const events=Array.from({length:6},(_,i)=>({id:'event-'+i}));
 const data={version:1,generatedAt:deploy.publishedAt,events,recommendedIds:events.map(e=>e.id),sources:{smsticket:{state:'ok'}}};
 const m=memory('home-featured-v1','current');
 const args={deploy,getStoreFn:m.getStoreFn,data,operationId:'home-first',create:true};
 assert.equal((await writeLegacyHomeSnapshot(args)).status,'COMMITTED');
 const forbidden=()=>{throw Error('unexpected store');};
 for(const patch of [{recommendedIds:[]},{recommendedIds:Array(6).fill(events[0].id)},{sources:{smsticket:{state:'error'}}}]){
  await assert.rejects(writeLegacyHomeSnapshot({...args,getStoreFn:forbidden,data:{...data,...patch}}),/Invalid legacy homepage snapshot/);
 }
 assert.equal((await writeLegacyHomeSnapshot({...args,getStoreFn:forbidden,deploy:{...deploy,context:'deploy-preview'}})).status,'UNKNOWN');
});
test('featured page uses derived key and rejects arbitrary keys before storage',async t=>{
 active(t);
 const id='event-1',slug='tip-'+createHash('sha256').update(id).digest('hex').slice(0,20);
 const data={id,slug,featured:true,lastVerifiedAt:deploy.publishedAt,title:'Test event',startDate:'2027-01-01',partner:'smsticket'};
 const m=memory('home-featured-details-v1',slug);
 const args={deploy,getStoreFn:m.getStoreFn,data,operationId:'featured-first',create:true};
 assert.equal((await writeLegacyFeaturedPage(args)).status,'COMMITTED');
 const forbidden=()=>{throw Error('unexpected store');};
 for(const patch of [{slug:'arbitrary'},{featured:false},{partner:'unknown'}]){
  await assert.rejects(writeLegacyFeaturedPage({...args,getStoreFn:forbidden,data:{...data,...patch}}),/Invalid legacy featured page/);
 }
 assert.equal((await writeLegacyFeaturedPage({...args,getStoreFn:forbidden,deploy:{...deploy,context:'deploy-preview'}})).status,'UNKNOWN');
});
