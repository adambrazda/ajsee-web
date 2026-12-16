import test from 'node:test';
import assert from 'node:assert/strict';
import { auditTranslationInventory } from '../scripts/audit-translation-inventory.mjs';
test('inventory deduplicates per provider, preserves variants, counts code points, and never logs source text',()=>{
 const text='Příliš žluťoučký kůň 🎭';
 const row=(id,description)=>({id,partner:'smsticket',description});
 const feeds={smsticket:{events:[row('a',{cs:text,en:'English'}),row('b',{cs:text}),row('c',{}),row('a',{cs:'duplicate'})]},colosseumticket:{events:[{id:'d',partner:'colosseumticket',description:{cs:text,sk:'Slovenský text'}}]},ticketmaster:{events:[{id:'e',partner:'ticketmaster',description:{cs:'Actual German'},catalogSourceLanguage:'de'},{id:'f',partner:'ticketmaster',description:{cs:'Unknown source'}}]}};
 const audit=auditTranslationInventory(feeds),p=audit.providers;
 assert.equal(p.smsticket.uniqueKnownDescriptions,1);
 assert.equal(p.smsticket.missingTranslationJobs,5);
 assert.equal(p.smsticket.estimatedTargetCharacters,Array.from(text).length*5);
 assert.equal(p.smsticket.nativeCoverage.en,1);
 assert.equal(p.smsticket.missingDescription,1);
 assert.equal(p.smsticket.invalidOrDuplicate,1);
 assert.equal(p.colosseumticket.missingTranslationJobs,4);
 assert.equal(p.ticketmaster.sourceLanguages.de,1);
 assert.equal(p.ticketmaster.sourceLanguages.cs,0);
 assert.equal(p.ticketmaster.unknownSourceLanguage,1);
 assert.equal(p.ticketmaster.scope,'bounded-six-city-sample');
 assert.equal(audit.paidRequests,0);
 assert.equal(JSON.stringify(audit).includes(text),false);
});
test('inventory distinguishes missing feed, unknown text and long descriptions without truncating',()=>{
 const p=auditTranslationInventory({smsticket:{events:[{id:'a',partner:'smsticket',description:{cs:'a'.repeat(2001)}}]}}).providers;
 assert.equal(p.smsticket.over2000Characters,1);
 assert.equal(p.smsticket.uniqueKnownSourceCharacters,2001);
 assert.equal(p.colosseumticket.available,false);
});
