import test from 'node:test';
import assert from 'node:assert/strict';
import {createTranslationVerifyPreview} from '../netlify/functions/translation-verify-preview.js';
const origin='https://deploy-preview-377--ajsee-demo.netlify.app';
const url=origin+'/api/translation-verify-preview';
const ctx={deploy:{context:'deploy-preview',published:false},site:{name:'ajsee-demo'}};
const request=(target=url,init={})=>new Request(target,{method:'POST',headers:{origin},...init});
const env={AJSEE_TRANSLATION_ENABLED:'false',AZURE_TENANT_ID:'12345678-1234-1234-1234-123456789abc',AZURE_CLIENT_ID:'23456789-1234-1234-1234-123456789abc',AZURE_SUBSCRIPTION_ID:'34567890-1234-1234-1234-123456789abc',AZURE_CLIENT_SECRET:'synthetic-secret',AZURE_TRANSLATOR_KEY:'synthetic-key-00000000',AZURE_TRANSLATOR_REGION:'northeurope'};
const id='/subscriptions/'+env.AZURE_SUBSCRIPTION_ID+'/resourceGroups/ajsee-services/providers/Microsoft.CognitiveServices/accounts/ajsee-translator';
const account={id,type:'Microsoft.CognitiveServices/accounts',kind:'TextTranslation',sku:{name:'F0'},location:'northeurope',properties:{provisioningState:'Succeeded'}};
const auth={getUserFn:async()=>({roles:['admin']}),verifyOriginFn:()=>{}};
test('diagnostic rejects wrong site, context, host, path, method, origin and body before secrets or transport',async()=>{
 const h=createTranslationVerifyPreview({...auth,readEnv:()=>assert.fail('env'),fetchImpl:()=>assert.fail('network')});
 for(const [req,c] of [[request(),{...ctx,deploy:{context:'production',published:true}}],[request(),{...ctx,site:{name:'other'}}],[request(),{}],[request('https://ajsee.cz/api/translation-verify-preview'),ctx],[request(url+'?x=1'),ctx],[request(url,{method:'GET'}),ctx],[request(url,{headers:{origin:'https://other.example'}}),ctx],[request(url,{body:'{}'}),ctx]])assert.ok((await h(req,c)).status>=400);
});
test('anonymous, non-admin and rejected origin cannot access configuration',async()=>{
 for(const a of [{getUserFn:async()=>null},{getUserFn:async()=>({roles:['editor']})},{verifyOriginFn:()=>{throw Error('origin');}}]){
  const h=createTranslationVerifyPreview({...auth,...a,readEnv:()=>assert.fail('env'),fetchImpl:()=>assert.fail('network')});
  assert.equal((await h(request(),ctx)).status,403);
 }
});
test('diagnostic refuses enabled or missing flag, missing configuration or upstream failure',async()=>{
 for(const flag of ['true',undefined]){
  const h=createTranslationVerifyPreview({...auth,readEnv:()=>flag,fetchImpl:()=>assert.fail('network')});
  assert.equal((await h(request(),ctx)).status,409);
 }
 for(const readEnv of [name=>name==='AJSEE_TRANSLATION_ENABLED'?'false':undefined,name=>env[name]]){
  const h=createTranslationVerifyPreview({...auth,readEnv,fetchImpl:()=>{throw Error(env.AZURE_CLIENT_SECRET);}});
  const r=await h(request(),ctx);assert.equal(r.status,503);assert.equal((await r.text()).includes(env.AZURE_CLIENT_SECRET),false);
 }
});
test('authorized disabled preview verifies live ARM contract only and returns safe no-store summary',async()=>{
 const sequence=[{token_type:'Bearer',access_token:'synthetic.token.0000000000'},account,{key1:env.AZURE_TRANSLATOR_KEY},account];let calls=0;
 const h=createTranslationVerifyPreview({...auth,readEnv:n=>env[n],fetchImpl:async url=>{
  calls++;assert.ok(['login.microsoftonline.com','management.azure.com'].includes(new URL(url).hostname));return new Response(JSON.stringify(sequence.shift()));
 }});
 const r=await h(request(),ctx);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal(r.headers.get('x-robots-tag'),'noindex, nofollow');
 assert.deepEqual(await r.json(),{ok:true,sku:'F0',region:'northeurope',kind:'TextTranslation',keyMatches:true,translationEnabled:false,translationCalls:0});assert.equal(calls,4);
});

