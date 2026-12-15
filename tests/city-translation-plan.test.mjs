import test from 'node:test';
import assert from 'node:assert/strict';
import disabledPolicy from '../content/city-translation-policy.json' with {type:'json'};
import { planCityTranslations,translationKey,validateTranslationPolicy,planCityTranslationPilot } from '../shared/event-details/city-translation-plan.js';
import { planPartnerContent } from '../scripts/prepare-city-partner-content.mjs';
import { buildCityDetailRecords } from '../shared/event-details/city-detail-publication.js';
const now=new Date('2026-12-15T12:00:00Z'),stamp=now.toISOString(),providers=['smsticket','colosseumticket','ticketmaster'];
const text='Večer nabídne živou hudbu a pestrý program. Návštěvníci uslyší známé skladby v podání hudebního souboru, který představí také další část svého repertoáru v samostatném koncertním vystoupení.';
const rights={version:1,productionEnabled:false,ownerConfirmed:true,confirmedAt:stamp,providers:Object.fromEntries(providers.map(p=>[p,{descriptions:true,artwork:true}]))};
const deniedProvider={translationsAllowed:false,externalProcessingAllowed:false,rightsRef:null,confirmedAt:null};
const policy={...disabledPolicy,enabled:true,providers:Object.fromEntries(providers.map(p=>[p,{translationsAllowed:true,externalProcessingAllowed:true,rightsRef:'TEST ONLY',confirmedAt:stamp}]))};
function fixture({language='cs',description=text}={}){
  const items=[0,1].map(i=>({id:'smsticket-translation-'+i,provider:'smsticket',city:'praha',country:'CZ',actualCity:'Praha',venue:'Sál',title:'Koncert test '+i,category:'concert',date:'2027-01-1'+i,time:'19:00',startDate:'2027-01-1'+i+'T19:00:00+01:00',observedAt:stamp,tickets:'https://www.smsticket.cz/event?a_box=test',price:null}));
  const city={slug:'praha',sources:Object.fromEntries(providers.map(p=>[p,stamp])),items};
  const feeds={smsticket:{events:items.map(x=>({id:x.id,partner:x.provider,description:language==='und'?description:{[language]:description},image:'https://www.smsticket.cz/cdn/events/a.jpg'}))},colosseumticket:{events:[]},ticketmaster:{events:[]}};
  const material=planPartnerContent([city],feeds,rights,now);
  const manifest={version:2,enabled:true,entries:material.entries};
  const snapshot=buildCityDetailRecords(manifest,[city],now,{partnerContentById:material.byId});
  return {manifest,snapshot};
}
const plan=(input=fixture(),options={})=>planCityTranslations({...input,policy,now,diagnosticAllLocales:true,...options});
test('committed translation policy is disabled; no data or network access required',()=>{
  assert.equal(validateTranslationPolicy(disabledPolicy,now).enabled,false);
  const result=planCityTranslations({policy:disabledPolicy,now});
  assert.equal(result.stats.jobs,0);assert.deepEqual(result.details,[]);
});
test('deduplicates identical descriptions across different occurrences and does not send commercial facts',()=>{
  const result=plan();
  assert.equal(result.stats.current,2);
  assert.equal(result.jobs.length,5);
  assert.equal(result.stats.pending,10);
  assert.equal(result.stats.native,2);
  assert.equal(result.stats.sourceCharacters,text.length*5);
  for(const job of result.jobs){
    assert.deepEqual(Object.keys(job),['key','provider','sourceLanguage','targetLanguage','recipeVersion','sourceText']);
    assert.equal(job.sourceText,text);assert.equal(job.sourceLanguage,'cs');
    assert.equal(result.details[0].locales[job.targetLanguage].key,result.details[1].locales[job.targetLanguage].key);
  }
  assert.notEqual(translationKey('colosseumticket','cs',text,'en','v1'),translationKey('smsticket','cs',text,'en','v1'));
});
test('cached work is reused only for exact source content, provider, target and recipe; dates are not cache keys',()=>{
  const original=plan(),job=original.jobs.find(x=>x.targetLanguage==='en');
  const {sourceText,...metadata}=job;
  const row={...metadata,description:'A live music performance with a varied programme.',engine:'test-engine',translatedAt:stamp};
  const cache={version:1,entries:[row]};
  const reused=plan(fixture(),{cache});
  assert.equal(reused.jobs.length,4);assert.equal(reused.stats.cached,2);
  assert.equal(plan(fixture({description:text+' Přijďte na koncert.'}),{cache}).jobs.length,5);
  assert.equal(plan(fixture(),{cache,policy:{...policy,recipeVersion:'v2'}}).jobs.length,5);
  assert.equal(plan(fixture(),{cache:{version:1,entries:[{...row,description:text}]}}).jobs.length,5);
  assert.throws(()=>plan(fixture(),{cache:{version:1,entries:[{...row,description:'<script>bad</script>'}]}}),/Invalid cached translation/);
  assert.throws(()=>plan(fixture(),{cache:{version:1,entries:[row,row]}}),/Invalid cached translation/);
});
test('missing rights, unknown source language and held occurrences do not enter translation work',()=>{
  const noRights={...policy,providers:{...policy.providers,smsticket:deniedProvider}};
  assert.equal(plan(fixture(),{policy:noRights}).stats.rightsBlocked,2);
  assert.equal(plan(fixture(),{policy:noRights}).jobs.length,0);
  const und=plan(fixture({language:'und'}));
  assert.equal(und.stats.unknownLanguage,2);assert.equal(und.jobs.length,0);
  const input=fixture();input.snapshot.records[0].state='held';input.snapshot.records[0].event=null;
  assert.equal(plan(input).stats.held,1);
  assert.equal(plan(input).details.length,1);
  assert.throws(()=>validateTranslationPolicy({...policy,providers:{...policy.providers,smsticket:{...policy.providers.smsticket,confirmedAt:'2099-01-01'}}},now),/Invalid explicit translation rights/);
});
test('job and character ceilings defer remaining work without creating duplicate jobs',()=>{
  const result=plan(fixture(),{policy:{...policy,maxJobs:2,maxSourceCharacters:500000}});
  assert.equal(result.jobs.length,2);assert.equal(result.stats.pending,4);assert.equal(result.stats.deferred,6);
  assert.equal(plan(fixture(),{policy:{...policy,maxSourceCharacters:text.length-1}}).jobs.length,0);
});


