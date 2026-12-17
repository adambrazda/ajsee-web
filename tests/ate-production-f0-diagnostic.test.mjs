import test from 'node:test';
import assert from 'node:assert/strict';
import {createProductionF0Diagnostic} from '../netlify/functions/ate-verify-f0.js';
const origin='https://ajsee.cz',url=origin+'/api/ate-verify-f0',id='synthetic-deploy-123';
const ctx={site:{name:'ajsee-demo'},deploy:{id,context:'production',published:true}};
const headers={origin,'x-ajsee-deploy-id':id,'x-ajsee-verify-f0':'arm-only'};
const req=(init={},address=url)=>new Request(address,{method:'POST',headers,...init});
const auth={getUserFn:async()=>({roles:['admin']}),verifyOriginFn:()=>{}};
const env={AJSEE_ATE_F0_DIAGNOSTIC:'true',AJSEE_TRANSLATION_ENABLED:'false',AZURE_TENANT_ID:'12345678-1234-1234-1234-123456789abc',AZURE_CLIENT_ID:'23456789-1234-1234-1234-123456789abc',AZURE_SUBSCRIPTION_ID:'34567890-1234-1234-1234-123456789abc',AZURE_CLIENT_SECRET:'synthetic-secret',AZURE_TRANSLATOR_KEY:'synthetic-key-00000000',AZURE_TRANSLATOR_REGION:'northeurope'};
const account={id:'/subscriptions/'+env.AZURE_SUBSCRIPTION_ID+'/resourceGroups/ajsee-services/providers/Microsoft.CognitiveServices/accounts/ajsee-translator',type:'Microsoft.CognitiveServices/accounts',kind:'TextTranslation',sku:{name:'F0'},location:'northeurope',properties:{provisioningState:'Succeeded'}};
test('F0 diagnostic rejects invalid context and requests before env or network',async()=>{
 const h=createProductionF0Diagnostic({...auth,readEnv:()=>assert.fail('env'),fetchImpl:()=>assert.fail('network')});
 for(const [r,c,status] of [[req(),{},404],[req(),{...ctx,deploy:{...ctx.deploy,published:false}},404],[req(),{...ctx,deploy:{...ctx.deploy,context:'deploy-preview'}},404],[req(),{...ctx,site:{name:'other'}},404],[req({},url+'?x=1'),ctx,404],[req({},'https://other.example/api/ate-verify-f0'),ctx,404],[req({method:'GET'}),ctx,405],[req({method:'HEAD'}),ctx,405],[req({body:'{}'}),ctx,403],[req({headers:{...headers,origin:'https://other.example'} }),ctx,403],[req({headers:{...headers,'x-ajsee-deploy-id':'wrong'}}),ctx,403],[req({headers:{...headers,'x-ajsee-verify-f0':'translate'}}),ctx,403],[req({headers:{...headers,'sec-fetch-site':'cross-site'}}),ctx,403]])assert.equal((await h(r,c)).status,status);
});
test('F0 diagnostic requires administrator and verified origin',async()=>{
 for(const a of [{getUserFn:async()=>null},{getUserFn:async()=>({roles:['editor']})},{verifyOriginFn:()=>{throw Error('origin');}}]){
  const h=createProductionF0Diagnostic({...auth,...a,readEnv:()=>assert.fail('env'),fetchImpl:()=>assert.fail('network')});
  assert.equal((await h(req(),ctx)).status,403);
 }
});
test('F0 diagnostic defaults off and rejects enabled or malformed feature flags',async()=>{
 for(const [key,value,status] of [['AJSEE_ATE_F0_DIAGNOSTIC',undefined,404],['AJSEE_TRANSLATION_ENABLED',undefined,409],['AJSEE_TRANSLATION_ENABLED','true',409],...['AJSEE_ATE_DEMAND_ENABLED','AJSEE_ATE_MIGRATE_V2','VITE_GTM_ENABLED','VITE_META_CONSENT_REQUIRED'].flatMap(k=>[[k,'true',409],[k,'unexpected',409]])]){
  const h=createProductionF0Diagnostic({...auth,readEnv:n=>n===key?value:env[n],fetchImpl:()=>assert.fail('network')});
  assert.equal((await h(req(),ctx)).status,status);
 }
});
test('F0 diagnostic makes exactly four management calls and exposes no secrets',async()=>{
 const calls=[];const sequence=[{token_type:'Bearer',access_token:'synthetic.token.0000000000'},account,{key1:env.AZURE_TRANSLATOR_KEY},account];
 const h=createProductionF0Diagnostic({...auth,readEnv:n=>env[n],fetchImpl:async(u,init)=>{calls.push([new URL(u).hostname,init.method]);assert.equal(init.redirect,'error');return Response.json(sequence.shift());}});
 const r=await h(req(),ctx);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal(r.headers.get('x-robots-tag'),'noindex, nofollow');
 assert.deepEqual(await r.json(),{ok:true,sku:'F0',region:'northeurope',kind:'TextTranslation',keyMatches:true,translationCalls:0,deployId:id});
 assert.deepEqual(calls,[['login.microsoftonline.com','POST'],['management.azure.com','GET'],['management.azure.com','POST'],['management.azure.com','GET']]);
});
test('F0 diagnostic fails closed on paid SKU, mismatched key, changed SKU and transport failure',async()=>{
 for(const sequence of [[{token_type:'Bearer',access_token:'synthetic.token.0000000000'},{...account,sku:{name:'S1'}}],[{token_type:'Bearer',access_token:'synthetic.token.0000000000'},account,{key1:'different-key-00000000'}],[{token_type:'Bearer',access_token:'synthetic.token.0000000000'},account,{key1:env.AZURE_TRANSLATOR_KEY},{...account,sku:{name:'S1'}}],[]]){
  const h=createProductionF0Diagnostic({...auth,readEnv:n=>env[n],fetchImpl:async u=>{assert.ok(['login.microsoftonline.com','management.azure.com'].includes(new URL(u).hostname));if(!sequence.length)throw Error(env.AZURE_CLIENT_SECRET);return Response.json(sequence.shift());}});
  const r=await h(req(),ctx);assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:'azure-verification-unavailable',translationCalls:0});
 }
});
