import test from 'node:test';
import assert from 'node:assert/strict';
import { localLanguageCandidate } from '../shared/translations/local-language-candidate.js';
import { createAzureF0Translator } from '../shared/translations/azure-f0.js';
import { auditNormalizedDescriptions } from '../scripts/normalize-translation-sources.mjs';
const samples={
 cs:'Přijďte na jedinečný hudební večer, během kterého se můžete těšit na nejznámější skladby. Návštěvníci uslyšíte představení, které přinese zážitek.',
 sk:'Príďte na jedinečný hudobný večer, počas ktorého sa môžete tešiť na najznámejšie skladby. Návštevníci zažijete predstavenie, ktoré prinesie zážitok.',
 en:'Enjoy the unforgettable evening with your friends and family. The performance will feature music from their favourite composers throughout this concert. Tickets are available.',
 de:'Erleben Sie einen unvergesslich schönen Abend mit der Musik und dem Orchester. Die Besucher können sich auf eine Vorstellung für die ganze Familie freuen.',
 pl:'Zapraszamy na niezapomniany wieczór oraz muzyczny występ, podczas którego publiczność będzie mogła usłyszeć utwory. Bilety na wydarzenie już dostępne.',
 hu:'Várjuk a közönség minden tagját, hogy egy felejthetetlen zenei élmény részese legyen. Az előadás során és az este folyamán jegyek számára lehetőség nyílik.'
};
test('local detector proposes six languages but abstains from short, ambiguous and mixed input',()=>{
 for(const [language,text] of Object.entries(samples))assert.equal(localLanguageCandidate(text).language,language,language);
 assert.equal(localLanguageCandidate('ABBA 2027').language,'und');
 assert.equal(localLanguageCandidate('concert '.repeat(60)).language,'und');
 assert.equal(localLanguageCandidate(samples.en.repeat(12)+' '+samples.de.repeat(12)).language,'und');
});
test('TM pseudo-locale remains unverified; preview counts candidates separately and never changes native coverage',()=>{
 const rows=[{partner:'ticketmaster',description:{cs:samples.en},catalogSourceLanguage:'tm'},{partner:'ticketmaster',description:{cs:samples.de},catalogSourceLanguage:'de'},{partner:'ticketmaster',description:{cs:'ABBA'},catalogSourceLanguage:'tm'}];
 const a=auditNormalizedDescriptions({ticketmaster:{events:rows}});
 assert.equal(a.providers.ticketmaster.unknownLanguage,2);
 assert.equal(a.providers.ticketmaster.nativeVariants,1);
 assert.deepEqual(a.providers.ticketmaster.localCandidates,{en:1,und:1});
 assert.equal(JSON.stringify(a).includes(samples.en),false);
});
const job={sourceLanguage:'cs',targetLanguage:'de',sourceText:samples.cs};
const proof={sku:'F0',kind:'TextTranslation',region:'westeurope',key:'test-only-key'};
const output='Ein außergewöhnlicher Abend voller Musik und einer wunderbaren Vorstellung.';
const mockResponse=(value,status=200)=>new Response(JSON.stringify(value),{status});
test('F0 adapter requires verification, rejects paid or unavailable quota before transport',async()=>{
 assert.throws(()=>createAzureF0Translator(),/Missing/);
 const fail=()=>{throw Error('unexpected network or reservation');};
 for(const sku of ['S1',undefined]){
  const t=createAzureF0Translator({verifyFreeResource:async()=>({...proof,sku}),reserveFreeCharacters:fail,fetchImpl:fail});
  await assert.rejects(t.translate(job),/Free resource not verified/);
 }
 const t=createAzureF0Translator({verifyFreeResource:async()=>proof,reserveFreeCharacters:async()=>false,fetchImpl:fail});
 await assert.rejects(t.translate(job),/Free quota unavailable/);
});
test('F0 adapter sends only one source text and requested locale after shared reservation',async()=>{
 let calls=0,reserved=0;
 const t=createAzureF0Translator({verifyFreeResource:async()=>proof,reserveFreeCharacters:async({characters})=>{reserved+=characters;return true;},fetchImpl:async(url,init)=>{
  calls++;assert.equal(url.origin,'https://api.cognitive.microsofttranslator.com');assert.equal(url.searchParams.get('from'),'cs');assert.deepEqual(url.searchParams.getAll('to'),['de']);assert.equal(init.redirect,'error');assert.deepEqual(JSON.parse(init.body),[{Text:job.sourceText}]);assert.equal(reserved,job.sourceText.length);return mockResponse([{translations:[{to:'de',text:output}]}]);
 }});
 assert.equal(await t.translate({...job,provider:'ticketmaster',privateMetadata:'never send'}),output);assert.equal(calls,1);
});
test('quota/error/wrong locale/timeout fail closed, never retry or switch provider',async()=>{
 for(const value of [()=>mockResponse({},429),()=>mockResponse([{translations:[{to:'en',text:output}]}]),()=>new Promise(()=>{})]){
  let calls=0,reservations=0;
  const t=createAzureF0Translator({verifyFreeResource:async()=>proof,reserveFreeCharacters:async()=>{reservations++;return true;},fetchImpl:()=>{calls++;return value();},timeoutMs:100});
  await assert.rejects(t.translate(job),/F0 translation/);assert.equal(calls,1);assert.equal(reservations,1);
 }
});

