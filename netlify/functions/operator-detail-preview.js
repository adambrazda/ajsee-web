import { readFile } from 'node:fs/promises';
import { getStore } from '@netlify/blobs';
import { getUser,verifyRequestOrigin } from '@netlify/identity';
import committed from '../../content/catalog-publication.json' with {type:'json'};
import contentPolicy from '../../content/city-partner-content-policy.json' with {type:'json'};
import policy from '../../content/city-translation-policy.json' with {type:'json'};
import { effectiveCatalogManifest } from '../../shared/city-automatic-manifest.js';
import { readFullSourceBundle } from '../../shared/translations/full-source-bundle.js';
import { selectOperatorSamples,operatorDemandSample,readOperatorTranslation,translateOperatorSample,renderOperatorDetail,PREVIEW_ROOT,PREVIEW_STORE } from '../../shared/translations/operator-detail-preview.js';
import { createAzureF0Verifier } from '../../shared/translations/azure-f0-verify.js';
import { createAzureF0Translator } from '../../shared/translations/azure-f0.js';
import { createFreeQuotaReservation } from '../../shared/translations/free-quota.js';
import { createFreeQuotaStore } from '../../shared/translations/free-quota-store.js';
const origin='https://deploy-preview-377--ajsee-demo.netlify.app';
const headers={'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff'};
const reply=(status,data)=>Response.json(data,{status,headers});
async function loadData(deployId,now){
 const snapshot=JSON.parse(await readFile('dist/event-detail-assets/catalog.json','utf8'));
 const manifest=effectiveCatalogManifest(committed,snapshot,contentPolicy,now);
 const bundle=JSON.parse(await readFile('generated/ate-full-source/sources.json','utf8'));
 const fullSourcesById=readFullSourceBundle({bundle,manifest,snapshot,deployId,now});
 return selectOperatorSamples({snapshot,fullSourcesById,policy,now});
}
export function createOperatorDetailPreview({loadSamples=loadData,loadShell=lang=>readFile('dist/event-detail-assets/'+lang+'.txt','utf8'),getUserFn=getUser,verifyOriginFn=verifyRequestOrigin,getStoreFn=getStore,readEnv=n=>process.env[n],fetchImpl=globalThis.fetch,clock=()=>new Date()}={}){
 return async (request,context)=>{
  const url=new URL(request.url),match=url.pathname.match(/^\/previews\/ate-detail\/(smsticket|colosseumticket|ticketmaster)\/(cs|en|de|sk|pl|hu)\/$/);
  if(url.origin!==origin||(url.search&&!['GET','HEAD'].includes(request.method))||!match||context?.deploy?.context!=='deploy-preview'||context?.site?.name!=='ajsee-demo'||context?.deploy?.published!==false||!context?.deploy?.id)return reply(404,{error:'not-found'});
  const [,,lang]=match,provider=match[1];
  if(!['GET','HEAD','POST'].includes(request.method))return reply(405,{error:'method-not-allowed'});
  const demandMode=request.headers.get('x-ajsee-operator-translate')==='one-missing-locale';
  if(request.method==='POST'){
   if(request.headers.get('origin')!==origin||request.headers.get('sec-fetch-site')==='cross-site'||request.body!==null||!['one-real-partner-sample','one-missing-locale'].includes(request.headers.get('x-ajsee-operator-translate')))return reply(403,{error:'invalid-request'});
   try{verifyOriginFn(request);if(!(await getUserFn())?.roles?.includes('admin'))return reply(403,{error:'forbidden'});}catch{return reply(403,{error:'forbidden'});}
  }
  if(readEnv('AJSEE_TRANSLATION_ENABLED')!=='false')return reply(409,{error:'translation-must-remain-disabled'});
  // Ticketmaster can translate only through the guarded regular catalogue.
  // Keep the historical sample route readable; do not allow manual bypass.
  if(provider==='ticketmaster'&&request.method==='POST')return reply(409,{error:'use-regular-catalogue'});
  try{
   const base=(await loadSamples(context.deploy.id,clock())).get(provider);
   if(!base)return reply(404,{error:'sample-unavailable'});
   const demand=operatorDemandSample(base,lang);
   let sample=demand||base;
   const native=sample.source.partner[lang];
   if(request.method==='POST'){
    if(lang!==sample.targetLanguage||native||demandMode!==Boolean(demand)||
       (demandMode&&request.headers.get('x-ajsee-source-key')!==sample.key))return reply(409,{error:'not-approved-pilot-target',targetLanguage:base.targetLanguage});
    const store=getStoreFn({name:PREVIEW_STORE,consistency:'strong'});
    if(await store.getWithMetadata('detail-'+sample.key,{type:'json'}))sample={...sample,cacheSlot:'detail-'+sample.key};
    const result=await translateOperatorSample({store,sample,clock,translate:async job=>{
     const subscriptionId=readEnv('AZURE_SUBSCRIPTION_ID');
     const verifyFreeResource=createAzureF0Verifier({subscriptionId,tenantId:readEnv('AZURE_TENANT_ID'),clientId:readEnv('AZURE_CLIENT_ID'),clientSecret:readEnv('AZURE_CLIENT_SECRET'),key:readEnv('AZURE_TRANSLATOR_KEY'),region:readEnv('AZURE_TRANSLATOR_REGION'),fetchImpl});
     const reserveFreeCharacters=createFreeQuotaReservation({subscriptionId,store:createFreeQuotaStore({getStoreFn}),clock});
     return createAzureF0Translator({verifyFreeResource,reserveFreeCharacters,fetchImpl}).translate(job);
    }});
    const description=demandMode&&result.status!=='already-claimed'?await readOperatorTranslation(store,sample):null;
    if(demandMode&&result.status!=='already-claimed'&&!description)return reply(503,{error:'cached-result-unavailable'});
    return reply(result.status==='already-claimed'?409:200,{...result,sourceLanguage:sample.source.sourceLanguage,targetLanguage:sample.targetLanguage,sourceCharacters:sample.source.sourceText.length,translationEnabled:false,...(description?{description}:{})});
   }
   let translated=null;
   if(!native&&lang===sample.targetLanguage)try{const store=getStoreFn({name:PREVIEW_STORE,consistency:'strong'});if(await store.getWithMetadata('detail-'+sample.key,{type:'json'}))sample={...sample,cacheSlot:'detail-'+sample.key};translated=await readOperatorTranslation(store,sample);}catch{/* fallback */}
   const html=renderOperatorDetail(await loadShell(lang),sample,lang,translated,clock());
   return new Response(request.method==='HEAD'?null:html,{headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Language':lang}});
  }catch{return reply(503,{error:'preview-unavailable-do-not-retry-translation'});}
 };
}
export default createOperatorDetailPreview();
export const config={path:'/previews/ate-detail/*'};
