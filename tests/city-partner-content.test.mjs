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
 return {map,async getWithMetadata(key,opts={}){const row=map.get(key);return row?{...row,data:opts.type==='text'?JSON.stringify(row.data):row.data}:null;},async set(key,body,options){return this.setJSON(key,JSON.parse(body),options);},async setJSON(key,data,options){const old=map.get(key);if(options.onlyIfNew&&old||options.onlyIfMatch&&old?.etag!==options.onlyIfMatch)return {modified:false};map.set(key,{data,metadata:options.metadata,etag:String(++seq)});return {modified:true,etag:String(seq)};}};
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


import {catalogPreviewSample} from '../shared/translations/catalog-translation-preview.js';
import {normalizeProviderDescriptions} from '../scripts/normalize-translation-sources.mjs';
import {createFullSourceBundle,readFullSourceBundle,approvedContentFingerprint} from '../shared/translations/full-source-bundle.js';
const tmEnglish='Enjoy the unforgettable evening with your friends and family. The performance will feature music from their favourite composers throughout this concert. Tickets are available. The audience will enjoy this experience with their friends.';
const tmSlovak='Príďte na jedinečný hudobný večer, počas ktorého sa môžete tešiť na najznámejšie skladby. Návštevníci zažijete predstavenie, ktoré prinesie zážitok.';
function tmFixture(raw,locale='en',fields){
 const id='ticketmaster-test-content';
 const tmItem={...item,id,provider:'ticketmaster',city:'praha',country:'CZ',actualCity:'Praha',tickets:'/.netlify/functions/tmOutbound?to=https%3A%2F%2Fwww.ticketmaster.cz%2Fevent&eid='+id};
 const tmCity={...city,slug:'praha',items:[tmItem]};
 const tmRow={id,partner:'ticketmaster',description:{cs:raw},catalogSourceLanguage:locale,descriptionSourceLanguage:locale,descriptionSourceKey:'cs',image:'https://s1.ticketm.net/a.jpg',...(fields?{catalogTranslationFields:fields}:{})};
 const material=planPartnerContent([tmCity],{smsticket:{events:[]},colosseumticket:{events:[]},ticketmaster:{events:[tmRow]}},policy,now);
 const manifest=validateCatalogApprovals({version:2,enabled:true,entries:material.entries});
 const snapshot=buildCityDetailRecords(manifest,[tmCity],now,{partnerContentById:material.byId});
 const record=snapshot.records[0],approval=manifest.entries[0];
 assert.ok(record&&approval);
 const dom=new JSDOM('');
 let normalized;
 try{normalized=normalizeProviderDescriptions(tmRow,dom.window.document);}finally{dom.window.close();}
 const sources=new Map([[id,{...normalized,provider:'ticketmaster',approvedContentHash:approvedContentFingerprint(approval.partnerContent)}]]);
 const bundle=createFullSourceBundle({manifest,snapshot,deployId:previewContext.deploy.id,now,sources});
 const map=readFullSourceBundle({bundle,manifest,snapshot,deployId:previewContext.deploy.id,now});
 return {record,approval,manifest,snapshot,map,tmItem};
}
test('real Ticketmaster catalogue route: declared English source can translate on click, mixed and unknown are blocked before cache or Azure',async()=>{
 const env={AJSEE_TRANSLATION_ENABLED:'false',AZURE_TENANT_ID:'12345678-1234-1234-1234-123456789abc',AZURE_CLIENT_ID:'23456789-1234-1234-1234-123456789abc',AZURE_SUBSCRIPTION_ID:'34567890-1234-1234-1234-123456789abc',AZURE_CLIENT_SECRET:'synthetic-secret',AZURE_TRANSLATOR_KEY:'synthetic-key-00000000',AZURE_TRANSLATOR_REGION:'northeurope'};
 for(const [raw,locale,eligible] of [[tmEnglish,'en',true],[tmEnglish+' — '+tmSlovak,'en',false],[tmEnglish,'tm',false],[tmEnglish,'cs',false]]){
  const {record,approval,manifest,snapshot,map,tmItem}=tmFixture(raw,locale);
  const cache=memoryStore(),ledger=memoryStore();
  await ledger.setJSON(FREE_QUOTA_KEY,newFreeQuotaLedger({subscriptionId:env.AZURE_SUBSCRIPTION_ID,initialCharacters:1000,now}),{onlyIfNew:true});
  let calls=0,opens=0,admin=false;
  const h=createEventDetailPage({publication:manifest,policy,now:()=>now,getStoreFn:({name})=>{opens++;assert.ok([PREVIEW_STORE,'azure-f0-quota-v1'].includes(name));return name===PREVIEW_STORE?cache:ledger;},loadAsset:async name=>name==='catalog.json'?JSON.stringify(snapshot):shell.replace('lang="cs"','lang="'+name.slice(0,2)+'"').replace('<body>','<body><header class="site-header"><div class="header-inner"><nav class="main-nav"></nav></div></header>'),previewOptions:{
   readEnv:n=>env[n],loadFullSources:async()=>map,getUserFn:async()=>admin?{roles:['admin']}:null,verifyOriginFn:()=>{},fetchImpl:async(url,init)=>{
    const u=new URL(url),id='/subscriptions/'+env.AZURE_SUBSCRIPTION_ID+'/resourceGroups/ajsee-services/providers/Microsoft.CognitiveServices/accounts/ajsee-translator';
    if(u.hostname==='login.microsoftonline.com')return Response.json({token_type:'Bearer',access_token:'synthetic.token.0000000000'});
    if(u.hostname==='management.azure.com')return Response.json(u.pathname.endsWith('/listKeys')?{key1:env.AZURE_TRANSLATOR_KEY}:{id,type:'Microsoft.CognitiveServices/accounts',kind:'TextTranslation',sku:{name:'F0'},location:'northeurope',properties:{provisioningState:'Succeeded'}});
    calls++;assert.equal(u.searchParams.get('from'),'en');assert.equal(u.searchParams.get('to'),'cs');
    assert.deepEqual(JSON.parse(init.body),[{Text:raw}]);
    assert.equal(ledger.map.get(FREE_QUOTA_KEY).data.days[0].characters,1000+raw.length);
    return Response.json([{translations:[{to:'cs',text:'Český překlad úplného popisu koncertu pro návštěvníky.'}]}]);
   }
  }});
  const path='/udalosti/'+record.slug+'/',sample=catalogPreviewSample({record,approval,source:map.get(record.id),lang:'cs',translationPolicy,now});
  assert.equal(sample.demandPilot,eligible);
  const post=k=>h(new Request(previewOrigin+path,{method:'POST',headers:{origin:previewOrigin,'x-ajsee-operator-translate':'catalog-missing-locale','x-ajsee-source-key':k}}),previewContext);
  const get=()=>h(new Request(previewOrigin+path),previewContext);
  const res=await get();assert.equal(res.status,200);assert.equal(res.headers.get('x-robots-tag'),'noindex, nofollow');
  const dom=new JSDOM(await res.text());try{
   const d=dom.window.document;
   assert.equal(d.querySelector('h1').textContent,tmItem.title);
   assert.equal(d.querySelector('.detail-cta').getAttribute('href'),tmItem.tickets);
   assert.equal(!!d.querySelector('[data-ate-translate-button]'),eligible);
   assert.equal(d.querySelector('[aria-labelledby="partner-description"] p[lang]').textContent,raw);
  }finally{dom.window.close();}
  assert.equal(calls,0);
  assert.equal((await post(sample.key||'invalid')).status,403);admin=true;
  if(!eligible){assert.equal((await post('invalid')).status,409);assert.equal(opens,0);assert.equal(calls,0);continue;}
  assert.equal((await post('invalid')).status,409);
  const first=await post(sample.key);assert.equal(first.status,200);assert.equal((await first.json()).translationCalls,1);
  const repeat=await post(sample.key);assert.equal(repeat.status,200);assert.equal((await repeat.json()).translationCalls,0);
  assert.equal(calls,1);assert.ok(cache.map.has('detail-'+sample.key));
  assert.match(await (await get()).text(),/Český překlad úplného popisu/);
  const original=await h(new Request(previewOrigin+'/en'+path),previewContext);assert.match(await original.text(),/Enjoy the unforgettable evening/);assert.equal(calls,1);
  assert.equal((await h(new Request('https://ajsee.cz'+path,{method:'POST'}))).status,405);
 }
});

