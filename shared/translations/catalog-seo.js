// Read-only SEO eligibility contract. No writes, transport or index activation.
import {LANGUAGES,ORIGIN,detailPath} from '../event-details/state.js';
import {MAX_TRANSLATION_OUTPUT} from './translation-limits.js';
import {localLanguageCandidate,ticketmasterSourceEligibility} from './local-language-candidate.js';
const comparable=s=>s.normalize('NFC').replace(/\s+/gu,' ').trim().toLowerCase();
const usable=s=>typeof s==='string'&&s.length>=80&&s.length<=MAX_TRANSLATION_OUTPUT&&s.trim()===s&&!/[<>\u0000-\u001f\u007f]/u.test(s);
// A provider label or exact validated cache is required. The local heuristic
// only vetoes clear conflicts; it never creates language provenance.
function agrees(text,lang){
 if(!usable(text))return false;
 const result=localLanguageCandidate(text);
 return result.reason!=='mixed'&&(result.language==='und'||result.language===lang);
}
export function nativeCatalogSeoDescription(source,provider,lang){
 if(!LANGUAGES.includes(lang)||!source||!Object.hasOwn(source.partner||{},lang))return null;
 const text=source.partner[lang];
 if(provider==='ticketmaster'){
  if(source.sourceLanguage!==lang||!ticketmasterSourceEligibility(source).eligible)return null;
 }else if(!['smsticket','colosseumticket'].includes(provider)||source.sourceEvidence?.[lang]!=='provider-feed-label')return null;
 if(!agrees(text,lang))return null;
 // Identical content under multiple labels is not proof of distinct locales.
 if(Object.entries(source.partner).some(([l,v])=>l!==lang&&typeof v==='string'&&comparable(v)===comparable(text)))return null;
 return text;
}
export function cachedCatalogSeoDescription(source,lang,translated){
 if(!LANGUAGES.includes(lang)||!source||!agrees(translated,lang))return null;
 if([source.sourceText,...Object.values(source.partner||{})].some(v=>typeof v==='string'&&comparable(v)===comparable(translated)))return null;
 return translated;
}
export function catalogSeoCluster(slug,variants){
 if(!/^akce-[a-f0-9]{24}$/.test(slug)||!(variants instanceof Map)||[...variants.keys()].some(l=>!LANGUAGES.includes(l)))throw Error('Invalid SEO cluster');
 const languages=LANGUAGES.filter(l=>variants.has(l));
 const alternates=languages.length>1?languages.map(language=>({language,url:ORIGIN+detailPath(slug,language)})):[];
 if(alternates.length&&languages.includes('cs'))alternates.push({language:'x-default',url:ORIGIN+detailPath(slug,'cs')});
 const sitemapCandidates=languages.map(language=>({language,loc:ORIGIN+detailPath(slug,language),alternates:alternates.map(x=>({...x}))}));
 return {languages,alternates,sitemapCandidates};
}
