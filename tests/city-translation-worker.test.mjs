import test from 'node:test';
import assert from 'node:assert/strict';
import committedPolicy from '../content/city-translation-policy.json' with {type:'json'};
import { createCityTranslationStore } from '../shared/event-details/city-translation-store.js';
import { runCityTranslationWorker } from '../shared/event-details/city-translation-worker.js';
import { planPartnerContent } from '../scripts/prepare-city-partner-content.mjs';
import { buildCityDetailRecords } from '../shared/event-details/city-detail-publication.js';
const now=new Date('2026-12-15T12:00:00Z'),stamp=now.toISOString(),providers=['smsticket','colosseumticket','ticketmaster'];
const text='Večer nabídne živou hudbu a pestrý program. Návštěvníci uslyší známé skladby v podání hudebního souboru, který představí také další část svého repertoáru v samostatném koncertním vystoupení.';
const translated='An evening of live music with a varied programme performed by the ensemble.';
const policy={...committedPolicy,enabled:true,maxJobs:2,providers:Object.fromEntries(providers.map(p=>[p,{translationsAllowed:true,externalProcessingAllowed:true,rightsRef:'TEST ONLY',confirmedAt:stamp}]))};
function fixture(clock=now){
  const observedAt=clock.toISOString();
  const item={id:'smsticket-worker-1',provider:'smsticket',city:'praha',country:'CZ',actualCity:'Praha',venue:'Sál',title:'Koncert test',category:'concert',date:'2027-01-10',time:'19:00',startDate:'2027-01-10T19:00:00+01:00',observedAt,tickets:'https://www.smsticket.cz/event?a_box=test',price:null};
  const city={slug:'praha',sources:Object.fromEntries(providers.map(p=>[p,observedAt])),items:[item]};
  const rights={version:1,productionEnabled:false,ownerConfirmed:true,confirmedAt:stamp,providers:Object.fromEntries(providers.map(p=>[p,{descriptions:true,artwork:true}]))};
  const material=planPartnerContent([city],{smsticket:{events:[{id:item.id,partner:item.provider,description:{cs:text},image:'https://www.smsticket.cz/cdn/events/a.jpg'}]},colosseumticket:{events:[]},ticketmaster:{events:[]}},rights,clock);
  const manifest={version:2,enabled:true,entries:material.entries};
  return {manifest,snapshot:buildCityDetailRecords(manifest,[city],clock,{partnerContentById:material.byId})};
}
function memory(){
  let row=null,version=0;
  const store={read:async()=>structuredClone(row),compareAndSet:async(previous,data)=>{
    if((previous?.etag??null)!==(row?.etag??null))return false;
    row={etag:String(++version),data:structuredClone(data)};return true;
  }};
  return store;
}
const run=(store,translate,options={})=>runCityTranslationWorker({...fixture(),policy,demands:['en','de','sk','pl','hu'].map(targetLanguage=>({id:'smsticket-worker-1',targetLanguage})),activation:true,context:'production',createStore:()=>store,createTranslator:()=>({engine:'test:one',translate}),clock:()=>now,...options});
test('committed rights recorded for all providers but disabled and preview never open storage or network',async()=>{
  assert.equal(committedPolicy.enabled,false);
  assert.ok(providers.every(p=>committedPolicy.providers[p].translationsAllowed&&committedPolicy.providers[p].externalProcessingAllowed));
  const fail=()=>{throw Error('should not access');};
  for(const options of [{policy:committedPolicy},{context:'deploy-preview'},{activation:false}]){
    const r=await run(null,fail,{createStore:fail,createTranslator:fail,...options});assert.equal(r.status,'disabled');
  }
});
test('Netlify adapter requests strong consistency and uses conditional creation and replacement',async()=>{
  const calls=[];const s=createCityTranslationStore({getStoreFn:options=>{
    assert.equal(options.consistency,'strong');
    return {getWithMetadata:async()=>({data:{version:1},etag:'v1'}),set:async(key,data,condition)=>{const {metadata,...cas}=condition;assert.ok(metadata.ajseeOperationId);calls.push(cas);return {modified:true,etag:'v2'};}};
  }});
  const old=await s.read();await s.compareAndSet(null,{});await s.compareAndSet(old,{});
  assert.deepEqual(calls,[{onlyIfNew:true},{onlyIfMatch:'v1'}]);
});
test('concurrent workers reserve different keys and obey shared daily limits, later invocations reuse cache',async()=>{
  const store=memory(),keys=[];
  const translate=async j=>{keys.push(j.key);return translated+' '+j.targetLanguage;};
  await Promise.all([run(store,translate),run(store,translate)]);
  assert.equal(keys.length,2);assert.equal(new Set(keys).size,2);
  assert.equal((await store.read()).data.entries.length,2);
  assert.equal((await run(store,translate)).completed,0);
  const next=new Date('2026-12-16T12:00:00Z');
  await run(store,translate,{...fixture(next),clock:()=>next});
  assert.equal(keys.length,4);assert.equal(new Set(keys).size,4);
});
test('uncertain translation request consumes reservation and is never automatically repeated, even next day',async()=>{
  const store=memory();let failed;
  const first=await run(store,async j=>{failed=j.key;throw Error('network');});
  assert.equal(first.status,'service-failed');
  assert.equal((await store.read()).data.claims[0].status,'failed');
  const later=new Date('2026-12-16T12:00:00Z');
  await run(store,async j=>{assert.notEqual(j.key,failed);return translated+' '+j.targetLanguage;},{...fixture(later),clock:()=>later});
  assert.equal((await store.read()).data.claims[0].key,failed);
});
test('storage failure blocks translation request; failed settlement preserves reservation and prevents duplicate work',async()=>{
  let calls=0;
  await assert.rejects(run({read:async()=>{throw Error('offline');}},async()=>{calls++;return translated;}),/offline/);
  assert.equal(calls,0);
  const store=memory();let writes=0,key;
  await assert.rejects(run({...store,compareAndSet:async(...a)=>{if(++writes>1)throw Error('offline');return store.compareAndSet(...a);}},async j=>{key=j.key;return translated;}),/offline/);
  assert.equal((await store.read()).data.claims[0].status,'reserved');
  await run(store,async j=>{assert.notEqual(j.key,key);return translated+' '+j.targetLanguage;});
});