test('long full description is sent once without truncation and reserves exact UTF-16 length',async()=>{
 const sourceText=(samples.cs+' ').repeat(40).trim()+' KONEC';
 const result=(output+' ').repeat(60).trim()+' ENDE';
 let calls=0,reserved=0;
 const t=createAzureF0Translator({verifyFreeResource:async()=>proof,reserveFreeCharacters:async({characters})=>{reserved=characters;return true;},fetchImpl:async(url,init)=>{calls++;assert.equal(reserved,sourceText.length);assert.deepEqual(JSON.parse(init.body),[{Text:sourceText}]);return mockResponse([{translations:[{to:'de',text:result}]}]);}});
 assert.ok(sourceText.length>2000&&result.length>4000);
 assert.equal(await t.translate({...job,sourceText}),result);
 await assert.rejects(t.translate({...job,sourceText:'a'.repeat(20001)}),/Invalid translation input/);
 assert.equal(calls,1);
});


import { ticketmasterSourceEligibility } from '../shared/translations/local-language-candidate.js';
const tmSource=(language,text,evidence='provider-event-locale')=>({sourceLanguage:language,sourceText:text,partner:{[language]:text},sourceEvidence:{[language]:evidence}});
test('Ticketmaster preview requires provider locale and conservative full-text agreement; six supported languages retain exact source',()=>{
 for(const [language,text] of Object.entries(samples))assert.equal(ticketmasterSourceEligibility(tmSource(language,text)).eligible,true,language);
 for(const source of [
  tmSource('en',samples.cs),tmSource('tm',samples.en),tmSource('und',samples.en),tmSource('fr',samples.en),
  tmSource('en',samples.en,'provider-feed-label'),tmSource('en','Concert tickets'),
  {...tmSource('en',samples.en),partner:{en:'different'}},
  tmSource('en',samples.en+' — '+samples.sk),
  tmSource('en',samples.en+' — Vstup pre držiteľov preukazu ZŤP a sprievod.'),
  tmSource('en',samples.en+' — VIP'),
  tmSource('en',samples.en.repeat(85)+' '+samples.de),
  tmSource('en',samples.en+' '.repeat(20001))
 ])assert.equal(ticketmasterSourceEligibility(source).eligible,false,JSON.stringify(source).slice(0,160));
 assert.equal(ticketmasterSourceEligibility(tmSource('en',samples.en+' — '+samples.en)).eligible,true);
});
