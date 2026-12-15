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