test('regular catalogue mixed field route preserves full original, reuses exact cache and performs one F0 request only after admin click',async()=>{
 const note='Vstup pre držiteľov preukazu ZŤP a sprievod. Vstupenky je možné zakúpiť v pokladni.';
 const raw=tmEnglish+' — '+note;
 const {record,approval,manifest,snapshot,map}=tmFixture(raw,'en',[tmEnglish,note]);
 assert.deepEqual(map.get(record.id).ticketmasterFields,[tmEnglish,note]);
 const cache=memoryStore(),ledger=memoryStore();
 const env={AJSEE_TRANSLATION_ENABLED:'false',AZURE_TENANT_ID:'12345678-1234-1234-1234-123456789abc',AZURE_CLIENT_ID:'23456789-1234-1234-1234-123456789abc',AZURE_SUBSCRIPTION_ID:'34567890-1234-1234-1234-123456789abc',AZURE_CLIENT_SECRET:'synthetic-secret',AZURE_TRANSLATOR_KEY:'synthetic-key-00000000',AZURE_TRANSLATOR_REGION:'northeurope'};
 await ledger.setJSON(FREE_QUOTA_KEY,newFreeQuotaLedger({subscriptionId:env.AZURE_SUBSCRIPTION_ID,initialCharacters:1000,now}),{onlyIfNew:true});
 let calls=0,admin=false;
 const h=createEventDetailPage({publication:manifest,policy,now:()=>now,getStoreFn:({name})=>name===PREVIEW_STORE?cache:ledger,loadAsset:async name=>name==='catalog.json'?JSON.stringify(snapshot):shell.replace('lang="cs"','lang="'+name.slice(0,2)+'"').replace('<body>','<body><header class="site-header"><div class="header-inner"><nav class="main-nav"></nav></div></header>'),previewOptions:{
  readEnv:n=>env[n],loadFullSources:async()=>map,getUserFn:async()=>admin?{roles:['admin']}:null,verifyOriginFn:()=>{},fetchImpl:async(url,init)=>{
   const u=new URL(url),id='/subscriptions/'+env.AZURE_SUBSCRIPTION_ID+'/resourceGroups/ajsee-services/providers/Microsoft.CognitiveServices/accounts/ajsee-translator';
   if(u.hostname==='login.microsoftonline.com')return Response.json({token_type:'Bearer',access_token:'synthetic.token.0000000000'});
   if(u.hostname==='management.azure.com')return Response.json(u.pathname.endsWith('/listKeys')?{key1:env.AZURE_TRANSLATOR_KEY}:{id,type:'Microsoft.CognitiveServices/accounts',kind:'TextTranslation',sku:{name:'F0'},location:'northeurope',properties:{provisioningState:'Succeeded'}});
   calls++;assert.equal(u.searchParams.has('from'),false);assert.equal(u.searchParams.get('to'),'en');assert.deepEqual(JSON.parse(init.body),[{Text:note}]);
   assert.equal(ledger.map.get(FREE_QUOTA_KEY).data.days[0].characters,1000+note.length);
   return Response.json([{detectedLanguage:{language:'sk',score:.99},translations:[{to:'en',text:'Admission for disability card holders and accompanying persons.'}]}]);
  }
 }});
 const path='/en/udalosti/'+record.slug+'/',sample=catalogPreviewSample({record,approval,source:map.get(record.id),lang:'en',translationPolicy,now});
 assert.equal(sample.demandPilot,true);assert.equal(sample.source.sourceLanguage,'und');
 const post=()=>h(new Request(previewOrigin+path,{method:'POST',headers:{origin:previewOrigin,'x-ajsee-operator-translate':'catalog-missing-locale','x-ajsee-source-key':sample.key}}),previewContext);
 const get=()=>h(new Request(previewOrigin+path),previewContext);
 const original=await get();assert.equal(original.status,200);
 const dom=new JSDOM(await original.text());try{assert.equal(dom.window.document.querySelector('#ate-partner-text').textContent,raw);assert.equal(dom.window.document.querySelector('#ate-partner-text').lang,'und');assert.ok(dom.window.document.querySelector('[data-ate-translate-button]'));}finally{dom.window.close();}
 assert.equal(calls,0);assert.equal((await post()).status,403);admin=true;
 const first=await post();assert.equal(first.status,200);assert.equal((await first.json()).translationCalls,1);
 const repeat=await post();assert.equal(repeat.status,200);assert.equal((await repeat.json()).translationCalls,0);assert.equal(calls,1);
 const cached=new JSDOM(await (await get()).text());try{assert.equal(cached.window.document.querySelector('#ate-partner-text').textContent,tmEnglish+' — Admission for disability card holders and accompanying persons.');assert.equal(cached.window.document.querySelector('template[data-ate-original]').content.querySelector('p').textContent,raw);}finally{cached.window.close();}
});


