import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { approvedArtwork,sufficientPartnerContent } from '../shared/event-details/city-partner-content.js';
import { extractPartnerContent,planPartnerContent,partnerPreviewSeed } from '../scripts/prepare-city-partner-content.mjs';
import { renderCityDetail } from '../scripts/build-city-catalog-preview.mjs';
import { buildCityDetailRecords } from '../shared/event-details/city-detail-publication.js';
import { validateCatalogApprovals,catalogCurrent,renderCatalogRecord } from '../shared/event-details/catalog-publication.js';
const now=new Date('2026-12-15T12:00:00Z'),stamp=now.toISOString(),providers=['smsticket','colosseumticket','ticketmaster'];
const text='Večer nabídne živou hudbu a pestrý program. Návštěvníci uslyší známé skladby v podání hudebního souboru, který představí také další část svého repertoáru v samostatném koncertním vystoupení.';
const policy={version:1,productionEnabled:false,ownerConfirmed:true,confirmedAt:stamp,providers:Object.fromEntries(providers.map(p=>[p,{descriptions:true,artwork:true}]))};
const shell='<!doctype html><html lang="cs"><head><!--AJSEE_EVENT_HEAD--></head><body><!--AJSEE_EVENT_BODY--></body></html>';
const item={id:'colosseumticket-test-content',provider:'colosseumticket',city:'bratislava',country:'SK',actualCity:'Bratislava',venue:'Sál',title:'Koncert test',category:'concert',date:'2027-01-10',time:'19:00',startDate:'2027-01-10T19:00:00+01:00',observedAt:stamp,tickets:'https://colosseumticket.sk/event?a_box=test',price:null};
const city={slug:'bratislava',sources:Object.fromEntries(providers.map(p=>[p,stamp])),items:[item]};
const row={id:item.id,partner:item.provider,description:{sk:text},image:'https://www.datocms-assets.com/123/photo.jpg'};
const feeds={smsticket:{events:[]},colosseumticket:{events:[row]},ticketmaster:{events:[]}};
test('only known provider artwork hosts and safe HTTPS paths are accepted',()=>{
  assert.equal(approvedArtwork('colosseumticket',row.image),row.image);
  assert.equal(approvedArtwork('smsticket','https://www.smsticket.cz/cdn/events/a.jpg'),'https://www.smsticket.cz/cdn/events/a.jpg');
  assert.equal(approvedArtwork('ticketmaster','https://s1.ticketm.net/a.jpg'),'https://s1.ticketm.net/a.jpg');
  for(const u of ['https://www.datocms-assets.com.evil.test/a.jpg','http://www.datocms-assets.com/a.jpg','https://a@www.datocms-assets.com/a.jpg','https://www.datocms-assets.com:444/a.jpg'])assert.equal(approvedArtwork('colosseumticket',u),null);
});
test('source text is extracted as inert text, original language preserved and unknown TM language not invented',()=>{
  const dom=new JSDOM('');
  try{
    const c=extractPartnerContent({...row,description:{sk:'<p>A &amp; B</p><script>malicious()</script><p>C</p>'}},dom.window.document);
    assert.equal(c.description,'A & B C');assert.equal(c.language,'sk');
    assert.equal(extractPartnerContent({partner:'ticketmaster',description:{cs:text}},dom.window.document).language,'und');
  }finally{dom.window.close();}
});
test('actual partner content produces an isolated eligible approval and matching visible content and schema',()=>{
  const plan=planPartnerContent([city],feeds,policy,now);
  assert.equal(plan.entries.length,1);assert.equal(plan.stats.withArtwork,1);
  const manifest=validateCatalogApprovals({version:2,enabled:true,entries:plan.entries});
  const record=buildCityDetailRecords(manifest,[city],now,{partnerContentById:plan.byId}).records[0];
  assert.ok(catalogCurrent(record,manifest.entries[0],now));
  assert.equal(buildCityDetailRecords(manifest,[city],now).records[0].state,'held');
  const changed=new Map(plan.byId);changed.set(item.id,{partnerContent:{...plan.entries[0].partnerContent,image:null}});
  assert.equal(buildCityDetailRecords(manifest,[city],now,{partnerContentById:changed}).records[0].state,'held');
  const html=renderCatalogRecord(shell,record,manifest.entries[0],now).html;
  const dom=new JSDOM(html);
  try{
    const d=dom.window.document;
    assert.equal(d.querySelector('#partner-description + p + p').textContent,text);
    assert.equal(d.querySelector('#partner-description + p + p').lang,'sk');
    assert.equal(d.querySelector('.detail-image').src,row.image);
    assert.equal(JSON.parse(d.querySelector('script[type="application/ld+json"]').textContent)['@graph'][0].image[0],row.image);
  }finally{dom.window.close();}
  assert.equal(catalogCurrent({...record,event:{...record.event,partnerContent:{...record.event.partnerContent,description:'changed'}}},manifest.entries[0],now),false);
  const preview=new JSDOM(renderCityDetail(shell,item,city,now,plan.byId.get(item.id)));
  try{assert.equal(preview.window.document.querySelector('meta[name=robots]').content,'noindex, nofollow');assert.equal(preview.window.document.querySelector('link[rel=canonical]'),null);}finally{preview.window.close();}
});
test('missing or repetitive descriptions remain visible factual preview candidates, never indexed by the planner',()=>{
  const result=planPartnerContent([city],{...feeds,colosseumticket:{events:[{...row,description:{sk:'Koncert '.repeat(60)},image:'https://evil.test/image.jpg'}]}},policy,now);
  assert.equal(result.entries.length,0);assert.equal(result.stats.held,1);
  assert.equal(result.byId.get(item.id).partnerContent.image,null);
  assert.equal(partnerPreviewSeed(item,result.byId.get(item.id)).image.providerArtwork,undefined);
  assert.equal(sufficientPartnerContent({description:item.title},item.title),false);
  assert.throws(()=>planPartnerContent([city],feeds,{...policy,ownerConfirmed:false},now));
});

