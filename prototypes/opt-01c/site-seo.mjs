import {JSDOM} from 'jsdom';
import {validatePages} from '../../shared/indexnow.js';
import {verifySEO} from './semantic-seo.mjs';
import {isDeepStrictEqual} from 'node:util';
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
export function composeSiteSEO({previous,ownedUrls,delta}){
 if(!Array.isArray(ownedUrls)||new Set(ownedUrls).size!==ownedUrls.length)throw Error('Invalid ownership');
 const owned=new Set(ownedUrls);
 const baseline=validatePages(JSON.parse(previous['indexnow-manifest.json']).pages);
 const history=JSON.parse(previous['history.json']).pages;
 if(!isDeepStrictEqual(baseline,Object.fromEntries(Object.entries(history).map(([u,v])=>[u,v.hash]))))throw Error('Baseline history mismatch');
 const changed=verifySEO(delta);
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
 return {xml:a.dom.serialize(),pages};
 }finally{a.dom.window.close();b?.dom.window.close();}
}