import {createCityTitleBundle,readCityTitleBundle} from '../shared/translations/city-title-bundle.js';
test('actual approved Colosseum occurrence retains distinct native title only in preview presentation; bundle rejects identity mismatch',()=>{
 const sourceRow={...row,title:{cs:item.title,sk:'Koncert skúška'}};
 const actualFeeds={...feeds,colosseumticket:{events:[sourceRow]}};
 const plan=planPartnerContent([city],actualFeeds,policy,now);
 const manifest=validateCatalogApprovals({version:2,enabled:true,entries:plan.entries});
 const snapshot=buildCityDetailRecords(manifest,[city],now,{partnerContentById:plan.byId});
 const deployId='synthetic-deploy-0001';
 const args={manifest,snapshot,feeds:actualFeeds,deployId,now};
 const {bundle}=createCityTitleBundle(args);
 const sources=readCityTitleBundle(bundle,args),record=snapshot.records[0];
 assert.equal(sources.size,1);
 assert.deepEqual(sources.get(record.slug).native,{cs:item.title,sk:'Koncert skúška'});
 assert.throws(()=>readCityTitleBundle({...bundle,entries:[{...bundle.entries[0],original:'Wrong'}]},args),/Invalid title source/);
 const duplicate=createCityTitleBundle({...args,feeds:{...actualFeeds,colosseumticket:{events:[sourceRow,sourceRow]}}});
 assert.deepEqual(readCityTitleBundle(duplicate.bundle,args).get(record.slug).native,{});
 const changed=createCityTitleBundle({...args,feeds:{...actualFeeds,colosseumticket:{events:[{...sourceRow,title:{cs:'Wrong',sk:'Koncert skúška'}}]}}});
 assert.deepEqual(readCityTitleBundle(changed.bundle,args).get(record.slug).native,{});
 assert.equal(record.event.title,item.title);
});