import { SMOKE_HEADER, SMOKE_CONFIRMATION, SMOKE_TEXT, SMOKE_CLAIM } from '../shared/translations/preview-smoke.js';
import { FREE_QUOTA_KEY } from '../shared/translations/free-quota-store.js';
const smokeRequest=()=>request(url,{headers:{origin,[SMOKE_HEADER]:SMOKE_CONFIRMATION}});
function mockStore(){
 const map=new Map();let seq=0;
 return {map,async getWithMetadata(key,opts={}){const row=map.get(key);return row?{...row,data:opts.type==='text'?JSON.stringify(row.data):row.data}:null;},async set(key,body,options){return this.setJSON(key,JSON.parse(body),options);},async setJSON(key,data,options){
  const prior=map.get(key);
  if(options.onlyIfNew&&prior||options.onlyIfMatch&&prior?.etag!==options.onlyIfMatch)return {modified:false};
  map.set(key,{data,metadata:options.metadata,etag:String(++seq)});return {modified:true,etag:String(seq)};
 }};
}
function smokeHarness({raw=mockStore(),badSku=false,failTransport=false}={}){
 let count=0;
 const h=createTranslationVerifyPreview({...auth,readEnv:n=>env[n],getStoreFn:()=>raw,clock:()=>new Date('2026-12-15T12:00:00Z'),fetchImpl:async (url,init)=>{
  const u=new URL(url);
  if(u.hostname==='login.microsoftonline.com')return Response.json({token_type:'Bearer',access_token:'synthetic.token.0000000000'});
  if(u.hostname==='management.azure.com')return Response.json(u.pathname.endsWith('/listKeys')?{key1:env.AZURE_TRANSLATOR_KEY}:{...account,sku:{name:badSku?'S1':'F0'}});
  assert.equal(u.hostname,'api.cognitive.microsofttranslator.com');
  assert.deepEqual(JSON.parse(init.body),[{Text:SMOKE_TEXT}]);
  assert.equal(u.searchParams.get('from'),'cs');assert.equal(u.searchParams.get('to'),'en');
  assert.equal(raw.map.get(FREE_QUOTA_KEY).data.days[0].characters,1000+SMOKE_TEXT.length);
  count++;
  if(failTransport)throw Error('ambiguous');
  return Response.json([{translations:[{to:'en',text:'Discover unforgettable cultural experiences with AJSEE.'}]}]);
 }});
 return {h,raw,count:()=>count};
}
test('smoke requires explicit exact confirmation; ordinary verification never opens quota storage',async()=>{
 const x=smokeHarness();const invalid=await x.h(request(url,{headers:{origin,[SMOKE_HEADER]:'yes'}}),ctx);assert.equal(invalid.status,400);
 assert.equal((await x.h(request(),ctx)).status,200);assert.equal(x.raw.map.size,0);assert.equal(x.count(),0);
});
test('one-time smoke seeds conservative prior usage, atomically reserves before translation and refuses repeat',async()=>{
 const x=smokeHarness();const r=await x.h(smokeRequest(),ctx);assert.equal(r.status,200);
 const data=await r.json();assert.equal(data.charactersReserved,49);assert.equal(data.translationCalls,1);assert.equal(data.translationEnabled,false);
 assert.equal(x.raw.map.has(SMOKE_CLAIM),true);assert.equal((await x.h(smokeRequest(),ctx)).status,503);assert.equal(x.count(),1);
});
test('concurrent smoke attempts send at most one translation and retain prior usage',async()=>{
 const x=smokeHarness();const results=await Promise.all([x.h(smokeRequest(),ctx),x.h(smokeRequest(),ctx)]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,503]);assert.equal(x.count(),1);
});
test('paid SKU, existing ledger, or lost transport never creates a second translation',async()=>{
 const a=smokeHarness({badSku:true});assert.equal((await a.h(smokeRequest(),ctx)).status,503);assert.equal(a.raw.map.size,0);assert.equal(a.count(),0);
 const b=smokeHarness();await b.raw.setJSON(FREE_QUOTA_KEY,{existing:true},{onlyIfNew:true});assert.equal((await b.h(smokeRequest(),ctx)).status,503);assert.equal(b.count(),0);
 const c=smokeHarness({failTransport:true});const r=await c.h(smokeRequest(),ctx);assert.equal(r.status,503);assert.equal((await r.json()).translationCalls,1);assert.equal((await c.h(smokeRequest(),ctx)).status,503);assert.equal(c.count(),1);
});

