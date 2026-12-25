import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { cityDetailSlug,cityArchiveEnd,cityLifecycle,buildCityDetailRecords } from '../shared/event-details/city-detail-publication.js';
import { renderCatalogRecord } from '../shared/event-details/catalog-publication.js';
import { createEventDetailPage } from '../netlify/functions/event-detail-page.js';
import { nextHistory,validateHistory } from '../shared/sitemap-history.js';
import { knownCityRoutes,retiredCityRoutes,validateCityRouteHistory } from '../shared/city-route-history.js';
import { changedUrls } from '../shared/indexnow.js';
const now=new Date('2026-12-14T22:00:00Z'),stamp=now.toISOString();
const id='smsticket-archive-test',slug=cityDetailSlug(id),url='https://ajsee.cz/udalosti/'+slug+'/';
const shell='<!doctype html><html lang="cs"><head><!--AJSEE_EVENT_HEAD--></head><body><!--AJSEE_EVENT_BODY--></body></html>';
const b={title:'Festival',city:'Praha',citySlug:'praha',country:'CZ',venue:'Sál',category:'concert',date:'2027-01-10',time:'',startDate:'2027-01-10',endDate:'2027-01-12'};
const a={id,baseline:b,description:'Testovací původní redakční text pro ověření datového kontraktu. '.repeat(5).trim(),rightsRef:'TEST-ONLY',approvedAt:stamp,editorialApproved:true,rightsConfirmed:true,identityReviewed:true};
const manifest={version:2,enabled:true,entries:[a]},disabled={version:2,enabled:false,entries:[]};
const held=buildCityDetailRecords(manifest,[],now).records[0];
const end=cityArchiveEnd(b),late=new Date(end+90*86400000);
test('multiday archive waits until final local calendar day, then 90-day expiry; absence never proves cancellation',()=>{
  assert.equal(new Date(end).toISOString(),'2027-01-12T23:00:00.000Z');
  assert.equal(cityLifecycle(held,a,new Date(end-1)),'held');
  assert.equal(cityLifecycle(held,a,new Date(end)),'archived');
  assert.equal(cityLifecycle(held,a,new Date(+late-1)),'archived');
  assert.equal(cityLifecycle(held,a,late),'gone');
  assert.equal(cityLifecycle(held,{...a,keepArchive:true},late),'archived');
  for(const [clock,approval,status] of [[now,a,200],[new Date(end),a,200],[late,a,410],[late,{...a,keepArchive:true},200]]){
    const page=renderCatalogRecord(shell,held,approval,clock),dom=new JSDOM(page.html);
    try{
      assert.equal(page.status,status);assert.equal(page.indexable,false);assert.equal(page.seconds,0);
      assert.equal(dom.window.document.querySelector('meta[name=robots]').content,'noindex, follow');
      assert.equal(dom.window.document.querySelector('.detail-cta,script[type="application/ld+json"]'),null);
      if(clock>=end&&status===200)assert.match(dom.window.document.body.textContent,/Konání akce tím nepotvrzujeme/);
      if(status===410)assert.ok(!dom.window.document.body.textContent.includes(b.title));
    }finally{dom.window.close();}
  }
});
test('published identity history survives removal, legacy retirement TTL and return with unchanged route',()=>{
  const base='https://ajsee.cz/events',hash='a'.repeat(64),pages={[base]:{hash,date:null},[url]:{hash,date:null}};
  const step=(previous,id,at,pages)=>nextHistory(previous,{version:2,deployId:id,observedAt:at,pages},{id,publishedAt:at});
  const first=step(null,'one','2026-12-15T00:00:00Z',pages);
  assert.deepEqual(first.state.cityDetailRoutes,[slug]);
  const second=step(first.state,'two','2027-01-13T00:00:00Z',{[base]:pages[base]});
  assert.equal(second.counts.removed,1);assert.deepEqual(knownCityRoutes(second.state),[slug]);
  assert.deepEqual(retiredCityRoutes(second.state,disabled,cityDetailSlug),[slug]);
  assert.deepEqual(retiredCityRoutes(second.state,manifest,cityDetailSlug),[]);
  assert.deepEqual(changedUrls({[base]:hash,[url]:hash},{[base]:hash}),[url]);
  const third=step(second.state,'three','2028-01-13T00:00:00Z',{[base]:pages[base]});
  assert.deepEqual(third.state.cityDetailRoutes,[slug]);
  const fourth=step(third.state,'four','2028-02-13T00:00:00Z',pages);
  assert.deepEqual(fourth.state.cityDetailRoutes,[slug]);assert.equal(fourth.state.pages[url].date,null);
  assert.throws(()=>validateHistory({...fourth.state,cityDetailRoutes:['https://example.test/']}));
  assert.throws(()=>validateCityRouteHistory([slug,slug]));
});
test('GET and HEAD return real 410 for expired or withdrawn known routes, unknown and translations remain 404',async()=>{
  const handler=(publication,snapshot,clock=late)=>createEventDetailPage({publication,policy:{productionEnabled:false},now:()=>clock,loadAsset:async name=>name==='catalog.json'?JSON.stringify(snapshot):shell});
  for(const handle of [handler(manifest,{version:1,records:[held]}),handler(disabled,{version:1,records:[],retiredSlugs:[slug]})]){
    for(const method of ['GET','HEAD']){
      const response=await handle(new Request(url,{method}));
      assert.equal(response.status,410);assert.equal(response.headers.get('X-Robots-Tag'),'noindex, follow');
      assert.equal(response.headers.get('Netlify-CDN-Cache-Control'),'no-store');
      if(method==='HEAD')assert.equal(response.body,null);
      else assert.ok(!(await response.text()).includes('detail-cta'));
    }
    assert.equal((await handle(new Request(url.replace('/udalosti/','/en/udalosti/')))).status,404);
    assert.equal((await handle(new Request(url.replace(slug,'akce-000000000000000000000000')))).status,404);
  }
  assert.equal((await handler(manifest,{version:1,records:[held]},new Date(end))(new Request(url))).status,200);
});

