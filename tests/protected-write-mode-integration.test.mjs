import test from 'node:test';
import assert from 'node:assert/strict';
import {createIndexNow} from '../netlify/functions/indexnow-sync.js';
import {createDailyScheduler} from '../netlify/functions/daily-production-refresh.js';
import {createHistoryRecorder} from '../netlify/functions/register-sitemap-history.js';
import {createHomeFeaturedRefresh} from '../netlify/functions/home-featured-refresh.js';
import {createEventDetailRefresh} from '../netlify/functions/event-detail-refresh.js';
import {recoverIndexNow} from '../shared/indexnow-recovery.js';
import {recoverModeration} from '../shared/moderation-recovery.js';
import {recoverTranslation} from '../shared/translations/translation-recovery.js';
import {protectedWriteMode} from '../shared/storage/protected-write-mode.js';
import {conditionalWrite} from '../shared/storage/conditional-write-candidate.js';

test('combined hold admission prevents storage, provider, manifest and authorization calls',async(t)=>{
 const previous=process.env.AJSEE_PROTECTED_WRITE_MODE;
 t.after(()=>{if(previous===undefined)delete process.env.AJSEE_PROTECTED_WRITE_MODE;else process.env.AJSEE_PROTECTED_WRITE_MODE=previous;});
 let calls=0;
 const forbidden=()=>{calls++;throw Error('unexpected side effect');};
 const store=new Proxy({}, {get:forbidden});
 const deploy={context:'production',published:true,id:'a'.repeat(24),state:'ready',publishedAt:'2026-12-23T00:00:00Z'};
 const context={deploy};
 const log={info(){},error(){},warn(){}};
 for(const mode of ['hold','ACTIVE','invalid']){
  process.env.AJSEE_PROTECTED_WRITE_MODE=mode;
  assert.equal(protectedWriteMode(),'hold');
  assert.equal((await createIndexNow({getStoreFn:forbidden,loadManifest:forbidden,fetchFn:forbidden,log})(null,context)).status,'skipped-hold');
  await createDailyScheduler({getStoreFn:forbidden,fetchFn:forbidden,enabled:forbidden,getHook:forbidden,readPublication:forbidden,log})(null,context);
  assert.equal((await createHistoryRecorder({getStoreFn:forbidden,loadManifest:forbidden,log})(context)).status,'skipped-hold');
  await createHomeFeaturedRefresh({getStoreFn:forbidden,collectSources:forbidden,now:forbidden})(null,context);
  await createEventDetailRefresh({getStoreFn:forbidden,collect:forbidden,now:forbidden})(null,context);
  const authorization={fixture:true},verifyAuthorization=forbidden;
  assert.equal((await recoverIndexNow({store,authorization,verifyAuthorization,expectedEtag:'fixture'})).status,'blocked');
  assert.equal((await recoverModeration({store,authorization,verifyAuthorization})).status,'blocked');
  assert.equal((await recoverTranslation({workerStore:store,quotaStore:store,authorization,verifyAuthorization})).status,'blocked');
  assert.equal((await conditionalWrite({store,key:'fixture',data:{},operationId:'fixture',create:true})).status,'UNKNOWN');
  assert.equal(calls,0);
 }
});

test('missing setting keeps live features running; only an explicit value pauses them',async t=>{
 for(const env of [{},{AJSEE_PROTECTED_WRITE_MODE:undefined},{AJSEE_PROTECTED_WRITE_MODE:''},{AJSEE_PROTECTED_WRITE_MODE:'active'}])assert.equal(protectedWriteMode(env),'active');
 for(const mode of ['hold','HOLD','ACTIVE','true','invalid',' '])assert.equal(protectedWriteMode({AJSEE_PROTECTED_WRITE_MODE:mode}),'hold');
 const keys=['AJSEE_PROTECTED_WRITE_MODE','AJSEE_LEGACY_CATALOG_MODE'],old=keys.map(k=>process.env[k]);
 t.after(()=>keys.forEach((k,i)=>old[i]===undefined?delete process.env[k]:process.env[k]=old[i]));
 for(const key of keys)delete process.env[key];
 const deploy={context:'production',published:true,id:'a'.repeat(24),state:'ready',publishedAt:'2026-12-23T00:00:00Z'};
 const log={info(){},error(){},warn(){}};
 const reached=()=>{throw Error('reached work');};
 await assert.rejects(createDailyScheduler({enabled:()=>true,getHook:()=>'https://api.netlify.com/build_hooks/'+'a'.repeat(24),readPublication:reached,log})(null,{deploy}),/could not verify current production/);
 await assert.rejects(createHistoryRecorder({loadManifest:reached,log})({deploy}),/reached work/);
 await assert.rejects(createHomeFeaturedRefresh({collectSources:reached})(null,{deploy}),/reached work/);
 await assert.rejects(createEventDetailRefresh({getStoreFn:reached})(null,{deploy}),/reached work/);
 assert.equal((await createIndexNow({loadManifest:reached,log})(null,{deploy})).status,'error');
 const store={set:async()=>({modified:true,etag:'fixture'})};
 assert.equal((await conditionalWrite({store,key:'fixture',data:{},operationId:'fixture',create:true})).status,'COMMITTED');
});
