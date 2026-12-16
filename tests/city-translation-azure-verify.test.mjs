import test from 'node:test';
import assert from 'node:assert/strict';
import {createAzureF0Verifier} from '../shared/translations/azure-f0-verify.js';
import {createAzureF0Translator} from '../shared/translations/azure-f0.js';
const cfg={tenantId:'12345678-1234-1234-1234-123456789abc',clientId:'23456789-1234-1234-1234-123456789abc',subscriptionId:'34567890-1234-1234-1234-123456789abc',clientSecret:'synthetic-secret',key:'synthetic-key-00000000',region:'northeurope'};
const id='/subscriptions/'+cfg.subscriptionId+'/resourceGroups/ajsee-services/providers/Microsoft.CognitiveServices/accounts/ajsee-translator';
const account={id,type:'Microsoft.CognitiveServices/accounts',kind:'TextTranslation',sku:{name:'F0'},location:'northeurope',properties:{provisioningState:'Succeeded'}};
const token={token_type:'Bearer',access_token:'synthetic.token.0000000000'};
const res=(body,status=200)=>new Response(JSON.stringify(body),{status});
function mock(sequence){
 const calls=[];
 return {calls,fetchImpl:async(url,init)=>{calls.push({url,init});const v=sequence.shift();if(v instanceof Error)throw v;return res(v);}};
}
test('live verifier binds configured key to same resource, validates F0 twice and never caches proof',async()=>{
 const m=mock([token,account,{key1:'other-key-0000000000',key2:cfg.key},account,token,{...account,sku:{name:'S1'}}]);
 const verify=createAzureF0Verifier({...cfg,fetchImpl:m.fetchImpl});
 assert.deepEqual(await verify(),{sku:'F0',kind:'TextTranslation',key:cfg.key,region:cfg.region});
 assert.equal(m.calls[0].url,'https://login.microsoftonline.com/'+cfg.tenantId+'/oauth2/v2.0/token');
 assert.equal(new URLSearchParams(m.calls[0].init.body).get('scope'),'https://management.azure.com/.default');
 assert.equal(m.calls[1].url,'https://management.azure.com'+id+'?api-version=2025-06-01');
 assert.equal(m.calls[2].url,'https://management.azure.com'+id+'/listKeys?api-version=2025-06-01');
 assert.equal(m.calls[2].init.method,'POST');
 assert.equal(m.calls[3].init.method,'GET');
 assert.ok(m.calls.every(c=>c.init.redirect==='error'));
 await assert.rejects(verify(),/verification unavailable/);
 assert.equal(m.calls.length,6);
});
test('paid, wrong resource, wrong region, kind, status and disabled local auth stop before listing keys',async()=>{
 for(const bad of [{...account,sku:{name:'S1'}},{...account,id:id+'-other'},{...account,location:'westeurope'},{...account,kind:'CognitiveServices'},{...account,properties:{provisioningState:'Creating'}},{...account,properties:{provisioningState:'Succeeded',disableLocalAuth:true}}]){
  const m=mock([token,bad]);
  await assert.rejects(createAzureF0Verifier({...cfg,fetchImpl:m.fetchImpl})(),/verification unavailable/);
  assert.equal(m.calls.length,2);
 }
});
test('wrong key or SKU change during verification prevents translation and quota reservation',async()=>{
 for(const seq of [[token,account,{key1:'other-key-0000000000'}],[token,account,{key1:cfg.key},{...account,sku:{name:'S1'}}]]){
  const m=mock(seq);
  const t=createAzureF0Translator({verifyFreeResource:createAzureF0Verifier({...cfg,fetchImpl:m.fetchImpl}),reserveFreeCharacters:()=>assert.fail('quota'),fetchImpl:()=>assert.fail('translation')});
  await assert.rejects(t.translate({sourceLanguage:'cs',targetLanguage:'en',sourceText:'Přijďte na koncert.'}),/verification unavailable/);
 }
});
test('invalid configuration and unauthorized or malformed ARM responses fail closed without leaking secrets',async()=>{
 for(const bad of [{tenantId:'common'},{subscriptionId:'../wrong'},{region:'westeurope'},{key:''},{clientSecret:''}]){
  assert.throws(()=>createAzureF0Verifier({...cfg,...bad,fetchImpl:()=>assert.fail('network')}),/configuration/);
 }
 for(const v of [()=>res({},403),()=>res({token_type:'Bearer'}),()=>{throw Error(cfg.clientSecret);},()=>new Promise(()=>{})]){
  let calls=0;
  const verify=createAzureF0Verifier({...cfg,timeoutMs:100,fetchImpl:()=>{calls++;return v();}});
  await assert.rejects(verify(),{message:'Azure F0 verification unavailable'});
  assert.equal(calls,1);
 }
});
