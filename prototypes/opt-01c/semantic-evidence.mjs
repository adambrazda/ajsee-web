import {runSteps} from './ordered-work.mjs';
import {composeSiteSEOAsync,composeDailySiteSEOAsync} from './site-seo.mjs';
import {verifySEOAsync} from './semantic-seo.mjs';
import {isDeepStrictEqual} from 'node:util';
import {JSDOM} from 'jsdom';
// Trusted evidence must be independently rebuilt from approved sources and prior cache.
export function createEvidenceGate({rebuild,dailyCatalog=false,onProgress}){
 if(typeof rebuild!=='function')throw Error('Trusted rebuild required');
 return async (next,previous,evidence)=>{
  const expected=await rebuild({...previous},evidence);
  for(const name of ['localized-release.json','full-sources.json','title-sources.json','approvals.json']){
   if(typeof expected.files?.[name]!=='string'||!isDeepStrictEqual(JSON.parse(next[name]),JSON.parse(expected.files[name])))throw Error('Protected evidence mismatch: '+name);
  }
  for(const name of ['catalog.json','registry.json']){
   if(typeof expected.files?.[name]!=='string'||!isDeepStrictEqual(JSON.parse(next[name]),JSON.parse(expected.files[name])))throw Error('Planner evidence mismatch: '+name);
  }
  if(next['runtime-release.json']!==expected.files['runtime-release.json'])throw Error('Runtime marker mismatch');
  // Full-site mode requires independently reconstructed ownership and catalog XML.
  // Never infer ownership from candidate HTML or URL prefixes.
  let pages;
  if(dailyCatalog){
   const composed=await composeDailySiteSEOAsync({previous,registry:JSON.parse(expected.files['registry.json']),observedAt:evidence.observedAt,html:evidence.html,clusters:expected.clusters,dependentHtml:evidence.dependentHtml},onProgress);
   if(!isDeepStrictEqual(expected.dependentHtml,evidence.dependentHtml))throw Error('Independent dependent HTML mismatch');
   const stored=evidence.dependentHtml===undefined?undefined:JSON.stringify({version:1,html:evidence.dependentHtml});
   if(next['dependent-pages.json']!==stored)throw Error('Dependent HTML asset mismatch');
   if(!isDeepStrictEqual(composed.historyPages,evidence.renderedHistoryPages??evidence.renderedPages))throw Error('Rendered history fingerprint mismatch');
   if(next['sitemap.xml']!==composed.xml)throw Error('Full-site sitemap mismatch');
   pages=composed.pages;
  }else if(expected.siteSEO!==undefined){
   const composed=await composeSiteSEOAsync({previous,ownedUrls:expected.siteSEO.ownedUrls,delta:{xml:expected.siteSEO.catalogXml,html:evidence.html,clusters:expected.clusters}},onProgress);
   if(next['sitemap.xml']!==composed.xml)throw Error('Full-site sitemap mismatch');
   pages=composed.pages;
  }else{
   pages=await verifySEOAsync({xml:next['sitemap.xml'],html:evidence.html,clusters:expected.clusters},onProgress);
  }
  if(!isDeepStrictEqual(pages,evidence.renderedPages))throw Error('Rendered fingerprint mismatch');
  if(!isDeepStrictEqual(Object.keys(evidence.html).sort(),Object.keys(expected.affiliate).sort()))throw Error('Affiliate coverage mismatch');
  await runSteps((function*(){
  for(const [url,html] of Object.entries(evidence.html)){
   const d=new JSDOM(html);try{
    const links=[...d.window.document.querySelectorAll('.detail-cta')].map(n=>n.getAttribute('href'));
    if(!isDeepStrictEqual(links,expected.affiliate[url]))throw Error('Affiliate mismatch');
   }finally{d.window.close();}
   yield "affiliate-verification";
  }
  })(),onProgress);
  return true;
 };
}
