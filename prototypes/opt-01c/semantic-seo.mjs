import {runSteps,runStepsSync} from './ordered-work.mjs';
import {JSDOM} from 'jsdom';
import {fingerprintDocument} from '../../scripts/build-indexnow.mjs';
import {validatePages} from '../../shared/indexnow.js';
import {isDeepStrictEqual} from 'node:util';
import {createDetachedSeoParser} from './detached-seo-document.mjs';
// Verify the XML in its own synchronous scope. No sitemap DOM or node
// collection survives into the potentially hundreds of HTML parses.
function verifySitemapXml(xml,expected){
 const doc=new JSDOM(xml,{contentType:'text/xml'});
 try{
 const ns='http://www.sitemaps.org/schemas/sitemap/0.9';
 const root=doc.window.document.documentElement;
 if(root.localName!=='urlset'||root.namespaceURI!==ns)throw Error('Missing sitemap namespace');
 if([...root.children].some(n=>n.localName!=='url'||n.namespaceURI!==ns))throw Error('Unexpected sitemap element');
 const actual=new Map();
 for(const node of doc.window.document.getElementsByTagNameNS('http://www.sitemaps.org/schemas/sitemap/0.9','url')){
 const locs=node.getElementsByTagNameNS(ns,'loc');
 if(locs.length!==1||locs[0].parentNode!==node)throw Error('Invalid sitemap loc');
 const loc=locs[0].textContent;
 if(!expected.has(loc)||actual.has(loc))throw Error('Unexpected sitemap URL');
 const links=[...node.getElementsByTagNameNS('http://www.w3.org/1999/xhtml','link')].map(n=>({language:n.getAttribute('hreflang'),url:n.getAttribute('href')}));
 if([...node.getElementsByTagNameNS('http://www.w3.org/1999/xhtml','link')].some(n=>n.parentNode!==node||n.getAttribute('rel')!=='alternate'))throw Error('Invalid sitemap alternate');
 if(!isDeepStrictEqual(links,expected.get(loc).alternates))throw Error('Sitemap alternates mismatch');
 actual.set(loc,true);
 }
 if(actual.size!==expected.size)throw Error('Missing sitemap URL');
 }finally{doc.window.close();}
}
// Expected clusters must originate from the verified localized release, not the XML.
export function* verifySEOSteps({xml,html,clusters,allowEmpty=false,includeHistory=false,expectedAffiliate}){
 const entries=clusters.flatMap(c=>c.sitemapCandidates.map(x=>[x.loc,x]));
 const expected=new Map(entries);
 if(expected.size!==entries.length)throw Error('Duplicate expected sitemap URL');
 verifySitemapXml(xml,expected);
 yield "catalog-sitemap-verified";
 let parser;
 try{
 const pages={},historyPages={};
 if(expectedAffiliate!==undefined&&!isDeepStrictEqual(Object.keys(html).sort(),Object.keys(expectedAffiliate).sort()))throw Error('Affiliate coverage mismatch');
 parser=createDetachedSeoParser();
 for(const [url,body] of Object.entries(html)){
 let historySource;
 parser.withDocument(body,url,(h,serialize)=>{
 const canonical=[...h.querySelectorAll('link[rel=canonical]')],robots=[...h.querySelectorAll('meta[name=robots]')].map(n=>n.content);
 if(canonical.length!==1||canonical[0].getAttribute('href')!==url)throw Error('Canonical mismatch');
 const noindex=robots.some(v=>/\bnoindex\b/i.test(v));
 if(noindex===expected.has(url))throw Error('Index eligibility mismatch');
 const links=[...h.querySelectorAll('link[rel=alternate][hreflang]')].map(n=>({language:n.hreflang,url:n.getAttribute('href')}));
 if(!isDeepStrictEqual(links,expected.get(url)?.alternates??[]))throw Error('HTML alternates mismatch');
 // The old gate parsed this same exact HTML a second time solely to check
 // ordered literal href attributes, including noindex pages. Reuse this DOM.
 if(expectedAffiliate!==undefined){
  const affiliate=[...h.querySelectorAll('.detail-cta')].map(n=>n.getAttribute('href'));
  if(!isDeepStrictEqual(affiliate,expectedAffiliate[url]))throw Error('Affiliate mismatch');
 }
 if(!noindex){
  pages[url]=fingerprintDocument(h,url);
  if(includeHistory){
   // The original history helper removes price notes and reparses serialized HTML.
   // Preserve exactly that operation with the already parsed document as its input.
   if(/\/(?:udalosti)\//.test(new URL(url).pathname)){
    h.querySelectorAll('main .detail-price-note').forEach(node=>node.remove());
    const serialized=serialize();
    // If the serialized document is literally the original input, reparsing
    // with the identical URL/options produces the same fingerprint. Otherwise
    // keep the legacy exact round-trip, after releasing the first document.
    if(serialized===body)historyPages[url]=pages[url];
    else historySource=serialized;
   }else historyPages[url]=pages[url];
  }
 }
 });
 if(historySource!==undefined)historyPages[url]=parser.withDocument(historySource,url,h=>fingerprintDocument(h,url));
 yield "detail-seo";
 }
 if(Object.keys(pages).length!==expected.size)throw Error('Missing rendered page');
 const verified=allowEmpty&&Object.keys(pages).length===0?pages:validatePages(pages);
 return includeHistory?{pages:verified,historyPages}:verified;
 }finally{parser?.close();}
}

export const verifySEO=args=>runStepsSync(verifySEOSteps(args));
export const verifySEOAsync=(args,onProgress)=>runSteps(verifySEOSteps(args),onProgress);
