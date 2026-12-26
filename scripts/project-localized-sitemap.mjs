// Shadow of the real sitemap: keep all existing URLs and fields; add only
// validated localized candidates and reciprocal alternate annotations.
import {JSDOM} from '../shared/jsdom.js';
import {ORIGIN,detailPath} from '../shared/event-details/state.js';
const NS='http://www.sitemaps.org/schemas/sitemap/0.9',XHTML='http://www.w3.org/1999/xhtml';
export function projectLocalizedSitemap(xml,clusters){
 if(typeof xml!=='string'||xml.length>5_000_000||/<!DOCTYPE|<!ENTITY/i.test(xml)||!(clusters instanceof Map))throw Error('Invalid shadow sitemap input');
 const dom=new JSDOM(xml,{contentType:'application/xml'});
 try{
  const d=dom.window.document,root=d.documentElement;
  if(root.localName!=='urlset'||root.namespaceURI!==NS)throw Error('Invalid sitemap root');
  const urls=new Map();
  for(const node of root.children){
   const loc=node.getElementsByTagNameNS(NS,'loc');
   if(node.localName!=='url'||loc.length!==1||urls.has(loc[0].textContent))throw Error('Invalid sitemap entry');
   urls.set(loc[0].textContent,node);
  }
  const baseline=urls.size;
  root.setAttributeNS('http://www.w3.org/2000/xmlns/','xmlns:xhtml',XHTML);
  for(const [slug,cluster] of clusters){
   if(!urls.has(ORIGIN+detailPath(slug)))throw Error('Missing approved Czech baseline in shadow sitemap');
   for(const item of cluster.sitemapCandidates){
    let node=urls.get(item.loc);
    if(!node){
     node=d.createElementNS(NS,'url');const loc=d.createElementNS(NS,'loc');loc.textContent=item.loc;node.append(loc);root.append(node);urls.set(item.loc,node);
    }
    for(const a of [...node.getElementsByTagNameNS(XHTML,'link')])a.remove();
    for(const a of item.alternates){const link=d.createElementNS(XHTML,'xhtml:link');link.setAttribute('rel','alternate');link.setAttribute('hreflang',a.language);link.setAttribute('href',a.url);node.append(link);}
   }
  }
  for(const node of urls.values())for(const link of node.getElementsByTagNameNS(XHTML,'link'))if(!urls.has(link.getAttribute('href')))throw Error('Unpublished alternate in shadow sitemap');
  return {xml:dom.serialize(),baseline,total:urls.size,additional:urls.size-baseline};
 }finally{dom.window.close();}
}
