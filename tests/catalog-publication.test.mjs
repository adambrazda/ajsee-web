import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import manifest from '../content/catalog-publication.json' with { type:'json' };
import { catalogSlug } from '../shared/event-details/catalog-cohort.js';
import { validateCatalogApprovals,buildCatalogRecords,catalogApprovalForSlug,renderCatalogRecord } from '../shared/event-details/catalog-publication.js';
import { createEventDetailPage } from '../netlify/functions/event-detail-page.js';
const now=new Date('2026-12-14T22:00:00Z');
const id='smsticket-test',slug=catalogSlug(id),url='https://ajsee.cz/udalosti/'+slug+'/';
const approval={id,approvedAt:now.toISOString(),editorialApproved:true,rightsConfirmed:true,identityReviewed:true,rightsRef:'TEST-only-fixture',description:'Původní testovací redakční text pro ověření datového kontraktu. '.repeat(5).trim()};
const enabled={version:1,enabled:true,entries:[approval]};
const baseline={title:'Koncert',city:'Praha',venue:'Sál',date:'2027-01-10',time:'19:00',category:'concert'};
const seed={id,slug,featured:true,title:baseline.title,category:'concert',startDate:'2027-01-10T19:00:00+01:00',status:'scheduled',
  venue:{name:'Sál',city:'Praha',country:'CZ'},partner:'smsticket',tickets:'https://www.smsticket.cz/vstupenky/1?a_box=example',
  image:{url:'https://ajsee.cz/images/fallbacks/concert0.jpg',alt:''},lastVerifiedAt:now.toISOString(),price:null};
const cohort={entries:[{id,reviewFlags:[]}]};
const report={entries:[{id,slug,baseline,observedAt:now.toISOString()}]};
const plan={candidates:[{id}]};
const seeds=new Map([[id,seed]]);
const shell='<!doctype html><html lang="cs"><head><!--AJSEE_EVENT_HEAD--></head><body><header></header><!--AJSEE_EVENT_BODY--></body></html>';
const snapshot=()=>buildCatalogRecords(enabled,cohort,report,plan,seeds,now);
test('disabled gate publishes no review records and committed approval registry is valid',()=>{
  validateCatalogApprovals(manifest);
  const disabled={version:2,enabled:false,entries:[]};
  assert.deepEqual(buildCatalogRecords(disabled,null,null,null,null),{version:1,records:[]});
  assert.equal(catalogApprovalForSlug(disabled,slug),undefined);
  assert.throws(()=>validateCatalogApprovals({...enabled,entries:[{...approval,rightsConfirmed:false}]}));
  assert.throws(()=>buildCatalogRecords(enabled,{entries:[{id,reviewFlags:['workshop']}]},report,plan,seeds,now));
});
test('approved current Czech detail is canonical, has no false translations and retains affiliate CTA',()=>{
  const record=snapshot().records[0],result=renderCatalogRecord(shell,record,approval,now);
  const doc=new JSDOM(result.html).window.document;
  assert.equal(result.indexable,true);
  assert.equal(doc.querySelector('link[rel=canonical]').href,url);
  assert.equal(doc.querySelector('meta[name=robots]'),null);
  assert.equal(doc.querySelectorAll('link[hreflang],.detail-languages').length,0);
  assert.equal(doc.querySelector('.detail-cta').getAttribute('href'),seed.tickets);
  assert.match(doc.querySelector('.detail-artwork figcaption').textContent,/Ilustrační/);
  const schema=JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent)['@graph'][0];
  assert.equal(schema.image,undefined);
  assert.equal(schema.description,approval.description);
  doc.defaultView.close();
});
test('missing current verification, changed facts and expired timestamps suppress offers and indexability',()=>{
  const current=snapshot().records[0];
  const held=buildCatalogRecords(enabled,cohort,report,{candidates:[]},seeds,now).records[0];
  for(const [record,clock] of [[held,now],[current,new Date(+now+86400001)],[{...current,event:{...current.event,title:'Changed'}},now]]){
    const result=renderCatalogRecord(shell,record,approval,clock);
    const doc=new JSDOM(result.html).window.document;
    assert.equal(result.indexable,false);
    assert.equal(result.seconds,0);
    assert.equal(doc.querySelector('meta[name=robots]').content,'noindex, follow');
    assert.equal(doc.querySelector('.detail-cta,script[type="application/ld+json"]'),null);
    doc.defaultView.close();
  }
});
test('actual HTTP GET and HEAD use same approval, freshness, and robots policy as static HTML',async()=>{
  const handler=clock=>createEventDetailPage({publication:enabled,now:()=>clock,loadAsset:async name=>name==='catalog.json'?JSON.stringify(snapshot()):name==='featured.json'?'[]':shell,getStoreFn:()=>({get:async()=>null})});
  const active=await handler(now)(new Request(url));
  assert.equal(active.status,200);assert.equal(active.headers.get('X-Robots-Tag'),null);
  assert.match(await active.text(),/detail-cta/);
  const late=handler(new Date(+now+86400001));
  for(const method of ['GET','HEAD']){
    const res=await late(new Request(url,{method}));
    assert.equal(res.headers.get('X-Robots-Tag'),'noindex, follow');
    assert.equal(res.headers.get('Netlify-CDN-Cache-Control'),'no-store');
    if(method==='HEAD')assert.equal(res.body,null);else assert.ok(!(await res.text()).includes('detail-cta'));
  }
  assert.equal((await handler(now)(new Request(url.replace('/udalosti/','/en/udalosti/')))).status,404);
});
