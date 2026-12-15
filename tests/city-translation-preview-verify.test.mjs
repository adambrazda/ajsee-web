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
