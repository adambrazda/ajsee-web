import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {catalogSeoCluster} from '../../shared/translations/catalog-seo.js';
import {fingerprint} from '../../scripts/build-indexnow.mjs';
import {validatePages,changedUrls} from '../../shared/indexnow.js';
import {isDeepStrictEqual} from 'node:util';
// Expected clusters must originate from the verified localized release, not the XML.
function verify({xml,html,clusters}){
 const doc=new JSDOM(xml,{contentType:'text/xml'});
 try{
 const expected=new Map(clusters.flatMap(c=>c.sitemapCandidates.map(x=>[x.loc,x])));
 const actual=new Map();
 for(const node of doc.window.document.getElementsByTagNameNS('http://www.sitemaps.org/schemas/sitemap/0.9','url')){
 const loc=node.getElementsByTagNameNS('http://www.sitemaps.org/schemas/sitemap/0.9','loc')[0]?.textContent;
 if(!expected.has(loc)||actual.has(loc))throw Error('Unexpected sitemap URL');
 const links=[...node.getElementsByTagNameNS('http://www.w3.org/1999/xhtml','link')].map(n=>({language:n.getAttribute('hreflang'),url:n.getAttribute('href')}));
 if(!isDeepStrictEqual(links,expected.get(loc).alternates))throw Error('Sitemap alternates mismatch');
 actual.set(loc,true);
 }
 if(actual.size!==expected.size)throw Error('Missing sitemap URL');
 const pages={};
 for(const [url,body] of Object.entries(html)){
 const d=new JSDOM(body);try{
 const h=d.window.document,canonical=[...h.querySelectorAll('link[rel=canonical]')],robots=[...h.querySelectorAll('meta[name=robots]')].map(n=>n.content);
 if(canonical.length!==1||canonical[0].getAttribute('href')!==url)throw Error('Canonical mismatch');
 const noindex=robots.some(v=>/\bnoindex\b/i.test(v));
 if(noindex===expected.has(url))throw Error('Index eligibility mismatch');
 const links=[...h.querySelectorAll('link[rel=alternate][hreflang]')].map(n=>({language:n.hreflang,url:n.getAttribute('href')}));
 if(!isDeepStrictEqual(links,expected.get(url)?.alternates??[]))throw Error('HTML alternates mismatch');
 if(!noindex)pages[url]=fingerprint(body,url);
 }finally{d.window.close();}
 }
 if(Object.keys(pages).length!==expected.size)throw Error('Missing rendered page');
 return validatePages(pages);
 }finally{doc.window.close();}
}
const slug='akce-'+'a'.repeat(24);
function fixture(langs){
 const cluster=catalogSeoCluster(slug,new Map(langs.map(l=>[l,{}])));
 const all=catalogSeoCluster(slug,new Map(['cs','en','de','sk','pl','hu'].map(l=>[l,{}])));
 const links=a=>a.map(x=>'<link rel="alternate" hreflang="'+x.language+'" href="'+x.url+'"/>').join('');
 const html=Object.fromEntries(all.sitemapCandidates.map(x=>[x.loc,'<!doctype html><html lang="'+x.language+'"><head><title>Fixture</title><link rel="canonical" href="'+x.loc+'"/>'+ (langs.includes(x.language)?links(cluster.alternates):'<meta name="robots" content="noindex,follow"/>')+'</head><body><main><h1>Fixture</h1></main></body></html>']));
 const xml='<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">'+cluster.sitemapCandidates.map(x=>'<url><loc>'+x.loc+'</loc>'+x.alternates.map(a=>'<xhtml:link rel="alternate" hreflang="'+a.language+'" href="'+a.url+'"/>').join('')+'</url>').join('')+'</urlset>';
 return {xml,html,clusters:[cluster]};
}
test('daily locale eligibility change keeps six UI routes but only eligible sitemap URLs',()=>{
 const a=fixture(['cs','en']),b=fixture(['cs','en','de']);
 const old=verify(a),next=verify(b);
 assert.equal(Object.keys(old).length,2);assert.equal(Object.keys(next).length,3);
 assert.deepEqual(changedUrls(next,next),[]);
 assert.ok(changedUrls(old,next).includes(b.clusters[0].sitemapCandidates.find(x=>x.language==='de').loc));
});
test('reject missing sitemap locale, broken canonical, noindex and nonreciprocal alternates',()=>{
 const f=fixture(['cs','en']),url=Object.keys(f.html)[0];
 assert.throws(()=>verify({...f,xml:f.xml.replace(/<url>.*?<\/url>/,'')}),/Missing sitemap/);
 assert.throws(()=>verify({...f,html:{...f.html,[url]:f.html[url].replace('rel="canonical"','rel="invalid"')}}),/Canonical/);
 assert.throws(()=>verify({...f,html:{...f.html,[url]:f.html[url].replace('</head>','<meta name="robots" content="noindex"/></head>')}}),/Index eligibility/);
 assert.throws(()=>verify({...f,html:{...f.html,[url]:f.html[url].replace('hreflang="en"','hreflang="de"')}}),/HTML alternates/);
});