import {createOperatorDetailPreview} from '../netlify/functions/operator-detail-preview.js';
import {translateOperatorSample,readOperatorTranslation,PREVIEW_STORE} from '../shared/translations/operator-detail-preview.js';
const pilotSample={key:'a'.repeat(64),targetLanguage:'en',source:{sourceLanguage:'cs',sourceText:SMOKE_TEXT.repeat(50),partner:{cs:SMOKE_TEXT.repeat(50),sk:'Pôvodný slovenský opis.'}},record:{event:{partner:'smsticket'}}};
const pilotCtx={...ctx,deploy:{...ctx.deploy,id:'abcdefghijkl'}};
const pilotUrl=origin+'/previews/ate-detail/smsticket/en/';
test('operator detail denies production and anonymous POST before data or storage',async()=>{
 const h=createOperatorDetailPreview({getUserFn:async()=>null,verifyOriginFn:()=>{},readEnv:()=>assert.fail('env'),loadSamples:()=>assert.fail('data'),getStoreFn:()=>assert.fail('store')});
 const post=new Request(pilotUrl,{method:'POST',headers:{origin,'x-ajsee-operator-translate':'one-real-partner-sample'}});
 assert.equal((await h(post,pilotCtx)).status,403);
 assert.equal((await h(new Request(pilotUrl),{...pilotCtx,deploy:{context:'production',published:true,id:'abcdefghijkl'}})).status,404);
});
test('operator sample claims once across concurrency, reads exact cached output and never retries changed content',async()=>{
 const store=mockStore();let count=0;const description='A complete description in the requested language.';
 const args={store,sample:pilotSample,clock:()=>new Date('2026-12-15T12:00:00Z'),translate:async j=>{count++;assert.equal(j.sourceText,pilotSample.source.sourceText);return description;}};
 const results=await Promise.all([translateOperatorSample(args),translateOperatorSample(args)]);
 assert.equal(count,1);assert.ok(results.some(x=>x.status==='translated'));
 assert.equal(await readOperatorTranslation(store,pilotSample),description);
 assert.equal((await translateOperatorSample(args)).status,'cached');
 const changed={...pilotSample,key:'b'.repeat(64)};
 assert.equal(await readOperatorTranslation(store,changed),null);
 assert.equal((await translateOperatorSample({...args,sample:changed})).status,'already-claimed');
 assert.equal(count,1);
});
test('operator POST uses existing shared quota and only authorized fixed target; cached repeat avoids Azure',async()=>{
 const maps=new Map();const getStoreFn=({name})=>{if(!maps.has(name))maps.set(name,mockStore());return maps.get(name);};
 const shared=getStoreFn({name:'azure-f0-quota-v1'});
 const {newFreeQuotaLedger}=await import('../shared/translations/free-quota.js');
 const clock=()=>new Date('2026-12-15T12:00:00Z');
 await shared.setJSON(FREE_QUOTA_KEY,newFreeQuotaLedger({subscriptionId:env.AZURE_SUBSCRIPTION_ID,initialCharacters:1049,now:clock()}),{onlyIfNew:true});
 let calls=0;
 const h=createOperatorDetailPreview({...auth,loadSamples:async()=>new Map([['smsticket',pilotSample]]),getStoreFn,clock,readEnv:n=>env[n],fetchImpl:async(url,init)=>{
  const u=new URL(url);
  if(u.hostname==='login.microsoftonline.com')return Response.json({token_type:'Bearer',access_token:'synthetic.token.0000000000'});
  if(u.hostname==='management.azure.com')return Response.json(u.pathname.endsWith('/listKeys')?{key1:env.AZURE_TRANSLATOR_KEY}:account);
  calls++;assert.deepEqual(JSON.parse(init.body),[{Text:pilotSample.source.sourceText}]);
  assert.equal(shared.map.get(FREE_QUOTA_KEY).data.days[0].characters,1049+pilotSample.source.sourceText.length);
  return Response.json([{translations:[{to:'en',text:'A complete translated description for the sample.'}]}]);
 }});
 const post=(url=pilotUrl)=>new Request(url,{method:'POST',headers:{origin,'x-ajsee-operator-translate':'one-real-partner-sample'}});
 assert.equal((await h(post(pilotUrl.replace('/en/','/de/')),pilotCtx)).status,409);
 assert.equal((await h(post(),pilotCtx)).status,200);
 const again=await h(post(),pilotCtx);assert.equal((await again.json()).status,'cached');assert.equal(calls,1);
 assert.ok(maps.has(PREVIEW_STORE));
});

test('operator detail ignores navigation query parameters on GET and HEAD but rejects them on POST before auth, storage or transport',async()=>{
 let reads=0;
 const h=createOperatorDetailPreview({readEnv:n=>env[n],loadSamples:async()=>{reads++;return new Map();},getUserFn:()=>assert.fail('auth'),getStoreFn:()=>assert.fail('store'),fetchImpl:()=>assert.fail('network')});
 for(const provider of ['smsticket','colosseumticket','ticketmaster']){
  const address=pilotUrl.replace('smsticket',provider)+(provider==='ticketmaster'?'?utm_source=chatgpt.com&utm_medium=referral':'?utm_source=chatgpt.com');
  for(const method of ['GET','HEAD']){
   const response=await h(new Request(address,{method}),pilotCtx);
   assert.equal(response.status,404);
   assert.equal((await response.json()).error,'sample-unavailable'); // reached read-only sample lookup
   assert.equal(response.headers.get('x-robots-tag'),'noindex, nofollow');
  }
  const rejected=await h(new Request(address,{method:'POST',headers:{origin,'x-ajsee-operator-translate':'one-real-partner-sample'}}),pilotCtx);
  assert.equal(rejected.status,404);assert.equal((await rejected.json()).error,'not-found');
 }
 assert.equal(reads,6);
});

