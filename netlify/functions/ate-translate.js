import {getStore} from '@netlify/blobs';
import {getUser,verifyRequestOrigin} from '@netlify/identity';
import {createApplicationRateLimiter} from '../../shared/application-rate-limit.js';
import {readFile} from 'node:fs/promises';
import publication from '../../content/catalog-publication.json' with {type:'json'};
import contentPolicy from '../../content/city-partner-content-policy.json' with {type:'json'};
import translationPolicy from '../../content/city-translation-policy.json' with {type:'json'};
import {effectiveCatalogManifest} from '../../shared/city-automatic-manifest.js';
import {catalogCurrent,catalogApprovalMap} from '../../shared/event-details/catalog-publication.js';
import {CITY_DETAIL_SLUG} from '../../shared/event-details/city-detail-publication.js';
import {catalogPreviewSample} from '../../shared/translations/catalog-translation-preview.js';
import {createBundledLocalizedSelector} from '../../shared/translations/catalog-runtime-release.js';
import {sixLanguagePreviewContext} from '../../shared/translations/catalog-six-language-ui.js';
import {previewColdSmokeContext,coldSmokeSampleEligible,runPreviewColdSmoke,COLD_SMOKE_STORE,COLD_SMOKE_SLUG,COLD_SMOKE_LANGUAGE,COLD_SMOKE_CONFIRM} from '../../shared/translations/catalog-preview-cold-smoke.js';
import {TEST_TRANSLATION_V2_STORE} from '../../shared/translations/catalog-verified-publication.js';
import {productionDemandContext,translateV2Demand,readV2Demand} from '../../shared/translations/catalog-v2-demand.js';
import {TRANSLATION_V2_STORE} from '../../shared/translations/catalog-translation-migration.js';
import {TRANSLATION_LANGUAGES} from '../../shared/translations/demand.js';
import {createAzureF0Verifier} from '../../shared/translations/azure-f0-verify.js';
import {createAzureF0Translator} from '../../shared/translations/azure-f0.js';
import {createFreeQuotaReservation} from '../../shared/translations/free-quota.js';
import {createFreeQuotaStore} from '../../shared/translations/free-quota-store.js';
const headers={'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff'};
const reply=(status,data)=>Response.json(data,{status,headers});
export function createProductionDemandHandler({env=process.env,getStoreFn=getStore,getUserFn=getUser,verifyOriginFn=verifyRequestOrigin,loadSnapshot=async()=>JSON.parse(await readFile('dist/event-detail-assets/catalog.json','utf8')),loadAsset=name=>readFile('generated/ate-full-source/'+name,'utf8'),clock=()=>new Date(),fetchImpl=globalThis.fetch,committed=publication,rights=contentPolicy,policy=translationPolicy,rateLimiter=createApplicationRateLimiter({env,fetchImpl})}={}){
 const selector=createBundledLocalizedSelector({loadAsset,translationPolicy:policy,makeSample:catalogPreviewSample});
 const previewSelector=createBundledLocalizedSelector({loadAsset,translationPolicy:policy,makeSample:catalogPreviewSample,mode:'rehearsal'});
 return async(request,context)=>{
  const url=new URL(request.url);
  const preview=sixLanguagePreviewContext(url,context);
  const smoke=request.headers.has('x-ajsee-cold-smoke');
  if(smoke&&!previewColdSmokeContext(url,context,env))return reply(404,{error:'not-found'});
  if((!preview&&!productionDemandContext(url,context,env))||url.pathname!=='/api/ate/translate'||url.search)return reply(404,{error:'not-found'});
  if(request.method!=='POST')return reply(405,{error:'method'});
  const slug=request.headers.get('x-ajsee-event-slug'),lang=request.headers.get('x-ajsee-target-language');
  if(request.body!==null||request.headers.get('origin')!==url.origin||request.headers.get('sec-fetch-site')==='cross-site'||
    request.headers.get('x-ajsee-translate')!=='one-description'||request.headers.get('x-ajsee-deploy-id')!==context.deploy.id||!CITY_DETAIL_SLUG.test(slug||'')||!TRANSLATION_LANGUAGES.includes(lang))return reply(403,{error:'invalid-request'});
  if(smoke){
   if(request.headers.get('x-ajsee-cold-smoke')!==COLD_SMOKE_CONFIRM||slug!==COLD_SMOKE_SLUG||lang!==COLD_SMOKE_LANGUAGE)return reply(403,{error:'invalid-request'});
   try{verifyOriginFn(request);if(!(await getUserFn())?.roles?.includes('admin'))return reply(403,{error:'forbidden'});}catch{return reply(403,{error:'forbidden'});}
  }
  // Admission before snapshot, release, translation store or Azure access.
  try{
   const admission=await rateLimiter({scope:'translation',ip:context?.ip,origin:url.origin});
   if(admission?.allowed===false)return Response.json({error:'rate-limit-exceeded'},{status:429,headers:{...headers,'Retry-After':String(admission.retryAfter)}});
   if(admission?.allowed!==true)throw Error('Invalid admission');
  }catch{return reply(503,{error:'rate-limiter-unavailable'});}
  try{
   const now=clock(),snapshot=await loadSnapshot(),deployId=context.deploy.id;
   const manifest=effectiveCatalogManifest(committed,snapshot,rights,now);
   const approval=catalogApprovalMap(manifest).get(slug),record=snapshot.records.find(r=>r.slug===slug);
   if(!catalogCurrent(record,approval,now))return reply(404,{error:'not-current'});
   const verified=await (preview?previewSelector:selector).getVerified({snapshot,manifest,now,deployId}),source=verified.fullSourcesById.get(record.id);
   if(!source)return reply(409,{error:'source-unavailable'});
   const sample=catalogPreviewSample({record,approval,source,lang,translationPolicy:policy,now});
   if(smoke&&!coldSmokeSampleEligible(sample))return reply(409,{error:'smoke-sample-unavailable'});
   if(sample.source.partner[lang])return reply(200,{status:'native',description:sample.source.partner[lang],targetLanguage:lang,translationCalls:0});
   if(!sample.demandPilot||!sample.key)return reply(409,{error:'target-unavailable'});
   // Ordinary PR 381 requests can only read test V2. The explicitly enabled
   // admin smoke has its own V2 store; it cannot change the SEO candidate.
   const store=getStoreFn({name:smoke?COLD_SMOKE_STORE:preview?TEST_TRANSLATION_V2_STORE:TRANSLATION_V2_STORE,consistency:'strong'});
   if(preview&&!smoke){
    const cached=await readV2Demand({sample,store});
    return cached?.status==='cached'?reply(200,{...cached,targetLanguage:lang}):reply(409,{error:'preview-translation-unavailable'});
   }
   const translate=async job=>{
    const subscriptionId=env.AZURE_SUBSCRIPTION_ID;
    const verifyFreeResource=createAzureF0Verifier({subscriptionId,tenantId:env.AZURE_TENANT_ID,clientId:env.AZURE_CLIENT_ID,clientSecret:env.AZURE_CLIENT_SECRET,key:env.AZURE_TRANSLATOR_KEY,region:env.AZURE_TRANSLATOR_REGION,fetchImpl});
    const reserveFreeCharacters=createFreeQuotaReservation({subscriptionId,store:createFreeQuotaStore({getStoreFn}),clock});
    const engine=createAzureF0Translator({verifyFreeResource,reserveFreeCharacters,fetchImpl});
    return job.translationSegments?engine.translateSegments({segments:job.translationSegments,targetLanguage:lang}):engine.translate({sourceLanguage:job.source.sourceLanguage,sourceText:job.source.sourceText,targetLanguage:lang});
   };
   const result=await (smoke?runPreviewColdSmoke:translateV2Demand)({sample,store,translate});
   return result.status==='blocked'?reply(409,{error:'translation-unavailable'}):reply(200,{...result,targetLanguage:lang,...(smoke?{previewOnly:true,published:false,sourceCharacters:sample.source.sourceText.length}: {})});
  }catch{return reply(503,{error:'translation-unavailable'});}
 };
}
export default createProductionDemandHandler();
export const config={path:'/api/ate/translate'};
