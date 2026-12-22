import {runSteps,runStepsSync} from './ordered-work.mjs';
import {JSDOM} from 'jsdom';
import {validatePages} from '../../shared/indexnow.js';
import {verifySEOSteps} from './semantic-seo.mjs';
import {isDeepStrictEqual} from 'node:util';
import {validateHistory,projectHistory} from '../../shared/sitemap-history.js';
import {renderCandidateXml} from '../../scripts/sitemap-artifacts.mjs';
import {verifyDependentSteps} from './daily-dependent-pages.mjs';
import {validateCityRegistry} from '../../shared/city-identity-registry.js';
import {cityDetailSlug} from '../../shared/event-details/city-detail-publication.js';
import {LANGUAGES,ORIGIN,detailPath} from '../../shared/event-details/state.js';
const ns='http://www.sitemaps.org/schemas/sitemap/0.9';
const xn='http://www.w3.org/1999/xhtml';
function parse(xml){
 const dom=new JSDOM(xml,{contentType:'text/xml'});
 try{
 const root=dom.window.document.documentElement;
 if(root.localName!=='urlset'||root.namespaceURI!==ns)throw Error('Invalid site sitemap');
 const entries=new Map();
 for(const n of root.children){
  const loc=n.getElementsByTagNameNS(ns,'loc');
  if(n.localName!=='url'||n.namespaceURI!==ns||loc.length!==1||loc[0].parentNode!==n||entries.has(loc[0].textContent))throw Error('Invalid site sitemap entry');
  entries.set(loc[0].textContent,n);
 }
 return {dom,root,entries};
 }catch(e){dom.window.close();throw e;}
}
// Only independently established catalog ownership may authorize removal.
// The baseline must already have been verified against the published release.
function* composeSiteSteps({previous,ownedUrls,delta}){
 if(!Array.isArray(ownedUrls)||new Set(ownedUrls).size!==ownedUrls.length)throw Error('Invalid ownership');
 const owned=new Set(ownedUrls);
 const manifest=JSON.parse(previous['indexnow-manifest.json']);
 if(manifest.version!==1)throw Error('Invalid baseline IndexNow manifest');
 const baseline=validatePages(manifest.pages);
 const history=JSON.parse(previous['history.json']).pages;
 const baselineHistory=Object.fromEntries(Object.entries(history).map(([u,v])=>[u,v.hash]));
 // Price-verification notes are omitted only by historyFingerprint, not IndexNow.
 if(!isDeepStrictEqual(Object.keys(baseline).sort(),Object.keys(baselineHistory).sort())||
  Object.keys(baseline).some(url=>!new URL(url).pathname.includes('/udalosti/')&&baseline[url]!==baselineHistory[url]))throw Error('Baseline history mismatch');
 validatePages(baselineHistory);
 const {pages:changed,historyPages:newHistory}=yield* verifySEOSteps({...delta,allowEmpty:true,includeHistory:true});
 // The HTML verifier has closed its parser. Allow the caller to reclaim it
 // before opening both sitemap composition documents.
 yield "detail-seo-complete";
 const a=parse(previous['sitemap.xml']);
 let b;
 try{
 b=parse(delta.xml);
 if(!isDeepStrictEqual([...a.entries.keys()].sort(),Object.keys(baseline).sort()))throw Error('Baseline sitemap mismatch');
 for(const [url,node] of a.entries){
  if(owned.has(url))node.remove();
  else {
   if(b.entries.has(url)||Object.hasOwn(delta.html,url))throw Error('Noncatalog URL collision');
   for(const link of node.getElementsByTagNameNS(xn,'link')){
    const target=link.getAttribute('href');
    if(owned.has(target))throw Error('Cross-scope alternate requires rebuild');
   }
  }
 }
 for(const [url,node] of b.entries){
  for(const link of node.getElementsByTagNameNS(xn,'link'))if(!b.entries.has(link.getAttribute('href')))throw Error('Cross-scope alternate requires rebuild');
  a.root.appendChild(a.dom.window.document.importNode(node,true));
 }
 const pages=validatePages({...Object.fromEntries(Object.entries(baseline).filter(([u])=>!owned.has(u))),...changed});
 const historyPages=validatePages({...Object.fromEntries(Object.entries(baselineHistory).filter(([u])=>!owned.has(u))),...newHistory});
 return {xml:a.dom.serialize(),pages,historyPages};
 }finally{a.dom.window.close();b?.dom.window.close();}
}

