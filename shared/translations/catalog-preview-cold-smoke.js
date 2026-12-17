// Explicit admin-only, one-shot cold V2 acceptance test. Never part of
// the public cache, the SEO candidate or the normal preview request path.
import {sixLanguagePreviewContext} from './catalog-six-language-ui.js';
import {translateV2Demand} from './catalog-v2-demand.js';
export const COLD_SMOKE_STORE='city-detail-translations-v2-pr381-smoke';
export const COLD_SMOKE_SLUG='akce-f83c3155b96abb03566df555';
export const COLD_SMOKE_LANGUAGE='pl';
export const COLD_SMOKE_CONFIRM='one-colosseum-pl-v2';
const CLAIM='operator-cold-smoke-claim-v1';
export function previewColdSmokeContext(url,context,env=process.env){
 return sixLanguagePreviewContext(url,context)&&env.AJSEE_ATE_PREVIEW_COLD_SMOKE==='true'&&
  env.AJSEE_TRANSLATION_ENABLED==='false'&&env.AJSEE_ATE_MIGRATE_V2!=='true';
}
export function coldSmokeSampleEligible(sample){
 const source=sample?.source;
 return !!(sample?.demandPilot&&sample.key&&sample.record?.slug===COLD_SMOKE_SLUG&&
  sample.record.event.partner==='colosseumticket'&&sample.targetLanguage===COLD_SMOKE_LANGUAGE&&
  source?.sourceLanguage==='cs'&&!source.partner?.pl&&typeof source.sourceText==='string'&&
  source.sourceText.length>=80&&source.sourceText.length<=1000&&!sample.translationSegments);
}
export async function runPreviewColdSmoke({sample,store,translate}){
 if(!coldSmokeSampleEligible(sample))throw Error('Ineligible cold smoke sample');
 return translateV2Demand({sample,store,translate:async job=>{
  // A separate lifetime claim also prevents another call after a source
  // fingerprint change, deploy change or uncertain prior transport.
  const claim=await store.setJSON(CLAIM,{version:1,key:job.key,targetLanguage:COLD_SMOKE_LANGUAGE},{onlyIfNew:true});
  if(claim?.modified!==true)throw Error('Cold smoke already attempted or uncertain');
  return translate(job);
 }});
}