test('no explicit demand, unknown ID, native language and protected translations never initialize storage or engine',async()=>{
 const fail=()=>{throw Error('must not initialize');},id='smsticket-worker-1';
 for(const [demands,trustedVariantsById,status] of [
   [[],new Map(),'no-demand'],
   [[{id:'unknown',targetLanguage:'de'}],new Map(),'no-work'],
   [[{id,targetLanguage:'cs'}],new Map(),'no-work'],
   [[{id,targetLanguage:'de'}],new Map([[id,{editorial:{de:'Existing editorial'}}]]),'no-work'],
   [[{id,targetLanguage:'de'}],new Map([[id,{partner:{de:'Existing partner'}}]]),'no-work']
 ]){
   assert.equal((await run(null,fail,{demands,trustedVariantsById,createStore:fail,createTranslator:fail})).status,status);
 }
});
test('worker translates only one requested locale and reuses it on repeat demand',async()=>{
 const store=memory(),calls=[],demands=[{id:'smsticket-worker-1',targetLanguage:'hu'}];
 const translate=async job=>{calls.push(job.targetLanguage);return translated+' Hungarian';};
 await run(store,translate,{demands});await run(store,translate,{demands});
 assert.deepEqual(calls,['hu']);assert.equal((await store.read()).data.entries.length,1);
});