const escape=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
export function catalogSitemapXml(clusters){
 return '<urlset xmlns="'+ns+'" xmlns:xhtml="'+xn+'">'+clusters.flatMap(c=>c.sitemapCandidates).map(x=>'<url><loc>'+escape(x.loc)+'</loc>'+x.alternates.map(a=>'<xhtml:link rel="alternate" hreflang="'+escape(a.language)+'" href="'+escape(a.url)+'"/>').join('')+'</url>').join('')+'</urlset>';
}
function exactRoutes(slugs){
 return new Set([...slugs].flatMap(slug=>LANGUAGES.map(lang=>ORIGIN+detailPath(slug,lang))));
}
// The existing verified registry and recorded published identities authorize
// only exact occurrence routes. Neither candidate HTML nor a path prefix grants ownership.
export function dailyCatalogOwnership(previous){
 const history=validateHistory(JSON.parse(previous['history.json']));
 const registry=validateCityRegistry(JSON.parse(previous['registry.json']),new Date(history.publishedAt));
 if(!isDeepStrictEqual(registry,history.cityRegistry??{version:1,entries:[]}))throw Error('Baseline registry mismatch');
 const slugs=new Set([...(history.cityDetailRoutes??[]),...registry.entries.map(r=>cityDetailSlug(r.id))]);
 const routes=exactRoutes(slugs);
 // Unknown occurrence-shaped URLs require explicit migration, never deletion.
 const baselineUrls=Object.keys(history.pages);
 for(const url of baselineUrls){
  if(/^https:\/\/ajsee\.cz\/(?:en\/|de\/|sk\/|pl\/|hu\/)?udalosti\/akce-[a-f0-9]{24}\/$/.test(url)&&!routes.has(url))throw Error('Unowned baseline catalog route');
 }
 return baselineUrls.filter(url=>routes.has(url));
}
// Keep closed XML documents and their entry maps out of generator frames.
function validateBaselineSitemapDates(previous){
 const baseline=parse(previous['sitemap.xml']);
 try{
  const history=JSON.parse(previous['history.json']).pages;
  for(const [url,node] of baseline.entries){
   const dates=node.getElementsByTagNameNS(ns,'lastmod');
   if(!Object.hasOwn(history,url)||dates.length>1||(dates[0]&&dates[0].parentNode!==node)||(dates[0]?.textContent??null)!==history[url].date)throw Error('Baseline sitemap date mismatch');
  }
 }finally{baseline.dom.window.close();}
}
function* composeDailySteps({previous,registry,observedAt,html,clusters,dependentHtml,expectedAffiliate}){
 const verified=validateCityRegistry(registry,new Date(observedAt));
 const routes=exactRoutes(verified.entries.map(r=>cityDetailSlug(r.id)));
 if([...Object.keys(html),...clusters.flatMap(c=>c.sitemapCandidates.map(x=>x.loc))].some(url=>!routes.has(url)))throw Error('Daily catalog scope mismatch');
 const ownedUrls=dailyCatalogOwnership(previous);
 validateBaselineSitemapDates(previous);
 yield "baseline-sitemap-verified";
 const xml=catalogSitemapXml(clusters);
 const composed=yield* composeSiteSteps({previous,ownedUrls,delta:{xml,html,clusters,expectedAffiliate}});
 yield "site-sitemap-composed";
 const dependents=yield* verifyDependentSteps({previous,html:dependentHtml,eligible:new Set(Object.keys(composed.pages))});
 yield "dependent-seo-complete";
 Object.assign(composed.pages,dependents);
 Object.assign(composed.historyPages,dependents); // these are not event detail routes
 const projected=projectHistory(validateHistory(JSON.parse(previous['history.json'])),Object.fromEntries(Object.entries(composed.historyPages).map(([url,hash])=>[url,{hash,date:null}])),observedAt);
 return {...composed,xml:renderCandidateXml(composed.xml,projected.pages)};
}

export const composeSiteSEO=args=>runStepsSync(composeSiteSteps(args));
export const composeSiteSEOAsync=(args,onProgress)=>runSteps(composeSiteSteps(args),onProgress);
export const composeDailySiteSEO=args=>runStepsSync(composeDailySteps(args));
export const composeDailySiteSEOAsync=(args,onProgress)=>runSteps(composeDailySteps(args),onProgress);