import {JSDOM} from 'jsdom';
import {renderOperatorDetail} from '../shared/translations/operator-detail-preview.js';
test('operator detail uses standard AJSEE desktop and mobile header language dropdowns, retaining same provider and occurrence',async()=>{
 const langs=['cs','en','de','sk','pl','hu'];
 const now=new Date('2026-12-15T12:00:00Z');
 for(const provider of ['smsticket','colosseumticket','ticketmaster'])for(const lang of langs){
  const sample={...pilotSample,record:{baseline:{citySlug:'praha'},event:{id:provider+'-sample',partner:provider,slug:'akce-0123456789abcdef01234567',title:'Original event title',featured:true,category:'concert',status:'scheduled',startDate:'2027-01-10T19:00:00+01:00',venue:{name:'Test venue',city:'Praha',country:'CZ'},image:{url:'https://ajsee.cz/images/fallbacks/concert0.jpg',alt:''},tickets:'https://www.smsticket.cz/event?a_box=test',descriptions:{cs:'Původní úvod.'},partnerContent:{language:'cs',description:SMOKE_TEXT}}}};
  const shell='<html lang="'+lang+'"><head><!--AJSEE_EVENT_HEAD--></head><body><header class="site-header"><div class="header-inner"><nav class="main-nav"><ul></ul></nav><div class="menu-overlay-bg"></div></div></header><!--AJSEE_EVENT_BODY--></body></html>';
  const dom=new JSDOM(renderOperatorDetail(shell,sample,lang,null,now));
  try{
   const d=dom.window.document;
   assert.equal(d.querySelectorAll('[data-ate-language-switcher]').length,2);
   assert.equal(d.querySelectorAll('[data-ate-language]').length,0);
   assert.equal(d.querySelector('h1').textContent,'Original event title');
   assert.equal(d.querySelector('meta[name=robots]').content,'noindex, nofollow');
   for(const selector of ['.site-header .header-inner > .desktop-switcher','.site-header .main-nav > .mobile-switcher']){
    const wrapper=d.querySelector(selector);assert.ok(wrapper);
    const dropdown=wrapper.querySelector('details'),links=[...wrapper.querySelectorAll('a.lang-btn')];
    assert.equal(dropdown.open,false);dropdown.querySelector('summary').click();assert.equal(dropdown.open,true);
    assert.deepEqual(links.map(a=>a.getAttribute('href')),langs.map(l=>'/previews/ate-detail/'+provider+'/'+l+'/'));
    assert.equal(wrapper.querySelector('a[aria-current="page"]').dataset.lang,lang);
    assert.equal(wrapper.querySelector('summary img').getAttribute('alt'),'');
    dropdown.querySelector('summary').click();assert.equal(dropdown.open,false);
   }
  }finally{dom.window.close();}
 }
});

import {renderEventDetail} from '../scripts/event-detail-pilot.mjs';
test('catalog artwork attribution and accessible alt are localized without changing original image or title',()=>{
 const expected={"cs":["Propagační materiál poskytl {partner}.","Ilustrační grafika AJSEE – nikoli fotografie této akce.","Propagační vizuál: {title}"],"en":["Promotional material provided by {partner}.","Illustrative AJSEE artwork – not a photograph of this event.","Promotional artwork: {title}"],"de":["Werbematerial bereitgestellt von {partner}.","Illustrative AJSEE-Grafik – kein Foto dieser Veranstaltung.","Werbemotiv: {title}"],"sk":["Propagačný materiál poskytol {partner}.","Ilustračná grafika AJSEE – nejde o fotografiu tohto podujatia.","Propagačný vizuál: {title}"],"pl":["Materiały promocyjne udostępnione przez {partner}.","Grafika ilustracyjna AJSEE – nie jest to zdjęcie tego wydarzenia.","Grafika promocyjna: {title}"],"hu":["A promóciós anyagot a következő partner biztosította: {partner}.","Az AJSEE illusztrációja – nem az eseményről készült fénykép.","Promóciós grafika: {title}"]};
 const now=new Date('2026-12-15T12:00:00Z');
 for(const [lang,[credit,fallback,alt]] of Object.entries(expected))for(const [provider,seller] of [['smsticket','Ticket.cz'],['colosseumticket','ColosseumTicket'],['ticketmaster','Ticketmaster']])for(const providerArtwork of [true,false]){
  const title='Original title & name';
  const event={id:provider+'-credit',partner:provider,slug:'akce-0123456789abcdef01234567',title,featured:true,category:'concert',status:'scheduled',startDate:'2027-01-10T19:00:00+01:00',venue:{name:'Test venue',city:'Praha',country:'CZ'},image:{url:'https://ajsee.cz/images/fallbacks/concert0.jpg',alt:providerArtwork?'Propagační vizuál: '+title:'',providerArtwork},tickets:'https://www.smsticket.cz/event?a_box=test'};
  const dom=new JSDOM(renderEventDetail(event,{lang,now,catalog:true}));
  try{
   const d=dom.window.document;
   const normalize=s=>s.replace(/\u00a0/g,' ');
   assert.equal(normalize(d.querySelector('figcaption').textContent),providerArtwork?credit.replace('{partner}',seller):fallback);
   assert.equal(d.querySelector('.detail-image').getAttribute('alt'),providerArtwork?alt.replace('{title}',title):'');
   assert.equal(d.querySelector('.detail-image').getAttribute('src'),event.image.url);
   assert.equal(d.querySelector('h1').textContent,title);
   assert.equal(d.querySelector('.detail-cta').getAttribute('href'),event.tickets);
  }finally{dom.window.close();}
 }
});