import { createCityF0Service,CITY_TRANSLATION_ENGINE } from '../shared/translations/city-f0-service.js';
import { FREE_QUOTA_KEY,FREE_QUOTA_STORE } from '../shared/translations/free-quota-store.js';
import { newFreeQuotaLedger } from '../shared/translations/free-quota.js';
import { CITY_TRANSLATION_STORE } from '../shared/event-details/city-translation-store.js';
function bridgeFixture(){
 const subscriptionId='12345678-1234-1234-1234-123456789abc';
 const env={AJSEE_TRANSLATION_ENABLED:'true',AZURE_SUBSCRIPTION_ID:subscriptionId,AZURE_TENANT_ID:subscriptionId,AZURE_CLIENT_ID:subscriptionId,AZURE_CLIENT_SECRET:'synthetic-secret',AZURE_TRANSLATOR_KEY:'synthetic-key-00000000',AZURE_TRANSLATOR_REGION:'northeurope'};
 const resource='/subscriptions/'+subscriptionId+'/resourceGroups/ajsee-services/providers/Microsoft.CognitiveServices/accounts/ajsee-translator';
 const maps=new Map(),access=[],network=[];let version=0;
 function map(name){if(!maps.has(name))maps.set(name,new Map());return maps.get(name);}
 map(FREE_QUOTA_STORE).set(FREE_QUOTA_KEY,{etag:'seed',data:newFreeQuotaLedger({subscriptionId,initialCharacters:1049,now})});
 const getStoreFn=({name,consistency})=>{assert.equal(consistency,'strong');access.push(name);const rows=map(name);return {async getWithMetadata(key,opts){const row=structuredClone(rows.get(key)||null);if(row&&opts?.type==='text')row.data=JSON.stringify(row.data);return row;},async set(key,body,options){const old=rows.get(key);if(options.onlyIfNew&&old||options.onlyIfMatch&&old?.etag!==options.onlyIfMatch)return {modified:false};const etag=String(++version);rows.set(key,{etag,data:JSON.parse(body),metadata:options.metadata});return {modified:true,etag};},async setJSON(key,data,options){const old=rows.get(key);if(options.onlyIfNew&&old||options.onlyIfMatch&&old?.etag!==options.onlyIfMatch)return {modified:false};rows.set(key,{etag:String(++version),data:structuredClone(data)});return {modified:true};}};};
 const service=createCityF0Service({clock:()=>now,readEnv:name=>{access.push(name);return env[name];},getStoreFn,fetchImpl:async(url,init)=>{
  const u=new URL(url);network.push(u.hostname);
  if(u.hostname==='login.microsoftonline.com')return Response.json({token_type:'Bearer',access_token:'synthetic.token.0000000000'});
  if(u.hostname==='management.azure.com')return Response.json(u.pathname.endsWith('/listKeys')?{key1:env.AZURE_TRANSLATOR_KEY}:{id:resource,type:'Microsoft.CognitiveServices/accounts',kind:'TextTranslation',sku:{name:'F0'},location:'northeurope',properties:{provisioningState:'Succeeded'}});
  assert.equal(u.hostname,'api.cognitive.microsofttranslator.com');
  assert.equal(map(FREE_QUOTA_STORE).get(FREE_QUOTA_KEY).data.days[0].characters,1049+text.length);
  assert.deepEqual(JSON.parse(init.body),[{Text:text}]);return Response.json([{translations:[{to:'en',text:translated}]}]);
 }});
 const args={...fixture(),policy,context:'production',published:true,id:'smsticket-worker-1',targetLanguage:'en'};
 return {service,args,env,access,network,map};
}
test('F0 bridge is dormant on preview, unpublished or disabled configuration',async()=>{
 const x=bridgeFixture(),demands=[{id:x.args.id,targetLanguage:'en'}];
 for(const overrides of [{context:'deploy-preview'},{published:false},{policy:committedPolicy}]){
  assert.equal((await x.service.translateRequested({...x.args,...overrides,demands})).status,'disabled');
 }
 assert.deepEqual(x.access,[]);
 x.env.AJSEE_TRANSLATION_ENABLED='false';
 assert.equal((await x.service.translateRequested({...x.args,demands})).status,'disabled');
 assert.deepEqual(x.network,[]);assert.deepEqual(x.access,['AJSEE_TRANSLATION_ENABLED']);
});
test('F0 bridge preserves editorial and native verbatim without cache, credentials or translator',async()=>{
 const x=bridgeFixture();
 assert.deepEqual(await x.service.resolveRequested({...x.args,targetLanguage:'cs'}),{status:'native',description:text});
 assert.deepEqual(await x.service.resolveRequested({...x.args,trustedVariantsById:new Map([[x.args.id,{editorial:{en:'  Original editorial  '}}]])}),{status:'editorial',description:'  Original editorial  '});
 assert.deepEqual(x.access,[]);assert.deepEqual(x.network,[]);
});
test('F0 bridge reserves before transport, persists exact translation, and warm read/repeat spend no Azure requests',async()=>{
 const x=bridgeFixture(),demands=[{id:x.args.id,targetLanguage:'en'}];
 assert.equal(await x.service.resolveRequested(x.args),null);assert.deepEqual(x.network,[]);
 assert.equal((await x.service.translateRequested({...x.args,demands})).completed,1);
 assert.equal(x.network.length,5);
 assert.equal(x.map(CITY_TRANSLATION_STORE).get('state').data.engine,CITY_TRANSLATION_ENGINE);
 x.access.length=0;
 assert.deepEqual(await x.service.resolveRequested(x.args),{status:'cached',description:translated});
 assert.equal((await x.service.translateRequested({...x.args,demands})).completed,0);
 assert.equal(x.network.length,5);assert.ok(x.access.every(n=>n==='AJSEE_TRANSLATION_ENABLED'||n===CITY_TRANSLATION_STORE));
 assert.equal(x.map(FREE_QUOTA_STORE).get(FREE_QUOTA_KEY).data.days[0].characters,1049+text.length);
});
test('F0 bridge blocks translation without existing shared quota and ignores automatic cache after rights revocation',async()=>{
 const x=bridgeFixture(),demands=[{id:x.args.id,targetLanguage:'en'}];
 x.map(FREE_QUOTA_STORE).delete(FREE_QUOTA_KEY);
 assert.equal((await x.service.translateRequested({...x.args,demands})).status,'service-failed');
 assert.equal(x.network.length,4);assert.ok(!x.network.includes('api.cognitive.microsofttranslator.com'));
 assert.equal(await x.service.resolveRequested(x.args),null);
 const y=bridgeFixture();await y.service.translateRequested({...y.args,demands});
 const denied={...policy,providers:{...policy.providers,smsticket:{translationsAllowed:false,externalProcessingAllowed:false,rightsRef:null,confirmedAt:null}}};
 assert.equal(await y.service.resolveRequested({...y.args,policy:denied}),null);
 assert.equal(y.network.length,5);
});

