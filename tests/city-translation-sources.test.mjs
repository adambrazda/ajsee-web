import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { providerLanguage } from '../shared/translations/source-language.js';
import { buildSmsticketPayload } from '../scripts/sync-smsticket-events.mjs';
import { mapTicketmasterEvent } from '../src/adapters/ticketmaster.js';
import { normalizeProviderDescriptions,auditNormalizedDescriptions } from '../scripts/normalize-translation-sources.mjs';
import { previewDescriptionPath,writePreviewDescriptions,readPreviewDescriptions } from '../scripts/ate-preview-source.mjs';
test('Ticketmaster metadata is independent of requested UI language; other source languages stay distinct',()=>{
 const dom=new JSDOM('');
 try{
  const row=mapTicketmasterEvent({id:'1',name:'Concert',locale:'fr-FR',info:'Un concert en France'},'de');
  assert.equal(row.description.de,'Un concert en France');
  assert.equal(row.descriptionSourceLanguage,'fr');
  const n=normalizeProviderDescriptions(row,dom.window.document);
  assert.equal(n.sourceLanguage,'fr');assert.equal(n.variants.de,undefined);
  assert.equal(normalizeProviderDescriptions(mapTicketmasterEvent({id:'2',name:'Concert',info:'Unknown'},'cs'),dom.window.document).sourceLanguage,'und');
  assert.equal(providerLanguage('*'),'und');assert.equal(providerLanguage('en-US'),'en');
 }finally{dom.window.close();}
});
test('all available native variants and full source survive without truncating or rewriting legacy feeds',()=>{
 const dom=new JSDOM('');
 try{
  const long='Dlouhý popis '.repeat(400).trim()+' KONEC';
  const row={id:'smsticket-1',partner:'smsticket',description:{cs:'Excerpt'}};
  const n=normalizeProviderDescriptions(row,dom.window.document,{fullSmsRaw:'<p>'+long+'</p><script>bad()</script>'});
  assert.equal(n.sourceText,long);assert.equal(n.completeness,'fresh-full-import');assert.equal(row.description.cs,'Excerpt');
  assert.equal(normalizeProviderDescriptions(row,dom.window.document).completeness,'legacy-excerpt-or-unverified');
  const multi=normalizeProviderDescriptions({partner:'colosseumticket',description:{cs:'Česky',sk:'Slovensky',en:'English'}},dom.window.document);
  assert.deepEqual(multi.variants,{cs:'Česky',sk:'Slovensky',en:'English'});
  assert.equal(normalizeProviderDescriptions({partner:'colosseumticket',description:{cs:'a'.repeat(100001)}},dom.window.document).oversized,true);
 }finally{dom.window.close();}
});
test('preview handoff matches fresh feed and is removed after reading; production cannot open it',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'ate-test-')),file=join(dir,'private.json');
 try{
  assert.equal(previewDescriptionPath({CONTEXT:'production',DEPLOY_ID:'abcdefghijkl'}),null);
  const feed={lastSyncStatus:'ok',syncedAt:'stamp',events:[{id:'smsticket-1'}]};
  await writePreviewDescriptions(file,'stamp',[['smsticket-1','Full description']]);
  assert.equal((await readPreviewDescriptions(file,feed)).get('smsticket-1'),'Full description');
  assert.equal((await readPreviewDescriptions(file,feed)).size,0);
  await writePreviewDescriptions(file,'old',[['smsticket-1','Stale']]);
  assert.equal((await readPreviewDescriptions(file,feed)).size,0);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('normalization audit contains aggregate counts only, never provider text or translation requests',()=>{
 const text='private source text';
 const a=auditNormalizedDescriptions({ticketmaster:{events:[{partner:'ticketmaster',description:{cs:text},catalogSourceLanguage:'it'}]}});
 assert.equal(a.providers.ticketmaster.otherSourceLanguage,1);
 assert.equal(a.providers.ticketmaster.sourceLanguages.it,1);
 assert.equal(a.paidRequests,0);assert.equal(JSON.stringify(a).includes(text),false);
});

test('real SMS import captures original description without enlarging or changing public payload',()=>{
 const raw='Text události '.repeat(200).trim()+' KONEC';
 const xml='<events><event><id>1</id><name>Concert 1</name><description>'+raw+'</description><booking_url>https://www.smsticket.cz/vstupenky/1</booking_url><dates><start_date>2099-01-01</start_date><start_time>19:00</start_time></dates><place><city>Brno</city></place></event></events>';
 const options={minimumEvents:1,syncedAt:'2026-12-15T12:00:00Z'};
 const original=buildSmsticketPayload(xml,options);let captured;
 const result=buildSmsticketPayload(xml,{...options,captureFullDescriptions:rows=>{captured=rows;}});
 assert.deepEqual(result,original);assert.equal(captured[0][0],'smsticket-1');assert.equal(captured[0][1],raw);
 assert.ok(result.events[0].description.cs.length<=901);assert.equal(result.events[0].description.cs.includes('KONEC'),false);
});
