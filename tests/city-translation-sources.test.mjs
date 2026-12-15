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

import { readFile } from 'node:fs/promises';
import { planPartnerContent } from '../scripts/prepare-city-partner-content.mjs';
import { buildCityDetailRecords } from '../shared/event-details/city-detail-publication.js';
import { buildFullSourcePreview } from '../scripts/build-full-source-preview.mjs';
import { readFullSourceBundle } from '../shared/translations/full-source-bundle.js';
const sourceNow=new Date('2026-12-15T12:00:00Z'),sourceDeploy='abcdefghijkl',sourceStamp=sourceNow.toISOString();
const fullText='Večer nabídne živou hudbu a pestrý program. Návštěvníci uslyší známé skladby v podání hudebního souboru, který představí také další část svého repertoáru v samostatném koncertním vystoupení. '.repeat(20).trim()+' KONEC';
function sourceFixture(){
 const providers=['smsticket','colosseumticket','ticketmaster'];
 const item={id:'smsticket-full-1',provider:'smsticket',city:'praha',country:'CZ',actualCity:'Praha',venue:'Sál',title:'Koncert test',category:'concert',date:'2027-01-10',time:'19:00',startDate:'2027-01-10T19:00:00+01:00',observedAt:sourceStamp,tickets:'https://www.smsticket.cz/event?a_box=test',price:null};
 const city={slug:'praha',sources:Object.fromEntries(providers.map(p=>[p,sourceStamp])),items:[item]};
 const rights={version:1,productionEnabled:false,ownerConfirmed:true,confirmedAt:sourceStamp,providers:Object.fromEntries(providers.map(p=>[p,{descriptions:true,artwork:true}]))};
 const feeds={smsticket:{events:[{id:item.id,partner:item.provider,description:{cs:fullText.slice(0,800)},image:'https://www.smsticket.cz/cdn/events/a.jpg'}]},colosseumticket:{events:[]},ticketmaster:{events:[]}};
 const material=planPartnerContent([city],feeds,rights,sourceNow);
 const manifest={version:2,enabled:true,entries:material.entries};
 const snapshot=buildCityDetailRecords(manifest,[city],sourceNow,{partnerContentById:material.byId});
 return {manifest,snapshot,feeds,fullSms:new Map([[item.id,fullText]]),now:sourceNow,deployId:sourceDeploy,id:item.id};
}
test('private source preview links the complete text to current approved identity without changing catalogue',async()=>{
 const x=sourceFixture(),before=JSON.stringify(x.snapshot),dir=await mkdtemp(join(tmpdir(),'ate-full-'));
 try{
  const result=await buildFullSourcePreview({...x,dir});
  assert.equal(result.linked,1);assert.equal(result.long,1);assert.equal(result.translationCalls,0);assert.equal(JSON.stringify(x.snapshot),before);assert.equal(JSON.stringify(result).includes('KONEC'),false);
  const bundle=JSON.parse(await readFile(join(dir,'sources.json'),'utf8'));
  const verified=readFullSourceBundle({...x,bundle});
  assert.equal(verified.get(x.id).sourceText,fullText);
  assert.throws(()=>readFullSourceBundle({...x,bundle,deployId:'otherdeployment'}),/mismatch/);
  assert.throws(()=>readFullSourceBundle({...x,bundle,snapshot:{...x.snapshot,extra:true}}),/mismatch/);
  assert.throws(()=>readFullSourceBundle({...x,bundle:{...bundle,rows:[{...bundle.rows[0],approvedContentHash:'bad'}]}}),/Invalid private source/);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('private source preview refuses missing complete SMS, duplicate source and changed approved text',async()=>{
 for(const scenario of ['missing','duplicate','changed']){
  const x=sourceFixture(),dir=await mkdtemp(join(tmpdir(),'ate-full-'));
  if(scenario==='missing')x.fullSms.clear();
  if(scenario==='duplicate')x.feeds.smsticket.events.push(x.feeds.smsticket.events[0]);
  if(scenario==='changed')x.feeds.smsticket.events[0].description.cs+=' Changed';
  try{assert.equal((await buildFullSourcePreview({...x,dir})).linked,0);}
  finally{await rm(dir,{recursive:true,force:true});}
 }
});

import {productionPreparationBuild,fullSourcePreparationBuild} from '../shared/translations/catalog-preview-context.js';
test('production source preparation is explicit, main-only and deploy-bound; preview is preserved',()=>{
 const env={CONTEXT:'production',BRANCH:'main',DEPLOY_ID:'abcdefghijkl',AJSEE_ATE_PREPARE_PRODUCTION:'true'};
 assert.equal(productionPreparationBuild(env),true);
 assert.ok(previewDescriptionPath(env));
 for(const bad of [{...env,AJSEE_ATE_PREPARE_PRODUCTION:'false'},{...env,BRANCH:'feature'},{...env,DEPLOY_ID:'bad'},{...env,CONTEXT:'branch-deploy'}]){
  assert.equal(productionPreparationBuild(bad),false);assert.equal(previewDescriptionPath(bad),null);
 }
 assert.equal(fullSourcePreparationBuild({CONTEXT:'deploy-preview'}),true);
});