test('full-source worker uses complete fingerprint, preserves native variants, and never falls back to excerpt if full source is missing',async()=>{
 const id='smsticket-worker-1',sourceText=(text+' ').repeat(20).trim()+' KONEC',output=(translated+' ').repeat(60).trim()+' END';
 const fullSourcesById=new Map([[id,{sourceLanguage:'cs',sourceText,partner:{cs:sourceText,sk:'Existing native Slovak text'}}]]);
 const store=memory(),calls=[],demands=[{id,targetLanguage:'en'}];
 const translate=async j=>{calls.push(j.sourceText);return output;};
 assert.equal((await run(store,translate,{demands,fullSourcesById:new Map()})).status,'no-work');
 assert.equal((await run(store,translate,{demands:[{id,targetLanguage:'sk'}],fullSourcesById})).status,'no-work');
 assert.equal((await run(store,translate,{demands,fullSourcesById})).completed,1);
 assert.equal((await run(store,translate,{demands,fullSourcesById})).completed,0);
 assert.deepEqual(calls,[sourceText]);
 assert.equal((await store.read()).data.entries[0].description,output);
 assert.equal((await store.read()).data.characters,sourceText.length);
 const changed=sourceText+' revised';
 assert.equal((await run(store,translate,{demands,fullSourcesById:new Map([[id,{sourceLanguage:'cs',sourceText:changed,partner:{cs:changed}}]])})).completed,1);
 assert.deepEqual(calls,[sourceText,changed]);
});

 test('protected cache adapter stops uncertain reservations before translation and recovers committed reservations',async()=>{
 for(const scenario of ['normal','lost','missing','conflict','offline','settle-offline']){
  let row=null,writes=0,translations=0;
  const adapter=createCityTranslationStore({getStoreFn:()=>({async getWithMetadata(_key,opts){return row?{...row,data:opts.type==='text'?row.data:JSON.parse(row.data)}:null;},async set(_key,body,opts){writes++;if(scenario==='conflict')return {modified:false};if(scenario==='offline'||(scenario==='settle-offline'&&writes===2))throw Error('offline');row={data:body,metadata:opts.metadata,etag:String(writes)};return scenario==='lost'?{modified:false}:scenario==='missing'?{modified:true,etag:''}:{modified:true,etag:row.etag};}})});
  const execute=()=>run(adapter,async()=>{translations++;return translated;},{demands:[{id:'smsticket-worker-1',targetLanguage:'en'}]});
  if(['conflict','offline','settle-offline'].includes(scenario))await assert.rejects(execute(),/Uncertain translation storage write/);else {assert.equal((await execute()).completed,1);assert.equal((await execute()).completed,0);}
  assert.equal(translations,['conflict','offline'].includes(scenario)?0:1,scenario);
  assert.equal(writes,['conflict','offline'].includes(scenario)?1:2,scenario);
  if(scenario==='settle-offline'){assert.equal((await adapter.read()).data.claims[0].status,'reserved');assert.equal((await execute()).completed,0);assert.equal(translations,1);}
 }
});