import {operatorDemandSample} from '../shared/translations/operator-detail-preview.js';
import {runOperatorDemand} from '../shared/translations/operator-demand-client.js';
test('German pilot preserves legacy English slot and refuses Ticketmaster, native or other targets',async()=>{
 const base={...pilotSample,recipeVersion:'v1'};
 const de=operatorDemandSample(base,'de');assert.ok(de);assert.notEqual(de.key,base.key);
 assert.equal(operatorDemandSample(base,'pl'),null);
 assert.equal(operatorDemandSample({...base,source:{...base.source,partner:{...base.source.partner,de:'Existing German'}}},'de'),null);
 assert.equal(operatorDemandSample({...base,record:{event:{partner:'ticketmaster'}}},'de'),null);
 const store=mockStore(),clock=()=>new Date('2026-12-15T12:00:00Z');
 let calls=0;
 const translate=async j=>{calls++;return j.targetLanguage==='de'?'Eine vollständige Beschreibung auf Deutsch.':'A complete description in the requested language.';};
 for(const sample of [base,de])assert.equal((await translateOperatorSample({store,sample,translate,clock})).status,'translated');
 assert.equal(await readOperatorTranslation(store,base),'A complete description in the requested language.');
 assert.equal(await readOperatorTranslation(store,de),'Eine vollständige Beschreibung auf Deutsch.');
 assert.equal((await translateOperatorSample({store,sample:de,translate,clock})).status,'cached');
 assert.equal(calls,2);
});
test('German demand endpoint requires admin, explicit mode and exact current fingerprint; warm repeat calls no Azure',async()=>{
 const base={...pilotSample,recipeVersion:'v1'},de=operatorDemandSample(base,'de');
 const maps=new Map(),getStoreFn=({name})=>{if(!maps.has(name))maps.set(name,mockStore());return maps.get(name);};
 const shared=getStoreFn({name:'azure-f0-quota-v1'});
 const {newFreeQuotaLedger}=await import('../shared/translations/free-quota.js');
 const clock=()=>new Date('2026-12-15T12:00:00Z');
 await shared.setJSON(FREE_QUOTA_KEY,newFreeQuotaLedger({subscriptionId:env.AZURE_SUBSCRIPTION_ID,initialCharacters:5355,now:clock()}),{onlyIfNew:true});
 let calls=0;
 const h=createOperatorDetailPreview({...auth,loadSamples:async()=>new Map([['smsticket',base]]),getStoreFn,clock,readEnv:n=>env[n],fetchImpl:async(url,init)=>{
  const u=new URL(url);
  if(u.hostname==='login.microsoftonline.com')return Response.json({token_type:'Bearer',access_token:'synthetic.token.0000000000'});
  if(u.hostname==='management.azure.com')return Response.json(u.pathname.endsWith('/listKeys')?{key1:env.AZURE_TRANSLATOR_KEY}:account);
  calls++;assert.equal(u.searchParams.get('to'),'de');return Response.json([{translations:[{to:'de',text:'Eine vollständige Beschreibung auf Deutsch.'}]}]);
 }});
 const post=key=>new Request(pilotUrl.replace('/en/','/de/'),{method:'POST',headers:{origin,'x-ajsee-operator-translate':'one-missing-locale','x-ajsee-source-key':key}});
 assert.equal((await h(post('wrong'),pilotCtx)).status,409);assert.equal(calls,0);
 const result=await h(post(de.key),pilotCtx);assert.equal(result.status,200);assert.equal((await result.json()).description,'Eine vollständige Beschreibung auf Deutsch.');
 const cached=await h(post(de.key),pilotCtx);assert.equal((await cached.json()).translationCalls,0);assert.equal(calls,1);
});
test('browser demand is click-only in a fresh tab, requires admin and deduplicates; toggle restores exact original without transport',async()=>{
 for(const mode of ['anonymous','non-admin','ok','failure','cached']){
  const cached=mode==='cached';
  const dom=new JSDOM('<html lang="de"><section data-ate-translation-controls="1" data-ate-demand-key="abc" data-ate-loading="Lädt" data-ate-unavailable="Original bleibt" data-ate-sign-in="Bitte anmelden" data-ate-automatic="Automatisch" data-ate-original-label="Original" data-ate-translate-label="Übersetzen" data-ate-show-original="Original anzeigen" data-ate-show-translation="Übersetzung anzeigen"><p data-ate-description-status="'+(cached?'automatic':'original')+'">Original</p><button data-ate-translate-button hidden>Übersetzen</button><p id="ate-partner-text" lang="'+(cached?'de':'cs')+'">'+(cached?'Gespeichert':'Původní text.')+'</p>'+(cached?'<template data-ate-original><p lang="cs">Původní text.</p></template>':'')+'</section></html>',{url:pilotUrl.replace('/en/','/de/')+'?utm_source=test'});
  try{
   const win=dom.window,doc=win.document;
   // A new tab/device, or blocked sessionStorage, must not hide the control.
   assert.equal(win.sessionStorage.getItem('ajsee-ate-demand-test'),null);
   Object.defineProperty(win,'sessionStorage',{get(){throw Error('Storage unavailable');}});
   let authReads=0,calls=0;
   win.netlifyIdentity={currentUser:()=>{authReads++;return mode==='anonymous'?null:{app_metadata:{roles:[mode==='non-admin'?'editor':'admin']},jwt:async()=>'synthetic'};}};
   const args={win,doc,sleep:async()=>{},fetchFn:async(path,init)=>{calls++;assert.equal(path,'/previews/ate-detail/smsticket/de/');assert.equal(init.body,undefined);assert.equal(init.headers['X-AJSEE-Source-Key'],'abc');return mode==='failure'?Response.json({}, {status:503}):Response.json({status:'translated',targetLanguage:'de',description:'<b>Nur Text</b>'});}};
   runOperatorDemand(args);runOperatorDemand(args);
   assert.equal(calls,0);assert.equal(authReads,0);
   const button=doc.querySelector('button'),p=doc.querySelector('#ate-partner-text');
   assert.equal(button.hidden,false);
   button.click();
   if(!cached)button.click();
   await new Promise(resolve=>setImmediate(resolve));
   const denied=['anonymous','non-admin'].includes(mode);
   assert.equal(calls,cached||denied?0:1);
   assert.equal(doc.querySelector('section').hasAttribute('aria-busy'),false);
   if(denied){assert.equal(p.textContent,'Původní text.');assert.equal(doc.querySelector('[data-ate-description-status]').textContent,'Bitte anmelden');assert.equal(button.disabled,true);continue;}
   if(mode==='failure'){
    assert.equal(p.textContent,'Původní text.');assert.equal(button.disabled,true);button.click();assert.equal(calls,1);continue;
   }
   if(mode==='ok'){
    assert.equal(p.textContent,'<b>Nur Text</b>');assert.equal(p.children.length,0);assert.equal(p.lang,'de');
    button.click();
   }
   assert.equal(p.textContent,'Původní text.');assert.equal(p.lang,'cs');
   button.click();assert.equal(p.lang,'de');assert.equal(p.textContent,cached?'Gespeichert':'<b>Nur Text</b>');
   assert.equal(calls,cached?0:1);
  }finally{dom.window.close();}
 }
});