import {nativeCatalogSeoDescription,cachedCatalogSeoDescription,catalogSeoCluster} from '../shared/translations/catalog-seo.js';
test('SEO candidate requires complete provenance, substantive text and verified distinct language, not interface labels',()=>{
 const original='Přijďte na jedinečný hudební večer, během kterého se můžete těšit na nejznámější skladby. Návštěvníci uslyší známé melodie a zažijete představení, které přinese zážitek.';
 const english='Enjoy an unforgettable evening with your friends. The performance will feature music from their favourite composers throughout this concert. The audience will enjoy this experience.';
 const source={sourceLanguage:'cs',sourceText:original,partner:{cs:original},sourceEvidence:{cs:'provider-feed-label'}};
 assert.equal(nativeCatalogSeoDescription(source,'smsticket','cs'),original);
 assert.equal(nativeCatalogSeoDescription(source,'smsticket','en'),null);
 assert.equal(nativeCatalogSeoDescription({...source,partner:{cs:original,en:original},sourceEvidence:{cs:'provider-feed-label',en:'provider-feed-label'}},'smsticket','en'),null);
 assert.equal(nativeCatalogSeoDescription({...source,sourceEvidence:{}},'smsticket','cs'),null);
 assert.equal(nativeCatalogSeoDescription({...source,sourceLanguage:'en',sourceText:original,partner:{en:original},sourceEvidence:{en:'provider-event-locale'}},'ticketmaster','en'),null);
 assert.equal(cachedCatalogSeoDescription(source,'en',original),null);
 assert.equal(cachedCatalogSeoDescription(source,'de',english),null);
 assert.equal(cachedCatalogSeoDescription(source,'en','Short output'),null);
 assert.equal(cachedCatalogSeoDescription(source,'en',english),english);
 const slug='akce-0123456789abcdef01234567';
 const single=catalogSeoCluster(slug,new Map([['en',{}]]));
 assert.deepEqual(single.alternates,[]);
 const foreign=catalogSeoCluster(slug,new Map([['en',{}],['sk',{}]]));
 assert.deepEqual(foreign.alternates.map(a=>a.language),['en','sk']);
 const cluster=catalogSeoCluster(slug,new Map([['cs',{}],['en',{}]]));
 assert.deepEqual(cluster.alternates.map(a=>a.language),['cs','en','x-default']);
 assert.equal(cluster.sitemapCandidates.length,2);
 for(const entry of cluster.sitemapCandidates)assert.deepEqual(entry.alternates,cluster.alternates);
});
test('admin SEO rehearsal reads exact cached and native text, emits reciprocal canonical hreflang and schema without publication or writes',async()=>{
 const plan=planPartnerContent([city],feeds,policy,now),manifest=validateCatalogApprovals({version:2,enabled:true,entries:plan.entries});
 const snapshot=buildCityDetailRecords(manifest,[city],now,{partnerContentById:plan.byId}),record=snapshot.records[0];
 const language=record.event.partnerContent.language,full=record.event.partnerContent.description;
 // This fixture's source is Czech copy labelled Slovak by a synthetic feed.
 // Use an independently substantive Slovak example for the SEO rehearsal.
 const native='Príďte na jedinečný hudobný večer, počas ktorého sa môžete tešiť na najznámejšie skladby. Návštevníci zažijete predstavenie, ktoré prinesie zážitok.';
 const en='Enjoy an unforgettable evening with your friends. The performance will feature music from their favourite composers throughout this concert. The audience will enjoy this experience.';
 const source={sourceLanguage:language,sourceText:native,partner:{[language]:native},sourceEvidence:{[language]:'provider-feed-label'}};
 assert.equal(language,'sk');
 const cache=memoryStore(),key=translationKey(record.event.partner,language,native,'en',translationPolicy.recipeVersion);
 await cache.setJSON('detail-'+key,{status:'complete',key,targetLanguage:'en',description:en},{onlyIfNew:true});
 // Stale/malformed cache and unresolved variants may not enter the cluster.
 const deKey=translationKey(record.event.partner,language,native,'de',translationPolicy.recipeVersion);
 await cache.setJSON('detail-'+deKey,{status:'complete',key:'wrong',targetLanguage:'de',description:en},{onlyIfNew:true});
 let admin=false,reads=0,opens=0;
 const readOnly={getWithMetadata:k=>cache.getWithMetadata(k),setJSON:()=>assert.fail('write'),set:()=>assert.fail('write')};
 const h=createEventDetailPage({publication:manifest,policy,now:()=>now,getStoreFn:({name})=>{opens++;assert.equal(name,PREVIEW_STORE);return readOnly;},loadAsset:async name=>name==='catalog.json'?JSON.stringify(snapshot):shell.replace('lang="cs"','lang="'+name.slice(0,2)+'"').replace('<body>','<body><header class="site-header"><div class="header-inner"><nav class="main-nav"></nav></div></header>'),previewOptions:{
  readEnv:n=>n==='AJSEE_TRANSLATION_ENABLED'?'false':assert.fail('secret'),
  loadFullSources:async()=>{reads++;return new Map([[record.id,source]]);},loadTitleSources:async()=>new Map(),getUserFn:async()=>admin?{roles:['admin']}:null,fetchImpl:()=>assert.fail('network')
 }});
 const path=l=>(l==='cs'?'':'/'+l)+'/udalosti/'+record.slug+'/';
 const request=(l,mode,init={})=>h(new Request(previewOrigin+path(l)+'?ate-seo='+mode,{headers:{'x-ajsee-seo-rehearsal':'1'},...init}),previewContext);
 assert.equal((await request('en','report')).status,403);assert.equal(reads,0);assert.equal(opens,0);
 admin=true;
 assert.equal((await request('en','report',{headers:{'x-ajsee-seo-rehearsal':'1',origin:'https://other.invalid'}})).status,403);
 assert.equal((await request('en','report',{method:'POST'})).status,403);assert.equal(reads,0);
 const report=await request('en','report');assert.equal(report.status,200);assert.equal(report.headers.get('x-robots-tag'),'noindex, nofollow');
 const data=await report.json();assert.deepEqual(data.eligibleLanguages,['en','sk']);assert.deepEqual(data.locales,{cs:'missing',en:'cached',de:'missing',sk:'native',pl:'missing',hu:'missing'});assert.equal(data.translationCalls,0);assert.equal(data.published,false);
 for(const l of data.eligibleLanguages){
  const res=await request(l,'html');assert.equal(res.status,200);assert.equal(res.headers.get('x-robots-tag'),'noindex, nofollow');assert.equal(res.headers.get('cache-control'),'no-store');
  const dom=new JSDOM(await res.text());try{
   const d=dom.window.document;
   assert.equal(d.querySelector('meta[name=robots]').content,'noindex, nofollow');
   assert.equal(d.querySelector('link[rel=canonical]').href,'https://ajsee.cz'+path(l));
   assert.deepEqual([...d.querySelectorAll('head link[hreflang]')].map(a=>({language:a.hreflang,url:a.href})),data.sitemapCandidates[0].alternates);
   assert.equal(d.querySelector('#ate-partner-text').textContent,l==='en'?en:native);
   assert.equal(d.querySelector('#ate-partner-text').lang,l);
   assert.ok(d.querySelector('meta[name=description]').content.startsWith((l==='en'?en:native).slice(0,80)));
   const schema=JSON.parse(d.querySelector('script[type="application/ld+json"]').textContent)['@graph'][0];
   assert.equal(schema.description,l==='en'?en:native);
   assert.equal(schema.name,d.querySelector('h1').textContent);
   assert.equal(schema.startDate,record.event.startDate);
   assert.equal(d.querySelector('.detail-cta').getAttribute('href'),record.event.tickets);
  }finally{dom.window.close();}
 }
 assert.equal((await request('de','html')).status,409);
 const ordinary=new JSDOM(await (await h(new Request(previewOrigin+path('en')),previewContext)).text());
 try{assert.equal(ordinary.window.document.querySelector('link[rel=canonical]'),null);assert.equal(ordinary.window.document.querySelector('script[type="application/ld+json"]'),null);}finally{ordinary.window.close();}
 const before=reads;
 assert.equal((await h(new Request('https://ajsee.cz'+path('en')+'?ate-seo=report'))).status,404);
 assert.equal((await h(new Request('https://ajsee.cz'+path('cs')+'?ate-seo=report'))).status,404);
 assert.equal(reads,before);
});