test('worker refuses changed claim owner before transport',async()=>{
 const store=memory();let calls=0;
 const adapter={...store,compareAndSet:async(p,n)=>store.compareAndSet(p,{...n,claims:n.claims.map(c=>({...c,operationId:'11111111-1111-4111-8111-111111111111'}))})};
 await assert.rejects(run(adapter,async()=>{calls++;return translated;}),/ownership changed/);
 assert.equal(calls,0);
});
test('worker refuses settlement after claim ownership changes',async()=>{
 const store=memory();
 await assert.rejects(run(store,async()=>{
  const p=await store.read();
  await store.compareAndSet(p,{...p.data,claims:p.data.claims.map(c=>({...c,operationId:'11111111-1111-4111-8111-111111111111'}))});
  return translated;
 }),/Missing translation reservation/);
 assert.equal((await store.read()).data.entries.length,0);
});
test('legacy claim remains blocked without automatic replay',async()=>{
 const store=memory(),demands=[{id:'smsticket-worker-1',targetLanguage:'en'}];
 await run(store,async()=>{throw Error('offline')},{demands});
 const p=await store.read();
 await store.compareAndSet(p,{...p.data,claims:p.data.claims.map(({operationId,...c})=>c)});
 assert.equal((await run(store,async()=>assert.fail('transport'),{demands})).completed,0);
});

test('HOLD prevents enabled production worker from opening storage or translator',async(t)=>{
 const previous=process.env.AJSEE_PROTECTED_WRITE_MODE;
 t.after(()=>{if(previous===undefined)delete process.env.AJSEE_PROTECTED_WRITE_MODE;else process.env.AJSEE_PROTECTED_WRITE_MODE=previous;});
 process.env.AJSEE_PROTECTED_WRITE_MODE='hold';
 let calls=0;
 const fail=()=>{calls++;throw Error('unexpected access');};
 assert.equal((await run(null,fail,{createStore:fail,createTranslator:fail})).status,'disabled');
 assert.equal(calls,0);
});

test('HOLD after worker reservation preserves claim and prevents same key replay',async(t)=>{
 const previous=process.env.AJSEE_PROTECTED_WRITE_MODE;
 t.after(()=>{if(previous===undefined)delete process.env.AJSEE_PROTECTED_WRITE_MODE;else process.env.AJSEE_PROTECTED_WRITE_MODE=previous;});
 process.env.AJSEE_PROTECTED_WRITE_MODE='active';
 const store=memory();let calls=0;
 const wrapped={...store,compareAndSet:async(...args)=>{const result=await store.compareAndSet(...args);if(result)process.env.AJSEE_PROTECTED_WRITE_MODE='hold';return result;}};
 const demands=[{id:'smsticket-worker-1',targetLanguage:'en'}];
 const result=await run(wrapped,async()=>{calls++;return translated;},{demands});
 assert.equal(result.status,'held');assert.equal(calls,0);
 const before=await store.read();assert.equal(before.data.claims.length,1);assert.equal(before.data.claims[0].status,'reserved');assert.equal(before.data.entries.length,0);
 process.env.AJSEE_PROTECTED_WRITE_MODE='active';
 await run(store,async()=>{calls++;return translated;},{demands});
 assert.equal(calls,0);assert.deepEqual(await store.read(),before);
});
