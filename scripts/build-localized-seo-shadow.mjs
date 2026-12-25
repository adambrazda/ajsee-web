// Hosted PR 377 and explicitly gated production preparation: private only.
// Never alter the actual sitemap/IndexNow history or write a store.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {effectiveCatalogManifest} from '../shared/city-automatic-manifest.js';
import publication from '../content/catalog-publication.json' with {type:'json'};
import contentPolicy from '../content/city-partner-content-policy.json' with {type:'json'};
import translationPolicy from '../content/city-translation-policy.json' with {type:'json'};
import {catalogPreviewBuild,productionPreparationBuild,assertPublicBuildGate} from '../shared/translations/catalog-preview-context.js';
import {readFullSourceBundle} from '../shared/translations/full-source-bundle.js';
import {catalogPreviewSample} from '../shared/translations/catalog-translation-preview.js';
import {consumeTranslationCache} from '../shared/translations/cache-build-handoff.js';
import {buildLocalizedRelease,readLocalizedRelease} from '../shared/translations/catalog-localized-release.js';
import {projectLocalizedSitemap} from './project-localized-sitemap.mjs';
import {consumeV2PublicationCache} from '../shared/translations/v2-publication-handoff.js';
import {productionCatalogClusters,renderPublicCatalogVariant} from '../shared/translations/catalog-public-renderer.js';
import {loadCityTitleSources} from '../shared/translations/city-title-bundle.js';
import {createRuntimeReleaseMarker,createBundledLocalizedSelector,RUNTIME_RELEASE_MARKER} from '../shared/translations/catalog-runtime-release.js';
import {fingerprint} from './build-indexnow.mjs';
import {MANIFEST} from '../shared/indexnow.js';
import {projectLocalizedIndexNow} from './project-localized-indexnow.mjs';
import {projectLocalizedCityLinks} from './project-localized-city-links.mjs';
import {stageLocalizedPublication,assertLegacyV2Coverage} from './stage-localized-publication.mjs';
import {CITIES} from './build-city-catalog-preview.mjs';
import {CITY_LANGS,cityLocalePath} from './city-locale-copy.mjs';
import {HISTORY_BASELINE,HISTORY_MANIFEST,validateHistory} from '../shared/sitemap-history.js';
import {createEventDetailPage} from '../netlify/functions/event-detail-page.js';
import {CITY_DETAIL_SLUG,cityLifecycle} from '../shared/event-details/city-detail-publication.js';
import {catalogApprovalMap,catalogCurrent} from '../shared/event-details/catalog-publication.js';
import {ORIGIN,detailPath} from '../shared/event-details/state.js';

// Title pages (/akce/<city>/<title>/) and London shows come and go with the offer.
// Such a page may leave the sitemap once it is no longer built or carries noindex.
const OFFER_ROUTE=new RegExp('^/(?:(?:en|de|sk|pl|hu)/)?(?:akce/(?:'+CITIES.map(c=>c.slug).join('|')+')|destinace/londyn)/[a-z0-9][a-z0-9-]*/$');
// A source outage must not quietly retire a large part of the offer in one night.
export const MAX_OFFER_RETIRED=0.3;
const readBuiltPage=path=>readFile('dist'+path+'index.html','utf8').catch(error=>{if(error.code==='ENOENT')return null;throw error;});

