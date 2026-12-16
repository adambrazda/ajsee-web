// UI availability is separate from index eligibility and from translation writes.
import {productionLocalizedContext} from './catalog-runtime-release.js';
import {installPreviewHeaderLanguages,renderOperatorDetail} from './operator-detail-preview.js';
import {TRANSLATION_LANGUAGES} from './demand.js';
import {resolveCityTitle} from './city-title-localization.js';
export function sixLanguageProductionContext(url,context,env=process.env){
 return env.AJSEE_ATE_SIX_LANGUAGE_UI==='true'&&productionLocalizedContext(url,context,env);
}
export const SIX_LANGUAGE_PREVIEW_ORIGIN='https://deploy-preview-381--ajsee-demo.netlify.app';
export function sixLanguagePreviewContext(url,context){
 return url.origin===SIX_LANGUAGE_PREVIEW_ORIGIN&&context?.site?.name==='ajsee-demo'&&context?.deploy?.context==='deploy-preview'&&context.deploy.published===false&&/^[a-zA-Z0-9_-]{12,80}$/.test(context.deploy.id||'');
}
export function renderCatalogLanguageFallback(shell,sample,lang,now,{translated=null,titleSources=new Map()}={}){
 const record=sample.record,title=titleSources.get(record.slug);
 const displayTitle=title?.id===record.id&&title.original===record.event.title?resolveCityTitle(title,lang):null;
 // A UI-only route must never be treated as a verified SEO variant.
 // Disable the old operator POST controls; the public demand toolbar is
 // independently attached only when its explicit runtime gate permits it.
 return renderOperatorDetail(shell,{...sample,demandPilot:false},lang,translated,now,{
  catalogRoute:true,displayTitle,uiOnly:true
 });
}
export function installSixLanguageHeader(html,record,lang){
 return installPreviewHeaderLanguages(html,record.event.partner,lang,record.slug,{allowedLanguages:TRANSLATION_LANGUAGES});
}