import {catalogPreviewBuild,catalogPreviewContext,catalogPreviewReadContext,INTEGRATION_PREVIEW_ORIGIN} from '../shared/translations/catalog-preview-context.js';
import {createCatalogTranslationPreview} from '../shared/translations/catalog-translation-preview.js';
import {catalogCacheSample} from '../shared/translations/catalog-translation-preview.js';
import {translationKey} from '../shared/event-details/city-translation-plan.js';
test('regular catalogue preview gate refuses other hosts, other deploys and production builds',()=>{
 assert.equal(catalogPreviewBuild({CONTEXT:'deploy-preview',REVIEW_ID:'377'}),true);
 assert.equal(catalogPreviewBuild({CONTEXT:'production',REVIEW_ID:'377'}),false);
 assert.equal(catalogPreviewBuild({CONTEXT:'deploy-preview',REVIEW_ID:'378'}),false);
 assert.equal(catalogPreviewBuild({CONTEXT:'deploy-preview',REVIEW_ID:'380'}),true);
 assert.equal(catalogPreviewBuild({CONTEXT:'production',REVIEW_ID:'380'}),false);
 assert.equal(catalogPreviewReadContext(new URL(INTEGRATION_PREVIEW_ORIGIN),pilotCtx),true);
 assert.equal(catalogPreviewContext(new URL(INTEGRATION_PREVIEW_ORIGIN),pilotCtx),false);
 assert.equal(catalogPreviewReadContext(new URL(INTEGRATION_PREVIEW_ORIGIN),{...pilotCtx,deploy:{...pilotCtx.deploy,published:true}}),false);
 assert.equal(catalogPreviewReadContext(new URL('https://deploy-preview-378--ajsee-demo.netlify.app'),pilotCtx),false);
 assert.equal(catalogPreviewContext(new URL(origin),pilotCtx),true);
 assert.equal(catalogPreviewContext(new URL('https://ajsee.cz'),pilotCtx),false);
 assert.equal(catalogPreviewContext(new URL(origin),{...pilotCtx,deploy:{...pilotCtx.deploy,published:true}}),false);
});
test('regular catalogue cache finds existing legacy English and German translations by fingerprint and shares exact new keys',async()=>{
 const store=mockStore(),now=new Date('2026-12-15T12:00:00Z'),snapshot={records:[]},fullSourcesById=new Map();
 const base={...pilotSample,recipeVersion:'v1'};
 for(const lang of ['en','de','pl','hu','sk']){
  const sample={...base,targetLanguage:lang,key:translationKey('smsticket','cs',base.source.sourceText,lang,'v1'),demandPilot:true};
  const description='A sufficiently long translated sample for '+lang+'.';
  if(['en','de'].includes(lang))await store.setJSON('sample-smsticket'+(lang==='de'?'-de':''),{status:'complete',key:sample.key,targetLanguage:lang,description},{onlyIfNew:true});
  const routed=await catalogCacheSample({sample,store,snapshot,fullSourcesById,now});
  assert.equal(routed.cacheSlot,['en','de'].includes(lang)?'sample-smsticket'+(lang==='de'?'-de':''):'detail-'+sample.key);
  if(['en','de'].includes(lang))assert.equal(await readOperatorTranslation(store,routed),description);
 }
});
test('regular catalogue renderer uses actual six locale routes and preserves existing editorial and native text',()=>{
 const record={slug:'akce-0123456789abcdef01234567',baseline:{citySlug:'praha'},event:{id:'smsticket-sample',partner:'smsticket',slug:'akce-0123456789abcdef01234567',title:'Original event title',featured:true,category:'concert',status:'scheduled',startDate:'2027-01-10T19:00:00+01:00',venue:{name:'Test venue',city:'Praha',country:'CZ'},image:{url:'https://ajsee.cz/images/fallbacks/concert0.jpg',alt:''},tickets:'https://www.smsticket.cz/event?a_box=test',descriptions:{cs:'Původní úvod.',pl:'Istniejący wstęp.'},partnerContent:{language:'cs',description:SMOKE_TEXT}}};
 const now=new Date('2026-12-15T12:00:00Z');
 for(const lang of ['cs','en','de','sk','pl','hu']){
  const shell='<html lang="'+lang+'"><head><!--AJSEE_EVENT_HEAD--></head><body><header class="site-header"><div class="header-inner"><nav class="main-nav"><ul></ul></nav></div></header><!--AJSEE_EVENT_BODY--></body></html>';
  const sample={...pilotSample,record,targetLanguage:lang,demandPilot:!['cs','sk'].includes(lang)};
  const dom=new JSDOM(renderOperatorDetail(shell,sample,lang,null,now,{catalogRoute:true}));
  try{
   const d=dom.window.document;
   assert.equal(d.querySelectorAll('[data-ate-language-switcher]').length,2);
   assert.equal(d.querySelector('.desktop-switcher a[data-lang="de"]').getAttribute('href'),'/de/udalosti/'+record.slug+'/');
   assert.equal(d.querySelector('h1').textContent,record.event.title);
   assert.equal(d.querySelector('meta[name=robots]').content,'noindex, nofollow');
   assert.equal(d.querySelector('link[rel=canonical]'),null);
   assert.equal(d.querySelector('.detail-cta').getAttribute('href'),record.event.tickets);
   if(sample.demandPilot){assert.equal(d.querySelector('[data-ate-demand-key]').dataset.ateCatalogDemand,'1');assert.equal(d.querySelector('[data-ate-translate-button]').hidden,true);assert.equal(d.querySelector('[data-ate-translate-button]').getAttribute('aria-controls'),'ate-partner-text');assert.ok(d.querySelector('#ate-partner-text'));assert.equal(d.querySelector('[data-ate-description-status]').textContent,d.querySelector('[data-ate-demand-key]').dataset.ateOriginalLabel);assert.ok(d.querySelector('[data-ate-demand-key]').dataset.ateSignIn);} 
   else assert.equal(d.querySelector('[data-ate-demand-key]'),null);
   if(lang==='pl')assert.ok(d.body.textContent.includes('Istniejący wstęp.'));
  }finally{dom.window.close();}
 }
});

