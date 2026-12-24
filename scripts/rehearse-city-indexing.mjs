// An offline, private rehearsal of the enabled publication path, using the
// very same observed feeds as the ordinary city deploy preview. Never ship
// rehearsal HTML or XML, never create real rights approvals, never submit URLs.
import { auditCrawlDiscovery } from './audit-crawl-discovery.mjs';
import { planAutomaticCityPublication } from './plan-automatic-city-publication.mjs';
import { readFile,writeFile,mkdir,mkdtemp,rm,readdir,copyFile,cp } from 'node:fs/promises';
import { join,resolve,dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { reviewCityDetails,buildCityDetailRecords } from '../shared/event-details/city-detail-publication.js';
import { validateCatalogApprovals } from '../shared/event-details/catalog-publication.js';
import { CITY_LANGS,cityLocalePath } from './city-locale-copy.mjs';
import { writeLocalizedCityPages } from './build-localized-city-pages.mjs';
import { CITIES,selectCityCatalog } from './build-city-catalog-preview.mjs';
import { prepareCityPublication,verifyCityPublication,writeAutomaticCityRelease } from './build-city-publication.mjs';
import { installLandingExpiry } from '../shared/event-landing-expiry.js';
import { ORIGIN } from '../shared/indexnow.js';
import { createHistoryRecorder } from '../netlify/functions/register-sitemap-history.js';
import { assertCityHistoryProjection,resolveCityRouteBaseline } from '../shared/city-release-safety.js';
import { selectPublicPages,storedDateFloor,verifyPublicationIdentity } from './sitemap-publication.mjs';
import { HISTORY_BASELINE,validateHistory,nextHistory,projectHistory } from '../shared/sitemap-history.js';
import { AUTOMATIC_RIGHTS_REF } from '../shared/city-identity-registry.js';
import { knownCityRoutes,retiredCityRoutes } from '../shared/city-route-history.js';
import { cityDetailSlug,cityLifecycle,cityArchiveEnd } from '../shared/event-details/city-detail-publication.js';
import { createEventDetailPage } from '../netlify/functions/event-detail-page.js';
import { cityRefreshEvidence } from '../shared/city-refresh-evidence.js';
import { effectiveCatalogManifest } from '../shared/city-automatic-manifest.js';
import { renderCatalogRecord } from '../shared/event-details/catalog-publication.js';

const exec=promisify(execFile);
const repo=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const readJson=async file=>JSON.parse(await readFile(file,'utf8'));
const cityUrls=CITIES.flatMap(c=>CITY_LANGS.map(lang=>ORIGIN+cityLocalePath(c.slug,lang)));
const protectedFiles=['dist/index.html',...['en','de','sk','pl','hu'].map(lang=>'dist/'+lang+'/index.html'),'dist/sitemap.xml','dist/events.html','dist/events/index.html','generated/indexnow/manifest.json','generated/sitemap-history/manifest.json','generated/sitemap-history/candidate.xml','content/city-catalog-publication.json','content/catalog-publication.json','content/city-partner-content-policy.json','dist/event-detail-assets/catalog.json','dist/data/refresh-status.json'];

function urls(xml){
  const dom=new JSDOM(xml,{contentType:'text/xml'});
  try{
    assert.equal(dom.window.document.documentElement.localName,'urlset');
    const result=[...dom.window.document.getElementsByTagNameNS('*','loc')].map(n=>n.textContent.trim()).sort();
    assert.equal(new Set(result).size,result.length,'duplicate sitemap URL');
    assert.ok(result.length,'empty sitemap');return result;
  }finally{dom.window.close();}
}

async function copyHtml(from,to){
  await mkdir(to,{recursive:true});
  for(const entry of await readdir(from,{withFileTypes:true})){
    if(entry.isDirectory()&&!['previews','assets','fonts'].includes(entry.name))await copyHtml(join(from,entry.name),join(to,entry.name));
    else if(entry.isFile()&&entry.name.endsWith('.html'))await copyFile(join(from,entry.name),join(to,entry.name));
  }
}

async function runStage(root,name,args=[]){
  // Absolute script path loads the repository dependencies; cwd and all
  // generated output are private. No credential, deploy ID, or production
  // context is inherited, so sitemap history uses its offline shadow path.
  const {stdout,stderr}=await exec(process.execPath,[join(repo,'scripts',name),...args],{
    cwd:root,env:{CONTEXT:'catalog-rehearsal',TZ:'Europe/Prague'},timeout:120000,maxBuffer:2*1024*1024
  });
  if(stdout.trim())console.log('[city rehearsal stage] '+name+'\n'+stdout.trim());
  if(stderr.trim())console.log('[city rehearsal stage] '+name+' stderr:\n'+stderr.trim());
}

export async function rehearseCityIndexing(feeds,{now=new Date(),material}={}){
  if(process.env.CONTEXT!=='deploy-preview')throw Error('City indexing rehearsal is deploy-preview only');
  const originals=new Map(await Promise.all(protectedFiles.map(async file=>[file,await readFile(join(repo,file))])));
  const cityGate=JSON.parse(originals.get('content/city-catalog-publication.json').toString('utf8'));
  const detailGate=JSON.parse(originals.get('content/catalog-publication.json').toString('utf8'));
  assert.equal(cityGate.enabled,false);assert.equal(detailGate.enabled,false);
  await verifyCityPublication(join(repo,'dist'),cityGate);
  const baseline=urls(originals.get('dist/sitemap.xml').toString('utf8'));
  const review=reviewCityDetails(selectCityCatalog(feeds,{now}));
  assert.ok(material&&material.entries.length>0,'No eligible real partner content for rehearsal');
  const stored=await readJson(join(repo,HISTORY_BASELINE));
  assert.equal(stored.deployId,process.env.DEPLOY_ID);
  assert.ok(stored.publishedDeployId&&stored.publishedDeployId===stored.history.deployId,'verified history required for automatic rehearsal');
  const prior=validateHistory(stored.history);
  const policy=JSON.parse(originals.get('content/city-partner-content-policy.json').toString('utf8'));
  const inventory=selectCityCatalog(feeds,{now,includeInventory:true});
  const automatic=planAutomaticCityPublication(inventory,feeds,policy,prior,now,{rehearsal:true});
  let mock=automatic.manifest,details=automatic.snapshot;
  const active=details.records.filter(r=>r.state==='current');
  assert.ok(active.length,'No current automatic details for rehearsal');
  console.log('[city automatic rehearsal] '+JSON.stringify({...automatic.stats,productionEnabled:false}));
  const detailUrls=active.map(r=>ORIGIN+'/udalosti/'+r.slug+'/');
  const expected=[...baseline,...cityUrls,...detailUrls].sort();
  // Synthetic approval exists in this call only and is never written to disk.
  const fixture={version:1,enabled:true,providers:Object.fromEntries(['smsticket','colosseumticket','ticketmaster'].map(p=>[p,{
    factualListingsConfirmed:true,rightsRef:AUTOMATIC_RIGHTS_REF,approvedAt:now.toISOString()
  }]))};
  const snapshot=await readJson(join(repo,'dist/event-detail-assets/catalog.json'));
  let plan=prepareCityPublication(fixture,feeds,mock,details,now);
  assert.equal(plan.cities.length,6);
  assert.equal(plan.approvedDetails.size,active.filter(r=>inventory.some(c=>c.items.some(x=>x.id===r.id))).length);
  assert.throws(()=>prepareCityPublication(fixture,feeds,detailGate,snapshot,new Date(+now+2*3600000+1)),/source unavailable/);
  const root=await mkdtemp(join(tmpdir(),'ajsee-city-indexing-'));
  let report;
  try{
    const dist=join(root,'dist');
    await copyHtml(join(repo,'dist'),dist);
    await cp(join(repo,'dist/event-detail-assets'),join(dist,'event-detail-assets'),{recursive:true});
    await cp(join(repo,'dist/fonts'),join(dist,'fonts'),{recursive:true});
    await mkdir(join(dist,'assets'),{recursive:true});
    // Copy only the registry inputs needed by the real downstream scripts.
    for(const input of ['seo-updates.json','event-detail-pilot.json','microguides','reviews/items']){
      const dest=join(root,'content',input);
      await mkdir(dirname(dest),{recursive:true});
      await cp(join(repo,'content',input),dest,{recursive:true});
    }
    const shell=await readFile(join(dist,'event-detail-assets/cs.txt'),'utf8');
    // Exercise the real enabled writer with a private copy of the exact gates.
    // No production configuration or credentials are changed or inherited.
    const committed={...detailGate,enabled:true};
    const enabledPolicy={...policy,productionEnabled:true};
    const rehearsalEnv={CONTEXT:'deploy-preview',DEPLOY_ID:stored.deployId};
    await mkdir(join(dist,'data'),{recursive:true});
    await writeFile(join(dist,'data/refresh-status.json'),originals.get('dist/data/refresh-status.json'));
    await assert.rejects(writeAutomaticCityRelease({dist,shell,config:fixture,committed,policy:enabledPolicy,previous:{...stored,publishedDeployId:null},feeds,now,env:rehearsalEnv}),/Verified published route history/);
    const enabled=await writeAutomaticCityRelease({dist,shell,config:fixture,committed,policy:enabledPolicy,previous:stored,feeds,now,env:rehearsalEnv});
    assert.deepEqual(enabled.snapshot.cityRegistry,details.cityRegistry);
    mock=enabled.manifest;details=enabled.snapshot;plan=enabled.plan;
    await writeLocalizedCityPages(dist,plan);
    assert.equal(effectiveCatalogManifest(committed,details,enabledPolicy,now),mock);
    assert.deepEqual((await readJson(join(dist,'data/refresh-status.json'))).cityCatalog,cityRefreshEvidence(details));
    // The final catalogue verifier reads exactly the same configuration paths
    // as production, but only inside the private temporary directory.
    for(const [name,value] of [['catalog-publication.json',committed],['city-catalog-publication.json',fixture],['city-partner-content-policy.json',enabledPolicy]]){
      await writeFile(join(root,'content',name),JSON.stringify(value));
    }
    await copyFile(join(repo,'content/catalog-review-cohort.json'),join(root,'content/catalog-review-cohort.json'));
    const handler=createEventDetailPage({publication:committed,policy:enabledPolicy,now:()=>now,loadAsset:async name=>readFile(join(dist,'event-detail-assets',name),'utf8')});
    let httpChecks=0;
    for(const provider of ['smsticket','colosseumticket','ticketmaster']){
      const record=details.records.find(r=>r.state==='current'&&r.event.partner===provider);
      if(!record)continue;
      for(const method of ['GET','HEAD']){
        const response=await handler(new Request(ORIGIN+'/udalosti/'+record.slug+'/',{method}));
        assert.equal(response.status,200);assert.equal(response.headers.get('X-Robots-Tag'),null);
        if(method==='GET')assert.match(await response.text(),/detail-cta/);
        else assert.equal(response.body,null);
        httpChecks++;
      }
    }
    console.log('[city activation rehearsal] '+JSON.stringify({enabledWriter:true,verifiedBaseline:true,missingBaselineRejected:true,refreshMarker:true,handlerChecks:httpChecks,privateOnly:true}));
    for(const name of ['finalize-seo.mjs','inline-local-fonts.mjs','generate-sitemap.cjs','build-contextual-links.mjs','build-indexnow.mjs','build-sitemap-history.mjs'])await runStage(root,name);
    await runStage(root,'verify-catalog-publication.mjs');
    await runStage(root,'build-city-publication.mjs',['--verify']);
    const result=await verifyCityPublication(dist,fixture,{localized:true});
    assert.deepEqual(urls(await readFile(join(dist,'sitemap.xml'),'utf8')),expected,'sitemap must add exactly 36 localized city URLs and approved rehearsal details');
    const index=await readJson(join(root,'generated/indexnow/manifest.json'));
    assert.deepEqual(Object.keys(index.pages).sort(),expected,'IndexNow must match sitemap');
    const history=await readJson(join(root,'generated/sitemap-history/manifest.json'));
    assert.equal(history.activation,null,'rehearsal may not activate history publication');
    assert.deepEqual(Object.keys(history.pages).sort(),expected);
    assert.deepEqual(history.cityRegistry,details.cityRegistry);
    assert.deepEqual(urls(await readFile(join(root,'generated/sitemap-history/candidate.xml'),'utf8')),expected);
    const crawl=await auditCrawlDiscovery(dist);
    assert.equal(crawl.total,expected.length);
    assert.equal(crawl.reachable,crawl.total);
    assert.deepEqual(crawl.unreachable,[]);
    assert.deepEqual(crawl.orphans,[]);
    for(const page of crawl.pages){
      assert.equal(page.canonical,page.url);
      assert.equal(page.noindex,false,page.url);
      for(const option of page.languages){
        assert.equal(option.tag,'A',page.url);
        assert.equal(new URL(option.href,page.url).href,option.expected,page.url+' '+option.lang);
      }
    }
    console.log('[city activation crawl rehearsal] '+JSON.stringify({total:crawl.total,reachable:crawl.reachable,orphans:crawl.orphans.length,unreachable:crawl.unreachable.length,maxDepth:crawl.maxDepth,privateOnly:true}));
    const titles=new Set(),descriptions=new Set();
    let listings=0;
    for(const city of plan.cities){
      const dom=new JSDOM(await readFile(join(dist,'akce',city.slug,'index.html'),'utf8'));
      try{
        const doc=dom.window.document;
        assert.equal(doc.documentElement.lang,'cs');
        assert.equal(doc.querySelectorAll('main h1').length,1);
        assert.equal(doc.querySelectorAll('link[rel=canonical]').length,1);
        assert.equal(doc.querySelector('meta[property="og:url"]')?.content,ORIGIN+'/akce/'+city.slug+'/');
        titles.add(doc.title);descriptions.add(doc.querySelector('meta[name=description]').content);
        const cards=[...doc.querySelectorAll('[data-city-category]')];
        assert.equal(cards.length,city.items.length);
        assert.ok(doc.querySelector('.city-photo--hero img'));
        assert.equal(doc.querySelectorAll('[data-city-category] .city-event-thumbnail img:not([data-city-thumbnail-fill])').length,cards.length);
        for(const [i,card] of cards.entries()){
          const link=card.querySelector('.detail-text-link');
          const item=city.items[i],target=plan.approvedDetails.get(item.id);
          assert.equal(link.getAttribute('href'),target||item.tickets);
          if(!target){assert.equal(link.dataset.partner,item.provider);assert.ok(link.rel.split(/\s+/).includes('sponsored'));}
        }
        listings+=cards.length;
        // The delivered HTML initially exposes real links; once observation
        // TTL has passed, the actual runtime helper removes stale offers.
        const dispose=installLandingExpiry(doc,{now:()=>+now+86400001,schedule:()=>0,cancel:()=>{}});
        try{
          assert.equal(doc.querySelectorAll('[data-city-category]').length,0);
          assert.ok(doc.querySelector('[data-landing-empty]'));
          assert.ok(doc.querySelector('[data-landing-catalogue]'));
        }finally{dispose();}
      }finally{dom.window.close();}
    }
    assert.equal(titles.size,6);assert.equal(descriptions.size,6);
    for(const record of active){
      const dom=new JSDOM(await readFile(join(dist,'udalosti',record.slug,'index.html'),'utf8'));
      try{const doc=dom.window.document;
        assert.equal(doc.querySelector('link[rel=canonical]').href,ORIGIN+'/udalosti/'+record.slug+'/');
        assert.equal(doc.querySelector('meta[name=robots]'),null);assert.equal(doc.querySelectorAll('link[hreflang]').length,0);
        assert.equal(doc.querySelector('.detail-cta').getAttribute('href'),record.event.tickets);
        assert.equal(doc.querySelector('#partner-description + p + p')?.textContent,record.event.partnerContent.description);
        assert.equal(doc.querySelector('.detail-image')?.getAttribute('src'),record.event.image.url);
        assert.equal(doc.querySelector('[data-city-back]')?.getAttribute('href'),'/akce/'+record.baseline.citySlug+'/');
        assert.equal(doc.querySelector('#partner-description + p + p')?.lang,record.event.partnerContent.language);
      }finally{dom.window.close();}
    }
    // Exercise the real history recorder's pure transition against the
    // verified read-only production baseline, never its Blob writer.
    const firstAt=new Date(Math.max(Date.parse(history.observedAt),Date.parse(prior.publishedAt)+1000)).toISOString();
    // Real recorder with a deterministic in-memory CAS store. The verified
    // stored floor stands in for live HTTP only in this private rehearsal.
    let saved=prior,etag='baseline',writes=0;
    const fakeStore={
      getWithMetadata:async()=>({data:saved,etag}),
      setJSON:async(_key,value,options)=>{
        assert.equal(options.onlyIfMatch,etag);
        saved=value;etag='write-'+(++writes);return {modified:true};
      }
    };
    const manifestFor=(previous,id,at,pages,registry)=>{
      const projected=projectHistory(previous,pages,at);
      const floor=storedDateFloor(previous,at);
      return {version:2,deployId:id,observedAt:at,pages,
        proposed:selectPublicPages(pages,projected.pages,floor,floor),
        baselineDeployId:previous.deployId,activation:{mode:'history',floorDeployId:previous.deployId,storedFloorDeployId:previous.deployId},
        ...(registry?{cityRegistry:registry}:{})};
    };
    const recordManifest=async(manifest,context='production')=>{
      const recorder=createHistoryRecorder({getStoreFn:()=>fakeStore,loadManifest:async()=>JSON.stringify(manifest),log:{info(){},warn(){},error(){}}});
      return recorder({deploy:{context,id:manifest.deployId,publishedAt:manifest.observedAt,state:'ready'}});
    };
    const firstManifest=manifestFor(prior,'rehearsal-first',firstAt,history.pages,details.cityRegistry);
    const firstEnv={CONTEXT:'production',DEPLOY_ID:firstManifest.deployId};
    assertCityHistoryProjection({previous:{deployId:firstManifest.deployId,publishedDeployId:prior.deployId,history:prior},approval:mock,projection:firstManifest,snapshot:details},firstEnv);
    await verifyPublicationIdentity(firstManifest,{env:firstEnv,readPublished:async()=>prior.deployId});
    await assert.rejects(verifyPublicationIdentity(firstManifest,{env:firstEnv,readPublished:async()=> 'changed-floor'}),/changed after sitemap projection/);
    assert.equal((await recordManifest(firstManifest,'deploy-preview')).status,'skipped-unpublished');
    assert.equal(writes,0);
    assert.equal((await recordManifest(firstManifest)).status,'recorded');
    assert.equal((await recordManifest(firstManifest)).status,'unchanged-deploy');
    assert.equal(writes,1);
    const first=validateHistory(saved);
    assert.deepEqual(first.cityRegistry,details.cityRegistry);
    // Repeat planning with a new selection while all prior inventory remains fresh.
    const currentIds=new Set(active.map(r=>r.id));
    const rotated=inventory.map(c=>{const drop=c.items.length>1&&c.items.find(x=>currentIds.has(x.id));return {...c,items:drop?c.items.filter(x=>x.id!==drop.id):c.items};});
    const rotation=planAutomaticCityPublication(rotated,feeds,policy,first,now,{rehearsal:true});
    assert.deepEqual(rotation.snapshot.cityRegistry,details.cityRegistry);
    assert.equal(rotation.stats.current,automatic.stats.current);
    assert.ok(rotation.stats.offSelection>0,'rotation must exercise prior detail outside the top selection');
    const secondAt=new Date(Date.parse(firstAt)+86400000).toISOString();
    const removedPages={...first.pages};
    for(const url of detailUrls)delete removedPages[url];
    const second=nextHistory(first,{version:2,deployId:'rehearsal-archive',observedAt:secondAt,pages:removedPages},{id:'rehearsal-archive',publishedAt:secondAt});
    assert.equal(second.counts.removed,detailUrls.length);
    const retained=new Set(knownCityRoutes(second.state));
    const withdrawn=new Set(retiredCityRoutes(second.state,{version:2,enabled:false,entries:[]},cityDetailSlug));
    assert.ok(details.records.every(record=>retained.has(record.slug)&&withdrawn.has(record.slug)));
    for(const record of details.records){
      const approval=mock.entries.find(a=>a.id===record.id),end=cityArchiveEnd(approval.baseline);
      assert.equal(cityLifecycle(record,approval,new Date(end)),'archived');
      assert.equal(renderCatalogRecord(shell,record,approval,new Date(end+90*86400000)).status,410);
      assert.equal(renderCatalogRecord(shell,record,{...approval,keepArchive:true},new Date(end+90*86400000)).status,200);
    }
    // Forward rollback preserves the recorded identities; the old release
    // is never republished. Validate a disabled bundle with the real handler.
    const rollbackEnv={CONTEXT:'production',DEPLOY_ID:'rehearsal-rollback'};
    const rollbackBaseline={deployId:rollbackEnv.DEPLOY_ID,publishedDeployId:first.deployId,history:first};
    const rollback=resolveCityRouteBaseline(rollbackBaseline,detailGate,rollbackEnv);
    assert.ok(details.records.every(r=>rollback.retiredSlugs.includes(r.slug)));
    const rollbackSnapshot={version:1,records:[],retiredSlugs:rollback.retiredSlugs};
    const rollbackPages=Object.fromEntries(Object.entries(first.pages).filter(([url])=>!cityUrls.includes(url)&&!detailUrls.includes(url)));
    const rollbackManifest=manifestFor(first,rollbackEnv.DEPLOY_ID,secondAt,rollbackPages);
    assertCityHistoryProjection({previous:rollbackBaseline,approval:detailGate,projection:rollbackManifest,snapshot:rollbackSnapshot},rollbackEnv);
    const rollbackHandler=createEventDetailPage({publication:detailGate,policy,now:()=>new Date(secondAt),loadAsset:async name=>name==='catalog.json'?JSON.stringify(rollbackSnapshot):shell});
    for(const method of ['GET','HEAD']){
      const response=await rollbackHandler(new Request(detailUrls[0],{method}));
      assert.equal(response.status,410);assert.equal(response.headers.get('X-Robots-Tag'),'noindex, follow');
      assert.equal(response.headers.get('Cache-Control'),'no-store');
    }
    assert.equal((await recordManifest(rollbackManifest)).status,'recorded');
    assert.equal(writes,2);
    assert.deepEqual(saved.cityRegistry,first.cityRegistry);
    assert.deepEqual(knownCityRoutes(saved),knownCityRoutes(first));
    assert.deepEqual(Object.keys(saved.pages).sort(),baseline);
    console.log('[city activation registry rehearsal] '+JSON.stringify({registered:first.cityRegistry.entries.length,previewWrites:0,simulatedCasWrites:writes,repeatIgnored:true,changedFloorRejected:true,rollbackHttp410:true,rollbackSitemapCount:Object.keys(saved.pages).length,realWrites:0}));
    const restoredAt=new Date(Date.parse(secondAt)+86400000).toISOString();
    const restored=nextHistory(second.state,{version:2,deployId:'rehearsal-return',observedAt:restoredAt,pages:first.pages},{id:'rehearsal-return',publishedAt:restoredAt});
    assert.deepEqual(Object.keys(restored.state.pages).sort(),expected);
    assert.deepEqual(knownCityRoutes(restored.state),knownCityRoutes(second.state));
    console.log('[city lifecycle rehearsal] '+JSON.stringify({verifiedStoredBaseline:true,baselineCount:Object.keys(prior.pages).length,first:expected.length,removedCurrent:detailUrls.length,afterRemoval:Object.keys(second.state.pages).length,restored:Object.keys(restored.state.pages).length,retainedIdentities:knownCityRoutes(second.state).length,automaticRegistry:second.state.cityRegistry.entries.length,offSelectionRetained:rotation.stats.offSelection,archiveHttp200:true,goneHttp410:true,realWrites:0}));
    report={mode:'isolated-rehearsal',baseline:baseline.length,indexedCities:result.indexedCities,sitemapCount:result.sitemapCount,
      addedCities:cityUrls,addedDetails:detailUrls.length,removed:0,listingCount:listings,newEventDetails:detailUrls.length,indexNowCount:Object.keys(index.pages).length,
      historyCandidateCount:Object.keys(history.pages).length,staleBuildRejected:true,expiredOffersRemoved:true,extraTicketmasterRequests:0,realApproval:false};
  }finally{
    await rm(root,{recursive:true,force:true});
    for(const [file,original] of originals)assert.ok(original.equals(await readFile(join(repo,file))),'Rehearsal modified real build artifact: '+file);
    await verifyCityPublication(join(repo,'dist'),cityGate);
  }
  console.log('[city indexing rehearsal] '+JSON.stringify({...report,privateOutputRemoved:true,realBuildUnchanged:true}));
}
