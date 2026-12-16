// Server-only bridge. Not a route, build hook or scheduled function.
// Do not attach to visitor traffic until complete trusted source data is wired.
import { createAzureF0Verifier } from './azure-f0-verify.js';
import { createAzureF0Translator } from './azure-f0.js';
import { createFreeQuotaReservation } from './free-quota.js';
import { createFreeQuotaStore } from './free-quota-store.js';
import { createCityTranslationStore } from '../event-details/city-translation-store.js';
import { runCityTranslationWorker,readCityTranslationCache } from '../event-details/city-translation-worker.js';
import { planCityTranslations,validateTranslationPolicy } from '../event-details/city-translation-plan.js';
import { resolveExistingDescription,validateTranslationDemands } from './demand.js';
export const CITY_TRANSLATION_ENGINE='azure-translator-f0-v3';
export function createCityF0Service({readEnv=name=>process.env[name],fetchImpl=globalThis.fetch,getStoreFn,clock=()=>new Date()}={}){
 const createStore=()=>createCityTranslationStore({getStoreFn});
 const createTranslator=()=>{
  // Lazy verifier and quota store: a cache hit must not read Azure credentials,
  // acquire a token, open the free quota ledger or send text.
  return {engine:CITY_TRANSLATION_ENGINE,async translate(job){
   const subscriptionId=readEnv('AZURE_SUBSCRIPTION_ID');
   const verifyFreeResource=createAzureF0Verifier({subscriptionId,tenantId:readEnv('AZURE_TENANT_ID'),clientId:readEnv('AZURE_CLIENT_ID'),clientSecret:readEnv('AZURE_CLIENT_SECRET'),key:readEnv('AZURE_TRANSLATOR_KEY'),region:readEnv('AZURE_TRANSLATOR_REGION'),fetchImpl});
   const reserveFreeCharacters=async demand=>createFreeQuotaReservation({subscriptionId,store:createFreeQuotaStore({getStoreFn}),clock})(demand);
   return createAzureF0Translator({verifyFreeResource,reserveFreeCharacters,fetchImpl}).translate(job);
  }};
 };
 return {
  // Caller must supply trusted current manifest, snapshot and variants; never
  // pass browser input directly. Context must come from trusted runtime.
  async translateRequested({manifest,snapshot,policy,demands=[],trustedVariantsById=new Map(),fullSourcesById=null,context='',published=false}){
   validateTranslationPolicy(policy,clock());
   if(context!=='production'||published!==true||!policy.enabled||readEnv('AJSEE_TRANSLATION_ENABLED')!=='true')return {status:'disabled',completed:0,failed:0};
   return runCityTranslationWorker({manifest,snapshot,policy,demands,trustedVariantsById,fullSourcesById,activation:true,context,createStore,createTranslator,clock,maxPerRun:1});
  },
  // Existing translations are preserved exactly. This lookup never calls the
  // translator and treats inaccessible cache as absent, not a new job.
  async resolveRequested({manifest,snapshot,policy,id,targetLanguage,trustedVariantsById=new Map(),fullSourcesById=null,context='',published=false}){
   validateTranslationPolicy(policy,clock());
   const demands=[{id,targetLanguage}];validateTranslationDemands(demands);
   const trusted=trustedVariantsById.get(id)||{};
   const plan=planCityTranslations({manifest,snapshot,policy,demands,trustedVariantsById,fullSourcesById,now:clock()});
   const status=plan.details.find(x=>x.id===id)?.locales[targetLanguage]?.status;
   if(status==='editorial'||status==='native'){
    const c=manifest.entries.find(x=>x.id===id)?.partnerContent;
    return resolveExistingDescription({targetLanguage,editorial:trusted.editorial,partner:{...(c?{[c.language]:c.description}:{}),...fullSourcesById?.get(id)?.partner,...trusted.partner}});
   }
   if(!plan.jobs.length||context!=='production'||published!==true||readEnv('AJSEE_TRANSLATION_ENABLED')!=='true')return null;
   try{
    const cache=await readCityTranslationCache({store:createStore(),engine:CITY_TRANSLATION_ENGINE,now:clock()});
    const result=planCityTranslations({manifest,snapshot,policy,demands,trustedVariantsById,fullSourcesById,cache,now:clock()});
    const hit=result.details.find(x=>x.id===id)?.locales[targetLanguage];
    if(hit?.status==='cached')return {status:'cached',description:cache.entries.find(x=>x.key===hit.key).description};
   }catch{/* No translator call on a read, even during storage outage. */}
   return null;
  }
 };
}