import {installPreviewHeaderLanguages} from '../shared/translations/operator-detail-preview.js';
import {previewCatalogueNavigation} from '../scripts/audit-crawl-discovery.mjs';
test('static PR 377 navigation validates six exact links without declaring unindexed SEO alternates; production and corrupted menus fail closed',()=>{
 const slug='akce-0123456789abcdef01234567',path='/udalosti/'+slug+'/',url='https://ajsee.cz'+path;
 const env={CONTEXT:'deploy-preview',REVIEW_ID:'377'},targets=new Map([[path.slice(0,-1),url]]);
 const shell='<html lang="cs"><head><link rel="canonical" href="'+url+'"></head><body><header class="site-header"><div class="header-inner"><nav class="main-nav"></nav></div></header></body></html>';
 const html=installPreviewHeaderLanguages(shell,'smsticket','cs',slug,{staticPreview:true});
 const dom=new JSDOM(html);
 try{
  const d=dom.window.document;
  assert.equal(previewCatalogueNavigation(d,url,targets,env).get('de'),'https://ajsee.cz/de'+path);
  assert.equal(d.querySelectorAll('head link[hreflang]').length,0);
  assert.throws(()=>previewCatalogueNavigation(d,url,targets,{CONTEXT:'production',REVIEW_ID:'377'}));
  assert.throws(()=>previewCatalogueNavigation(d,url,targets,{CONTEXT:'deploy-preview',REVIEW_ID:'378'}));
  assert.throws(()=>previewCatalogueNavigation(d,url,new Map([...targets,['/de'+path.slice(0,-1),'https://ajsee.cz/de'+path]]),env));
  const link=d.querySelector('.desktop-switcher a[data-lang="de"]');
  const original=link.getAttribute('href');link.setAttribute('href','/de/udalosti/akce-000000000000000000000000/');
  assert.throws(()=>previewCatalogueNavigation(d,url,targets,env));link.setAttribute('href',original);
  const alternate=d.createElement('link');alternate.rel='alternate';alternate.hreflang='de';alternate.href='https://ajsee.cz/de'+path;d.head.append(alternate);
  assert.throws(()=>previewCatalogueNavigation(d,url,targets,env));alternate.remove();
  d.querySelector('.mobile-switcher').remove();assert.throws(()=>previewCatalogueNavigation(d,url,targets,env));
 }finally{dom.window.close();}
 const normal=new JSDOM(shell);try{
  assert.equal(previewCatalogueNavigation(normal.window.document,url,targets,{CONTEXT:'production'}),null);
  assert.throws(()=>previewCatalogueNavigation(normal.window.document,url,targets,env));
 }finally{normal.window.close();}
});