import {migrationRecord,copyMigrationRecords,readLegacyMigrationRows} from '../shared/translations/catalog-translation-migration.js';
import {buildLocalizedRelease,readLocalizedRelease} from '../shared/translations/catalog-localized-release.js';
import {projectLocalizedSitemap} from '../scripts/project-localized-sitemap.mjs';
test('migration and localized sitemap share exact immutable release, preserve previous text and block uncertain claims',async()=>{
 const plan=planPartnerContent([city],feeds,policy,now),manifest=validateCatalogApprovals({version:2,enabled:true,entries:plan.entries});
 const snapshot=buildCityDetailRecords(manifest,[city],now,{partnerContentById:plan.byId}),record=snapshot.records[0];
 const native='Príďte na jedinečný hudobný večer, počas ktorého sa môžete tešiť na najznámejšie skladby. Návštevníci zažijete predstavenie, ktoré prinesie zážitok.';
 const en='Enjoy an unforgettable evening with your friends. The performance will feature music from their favourite composers throughout this concert. The audience will enjoy this experience.';
 const source={sourceLanguage:'sk',sourceText:native,partner:{sk:native},sourceEvidence:{sk:'provider-feed-label'}},fullSourcesById=new Map([[record.id,source]]);
 const sample=l=>catalogPreviewSample({record,approval:manifest.entries[0],source,lang:l,translationPolicy,now});
 const rows=[{slot:'sample-colosseumticket',data:{status:'complete',key:sample('en').key,targetLanguage:'en',description:en}},
 {slot:'detail-'+sample('de').key,data:{status:'reserved',key:sample('de').key,targetLanguage:'de',at:stamp}}];
 const old=memoryStore();for(const r of rows)await old.setJSON(r.slot,r.data,{onlyIfNew:true});
 const legacy=await readLegacyMigrationRows({...old,list:async()=>({blobs:rows.map(r=>({key:r.slot}))})});
 const args={manifest,snapshot,fullSourcesById,rows:legacy,translationPolicy,now,deployId:previewContext.deploy.id,makeSample:catalogPreviewSample};
 const {release,summary}=buildLocalizedRelease(args);
 assert.equal(summary.migrationComplete,1);assert.equal(summary.migrationBlocked,1);assert.equal(summary.eligibleUrls,2);
 const destination=memoryStore();
 assert.deepEqual(await copyMigrationRecords(release.migration,destination),{copied:2,unchanged:0,conflicts:0});
 assert.deepEqual(await copyMigrationRecords(release.migration,destination),{copied:0,unchanged:2,conflicts:0});
 assert.equal(destination.map.get('detail-'+sample('en').key).data.description,en);
 assert.equal(old.map.get('sample-colosseumticket').data.description,en);
 const conflict=migrationRecord(sample('en'),[...rows,{slot:'detail-'+sample('en').key,data:{...rows[0].data,description:en+' Changed.'}}]);
 assert.equal(conflict.status,'blocked');assert.equal((await copyMigrationRecords([conflict],destination)).conflicts,1);
 assert.equal(migrationRecord(sample('en'),[{slot:'detail-'+sample('en').key,data:{...rows[0].data,targetLanguage:'de'}}]).status,'blocked');
 const clusters=readLocalizedRelease({...args,release});
 const cluster=clusters.get(record.slug);assert.deepEqual(cluster.languages,['en','sk']);
 const path=l=>(l==='cs'?'':'/'+l)+'/udalosti/'+record.slug+'/';
 const base='<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://ajsee.cz/</loc></url><url><loc>https://ajsee.cz'+path('cs')+'</loc><priority>0.5</priority></url></urlset>';
 assert.throws(()=>projectLocalizedSitemap('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://ajsee.cz/</loc></url></urlset>',clusters),/Missing approved Czech baseline/);
 const shadow=projectLocalizedSitemap(base,clusters);
 assert.equal(shadow.baseline,2);assert.equal(shadow.additional,2);assert.equal(shadow.total,4);
 const xml=new JSDOM(shadow.xml,{contentType:'application/xml'});
 try{const d=xml.window.document;
  for(const l of ['en','sk']){
   const node=[...d.getElementsByTagNameNS('*','url')].find(n=>n.getElementsByTagNameNS('*','loc')[0].textContent==='https://ajsee.cz'+path(l));
   assert.deepEqual([...node.getElementsByTagNameNS('http://www.w3.org/1999/xhtml','link')].map(a=>a.getAttribute('hreflang')),['en','sk']);
  }
 }finally{xml.window.close();}
 assert.equal(readLocalizedRelease({...args,release,now:new Date(+now+86400001)}).size,0);
 assert.throws(()=>readLocalizedRelease({...args,release,deployId:'another-deploy-0001'}),/mismatch/);
 assert.throws(()=>readLocalizedRelease({...args,release:{...release,entries:[{...release.entries[0],variants:{en:{kind:'cached',key:sample('en').key,description:en+' Changed'}}}]}}),/Invalid release cached/);
 // Mirror the real build shell: the language installer requires a site header and nav.
 const releaseShell=l=>shell.replace('lang="cs"','lang="'+l+'"').replace('<body>','<body><header class="site-header"><div class="header-inner"><nav class="main-nav"></nav></div></header>');
 const h=createEventDetailPage({publication:manifest,policy,now:()=>now,getStoreFn:()=>assert.fail('live store'),loadAsset:async name=>name==='catalog.json'?JSON.stringify(snapshot):releaseShell(name.slice(0,2)),previewOptions:{readEnv:n=>n==='AJSEE_TRANSLATION_ENABLED'?'false':assert.fail('secret'),loadFullSources:async()=>fullSourcesById,loadSeoRelease:async()=>release,loadTitleSources:async()=>new Map(),getUserFn:async()=>({roles:['admin']}),fetchImpl:()=>assert.fail('network')}});
 const req=l=>h(new Request(previewOrigin+path(l)+'?ate-seo=release-html',{headers:{'x-ajsee-seo-rehearsal':'1'}}),previewContext);
 const report=await h(new Request(previewOrigin+path('en')+'?ate-seo=release-report',{headers:{'x-ajsee-seo-rehearsal':'1'}}),previewContext);
 assert.equal(report.status,200);
 const reportData=await report.json();assert.equal(reportData.published,false);assert.equal(reportData.translationCalls,0);assert.deepEqual(reportData.sitemapCandidates,cluster.sitemapCandidates);
 for(const l of ['en','sk']){
  const response=await req(l);
  assert.equal(response.status,200);assert.equal(response.headers.get('x-robots-tag'),'noindex, nofollow');assert.equal(response.headers.get('cache-control'),'no-store');
  const html=new JSDOM(await response.text());try{
   const d=html.window.document;
   assert.equal(d.querySelector('#ate-partner-text').textContent,l==='en'?en:native);
   assert.equal(d.querySelector('link[rel="canonical"]').href,'https://ajsee.cz'+path(l));
   assert.deepEqual([...d.querySelectorAll('head link[hreflang]')].map(a=>a.hreflang),['en','sk']);
   assert.equal(d.querySelectorAll('[data-ate-language-switcher]').length,2);
  }finally{html.window.close();}
 }
 assert.equal((await req('de')).status,409);
});