test('pilot limits each authorized seller separately and never fills missing sources or enables the committed policy',()=>{
  const input=fixture();
  const original=JSON.stringify(disabledPolicy);
  const pilot=planCityTranslationPilot({...input,policy:disabledPolicy,now});
  assert.equal(pilot.summary.status,'insufficient-eligible-content');
  assert.equal(pilot.summary.providers.smsticket.descriptions,1);
  assert.equal(pilot.summary.providers.colosseumticket.descriptions,0);
  assert.equal(pilot.summary.providers.ticketmaster.descriptions,0);
  assert.equal(pilot.jobs.length,5);
  assert.equal(pilot.summary.paidRequests,0);
  assert.equal(pilot.summary.publicationChanged,false);
  assert.equal(JSON.stringify(disabledPolicy),original);
  assert.equal(JSON.stringify(pilot.summary).includes(text),false);
  const blocked=planCityTranslationPilot({...input,policy:{...disabledPolicy,providers:{...disabledPolicy.providers,smsticket:deniedProvider}},now});
  assert.equal(blocked.jobs.length,0);
});

test('demand mode is the default: only requested event and locale, shared description deduplication',()=>{
 const input=fixture(),id=input.snapshot.records[0].id,second=input.snapshot.records[1].id;
 assert.equal(planCityTranslations({...input,policy,now}).jobs.length,0);
 const demands=[{id,targetLanguage:'de'},{id,targetLanguage:'de'},{id:second,targetLanguage:'de'},{id:'unknown-event',targetLanguage:'en'}];
 const result=planCityTranslations({...input,policy,now,demands});
 assert.equal(result.jobs.length,1);assert.equal(result.jobs[0].targetLanguage,'de');
 assert.equal(result.details.length,2);
 assert.ok(result.details.every(d=>Object.keys(d.locales).join(',')==='de'));
 assert.throws(()=>planCityTranslations({...input,policy,now,demands:[{id,targetLanguage:'de',sourceText:'forged'}]}),/Invalid translation demand/);
});
test('existing editorial and partner variants outrank automatic work without mutation',()=>{
 const input=fixture(),id=input.snapshot.records[0].id;
 const trusted={editorial:{de:'Redaktioneller Text'},partner:{de:'Partnertext',en:'Partner description'}};
 const original=JSON.stringify(trusted);
 const result=planCityTranslations({...input,policy,now,trustedVariantsById:new Map([[id,trusted]]),demands:['cs','de','en','pl'].map(targetLanguage=>({id,targetLanguage}))});
 assert.equal(result.jobs.length,1);assert.equal(result.jobs[0].targetLanguage,'pl');
 assert.deepEqual(Object.fromEntries(Object.entries(result.details[0].locales).map(([k,v])=>[k,v.status])),{cs:'native',de:'editorial',en:'native',pl:'pending'});
 assert.equal(JSON.stringify(trusted),original);
});
