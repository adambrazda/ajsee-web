import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { catalogSlug } from '../shared/event-details/catalog-cohort.js';
import { detailPath, ORIGIN } from '../shared/event-details/state.js';
import { planDiscovery, renderDiscovery, verifyDiscoverySitemap, DISCOVERY_ROOT } from '../scripts/build-catalog-discovery-preview.mjs';
const now=new Date('2026-12-14T22:00:00Z');
const current={title:'Koncert',city:'Praha',venue:'Sál',date:'2027-01-10',time:'19:00',category:'concert'};
const row={id:'smsticket-test',partner:'smsticket',title:{cs:current.title},date:current.date,time:current.time,datetime:current.date+'T'+current.time+':00',location:{city:'Praha',country:'CZ'},venue:{name:'Sál',city:'Praha'},categories:['Hudba'],category:'music'};
const entry={id:row.id,provider:row.partner,slug:catalogSlug(row.id),proposedPath:detailPath(catalogSlug(row.id)),baseline:current,current,state:'unchanged',reviewFlags:[],publicationApproved:false};
const report={mode:'review-only',publicationApproved:false,sources:{smsticket:now.toISOString(),colosseumticket:now.toISOString()},entries:[entry]};
const feeds={smsticket:{events:[row]},colosseumticket:{events:[]}};
const pages=[{slug:'koncerty-praha',title:'Koncerty v Praze',city:'Praha',category:'concert'}];
test('discovery rehearsal uses native preview links and no public sitemap additions',()=>{
  const plan=planDiscovery(report,feeds,pages,now);
  assert.equal(plan.candidates.length,1);
  assert.equal(plan.landings[0].items.length,1);
  assert.equal(plan.unlinkedByLanding.length,0);
  assert.deepEqual(plan.publicSitemapAdditions,[]);
  for(const page of renderDiscovery(plan)){
    const dom=new JSDOM(page.html);
    try{
      const doc=dom.window.document;
      assert.equal(doc.querySelector('meta[name=robots]').content,'noindex, nofollow');
      assert.equal(doc.querySelector('link[rel=canonical]'),null);
      assert.equal(doc.querySelectorAll('script').length,0);
      assert.ok(doc.querySelector('a[href="'+plan.candidates[0].previewPath+'"]'));
      assert.ok([...doc.querySelectorAll('a')].every(a=>a.getAttribute('href').startsWith('/previews/')));
    }finally{dom.window.close();}
  }
  assert.equal(renderDiscovery(plan)[0].path,DISCOVERY_ROOT);
});
test('ambiguous cross-provider records, flags, changed dates and stale sources stay out of proposed discovery',()=>{
  const check=(r,f)=>planDiscovery(r,f,pages,now);
  const peer={...row,id:'colosseumticket-other',partner:'colosseumticket'};
  const duplicate=check(report,{...feeds,colosseumticket:{events:[peer]}});
  assert.equal(duplicate.candidates.length,0);
  assert.deepEqual(duplicate.held[0].peers,[peer.id]);
  assert.equal(check({...report,entries:[{...entry,reviewFlags:['workshop']}]},feeds).candidates.length,0);
  assert.equal(check({...report,entries:[{...entry,state:'changed'}]},feeds).candidates.length,0);
  assert.equal(check({...report,sources:{...report.sources,colosseumticket:null}},feeds).candidates.length,0);
  assert.equal(check(report,{...feeds,colosseumticket:{events:[{...peer,time:'20:00',datetime:current.date+'T20:00:00'}]}}).candidates.length,1);
});
test('real sitemap excludes every unapproved detail path and review path',()=>{
  const xml=loc=>'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>'+loc+'</loc></url></urlset>';
  assert.equal(verifyDiscoverySitemap(xml(ORIGIN+'/events/'),report),1);
  assert.throws(()=>verifyDiscoverySitemap(xml(ORIGIN+entry.proposedPath),report),/Unapproved/);
  assert.throws(()=>verifyDiscoverySitemap(xml(ORIGIN+DISCOVERY_ROOT),report),/Unapproved/);
});
