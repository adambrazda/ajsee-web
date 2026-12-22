import {composeSiteSEOAsync,composeDailySiteSEOAsync} from './site-seo.mjs';
import {verifySEOAsync} from './semantic-seo.mjs';
import {isDeepStrictEqual} from 'node:util';
import {setImmediate as yieldTurn} from 'node:timers/promises';
// Compare the independently rebuilt protected artifacts in a short-lived
// scope. Only the small trusted inputs needed for the semantic gate survive.
// Do not retain duplicate rendered HTML, complete file maps or rebuild evidence
// during the following expensive DOM passes.
function trustedProjection(expected,next,evidence,dailyCatalog){
  for(const name of ['localized-release.json','full-sources.json','title-sources.json','approvals.json']){
   if(typeof expected.files?.[name]!=='string'||!isDeepStrictEqual(JSON.parse(next[name]),JSON.parse(expected.files[name])))throw Error('Protected evidence mismatch: '+name);
  }
  for(const name of ['catalog.json','registry.json']){
   if(typeof expected.files?.[name]!=='string'||!isDeepStrictEqual(JSON.parse(next[name]),JSON.parse(expected.files[name])))throw Error('Planner evidence mismatch: '+name);
  }
  if(next['runtime-release.json']!==expected.files['runtime-release.json'])throw Error('Runtime marker mismatch');
  // Full-site mode requires independently reconstructed ownership and catalog XML.
  // Never infer ownership from candidate HTML or URL prefixes.
  if(!expected.affiliate||!isDeepStrictEqual(Object.keys(evidence.html).sort(),Object.keys(expected.affiliate).sort()))throw Error('Affiliate coverage mismatch');
 if(dailyCatalog){
  if(!isDeepStrictEqual(expected.dependentHtml,evidence.dependentHtml))throw Error('Independent dependent HTML mismatch');
  const stored=evidence.dependentHtml===undefined?undefined:JSON.stringify({version:1,html:evidence.dependentHtml});
  if(next['dependent-pages.json']!==stored)throw Error('Dependent HTML asset mismatch');
  return {registry:JSON.parse(expected.files['registry.json']),clusters:expected.clusters,affiliate:expected.affiliate};
 }
 return {clusters:expected.clusters,affiliate:expected.affiliate,siteSEO:expected.siteSEO};
}
// Trusted evidence must be independently rebuilt from approved sources and prior cache.
export function createEvidenceGate({rebuild,dailyCatalog=false,onProgress}){
 if(typeof rebuild!=='function')throw Error('Trusted rebuild required');
 return async (next,previous,evidence)=>{
  const trusted=trustedProjection(await rebuild({...previous},evidence),next,evidence,dailyCatalog);
  // A new task boundary allows the isolated benchmark to collect discarded
  // evidence before the final semantic gate. No production GC hook is added.
  await yieldTurn();
  onProgress?.({phase:"trusted-evidence-verified",processed:1});
  let pages;
  if(dailyCatalog){
   const composed=await composeDailySiteSEOAsync({previous,registry:trusted.registry,observedAt:evidence.observedAt,html:evidence.html,clusters:trusted.clusters,dependentHtml:evidence.dependentHtml,expectedAffiliate:trusted.affiliate},onProgress);
   if(!isDeepStrictEqual(composed.historyPages,evidence.renderedHistoryPages??evidence.renderedPages))throw Error('Rendered history fingerprint mismatch');
   if(next['sitemap.xml']!==composed.xml)throw Error('Full-site sitemap mismatch');
   pages=composed.pages;
  }else if(trusted.siteSEO!==undefined){
   const composed=await composeSiteSEOAsync({previous,ownedUrls:trusted.siteSEO.ownedUrls,delta:{xml:trusted.siteSEO.catalogXml,html:evidence.html,clusters:trusted.clusters,expectedAffiliate:trusted.affiliate}},onProgress);
   if(next['sitemap.xml']!==composed.xml)throw Error('Full-site sitemap mismatch');
   pages=composed.pages;
  }else{
   pages=await verifySEOAsync({xml:next['sitemap.xml'],html:evidence.html,clusters:trusted.clusters,expectedAffiliate:trusted.affiliate},onProgress);
  }
  if(!isDeepStrictEqual(pages,evidence.renderedPages))throw Error('Rendered fingerprint mismatch');
  return true;
 };
}