// Compare the candidate against the actual, verified previous publication,
// not merely against the same-build Czech baseline. No network or Blob access.
export async function auditLocalizedRetirements({history,publicationIdentity,candidatePages,snapshot,manifest,now,loadAsset,committedPublication=publication,committedPolicy=contentPolicy,localizedHandler=null,localizedContext={},readPage=readBuiltPage}){
 validateHistory(history);
 if(publicationIdentity?.mode!=='history'||publicationIdentity.floorDeployId!==history.deployId||
    publicationIdentity.storedFloorDeployId!==history.deployId)throw Error('ATE prior publication identity mismatch');
 const approvals=catalogApprovalMap(manifest),records=new Map(snapshot.records.map(r=>[r.slug,r]));
 const handler=createEventDetailPage({loadAsset,now:()=>now,getStoreFn:()=>{throw Error('ATE audit store forbidden');},publication:committedPublication,policy:committedPolicy});
 const prior=Object.keys(history.pages),next=Object.keys(candidatePages);
 const removed=prior.filter(u=>!Object.hasOwn(candidatePages,u)).sort(),added=next.filter(u=>!Object.hasOwn(history.pages,u)).sort();
 const offer=url=>url.startsWith(ORIGIN+'/')&&OFFER_ROUTE.test(url.slice(ORIGIN.length));
 const withinLimit=removed.filter(offer).length<=Math.max(20,prior.filter(offer).length*MAX_OFFER_RETIRED);
 const findings=[];
 for(const url of removed){
  if(offer(url)){
   const html=await readPage(url.slice(ORIGIN.length));
   const checks={withinLimit,notIndexable:html===null||/<meta name="robots" content="noindex\b/i.test(html)};
   findings.push({url,state:'offer-retired',checks,verified:Object.values(checks).every(Boolean)});continue;
  }
  const u=new URL(url),foreign=u.origin===ORIGIN&&u.pathname.match(/^\/(en|de|sk|pl|hu)\/udalosti\/(akce-[a-f0-9]{24})\/$/);
  if(foreign){
   const slug=foreign[2],known=records.has(slug)||(snapshot.retiredSlugs||[]).includes(slug);
   const get=await (localizedHandler||handler)(new Request(url),localizedContext),head=await (localizedHandler||handler)(new Request(url,{method:'HEAD'}),localizedContext);
   const checks={known,getStatus:get.status===404,headStatus:head.status===404,robotsGet:/\bnoindex\b/i.test(get.headers.get('X-Robots-Tag')||''),robotsHead:/\bnoindex\b/i.test(head.headers.get('X-Robots-Tag')||''),emptyHead:await head.text()===''};
   findings.push({url,state:'localized-retired',get:get.status,head:head.status,checks,verified:Object.values(checks).every(Boolean)});continue;
  }
  const slug=u.pathname.split('/')[2];
  if(!CITY_DETAIL_SLUG.test(slug||'')||url!==ORIGIN+detailPath(slug)){
   findings.push({url,state:'unreviewed-route',verified:false});continue;
  }
  const record=records.get(slug),approval=approvals.get(slug);
  const state=record&&approval?cityLifecycle(record,approval,now):(snapshot.retiredSlugs||[]).includes(slug)?'gone':'unknown';
  if(state==='current'||(record&&approval&&catalogCurrent(record,approval,now))||state==='unknown'){
   findings.push({url,state,verified:false});continue;
  }
  const expected=state==='gone'?410:200;
  const get=await handler(new Request(url),{}),head=await handler(new Request(url,{method:'HEAD'}),{});
  const html=await get.text(),headBody=await head.text();
  const noindex=r=>/\bnoindex\b/i.test(r.headers.get('X-Robots-Tag')||'');
  const checks={getStatus:get.status===expected,headStatus:head.status===expected,robotsGet:noindex(get),robotsHead:noindex(head),
    robotsHtml:/<meta name="robots" content="noindex, follow">/.test(html),emptyHead:headBody===''};
  const verified=Object.values(checks).every(Boolean);
  findings.push({url,state,get:get.status,head:head.status,checks,verified});
 }
 const counts={};
 for(const f of findings)counts[f.state]=(counts[f.state]||0)+1;
 const unresolved=findings.filter(f=>!f.verified).length;
 const failedChecks={};
 for(const f of findings)if(!f.verified)for(const [check,ok] of Object.entries(f.checks||{lifecycle:false}))if(!ok)failedChecks[check]=(failedChecks[check]||0)+1;
 return {baselineDeployId:history.deployId,prior:prior.length,candidate:next.length,added,removed:findings,counts,failedChecks,unresolved,status:unresolved?'blocked':'verified',productionWrites:0,submitted:0,published:false};
}

export async function buildLocalizedSeoShadow({env=process.env,now=new Date()}={}){
 const publish=assertPublicBuildGate(env),preview=catalogPreviewBuild(env);
 if(!preview&&!productionPreparationBuild(env))return;
 const snapshot=JSON.parse(await readFile('dist/event-detail-assets/catalog.json','utf8'));
 const manifest=effectiveCatalogManifest(publication,snapshot,contentPolicy,now);
 const bundle=JSON.parse(await readFile('generated/ate-full-source/sources.json','utf8'));
 const deployId=env.DEPLOY_ID;
 const fullSourcesById=readFullSourceBundle({bundle,manifest,snapshot,deployId,now});
 const args={manifest,snapshot,fullSourcesById,translationPolicy,now,deployId,makeSample:catalogPreviewSample};
 const base=await readFile('dist/sitemap.xml','utf8');
 await mkdir('generated/ate-full-source',{recursive:true,mode:0o700});
 let legacyRows=[];
 {
 const {rows,cacheStatus,cacheReason}=await consumeTranslationCache({env});
 legacyRows=rows;
 if(!preview&&cacheStatus!=='read')throw Error('ATE production legacy inventory unavailable');
 const legacyArgs={...args,rows};
 const {release,summary}=buildLocalizedRelease(legacyArgs);
 const clusters=readLocalizedRelease({...legacyArgs,release});
 const projection=projectLocalizedSitemap(base,clusters);
 await writeFile('generated/ate-full-source/seo-release.json',JSON.stringify(release),{mode:0o600});
 if(!preview)console.info('[ATE production migration plan] '+JSON.stringify({matched:release.migration.length,unmatched:summary.unmatchedLegacySlots,blocked:summary.migrationBlocked,productionWrites:0,published:false}));
 await writeFile('generated/ate-full-source/seo-sitemap.xml',projection.xml,{mode:0o600});
 console.log('[ATE localized sitemap shadow] '+JSON.stringify({...summary,cacheStatus,cacheReason,legacySlots:rows.length,baseline:projection.baseline,total:projection.total,additional:projection.additional,storeWrites:0}));
 }
 const v2Records=await consumeV2PublicationCache({env});
 if(v2Records===null){if(publish)throw Error('ATE production V2 inventory unavailable');console.warn('[ATE production candidate] '+JSON.stringify({status:'v2-unavailable',published:false}));return;}
 if(publish)assertLegacyV2Coverage(legacyRows,v2Records);
 const v2Args={...args,rows:[],v2Records};
 const candidate=buildLocalizedRelease(v2Args);
 const publicClusters=productionCatalogClusters({...v2Args,release:candidate.release});
 const publicProjection=projectLocalizedSitemap(base,publicClusters);
 const titles=await loadCityTitleSources({snapshot,deployId});
 const titleBundle=JSON.parse(await readFile('generated/ate-full-source/titles.json','utf8'));
 const marker=createRuntimeReleaseMarker({deployId,release:candidate.release,bundle,titles:titleBundle});
 const privateDir='generated/ate-full-source/';
 await writeFile(privateDir+'production-candidate.json',JSON.stringify(candidate.release),{mode:0o600});
 await writeFile(privateDir+RUNTIME_RELEASE_MARKER,JSON.stringify(marker),{mode:0o600});
 const shells=new Map(),pages={},htmlByUrl=new Map();
 for(const cluster of publicClusters.values())for(const item of cluster.sitemapCandidates){
  if(!shells.has(item.language))shells.set(item.language,await readFile('dist/event-detail-assets/'+item.language+'.txt','utf8'));
  const html=renderPublicCatalogVariant(shells.get(item.language),cluster,item.language,now,{titleSources:titles});
  pages[item.loc]=fingerprint(html,item.loc);
  htmlByUrl.set(item.loc,html);
 }
 // Exercise the real HTTP entrypoint with the same validated immutable candidate.
 // No live requests, store access, translation calls or default route activation.
 const handlerOptions={loadAsset:name=>readFile('dist/event-detail-assets/'+name,'utf8'),now:()=>now,
  getStoreFn:()=>{throw Error('ATE HTTP parity store forbidden');},publication,policy:contentPolicy};
 const readPrivate=name=>readFile(privateDir+name,'utf8');
 const bundledSelector=createBundledLocalizedSelector({loadAsset:readPrivate,translationPolicy,makeSample:catalogPreviewSample,mode:'rehearsal'});
 const candidateHandler=createEventDetailPage({...handlerOptions,localizedCandidate:bundledSelector});
 const rehearsalContext={deploy:{id:deployId}};
 const productionContext={site:{name:'ajsee-demo'},deploy:{id:deployId,context:'production',published:true}};
 // Even a forced production flag must refuse the rehearsal marker.
 const gatedHandler=createEventDetailPage({...handlerOptions,loadLocalizedAsset:readPrivate,runtimeEnv:{AJSEE_ATE_PUBLIC_RELEASE:'true'}});
 const first=[...publicClusters.values()].flatMap(c=>c.sitemapCandidates).find(x=>x.language!=='cs');
 if(first&&(await gatedHandler(new Request(first.loc),productionContext)).status!==503)throw Error('ATE rehearsal marker exposed as production');
 const rollbackHandler=createEventDetailPage(handlerOptions);
 let getVerified=0,headVerified=0,rollbackVerified=0;
 for(const cluster of publicClusters.values())for(const item of cluster.sitemapCandidates){
  const [get,head]=await Promise.all([candidateHandler(new Request(item.loc),rehearsalContext),
   candidateHandler(new Request(item.loc,{method:'HEAD'}),rehearsalContext)]);
  if(get.status!==200||head.status!==200||get.headers.get('Content-Language')!==item.language||
    head.headers.get('Content-Language')!==item.language||get.headers.has('X-Robots-Tag')||head.headers.has('X-Robots-Tag')||
    fingerprint(await get.text(),item.loc)!==pages[item.loc]||await head.text()!=='')throw Error('ATE candidate HTTP parity mismatch');
  getVerified++;headVerified++;
  if(item.language!=='cs'){
   const [rollback,rollbackHead]=await Promise.all([rollbackHandler(new Request(item.loc),{}),
    rollbackHandler(new Request(item.loc,{method:'HEAD'}),{})]);
   if(rollback.status!==404||rollbackHead.status!==404||!rollback.headers.get('X-Robots-Tag')?.includes('noindex')||
    !rollbackHead.headers.get('X-Robots-Tag')?.includes('noindex'))throw Error('ATE candidate HTTP rollback mismatch');
   rollbackVerified++;
  }
 }
 console.log('[ATE HTTP candidate parity] '+JSON.stringify({getVerified,headVerified,rollbackVerified,bundledRelease:true,rehearsalProductionBlocked:!!first,storeWrites:0,translationCalls:0,published:false}));
 const baseline=JSON.parse(await readFile(MANIFEST,'utf8'));
 // Rehearse exact discovery links using the real finalized city guides.
 // Ineligible foreign routes always fall back to their existing Czech detail.
 const urls=new Set([...Object.keys(baseline.pages),...Object.keys(pages)]);
 const cityPages={},discovered=new Set(),expected=new Map(CITIES.map(c=>[c.slug,new Set()]));
 const approvals=catalogApprovalMap(manifest);
 for(const r of snapshot.records)if(catalogCurrent(r,approvals.get(r.slug),now)){
  const set=expected.get(r.baseline.citySlug);if(!set)throw Error('Unknown city in localized release');set.add(r.slug);
 }
 let guides=0,fallback=0;
 const directory='generated/ate-full-source/city-pages';
 await mkdir(directory,{recursive:true,mode:0o700});
 for(const city of CITIES)for(const lang of CITY_LANGS){
  const route=cityLocalePath(city.slug,lang),url=ORIGIN+route;
  const projected=projectLocalizedCityLinks({html:await readFile('dist'+route+'index.html','utf8'),city:city.slug,lang,expected:expected.get(city.slug),clusters:publicClusters,urls});
  const hash=fingerprint(projected.html,url);
  if(hash!==baseline.pages[url]){cityPages[url]=hash;htmlByUrl.set(url,projected.html);}
  for(const target of projected.localized)discovered.add(target);
  fallback+=projected.fallback;guides++;
  await writeFile(directory+'/'+lang+'-'+city.slug+'.html',projected.html,{mode:0o600});
 }
 const foreign=Object.keys(pages).filter(url=>!url.startsWith(ORIGIN+'/udalosti/'));
 if(foreign.length!==discovered.size||foreign.some(u=>!discovered.has(u)))throw Error('Localized city discovery coverage mismatch');
 console.log('[ATE city link projection] '+JSON.stringify({guides,localized:discovered.size,fallback,changedGuides:Object.keys(cityPages).length,published:false}));
 const indexProjection=projectLocalizedIndexNow({baseline,baseXml:base,candidateXml:publicProjection.xml,renderedPages:pages,cityPages,deployId});
 const publicationHistory=JSON.parse(await readFile(HISTORY_MANIFEST,'utf8'));
 const priorEnvelope=JSON.parse(await readFile(HISTORY_BASELINE,'utf8'));
 if(priorEnvelope.deployId!==deployId||priorEnvelope.publishedDeployId!==priorEnvelope.history?.deployId||
    publicationHistory.deployId!==deployId||publicationHistory.baselineDeployId!==priorEnvelope.history?.deployId)throw Error('ATE retirement baseline mismatch');
 const retirementAudit=await auditLocalizedRetirements({history:priorEnvelope.history,publicationIdentity:publicationHistory.activation,
  candidatePages:indexProjection.manifest.pages,snapshot,manifest,now,loadAsset:name=>readFile('dist/event-detail-assets/'+name,'utf8'),localizedHandler:candidateHandler,localizedContext:rehearsalContext});
 await writeFile('generated/ate-full-source/production-retirement-audit.json',JSON.stringify(retirementAudit),{mode:0o600});
 console.log('[ATE historical retirement audit] '+JSON.stringify({status:retirementAudit.status,prior:retirementAudit.prior,candidate:retirementAudit.candidate,
  added:retirementAudit.added.length,removed:retirementAudit.removed.length,counts:retirementAudit.counts,failedChecks:retirementAudit.failedChecks,unresolved:retirementAudit.unresolved,productionWrites:0,submitted:0,published:false}));
 await writeFile('generated/ate-full-source/production-indexnow.json',JSON.stringify(indexProjection.manifest),{mode:0o600});
 await writeFile('generated/ate-full-source/production-rollback.json',JSON.stringify(indexProjection.rollback),{mode:0o600});
 console.log('[ATE IndexNow rollback candidate] '+JSON.stringify({...indexProjection.summary,submitted:0,published:false}));
 await writeFile('generated/ate-full-source/production-sitemap.xml',publicProjection.xml,{mode:0o600});
 if(!retirementAudit.unresolved){
  const staged=await stageLocalizedPublication({dir:'generated/ate-full-source/staged-release',baseIndex:baseline,indexProjection,
    baseHistory:publicationHistory,priorHistory:priorEnvelope.history,candidateXml:publicProjection.xml,htmlByUrl,now:new Date()});
  console.log('[ATE staged release] '+JSON.stringify(staged));
 }else {if(publish)throw Error('ATE unresolved historical routes');console.warn('[ATE staged release] '+JSON.stringify({status:'blocked-retirements',published:false}));}
 console.log('[ATE production candidate] '+JSON.stringify({status:retirementAudit.unresolved?'blocked-retirements':'verified',v2Records:v2Records.length,matched:candidate.release.migration.length,unmatched:candidate.summary.unmatchedV2Records,renderedPages:Object.keys(pages).length,additional:publicProjection.additional,total:publicProjection.total,translationCalls:0,productionWrites:0,published:false}));
}