test('static publication writes archive HTML but never a misleading 200 file for a gone URL',async()=>{
  const {mkdtemp,mkdir,writeFile,readFile,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {writeCityDetailPublication}=await import('../scripts/build-city-publication.mjs');
  const root=await mkdtemp(join(tmpdir(),'ajsee-city-lifecycle-'));
  try{
    await mkdir(join(root,'events'));
    for(const file of ['events.html','events/index.html'])await writeFile(join(root,file),'<html><body><main></main></body></html>');
    const snapshot={version:1,records:[held]};
    await writeCityDetailPublication(root,shell,manifest,snapshot,late);
    await assert.rejects(readFile(join(root,'udalosti',slug,'index.html')), {code:'ENOENT'});
    await writeCityDetailPublication(root,shell,manifest,snapshot,new Date(end));
    const html=await readFile(join(root,'udalosti',slug,'index.html'),'utf8');
    assert.match(html,/noindex, follow/);
    assert.ok(!html.includes('detail-cta'));
    assert.ok(!(await readFile(join(root,'events.html'),'utf8')).includes(slug));
  }finally{await rm(root,{recursive:true,force:true});}
});

import {auditLocalizedRetirements,MAX_OFFER_RETIRED} from '../scripts/build-localized-seo-shadow.mjs';
test('historical removal audit exercises actual held, archived and gone GET and HEAD with noindex; unknown removal blocks',async()=>{
 const hash='a'.repeat(64),base='https://ajsee.cz/events',priorDeploy='test-deploy-000001';
 const history={version:1,deployId:priorDeploy,publishedAt:stamp,pages:{[base]:{hash,date:null},[url]:{hash,date:null}}};
 const identity={mode:'history',floorDeployId:priorDeploy,storedFloorDeployId:priorDeploy};
 const snapshot={version:1,records:[held]};
 const input={history,publicationIdentity:identity,candidatePages:{[base]:hash},snapshot,manifest,
  loadAsset:async name=>name==='catalog.json'?JSON.stringify(snapshot):shell,
  committedPublication:manifest,committedPolicy:{productionEnabled:false}};
 for(const [clock,state,status] of [[now,'held',200],[new Date(end),'archived',200],[late,'gone',410]]){
  const result=await auditLocalizedRetirements({...input,now:clock});
  assert.equal(result.status,'verified');assert.equal(result.unresolved,0);assert.deepEqual(result.failedChecks,{});
  assert.deepEqual(result.counts,{[state]:1});assert.equal(result.removed[0].get,status);assert.equal(result.removed[0].head,status);
  assert.ok(Object.values(result.removed[0].checks).every(Boolean));
 }
 const unknown='https://ajsee.cz/udalosti/akce-'+'0'.repeat(24)+'/';
 const blocked=await auditLocalizedRetirements({...input,now,history:{...history,pages:{...history.pages,[unknown]:{hash,date:null}}}});
 assert.equal(blocked.status,'blocked');assert.equal(blocked.unresolved,1);assert.deepEqual(blocked.failedChecks,{lifecycle:1});
});

test('titles that left the offer retire on their own; indexable pages, mass removals and other routes block',async()=>{
 const hash='a'.repeat(64),origin='https://ajsee.cz',base=origin+'/events',deploy='test-deploy-000001';
 const routes=['/akce/praha/vanocni-koncert/','/de/akce/ostrava/elisabeth/','/destinace/londyn/six/','/hu/destinace/londyn/six/'];
 const audit=(removed,{kept=[],readPage=async()=>null}={})=>auditLocalizedRetirements({now,manifest,snapshot:{version:1,records:[]},loadAsset:async()=>shell,readPage,
  history:{version:1,deployId:deploy,publishedAt:stamp,pages:Object.fromEntries([base,...kept,...removed].map(u=>[u,{hash,date:null}]))},
  publicationIdentity:{mode:'history',floorDeployId:deploy,storedFloorDeployId:deploy},candidatePages:Object.fromEntries([base,...kept].map(u=>[u,hash]))});
 const urls=routes.map(route=>origin+route);
 const gone=await audit(urls);
 assert.equal(gone.status,'verified');assert.deepEqual(gone.counts,{'offer-retired':4});
 assert.equal((await audit(urls,{readPage:async()=>'<meta name="robots" content="noindex, follow">'})).status,'verified');
 const indexable=await audit(urls,{readPage:async()=>'<title>Six</title>'});
 assert.equal(indexable.unresolved,4);assert.deepEqual(indexable.failedChecks,{notIndexable:4});
 for(const route of ['/akce/praha/','/destinace/londyn/','/de/destinace/londyn/','/akce/koncerty-praha/','/akce/praha/a/b/','/reviews/six/'])assert.deepEqual((await audit([origin+route])).counts,{'unreviewed-route':1},route);
 const many=Array.from({length:100},(_,i)=>origin+'/akce/praha/titul-'+i+'/'),cut=Math.round(100*MAX_OFFER_RETIRED);
 assert.equal((await audit(many.slice(0,cut),{kept:many.slice(cut)})).status,'verified');
 assert.deepEqual((await audit(many.slice(0,cut+1),{kept:many.slice(cut+1)})).failedChecks,{withinLimit:cut+1});
});