test('isolated Ticketmaster sample cannot bypass the regular catalogue language gate',async()=>{
 const h=createOperatorDetailPreview({readEnv:n=>env[n],getUserFn:async()=>({roles:['admin']}),verifyOriginFn:()=>{},loadSamples:async()=>assert.fail('read source'),getStoreFn:()=>assert.fail('store'),fetchImpl:()=>assert.fail('network')});
 const res=await h(new Request(pilotUrl.replace('smsticket','ticketmaster'),{method:'POST',headers:{origin,'x-ajsee-operator-translate':'one-real-partner-sample'}}),pilotCtx);
 assert.equal(res.status,409);assert.equal((await res.json()).error,'use-regular-catalogue');
});


import {resolveCityTitle} from '../shared/translations/city-title-localization.js';
test('preview display name changes H1 and metadata but retains original title in analytics and noindex',()=>{
 const original='Pokáč – akustický koncert';
 const record={slug:'akce-0123456789abcdef01234567',baseline:{citySlug:'praha'},event:{id:'smsticket-sample',partner:'smsticket',slug:'akce-0123456789abcdef01234567',title:original,featured:true,category:'concert',status:'scheduled',startDate:'2027-01-10T19:00:00+01:00',venue:{name:'Test venue',city:'Praha',country:'CZ'},image:{url:'https://ajsee.cz/images/fallbacks/concert0.jpg',alt:''},tickets:'https://www.smsticket.cz/event?a_box=test',descriptions:{cs:'Původní úvod.'},partnerContent:{language:'cs',description:SMOKE_TEXT}}};
 const now=new Date('2026-12-15T12:00:00Z'),lang='en';
 const shell='<html lang="en"><head><!--AJSEE_EVENT_HEAD--></head><body><header class="site-header"><div class="header-inner"><nav class="main-nav"></nav></div></header><!--AJSEE_EVENT_BODY--></body></html>';
 const sample={...pilotSample,record,targetLanguage:lang,demandPilot:true};
 const displayTitle=resolveCityTitle({original,provider:'smsticket',category:'concert'},lang);
 const dom=new JSDOM(renderOperatorDetail(shell,sample,lang,null,now,{catalogRoute:true,displayTitle}));
 try{
  const d=dom.window.document;
  assert.equal(d.querySelector('h1').textContent,displayTitle.title);
  assert.ok(d.title.startsWith(displayTitle.title));
  assert.ok(d.querySelector('meta[property="og:title"]').content.startsWith(displayTitle.title));
  assert.equal(d.querySelector('[data-original-title]').textContent,'Original title: '+original);
  assert.equal(d.querySelector('.detail-cta').dataset.eventTitle,original);
  assert.equal(d.querySelector('.detail-cta').getAttribute('href'),record.event.tickets);
  assert.equal(d.querySelector('meta[name=robots]').content,'noindex, nofollow');
  assert.equal(d.querySelector('script[type="application/ld+json"]'),null);
 }finally{dom.window.close();}
 assert.equal(record.event.title,original);
});


test('integration preview rejects write requests before authentication, assets or storage',async()=>{
 let calls=0; const never=()=>{calls++;throw Error('integration write reached protected work');};
 const h=createCatalogTranslationPreview({loadFullSources:never,getUserFn:never,getStoreFn:never,fetchImpl:never});
 const res=await h({request:new Request(INTEGRATION_PREVIEW_ORIGIN+'/en/udalosti/akce-123456789012345678901234/',{method:'POST'}),context:pilotCtx});
 assert.equal(res.status,404);assert.equal(calls,0);
});

test('operator claim and settlement fail closed or recover own lost acknowledgement',async()=>{
 for(const mode of ['claim-before','claim-lost','settle-before','settle-lost']){
  const store=mockStore(),original=store.set.bind(store);let calls=0;
  store.set=async(key,body,opts)=>{
   const stage=opts.onlyIfNew?'claim':'settle';
   if(mode===stage+'-before')throw Error('offline');
   const result=await original(key,body,opts);
   return mode===stage+'-lost'?{modified:false}:result;
  };
  const args={store,sample:pilotSample,clock:()=>new Date('2026-12-15T12:00:00Z'),translate:async()=>{calls++;return 'A complete description in the requested language.';}};
  if(mode==='settle-before')await assert.rejects(translateOperatorSample(args),/settlement uncertain/);
  else assert.equal((await translateOperatorSample(args)).status,mode==='claim-before'?'already-claimed':'translated');
  assert.equal(calls,mode==='claim-before'?0:1);
  if(mode!=='claim-before'){await translateOperatorSample(args);assert.equal(calls,1);}
 }
});
