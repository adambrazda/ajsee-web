import test from 'node:test';
import assert from 'node:assert/strict';
import committedPolicy from '../content/city-translation-policy.json' with {type:'json'};
import { createOpenAITranslator } from '../shared/event-details/city-translation-openai.js';
import { createCityTranslationStore } from '../shared/event-details/city-translation-store.js';
import { runCityTranslationWorker } from '../shared/event-details/city-translation-worker.js';
import { translationKey } from '../shared/event-details/city-translation-plan.js';
import { planPartnerContent } from '../scripts/prepare-city-partner-content.mjs';
import { buildCityDetailRecords } from '../shared/event-details/city-detail-publication.js';
const now=new Date('2026-12-15T12:00:00Z'),stamp=now.toISOString(),providers=['smsticket','colosseumticket','ticketmaster'];
const text='Večer nabídne živou hudbu a pestrý program. Návštěvníci uslyší známé skladby v podání hudebního souboru, který představí také další část svého repertoáru v samostatném koncertním vystoupení.';
const translated='An evening of live music with a varied programme performed by the ensemble.';
const policy={...committedPolicy,enabled:true,maxJobs:2,providers:Object.fromEntries(providers.map(p=>[p,{translationsAllowed:true,externalProcessingAllowed:true,rightsRef:'TEST ONLY',confirmedAt:stamp}]))};
const job={provider:'smsticket',sourceLanguage:'cs',targetLanguage:'en',recipeVersion:'v1',sourceText:text,key:translationKey('smsticket','cs',text,'en','v1')};
const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
const output=(description=translated,language='en')=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({description,language})}]}]});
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
const run=(store,translate,options={})=>runCityTranslationWorker({...fixture(),policy,activation:true,context:'production',createStore:()=>store,createTranslator:()=>({engine:'test:one',translate}),clock:()=>now,...options});
test('committed rights recorded for all providers but disabled and preview never open storage or network',async()=>{
  assert.equal(committedPolicy.enabled,false);
  assert.ok(providers.every(p=>committedPolicy.providers[p].translationsAllowed&&committedPolicy.providers[p].externalProcessingAllowed));
  const fail=()=>{throw Error('should not access');};
  for(const options of [{policy:committedPolicy},{context:'deploy-preview'},{activation:false}]){
    const r=await run(null,fail,{createStore:fail,createTranslator:fail,...options});assert.equal(r.status,'disabled');
  }
});
test('OpenAI adapter uses fixed destination, strict response and stateless bounded request, sends only description and locales',async()=>{
  let calls=0;
  const translator=createOpenAITranslator({apiKey:'test-secret',model:'test-model',fetchFn:async(url,init)=>{
    calls++;assert.equal(url,'https://api.openai.com/v1/responses');assert.equal(init.redirect,'error');assert.equal(init.headers.Authorization,'Bearer test-secret');
    const b=JSON.parse(init.body);assert.equal(b.store,false);assert.equal(b.max_output_tokens,2048);assert.equal(b.text.format.strict,true);
    assert.deepEqual(JSON.parse(b.input),{sourceLanguage:'cs',targetLanguage:'en',description:text});
    return reply(output());
  }});
  assert.equal(await translator.translate(job),translated);assert.equal(calls,1);
});
test('adapter rejects wrong language, refusal, unchanged or unsafe output, rate limit and stalled transport without retry',async()=>{
  for(const response of [()=>reply(output(translated,'de')),()=>reply(output(text)),()=>reply(output('<b>bad</b>')),()=>reply({status:'incomplete',output:[]}),()=>reply({status:'completed',output:[{type:'message',content:[{type:'refusal'}]}]}),()=>reply({},429),()=>new Promise(()=>{})]){
    let calls=0;const t=createOpenAITranslator({apiKey:'test',model:'test',timeoutMs:20,fetchFn:()=>{calls++;return response();}});
    await assert.rejects(t.translate(job),/failed or uncertain/);assert.equal(calls,1);
  }
});
test('Netlify adapter requests strong consistency and uses conditional creation and replacement',async()=>{
  const calls=[];const s=createCityTranslationStore({getStoreFn:options=>{
    assert.equal(options.consistency,'strong');
    return {getWithMetadata:async()=>({data:{version:1},etag:'v1'}),setJSON:async(key,data,condition)=>{calls.push(condition);return {modified:true};}};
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
test('uncertain paid request consumes reservation and is never automatically repeated, even next day',async()=>{
  const store=memory();let failed;
  const first=await run(store,async j=>{failed=j.key;throw Error('network');});
  assert.equal(first.status,'service-failed');
  assert.equal((await store.read()).data.claims[0].status,'failed');
  const later=new Date('2026-12-16T12:00:00Z');
  await run(store,async j=>{assert.notEqual(j.key,failed);return translated+' '+j.targetLanguage;},{...fixture(later),clock:()=>later});
  assert.equal((await store.read()).data.claims[0].key,failed);
});
test('storage failure blocks external request; failed settlement preserves reservation and prevents duplicate charge',async()=>{
  let calls=0;
  await assert.rejects(run({read:async()=>{throw Error('offline');}},async()=>{calls++;return translated;}),/offline/);
  assert.equal(calls,0);
  const store=memory();let writes=0,key;
  await assert.rejects(run({...store,compareAndSet:async(...a)=>{if(++writes>1)throw Error('offline');return store.compareAndSet(...a);}},async j=>{key=j.key;return translated;}),/offline/);
  assert.equal((await store.read()).data.claims[0].status,'reserved');
  await run(store,async j=>{assert.notEqual(j.key,key);return translated+' '+j.targetLanguage;});
});