import {TEST_TRANSLATION_V2_STORE,migrateAndVerifyRelease,readVerifiedLocalizedPublication} from '../shared/translations/catalog-verified-publication.js';
import {migratePreviewRelease} from '../shared/translations/migrate-preview-release.js';
test('verified migrated publication uses separate store, verifies byte-exact copies, gates HTML and XML, and never opens production stores',async()=>{
 const plan=planPartnerContent([city],feeds,policy,now),manifest=validateCatalogApprovals({version:2,enabled:true,entries:plan.entries});
 const snapshot=buildCityDetailRecords(manifest,[city],now,{partnerContentById:plan.byId}),record=snapshot.records[0];
 const native='Príďte na jedinečný hudobný večer, počas ktorého sa môžete tešiť na najznámejšie skladby. Návštevníci zažijete predstavenie, ktoré prinesie zážitok.';
 const en='Enjoy an unforgettable evening with your friends. The performance will feature music from their favourite composers throughout this concert. The audience will enjoy this experience.';
 const source={sourceLanguage:'sk',sourceText:native,partner:{sk:native},sourceEvidence:{sk:'provider-feed-label'}},fullSourcesById=new Map([[record.id,source]]);
 const sample=catalogPreviewSample({record,approval:manifest.entries[0],source,lang:'en',translationPolicy,now});
 const rows=[{slot:'detail-'+sample.key,data:{status:'complete',key:sample.key,targetLanguage:'en',description:en}}];
 const args={manifest,snapshot,fullSourcesById,rows,translationPolicy,now,deployId:previewContext.deploy.id,makeSample:catalogPreviewSample};
 const {release}=buildLocalizedRelease(args);
 const destination=memoryStore();
 assert.equal(TEST_TRANSLATION_V2_STORE,'city-detail-translations-v2-pr377-test');
 assert.deepEqual(await migrateAndVerifyRelease(release,destination),{copied:1,unchanged:0,conflicts:0,verified:1});
 assert.deepEqual(await migrateAndVerifyRelease(release,destination),{copied:0,unchanged:1,conflicts:0,verified:1});
 assert.equal((await readVerifiedLocalizedPublication({...args,release},destination)).verified,1);
 assert.equal((await readVerifiedLocalizedPublication({...args,release,now:new Date(+now+86400001)},destination)).clusters.size,0);
 const route=l=>(l==='cs'?'':'/'+l)+'/udalosti/'+record.slug+'/';
 const base='<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://ajsee.cz'+route('cs')+'</loc></url></urlset>';
 let admin=false,opens=0,legacyReads=0;
 const readOnly={getWithMetadata:k=>destination.getWithMetadata(k),setJSON:()=>assert.fail('write'),set:()=>assert.fail('write')};
 const releaseShell=l=>shell.replace('lang="cs"','lang="'+l+'"').replace('<body>','<body><header class="site-header"><div class="header-inner"><nav class="main-nav"></nav></div></header>');
 const h=createEventDetailPage({publication:manifest,policy,now:()=>now,getStoreFn:({name,consistency})=>{assert.equal(consistency,'strong');if(name===PREVIEW_STORE){legacyReads++;return {list:async()=>({blobs:[{key:rows[0].slot}]}),getWithMetadata:async()=>({data:rows[0].data}),setJSON:()=>assert.fail('legacy write'),set:()=>assert.fail('legacy write')};}opens++;assert.equal(name,TEST_TRANSLATION_V2_STORE);return readOnly;},loadAsset:async name=>name==='catalog.json'?JSON.stringify(snapshot):releaseShell(name.slice(0,2)),previewOptions:{verifyOriginFn:()=>{},readEnv:n=>n==='AJSEE_TRANSLATION_ENABLED'?'false':assert.fail('secret'),loadFullSources:async()=>fullSourcesById,loadSeoRelease:async()=>release,loadSitemapBase:async()=>base,loadTitleSources:async()=>new Map(),getUserFn:async()=>admin?{roles:['admin']}:null,fetchImpl:()=>assert.fail('network')}});
 const req=(lang,mode,origin=previewOrigin,context=previewContext)=>h(new Request(origin+route(lang)+'?ate-seo='+mode,{headers:{'x-ajsee-seo-rehearsal':'1'}}),context);
 const migrate=(headers={},method='POST',origin=previewOrigin,context=previewContext)=>h(new Request(origin+route('en')+'?ate-seo=migrate',{method,headers:{'x-ajsee-seo-rehearsal':'1','x-ajsee-migration-confirm':'copy-existing-v2-test',origin,...headers}}),context);
 assert.equal((await req('en','migrated-report')).status,403);assert.equal((await migrate()).status,403);assert.equal(opens,0);assert.equal(legacyReads,0);
 admin=true;
 assert.equal((await migrate({},'GET')).status,403);
 assert.equal((await migrate({'x-ajsee-migration-confirm':'no'})).status,403);
 assert.equal((await migrate({origin:'https://example.com'})).status,403);
 assert.equal((await migrate({},'POST','https://ajsee.cz',undefined)).status,405);
 assert.equal(opens,0);assert.equal(legacyReads,0);
 const migrationResponse=await migrate();assert.equal(migrationResponse.status,200);
 const migrationResult=await migrationResponse.json();assert.equal(migrationResult.verified,1);assert.equal(migrationResult.unchanged,1);assert.equal(migrationResult.translationCalls,0);assert.equal(migrationResult.published,false);
 const beforeProduction=opens;assert.equal((await req('en','migrated-report','https://ajsee.cz',undefined)).status,404);assert.equal(opens,beforeProduction);
 const report=await (await req('en','migrated-report')).json();
 assert.equal(report.verifiedMigrations,1);assert.equal(report.published,false);
 const xmlResponse=await req('en','migrated-sitemap');
 assert.equal(xmlResponse.status,200);assert.equal(xmlResponse.headers.get('x-robots-tag'),'noindex, nofollow');assert.equal(xmlResponse.headers.get('x-ajsee-verified-migrations'),'1');
 const xml=await xmlResponse.text();assert.ok(xml.includes('https://ajsee.cz'+route('en')));assert.ok(xml.includes('https://ajsee.cz'+route('sk')));assert.ok(!xml.includes('https://ajsee.cz'+route('de')));
 for(const l of ['en','sk']){
  const res=await req(l,'migrated-html');assert.equal(res.status,200);assert.equal(res.headers.get('cache-control'),'no-store');
  const dom=new JSDOM(await res.text());try{const d=dom.window.document;assert.equal(d.querySelector('#ate-partner-text').textContent,l==='en'?en:native);assert.deepEqual([...d.querySelectorAll('head link[hreflang]')].map(a=>a.hreflang),report.eligibleLanguages);}finally{dom.window.close();}
 }
 assert.equal((await req('de','migrated-html')).status,409);
 await destination.setJSON('detail-'+sample.key,{...release.migration[0],description:en+' Changed.'},{});
 await assert.rejects(readVerifiedLocalizedPublication({...args,release},destination),/Destination verification mismatch/);
 assert.equal((await req('en','migrated-html')).status,503);
 assert.equal((await req('en','migrated-sitemap')).status,503);
 assert.equal((await req('en','migrated-report')).status,503);
});

