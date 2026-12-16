// Private IndexNow projection and reversible manifest delta. Pure: no IO/network.
import {JSDOM} from 'jsdom';
import {validatePages,changedUrls} from '../shared/indexnow.js';
import {CITY_DETAIL_SLUG} from '../shared/event-details/city-detail-publication.js';
import {CITIES} from './build-city-catalog-preview.mjs';
import {CITY_LANGS,cityLocalePath} from './city-locale-copy.mjs';

function sitemapUrls(xml){
 if(typeof xml!=='string'||xml.length>5_000_000||/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error('Invalid candidate XML');
 const dom=new JSDOM(xml,{contentType:'application/xml'});
 try{
  const root=dom.window.document.documentElement,ns='http://www.sitemaps.org/schemas/sitemap/0.9';
  if(root.localName!=='urlset'||root.namespaceURI!==ns)throw Error('Invalid candidate root');
  const urls=new Set();
  for(const node of root.children){
   const loc=node.getElementsByTagNameNS(ns,'loc');
   if(node.localName!=='url'||loc.length!==1||urls.has(loc[0].textContent))throw Error('Invalid candidate URL');
   urls.add(loc[0].textContent);
  }
  return urls;
 }finally{dom.window.close();}
}
const cityRoute=url=>{
 const match=new URL(url).pathname.match(/^\/(?:(en|de|sk|pl|hu)\/)?udalosti\/([a-z0-9-]+)\/$/);
 return match&&CITY_DETAIL_SLUG.test(match[2])?{language:match[1]||'cs',slug:match[2]}:null;
};
const exact=(urls,pages)=>urls.size===Object.keys(pages).length&&[...urls].every(u=>Object.hasOwn(pages,u));
const cityGuides=new Set(CITIES.flatMap(c=>CITY_LANGS.map(l=>'https://ajsee.cz'+cityLocalePath(c.slug,l))));
export function projectLocalizedIndexNow({baseline,baseXml,candidateXml,renderedPages,cityPages={},deployId}){
 if(baseline?.version!==1||!/^[a-zA-Z0-9_-]{12,80}$/.test(deployId||'')||!renderedPages||typeof renderedPages!=='object'||Array.isArray(renderedPages))throw Error('Invalid candidate input');
 validatePages(baseline.pages);
 const before=sitemapUrls(baseXml),after=sitemapUrls(candidateXml);
 if(!exact(before,baseline.pages)||[...before].some(u=>!after.has(u)))throw Error('Baseline sitemap mismatch');
 const pages={...baseline.pages};
 for(const [url,hash] of Object.entries(renderedPages)){
  const route=cityRoute(url);
  if(!route||!after.has(url)||!before.has('https://ajsee.cz/udalosti/'+route.slug+'/'))throw Error('Unexpected candidate page');
  if(route.language==='cs'&&!before.has(url))throw Error('Missing Czech baseline');
  pages[url]=hash;
 }
 if(!cityPages||typeof cityPages!=='object'||Array.isArray(cityPages))throw Error('Invalid city guide projection');
 for(const [url,hash] of Object.entries(cityPages)){
  if(!cityGuides.has(url)||!before.has(url)||!after.has(url)||Object.hasOwn(renderedPages,url))throw Error('Unexpected city guide projection');
  pages[url]=hash;
 }
 validatePages(pages);
 if(!exact(after,pages))throw Error('Candidate sitemap coverage mismatch');
 const additions=[...after].filter(u=>!before.has(u)).sort();
 const changed=changedUrls(baseline.pages,pages);
 // Rollback is the reverse delta: exact prior hashes for altered pages and
 // explicit removal notifications for routes absent in the baseline.
 const restore=Object.fromEntries(changed.filter(u=>Object.hasOwn(baseline.pages,u)).map(u=>[u,baseline.pages[u]]));
 const reversed={...pages,...restore};
 for(const u of additions)delete reversed[u];
 if(!exact(before,reversed)||changedUrls(baseline.pages,reversed).length)throw Error('Rollback verification failed');
 return {manifest:{version:1,pages},rollback:{version:1,deployId,remove:additions,restore,notify:changedUrls(pages,reversed)},summary:{baseline:before.size,total:after.size,additional:additions.length,changed:changed.length,rollbackVerified:true}};
}
