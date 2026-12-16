import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveExistingDescription,validateTranslationDemands } from '../shared/translations/demand.js';
test('resolution preserves exact existing text in editorial > partner > validated cache order',()=>{
 const input={targetLanguage:'de',editorial:{de:'  Editorial original  '},partner:{de:'Partner'},cached:'Cache'};
 assert.deepEqual(resolveExistingDescription(input),{status:'editorial',description:'  Editorial original  '});
 assert.deepEqual(resolveExistingDescription({...input,editorial:{}}),{status:'native',description:'Partner'});
 assert.deepEqual(resolveExistingDescription({...input,editorial:{},partner:{}}),{status:'cached',description:'Cache'});
 assert.equal(resolveExistingDescription({...input,editorial:{},partner:{},cached:null}),null);
});
test('demand schema rejects source injection, unsupported locales and excessive batches',()=>{
 const item={id:'ticketmaster-123',targetLanguage:'de'};
 assert.equal(validateTranslationDemands([item,item]).get(item.id).size,1);
 for(const bad of [[{...item,text:'untrusted'}],[{...item,targetLanguage:'xx'}],Array(51).fill(item)])assert.throws(()=>validateTranslationDemands(bad));
});