test('runtime migration rejects foreign or published context before source or stores',async()=>{
 for(const context of [{...previewContext,deploy:{...previewContext.deploy,published:true}},{...previewContext,deploy:{...previewContext.deploy,context:'production'}},undefined]){
  await assert.rejects(migratePreviewRelease({url:new URL(previewOrigin),context,loadFullSources:()=>assert.fail('source'),getStoreFn:()=>assert.fail('store')}),/context forbidden/);
 }
});
test('runtime migration reconstructs exact candidate and copies to durable test store without changing legacy',async()=>{
 const plan=planPartnerContent([city],feeds,policy,now),manifest=validateCatalogApprovals({version:2,enabled:true,entries:plan.entries});
 const snapshot=buildCityDetailRecords(manifest,[city],now,{partnerContentById:plan.byId}),record=snapshot.records[0];
 const native='Príďte na jedinečný hudobný večer, počas ktorého sa môžete tešiť na najznámejšie skladby. Návštevníci zažijete predstavenie, ktoré prinesie zážitok.';
 const en='Enjoy an unforgettable evening with your friends. The performance will feature music from their favourite composers throughout this concert. The audience will enjoy this experience.';
 const source={sourceLanguage:'sk',sourceText:native,partner:{sk:native},sourceEvidence:{sk:'provider-feed-label'}},fullSourcesById=new Map([[record.id,source]]);
 const sample=catalogPreviewSample({record,approval:manifest.entries[0],source,lang:'en',translationPolicy,now});
 const slot='detail-'+sample.key,rows=[{slot,data:{status:'complete',key:sample.key,targetLanguage:'en',description:en}}];
 const args={manifest,snapshot,fullSourcesById,translationPolicy,now,deployId:previewContext.deploy.id,makeSample:catalogPreviewSample};
 const {release}=buildLocalizedRelease({...args,rows});
 const destination=memoryStore();let reads=0,opens=0,changed=false;
 const warnings=[];
 const params={url:new URL(previewOrigin),context:previewContext,args:{...args,release},loadFullSources:async({now:builtAt})=>{assert.equal(+builtAt,+now);return fullSourcesById;},log:{info(){},warn:(label,value)=>warnings.push(value)},getStoreFn:({name,consistency})=>{
  assert.equal(consistency,'strong');
  if(name===PREVIEW_STORE){reads++;return {list:async()=>({blobs:[{key:slot}]}),getWithMetadata:async()=>({data:changed?{...rows[0].data,description:en+' Changed.'}:rows[0].data}),setJSON:()=>assert.fail('legacy write'),set:()=>assert.fail('legacy write')};}
  assert.equal(name,TEST_TRANSLATION_V2_STORE);opens++;return destination;
 }};
 const first=await migratePreviewRelease(params);
 assert.equal(first.copied,1);assert.equal(first.verified,1);assert.equal(first.productionWrites,0);
 const second=await migratePreviewRelease(params);assert.equal(second.unchanged,1);assert.equal(second.copied,0);
 changed=true;
 await assert.rejects(migratePreviewRelease(params),/candidate-match/);
 assert.equal(reads,3);assert.equal(opens,2);assert.equal(destination.map.get(slot).data.description,en);
 changed=false;
 await assert.rejects(migratePreviewRelease({...params,getStoreFn:options=>options.name===PREVIEW_STORE?params.getStoreFn(options):{getWithMetadata:async()=>null,set:async()=>{throw Error('SECRET');}}}),/test-read/); // a failed write is always followed by a readback
 assert.deepEqual(warnings.at(-1),{status:'failed',stage:'test-read',reason:'uncertain-write',translationCalls:0,productionWrites:0});
});