import {createEventDetailPage} from '../netlify/functions/event-detail-page.js';
import {translationKey} from '../shared/event-details/city-translation-plan.js';
import translationPolicy from '../content/city-translation-policy.json' with {type:'json'};
import {PREVIEW_STORE} from '../shared/translations/operator-detail-preview.js';
import {newFreeQuotaLedger} from '../shared/translations/free-quota.js';
import {FREE_QUOTA_KEY} from '../shared/translations/free-quota-store.js';
const previewOrigin='https://deploy-preview-377--ajsee-demo.netlify.app';
const previewContext={site:{name:'ajsee-demo'},deploy:{context:'deploy-preview',published:false,id:'abcdefghijkl'}};
function memoryStore(){
 const map=new Map();let seq=0;
 return {map,async getWithMetadata(key){return map.get(key)||null;},async setJSON(key,data,options){const old=map.get(key);if(options.onlyIfNew&&old||options.onlyIfMatch&&old?.etag!==options.onlyIfMatch)return {modified:false};map.set(key,{data,etag:String(++seq)});return {modified:true};}};
}
test('real regular catalogue HTTP route renders native and cached languages, translates only explicit admin demand, preserves production',async()=>{
 const plan=planPartnerContent([city],feeds,policy,now),manifest=validateCatalogApprovals({version:2,enabled:true,entries:plan.entries});
 const snapshot=buildCityDetailRecords(manifest,[city],now,{partnerContentById:plan.byId}),record=snapshot.records[0];
 const langSource=record.event.partnerContent.language;
 const full=record.event.partnerContent.description,source={sourceLanguage:langSource,sourceText:full,partner:{[langSource]:full,cs:'Existující český popis partnera zůstává přesně zachován.'}};
 const map=new Map([[record.id,source]]);
 const cache=memoryStore(),ledger=memoryStore();
 const env={AJSEE_TRANSLATION_ENABLED:'false',AZURE_TENANT_ID:'12345678-1234-1234-1234-123456789abc',AZURE_CLIENT_ID:'23456789-1234-1234-1234-123456789abc',AZURE_SUBSCRIPTION_ID:'34567890-1234-1234-1234-123456789abc',AZURE_CLIENT_SECRET:'synthetic-secret',AZURE_TRANSLATOR_KEY:'synthetic-key-00000000',AZURE_TRANSLATOR_REGION:'northeurope'};
 await ledger.setJSON(FREE_QUOTA_KEY,newFreeQuotaLedger({subscriptionId:env.AZURE_SUBSCRIPTION_ID,initialCharacters:1000,now}),{onlyIfNew:true});
 const key=l=>translationKey(record.event.partner,langSource,full,l,translationPolicy.recipeVersion);
 const existing='The existing English translation is preserved exactly.';
 await cache.setJSON('sample-colosseumticket',{status:'complete',key:key('en'),targetLanguage:'en',description:existing},{onlyIfNew:true});
 let calls=0,admin=false,reads=0;
 const getStoreFn=({name})=>{assert.ok([PREVIEW_STORE,'azure-f0-quota-v1'].includes(name));return name===PREVIEW_STORE?cache:ledger;};
 const h=createEventDetailPage({publication:manifest,policy,now:()=>now,getStoreFn,loadAsset:async name=>name==='catalog.json'?JSON.stringify(snapshot):shell.replace('lang="cs"','lang="'+name.slice(0,2)+'"').replace('<body>','<body><header class="site-header"><div class="header-inner"><nav class="main-nav"></nav></div></header>'),previewOptions:{
  readEnv:n=>env[n],loadFullSources:async()=>{reads++;return map;},getUserFn:async()=>admin?{roles:['admin']}:null,verifyOriginFn:()=>{},fetchImpl:async(url,init)=>{
   const u=new URL(url),id='/subscriptions/'+env.AZURE_SUBSCRIPTION_ID+'/resourceGroups/ajsee-services/providers/Microsoft.CognitiveServices/accounts/ajsee-translator';
   if(u.hostname==='login.microsoftonline.com')return Response.json({token_type:'Bearer',access_token:'synthetic.token.0000000000'});
   if(u.hostname==='management.azure.com')return Response.json(u.pathname.endsWith('/listKeys')?{key1:env.AZURE_TRANSLATOR_KEY}:{id,type:'Microsoft.CognitiveServices/accounts',kind:'TextTranslation',sku:{name:'F0'},location:'northeurope',properties:{provisioningState:'Succeeded'}});
   calls++;assert.equal(u.searchParams.get('from'),langSource);assert.equal(u.searchParams.get('to'),'pl');
   assert.deepEqual(JSON.parse(init.body),[{Text:full}]);
   assert.equal(ledger.map.get(FREE_QUOTA_KEY).data.days[0].characters,1000+full.length);
   return Response.json([{translations:[{to:'pl',text:'Pełny opis wydarzenia w języku polskim.'}]}]);
  }
 }});
 const path=l=>(l==='cs'?'':'/'+l)+'/udalosti/'+record.slug+'/';
 const get=l=>h(new Request(previewOrigin+path(l)),previewContext);
 for(const l of ['cs','en','de','sk','pl','hu']){
  const res=await get(l);assert.equal(res.status,200);assert.equal(res.headers.get('x-robots-tag'),'noindex, nofollow');assert.equal(res.headers.get('content-language'),l);
  const dom=new JSDOM(await res.text());try{const d=dom.window.document;
   assert.equal(d.querySelector('h1').textContent,item.title);assert.equal(d.querySelector('.detail-cta').getAttribute('href'),item.tickets);
   assert.equal(d.querySelector('.desktop-switcher a[data-lang="en"]').getAttribute('href'),path('en'));
   assert.equal(d.querySelector('link[rel=canonical]'),null);
   if(l==='en'){assert.equal(d.querySelector('[data-ate-description-status]').dataset.ateDescriptionStatus,'automatic');assert.equal(d.querySelector('[aria-labelledby="partner-description"] p[lang]').textContent,existing);}
   if(l==='cs')assert.equal(d.querySelector('[aria-labelledby="partner-description"] p[lang]').textContent,source.partner.cs);
   if(l==='sk')assert.equal(d.querySelector('[aria-labelledby="partner-description"] p[lang]').textContent,full);
   if(l==='pl')assert.equal(d.querySelector('[data-ate-demand-key]').dataset.ateDemandKey,key('pl'));
  }finally{dom.window.close();}
 }
 assert.equal(calls,0);
 const post=(l,k)=>h(new Request(previewOrigin+path(l),{method:'POST',headers:{origin:previewOrigin,'x-ajsee-operator-translate':'catalog-missing-locale','x-ajsee-source-key':k}}),previewContext);
 assert.equal((await post('pl',key('pl'))).status,403);admin=true;
 assert.equal((await post('pl','wrong')).status,409);assert.equal(calls,0);
 const first=await post('pl',key('pl'));assert.equal(first.status,200);assert.equal((await first.json()).translationCalls,1);
 const repeat=await post('pl',key('pl'));assert.equal(repeat.status,200);assert.equal((await repeat.json()).translationCalls,0);
 assert.equal(calls,1);
 const warm=await get('pl');assert.match(await warm.text(),/Pełny opis wydarzenia/);assert.equal(calls,1);
 const head=await h(new Request(previewOrigin+path('pl'),{method:'HEAD'}),previewContext);assert.equal(head.body,null);assert.equal(calls,1);
 const before=reads;
 assert.equal((await h(new Request('https://ajsee.cz'+path('de')))).status,404);
 assert.equal((await h(new Request('https://ajsee.cz'+path('cs')))).status,200);
 assert.equal((await h(new Request('https://ajsee.cz'+path('pl'),{method:'POST'}))).status,405);
 assert.equal(reads,before);
});
