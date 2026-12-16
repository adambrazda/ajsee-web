// Exact PR 377 catalogue rehearsal. No public or production translation trigger.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { getUser,verifyRequestOrigin } from '@netlify/identity';
import policy from '../../content/city-translation-policy.json' with {type:'json'};
import { loadCityTitleSources } from './city-title-bundle.js';
import { resolveCityTitle } from './city-title-localization.js';
import { readFullSourceBundle } from './full-source-bundle.js';
import { translationKey,validateTranslationPolicy } from '../event-details/city-translation-plan.js';
import { TRANSLATION_LANGUAGES } from './demand.js';
import { MAX_TRANSLATION_SOURCE } from './translation-limits.js';
import { catalogCurrent } from '../event-details/catalog-publication.js';
import { selectOperatorSamples,operatorDemandSample,readOperatorTranslation,translateOperatorSample,renderOperatorDetail,PREVIEW_STORE } from './operator-detail-preview.js';
import { createAzureF0Verifier } from './azure-f0-verify.js';
import { createAzureF0Translator } from './azure-f0.js';
import { createFreeQuotaReservation } from './free-quota.js';
import { createFreeQuotaStore } from './free-quota-store.js';
import { catalogPreviewContext,catalogPreviewReadContext } from './catalog-preview-context.js';
import { readLocalizedRelease } from './catalog-localized-release.js';
import { migratePreviewRelease } from './migrate-preview-release.js';
import { productionCatalogClusters,renderPublicCatalogVariant } from './catalog-public-renderer.js';
import { verifyMigrationDestination } from './catalog-verified-publication.js';
import { readVerifiedLocalizedPublication,TEST_TRANSLATION_V2_STORE } from './catalog-verified-publication.js';
import { projectLocalizedSitemap } from '../../scripts/project-localized-sitemap.mjs';
import { nativeCatalogSeoDescription,cachedCatalogSeoDescription,catalogSeoCluster } from './catalog-seo.js';
import { ticketmasterSourceEligibility,ticketmasterFieldPlan } from './local-language-candidate.js';
const headers={'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff'};
const reply=(status,data)=>Response.json(data,{status,headers});
const noSource={sourceLanguage:'und',sourceText:'',partner:{}};
const canTranslate=(provider,source,lang)=>{
 const allowed=provider==='ticketmaster'?ticketmasterSourceEligibility(source).eligible:
  ['smsticket','colosseumticket'].includes(provider)&&['cs','sk'].includes(source.sourceLanguage);
 return allowed&&TRANSLATION_LANGUAGES.includes(lang)&&source.sourceLanguage!==lang&&!source.partner[lang]&&source.sourceText.length>=80&&source.sourceText.length<=MAX_TRANSLATION_SOURCE;
};
export function catalogPreviewSample({record,approval,source,lang,translationPolicy=policy,now}){
 validateTranslationPolicy(translationPolicy,now);
 if(!catalogCurrent(record,approval,now))return null;
 const provider=record.event.partner,rights=translationPolicy.providers[provider];
 const original=record.event.partnerContent;
 const fallback=original?{sourceLanguage:original.language,sourceText:original.description,partner:TRANSLATION_LANGUAGES.includes(original.language)?{[original.language]:original.description}:{}}:noSource;
 // Keep the approved original even when the complete source is missing.
 let chosen=source||fallback;
 const authorized=!!(source&&rights?.translationsAllowed&&rights.externalProcessingAllowed);
 const plan=authorized&&provider==='ticketmaster'?ticketmasterFieldPlan(chosen):null;
 if(plan?.mixed){
  // Event locale is not a native full-text variant for a mixed description.
  // Keep the entire original intact and mark its language undetermined.
  const partner={...chosen.partner};delete partner[chosen.sourceLanguage];
  chosen={...chosen,partner,sourceLanguage:'und'};
 }
 const fieldDemand=!!(plan&&TRANSLATION_LANGUAGES.includes(lang)&&!chosen.partner[lang]&&plan.segments.some(s=>s.language!==lang));
 const demandPilot=authorized&&(fieldDemand||(!plan&&canTranslate(provider,chosen,lang)));
 // Preserve all v1 keys for previously eligible single-language sources.
 const key=fieldDemand?createHash('sha256').update(JSON.stringify(['ticketmaster','fields-v1',plan.segments,lang,translationPolicy.recipeVersion])).digest('hex'):
  demandPilot?translationKey(provider,chosen.sourceLanguage,chosen.sourceText,lang,translationPolicy.recipeVersion):null;
 return {record,source:chosen,targetLanguage:lang,key,recipeVersion:translationPolicy.recipeVersion,demandPilot,...(fieldDemand?{translationSegments:plan.segments}:{})};
}
export async function catalogCacheSample({sample,store,snapshot,fullSourcesById,translationPolicy=policy,now}){
 if(!sample.key)return sample;
 const provider=sample.record.event.partner,lang=sample.targetLanguage;
 const genericSlot='detail-'+sample.key;
 const generic=await store.getWithMetadata(genericSlot,{type:'json'});
 if(generic)return {...sample,cacheSlot:genericSlot};
 // Reuse both successful and uncertain legacy claims by exact fingerprint.
 const legacySlot=lang==='de'?'sample-'+provider+'-de':lang==='en'?'sample-'+provider:null;
 if(legacySlot){
  const row=await store.getWithMetadata(legacySlot,{type:'json'});
  if(row?.data?.key===sample.key&&row.data.targetLanguage===lang)return {...sample,cacheSlot:legacySlot};
  if(!row&&provider!=='ticketmaster'){
   const selected=selectOperatorSamples({snapshot,fullSourcesById,policy:translationPolicy,now}).get(provider);
   const legacy=lang==='de'&&selected?operatorDemandSample(selected,lang):selected;
   if(legacy?.key===sample.key&&legacy.targetLanguage===lang)return {...sample,cacheSlot:legacySlot};
  }
 }
 return {...sample,cacheSlot:'detail-'+sample.key};
}
// Evaluate a single current occurrence, at most six target cache slots. Do
// not request a translation or infer that a missing variant is indexable.
export async function collectCatalogSeoVariants({record,approval,source,fullSourcesById,snapshot,translationPolicy=policy,now,getStoreFn}){
 validateTranslationPolicy(translationPolicy,now);
 const variants=new Map(),statuses={};
 if(!catalogCurrent(record,approval,now))throw Error('SEO source not current');
 const provider=record.event.partner,rights=translationPolicy.providers[provider];
 let store;
 for(const lang of TRANSLATION_LANGUAGES){
  statuses[lang]='missing';
  if(!source)continue;
  const sample=catalogPreviewSample({record,approval,source,lang,translationPolicy,now});
  const native=nativeCatalogSeoDescription(source,provider,lang);
  if(native&&sample.source.partner[lang]===native){
   variants.set(lang,{sample,description:native,kind:'native'});statuses[lang]='native';continue;
  }
  if(!rights?.translationsAllowed||!rights.externalProcessingAllowed||!sample.key||!sample.demandPilot)continue;
  store??=getStoreFn({name:PREVIEW_STORE,consistency:'strong'});
  const cachedSample=await catalogCacheSample({sample,store,snapshot,fullSourcesById,translationPolicy,now});
  const cached=await readOperatorTranslation(store,cachedSample);
  const description=cachedCatalogSeoDescription(source,lang,cached);
  if(description){variants.set(lang,{sample:cachedSample,description,kind:'cached'});statuses[lang]='cached';}
 }
 return {variants,statuses,...catalogSeoCluster(record.slug,variants)};
}
async function loadSources({manifest,snapshot,deployId,now}){
 const bundle=JSON.parse(await readFile('generated/ate-full-source/sources.json','utf8'));
 return readFullSourceBundle({bundle,manifest,snapshot,deployId,now});
}
export function createCatalogTranslationPreview({loadFullSources=loadSources,loadTitleSources=loadCityTitleSources,loadSeoRelease=async()=>JSON.parse(await readFile('generated/ate-full-source/seo-release.json','utf8')),loadProductionCandidate=async()=>JSON.parse(await readFile('generated/ate-full-source/production-candidate.json','utf8')),loadSitemapBase=()=>readFile('dist/sitemap.xml','utf8'),readEnv=n=>process.env[n],getUserFn=getUser,verifyOriginFn=verifyRequestOrigin,getStoreFn,fetchImpl=globalThis.fetch,clock=()=>new Date(),translationPolicy=policy}={}){
 return async ({request,context,record,approval,manifest,snapshot,lang,loadShell})=>{
  const url=new URL(request.url),now=clock();
  if(!catalogPreviewReadContext(url,context)||!['GET','HEAD','POST'].includes(request.method)||(request.method==='POST'&&!catalogPreviewContext(url,context)))return reply(404,{error:'not-found'});
  const post=request.method==='POST';
  const seoMode=url.searchParams.has('ate-seo')?url.searchParams.get('ate-seo'):null;
  const migration=seoMode==='migrate';
  if(seoMode!==null){
   if((migration?request.method!=='POST':request.method!=='GET')||!['report','html','release-report','release-html','migrated-report','migrated-html','migrated-sitemap','migrate','public-report','public-html','public-sitemap'].includes(seoMode)||url.search!=='?ate-seo='+seoMode||!url.pathname.endsWith('/')||
      request.headers.get('x-ajsee-seo-rehearsal')!=='1'||request.headers.get('sec-fetch-site')==='cross-site'||
      (request.headers.has('origin')&&request.headers.get('origin')!==url.origin))return reply(403,{error:'invalid-seo-request'});
   if(migration&&(request.body!==null||request.headers.get('origin')!==url.origin||request.headers.get('x-ajsee-migration-confirm')!=='copy-existing-v2-test'))return reply(403,{error:'invalid-migration-request'});
   try{if(migration)verifyOriginFn(request);if(!(await getUserFn())?.roles?.includes('admin'))return reply(403,{error:'forbidden'});}catch{return reply(403,{error:'forbidden'});}
  }
  if(post&&!migration){
   if(url.search||!url.pathname.endsWith('/')||request.body!==null||request.headers.get('origin')!==url.origin||request.headers.get('sec-fetch-site')==='cross-site'||request.headers.get('x-ajsee-operator-translate')!=='catalog-missing-locale')return reply(403,{error:'invalid-request'});
   try{verifyOriginFn(request);if(!(await getUserFn())?.roles?.includes('admin'))return reply(403,{error:'forbidden'});}catch{return reply(403,{error:'forbidden'});}
  }
  if(readEnv('AJSEE_TRANSLATION_ENABLED')!=='false'||translationPolicy.enabled!==false)return reply(409,{error:'translation-must-remain-disabled'});
  if(!catalogCurrent(record,approval,now))return reply(404,{error:'sample-unavailable'});
  let sources;
  try{sources=await loadFullSources({manifest,snapshot,deployId:context.deploy.id,now});}
  catch{if(post||seoMode!==null)return reply(503,{error:'source-unavailable'});sources=new Map();}
  if(seoMode!==null){
   try{
    if(migration){
     const args={release:await loadSeoRelease(),manifest,snapshot,fullSourcesById:sources,translationPolicy,now,deployId:context.deploy.id,makeSample:catalogPreviewSample};
     const result=await migratePreviewRelease({url,context,args,loadFullSources,getStoreFn});
     const clusters=readLocalizedRelease(args);
     const projection=projectLocalizedSitemap(await loadSitemapBase(),clusters);
     return reply(200,{...result,sitemapUrls:projection.total,additionalUrls:projection.additional});
    }
    if(seoMode.startsWith('public-')){
     const args={release:await loadProductionCandidate(),manifest,snapshot,fullSourcesById:sources,translationPolicy,now,deployId:context.deploy.id,makeSample:catalogPreviewSample};
     const clusters=productionCatalogClusters(args);
     const verified=await verifyMigrationDestination(args.release.migration,getStoreFn({name:TEST_TRANSLATION_V2_STORE,consistency:'strong'}));
     const projection=projectLocalizedSitemap(await loadSitemapBase(),clusters);
     if(seoMode==='public-sitemap')return new Response(projection.xml,{headers:{...headers,'Content-Type':'application/xml; charset=utf-8'}});
     const cluster=clusters.get(record.slug);
     if(seoMode==='public-report')return reply(200,{verifiedMigrations:verified,sitemapUrls:projection.total,additionalUrls:projection.additional,eligibleLanguages:cluster?.languages||[],translationCalls:0,published:false});
     if(!cluster?.variants.has(lang))return reply(409,{error:'not-seo-eligible',published:false});
     const titles=await loadTitleSources({snapshot,deployId:context.deploy.id});
     const html=renderPublicCatalogVariant(await loadShell(lang),cluster,lang,now,{titleSources:titles});
     return new Response(html.replace('</head>','<meta name="robots" content="noindex, nofollow"></head>'),{headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Language':lang}});
    }
    const migrated=seoMode.startsWith('migrated-'),frozen=migrated||seoMode.startsWith('release-');
    let cluster,verified=0;
    if(frozen){
     const args={release:await loadSeoRelease(),manifest,snapshot,fullSourcesById:sources,translationPolicy,now,deployId:context.deploy.id,makeSample:catalogPreviewSample};
     let clusters;
     if(migrated){
      const publication=await readVerifiedLocalizedPublication(args,getStoreFn({name:TEST_TRANSLATION_V2_STORE,consistency:'strong'}));
      clusters=publication.clusters;verified=publication.verified;
     }else clusters=readLocalizedRelease(args);
     if(seoMode==='migrated-sitemap'){
      const projection=projectLocalizedSitemap(await loadSitemapBase(),clusters);
      return new Response(projection.xml,{headers:{...headers,'Content-Type':'application/xml; charset=utf-8','X-AJSEE-Verified-Migrations':String(verified)}});
     }
     cluster=clusters.get(record.slug);
    }else cluster=await collectCatalogSeoVariants({record,approval,source:sources.get(record.id),fullSourcesById:sources,snapshot,translationPolicy,now,getStoreFn});
    if(!cluster)return reply(409,{error:'not-seo-eligible',published:false});
    if(frozen)cluster.statuses=Object.fromEntries(TRANSLATION_LANGUAGES.map(l=>[l,cluster.variants.get(l)?.kind||'missing']));
    // This is a private rehearsal, not the actual sitemap or published HTML.
    if(seoMode.endsWith('report'))return reply(200,{slug:record.slug,locales:cluster.statuses,eligibleLanguages:cluster.languages,sitemapCandidates:cluster.sitemapCandidates,translationCalls:0,published:false,...(migrated?{verifiedMigrations:verified}:{})});
    const variant=cluster.variants.get(lang);
    if(!variant)return reply(409,{error:'not-seo-eligible',locales:cluster.statuses,published:false});
    let displayTitle=null;
    try{
     const titles=await loadTitleSources({snapshot,deployId:context.deploy.id});
     const title=titles.get(record.slug);
     if(title?.id===record.id&&title.original===record.event.title)displayTitle=resolveCityTitle(title,lang);
    }catch{/* Original title remains a valid label. */}
    const html=renderOperatorDetail(await loadShell(lang),variant.sample,lang,variant.kind==='cached'?variant.description:null,now,{catalogRoute:true,displayTitle,seoLanguages:cluster.languages});
    return new Response(html,{headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Language':lang}});
   }catch{return reply(503,{error:migration?'test-migration-unavailable':'seo-rehearsal-unavailable'});}
  }
  let sample=catalogPreviewSample({record,approval,source:sources.get(record.id),lang,translationPolicy,now});
  if(!sample)return reply(404,{error:'sample-unavailable'});
  if(post&&(!sample.key||request.headers.get('x-ajsee-source-key')!==sample.key))return reply(409,{error:'not-approved-pilot-target'});
  let description=null;
  try{
   if(sample.key){
    const store=getStoreFn({name:PREVIEW_STORE,consistency:'strong'});
    sample=await catalogCacheSample({sample,store,snapshot,fullSourcesById:sources,translationPolicy,now});
    if(post){
     const result=await translateOperatorSample({store,sample,clock,translate:async job=>{
      const subscriptionId=readEnv('AZURE_SUBSCRIPTION_ID');
      const verifyFreeResource=createAzureF0Verifier({subscriptionId,tenantId:readEnv('AZURE_TENANT_ID'),clientId:readEnv('AZURE_CLIENT_ID'),clientSecret:readEnv('AZURE_CLIENT_SECRET'),key:readEnv('AZURE_TRANSLATOR_KEY'),region:readEnv('AZURE_TRANSLATOR_REGION'),fetchImpl});
      const reserveFreeCharacters=createFreeQuotaReservation({subscriptionId,store:createFreeQuotaStore({getStoreFn}),clock});
      const engine=createAzureF0Translator({verifyFreeResource,reserveFreeCharacters,fetchImpl});
      return sample.translationSegments?engine.translateSegments({segments:sample.translationSegments,targetLanguage:lang}):engine.translate(job);
     }});
     if(result.status==='already-claimed')return reply(409,result);
     description=await readOperatorTranslation(store,sample);
     return description?reply(200,{...result,targetLanguage:lang,description,translationEnabled:false}):reply(503,{error:'cached-result-unavailable'});
    }
    description=await readOperatorTranslation(store,sample);
   }
  }catch{if(post)return reply(503,{error:'preview-unavailable-do-not-retry-translation'});sample={...sample,demandPilot:false};}
  let title=null;
  try{
   const titles=await loadTitleSources({snapshot,deployId:context.deploy.id});
   const source=titles.get(record.slug);
   if(source?.id===record.id&&source.original===record.event.title)title=resolveCityTitle(source,lang);
  }catch{/* Keep the original when private title evidence is unavailable. */}
  const html=renderOperatorDetail(await loadShell(lang),catalogPreviewContext(url,context)?sample:{...sample,demandPilot:false},lang,description,now,{catalogRoute:true,displayTitle:title});
  return new Response(request.method==='HEAD'?null:html,{headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Language':lang}});
 };
}