import {productionCatalogClusters,renderPublicCatalogVariant} from '../shared/translations/catalog-public-renderer.js';
import {readV2Inventory,captureV2PublicationCache,consumeV2PublicationCache} from '../shared/translations/v2-publication-handoff.js';
import {fingerprint} from '../scripts/build-indexnow.mjs';
test('production-shaped release reads V2 directly, preserves Czech baseline and renders only eligible canonical languages',async()=>{
 const plan=planPartnerContent([city],feeds,policy,now),manifest=validateCatalogApprovals({version:2,enabled:true,entries:plan.entries});
 const snapshot=buildCityDetailRecords(manifest,[city],now,{partnerContentById:plan.byId}),record=snapshot.records[0];
 const native='Príďte na jedinečný hudobný večer, počas ktorého sa môžete tešiť na najznámejšie skladby. Návštevníci zažijete predstavenie, ktoré prinesie zážitok.';
 const en='Enjoy an unforgettable evening with your friends. The performance will feature music from their favourite composers throughout this concert. The audience will enjoy this experience.';
 const cs='Přijďte na jedinečný hudební večer, během kterého se můžete těšit na nejznámější skladby. Návštěvníci zažijí představení, které přinese zážitek.';
 const source={sourceLanguage:'sk',sourceText:native,partner:{sk:native},sourceEvidence:{sk:'provider-feed-label'}},fullSourcesById=new Map([[record.id,source]]);
 const sample=l=>catalogPreviewSample({record,approval:manifest.entries[0],source,lang:l,translationPolicy,now});
 const rows=[['en',en],['cs',cs]].map(([l,description])=>({slot:'detail-'+sample(l).key,data:{status:'complete',key:sample(l).key,targetLanguage:l,description}}));
 const args={manifest,snapshot,fullSourcesById,translationPolicy,now,deployId:previewContext.deploy.id,makeSample:catalogPreviewSample};
 const legacy=buildLocalizedRelease({...args,rows});
 const destination=memoryStore();await migrateAndVerifyRelease(legacy.release,destination);
 const store={list:async()=>({blobs:[...destination.map.keys()].map(key=>({key}))}),getWithMetadata:k=>destination.getWithMetadata(k),setJSON:()=>assert.fail('write'),set:()=>assert.fail('write')};
 const v2Records=await readV2Inventory(store);
 assert.equal(v2Records.length,2);
 const candidate=buildLocalizedRelease({...args,v2Records});
 assert.deepEqual(candidate.release,legacy.release);
 assert.throws(()=>buildLocalizedRelease({...args,v2Records:[{...v2Records[0],sourceHash:'a'.repeat(64)}]}),/V2 source identity mismatch/);
 const clusters=productionCatalogClusters({...args,release:candidate.release}),cluster=clusters.get(record.slug);
 assert.deepEqual(cluster.languages,['en','sk']);
 const releaseShell=l=>shell.replace('lang="cs"','lang="'+l+'"').replace('<body>','<body><header class="site-header"><div class="header-inner"><nav class="main-nav"></nav></div></header>');
 for(const l of cluster.languages){
  const html=renderPublicCatalogVariant(releaseShell(l),cluster,l,now);
  const url=cluster.sitemapCandidates.find(x=>x.language===l).loc;
  assert.match(fingerprint(html,url),/^[a-f0-9]{64}$/);
  const dom=new JSDOM(html);try{
   const d=dom.window.document;
   assert.equal(d.querySelector('#ate-partner-text').textContent,l==='en'?en:native);
   assert.deepEqual([...d.querySelectorAll('head link[hreflang]')].map(a=>a.hreflang),['en','sk']);
   for(const nav of d.querySelectorAll('[data-ate-language-switcher]'))assert.deepEqual([...nav.querySelectorAll('a[hreflang]')].map(a=>a.hreflang),['en','sk']);
   assert.equal(d.querySelector('[data-ate-demand-key], [data-ate-translate-button]'),null);
   assert.equal(d.querySelector('meta[name=robots]'),null);
   if(l==='en')assert.equal(d.querySelector('.detail-original-description p').textContent,native);
  }finally{dom.window.close();}
 }
 // UI navigation is deliberately broader than the indexable cluster.
 const expanded=new JSDOM(renderPublicCatalogVariant(releaseShell('en'),cluster,'en',now,{allUiLanguages:true}));
 try{
  const d=expanded.window.document;
  assert.deepEqual([...d.querySelectorAll('head link[hreflang]')].map(a=>a.hreflang),['en','sk']);
  for(const nav of d.querySelectorAll('[data-ate-language-switcher]'))
   assert.deepEqual([...nav.querySelectorAll('a[data-lang]')].map(a=>a.dataset.lang),['cs','en','de','sk','pl','hu']);
  assert.equal(d.querySelector('meta[name=robots]'),null);
  assert.equal(d.querySelector('#ate-partner-text').textContent,en);
 }finally{expanded.window.close();}
 assert.throws(()=>renderPublicCatalogVariant(releaseShell('cs'),cluster,'cs',now),/Missing public variant/);
 const route=l=>(l==='cs'?'':'/'+l)+'/udalosti/'+record.slug+'/';
 const base='<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://ajsee.cz'+route('cs')+'</loc></url></urlset>';
 assert.equal(projectLocalizedSitemap(base,clusters).additional,2);
 assert.equal(productionCatalogClusters({...args,release:candidate.release,now:new Date(+now+86400001)}).size,0);
 const fileMap=new Map(),io={rm:async p=>{fileMap.delete(p);},mkdir:async()=>{},writeFile:async(p,s)=>{fileMap.set(p,s);},stat:async p=>({isFile:()=>true,size:Buffer.byteLength(fileMap.get(p))}),readFile:async p=>fileMap.get(p)};
 const env={CONTEXT:'deploy-preview',REVIEW_ID:'377',DEPLOY_ID:previewContext.deploy.id};
 await captureV2PublicationCache({env,io,getStoreFn:options=>{assert.equal(options.name,TEST_TRANSLATION_V2_STORE);return store;},log:{info(){}}});
 assert.deepEqual(await consumeV2PublicationCache({env,io}),v2Records);
 assert.equal(fileMap.size,0);
 await captureV2PublicationCache({env:{...env,CONTEXT:'production'},io,getStoreFn:()=>assert.fail('production store')});
 assert.equal(fileMap.size,0);
 const h=createEventDetailPage({publication:manifest,policy,now:()=>now,getStoreFn:({name})=>{assert.equal(name,TEST_TRANSLATION_V2_STORE);return store;},loadAsset:async name=>name==='catalog.json'?JSON.stringify(snapshot):releaseShell(name.slice(0,2)),previewOptions:{readEnv:n=>n==='AJSEE_TRANSLATION_ENABLED'?'false':assert.fail('secret'),loadFullSources:async()=>fullSourcesById,loadProductionCandidate:async()=>candidate.release,loadSitemapBase:async()=>base,loadTitleSources:async()=>new Map(),getUserFn:async()=>({roles:['admin']}),fetchImpl:()=>assert.fail('network')}});
 const req=(l,mode)=>h(new Request(previewOrigin+route(l)+'?ate-seo='+mode,{headers:{'x-ajsee-seo-rehearsal':'1'}}),previewContext);
 const report=await (await req('en','public-report')).json();
 assert.equal(report.verifiedMigrations,2);assert.equal(report.additionalUrls,2);assert.equal(report.published,false);
 const html=await req('en','public-html');assert.equal(html.status,200);assert.equal(html.headers.get('x-robots-tag'),'noindex, nofollow');
 assert.match(await html.text(),/<meta name="robots" content="noindex, nofollow">/);
 assert.equal((await req('cs','public-html')).status,409);
 assert.equal((await req('en','public-sitemap')).status,200);
});
