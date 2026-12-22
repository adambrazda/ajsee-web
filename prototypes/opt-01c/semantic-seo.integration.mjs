import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {catalogSeoCluster} from '../../shared/translations/catalog-seo.js';
import {fingerprint} from '../../scripts/build-indexnow.mjs';
import {validatePages,changedUrls} from '../../shared/indexnow.js';
import {isDeepStrictEqual} from 'node:util';
import {verifySEO as verify} from './semantic-seo.mjs';
import {createEvidenceGate} from './semantic-evidence.mjs';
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

test('composed evidence gate rejects cache, affiliate and sitemap mutations',async()=>{
 const f=fixture(['cs','en']);
 const names=['localized-release.json','full-sources.json','title-sources.json','approvals.json'];
 const files=Object.fromEntries([...names,'catalog.json','registry.json'].map(n=>[n,'{"fixture":true}']));
 const affiliate=Object.fromEntries(Object.keys(f.html).map(u=>[u,['https://www.smsticket.cz/event?a_box=test']]));
 const html=Object.fromEntries(Object.entries(f.html).map(([u,h])=>[u,h.replace('</main>','<a class="detail-cta" href="'+affiliate[u][0]+'">Tickets</a></main>')]));
 const evidence={html,renderedPages:verify({...f,html})};
 const gate=createEvidenceGate({rebuild:async()=>({files,clusters:f.clusters,affiliate})});
 const next={...files,'sitemap.xml':f.xml};
 assert.equal(await gate(next,{},evidence),true);
 for(const n of ['catalog.json','registry.json']){
  await assert.rejects(gate({...next,[n]:'{}'},{},evidence),/Planner evidence/);
  const incomplete={...files};delete incomplete[n];
  const missing=createEvidenceGate({rebuild:async()=>({files:incomplete,clusters:f.clusters,affiliate})});
  await assert.rejects(missing(next,{},evidence),/Planner evidence/);
 }
 for(const n of names)await assert.rejects(gate({...next,[n]:'{}'},{},evidence),/Protected evidence/);
 await assert.rejects(gate({...next,'sitemap.xml':'<urlset/>'},{},evidence),/Missing sitemap/);
 const bad=Object.fromEntries(Object.entries(html).map(([u,h])=>[u,h.replace('a_box=test','a_box=wrong')]));
 await assert.rejects(gate(next,{},{html:bad,renderedPages:verify({...f,html:bad})}),/Affiliate mismatch/);
});

test('sitemap rejects duplicate expected URLs, duplicate loc and invalid alternate relation',()=>{
 const f=fixture(['cs','en']);
 assert.throws(()=>verify({...f,clusters:[...f.clusters,...f.clusters]}),/Duplicate expected/);
 assert.throws(()=>verify({...f,xml:f.xml.replace('</loc>','</loc><loc>https://ajsee.cz/other</loc>')}),/Invalid sitemap loc/);
 assert.throws(()=>verify({...f,xml:f.xml.replace('rel="alternate"','rel="canonical"')}),/Invalid sitemap alternate/);
 assert.throws(()=>verify({...f,xml:f.xml.replace('http://www.sitemaps.org/schemas/sitemap/0.9','urn:invalid')}),/Missing sitemap namespace/);
});

import {composeSiteSEO,composeSiteSEOAsync} from './site-seo.mjs';
test('site composition retains unrelated pages and lastmod while changing catalog eligibility',async()=>{
 const a=fixture(['cs','en']),b=fixture(['cs','de']);
 const url='https://ajsee.cz/events';
 const pages={...verify(a),[url]:'a'.repeat(64)};
 const previous={'sitemap.xml':a.xml.replace('</urlset>','<url><loc>'+url+'</loc><lastmod>2026-12-15</lastmod></url></urlset>'),'indexnow-manifest.json':JSON.stringify({version:1,pages}),'history.json':JSON.stringify({pages:Object.fromEntries(Object.entries(pages).map(([u,hash])=>[u,{hash}]))})};
 const ownedUrls=Object.keys(a.html);
 const result=composeSiteSEO({previous,ownedUrls,delta:b});
 assert.deepEqual(await composeSiteSEOAsync({previous,ownedUrls,delta:b}),result);
 assert.equal(result.pages[url],pages[url]);
 assert.ok(result.xml.includes('<lastmod>2026-12-15</lastmod>'));
 assert.deepEqual(result.pages,{[url]:pages[url],...verify(b)});
 assert.ok(!changedUrls(pages,result.pages).includes(url));
 assert.throws(()=>composeSiteSEO({previous,ownedUrls:[],delta:b}),/Noncatalog URL collision/);
 assert.throws(()=>composeSiteSEO({previous:{...previous,'history.json':'{"pages":{}}'},ownedUrls,delta:b}),/Baseline history mismatch/);
 assert.throws(()=>composeSiteSEO({previous:{...previous,'sitemap.xml':a.xml},ownedUrls,delta:b}),/Baseline sitemap mismatch/);
});

test('full-site evidence gate rejects unrelated URL deletion and altered fingerprints',async()=>{
 const a=fixture(['cs','en']),b=fixture(['cs','de']);
 const url='https://ajsee.cz/events';
 const pages={...verify(a),[url]:'a'.repeat(64)};
 const previous={'sitemap.xml':a.xml.replace('</urlset>','<url><loc>'+url+'</loc><lastmod>2026-12-15</lastmod></url></urlset>'),'indexnow-manifest.json':JSON.stringify({version:1,pages}),'history.json':JSON.stringify({pages:Object.fromEntries(Object.entries(pages).map(([u,hash])=>[u,{hash}]))})};
 const files=Object.fromEntries(['localized-release.json','full-sources.json','title-sources.json','approvals.json','catalog.json','registry.json'].map(n=>[n,'{}']));
 const affiliate=Object.fromEntries(Object.keys(b.html).map(u=>[u,[]]));
 const siteSEO={ownedUrls:Object.keys(a.html),catalogXml:b.xml};
 const composed=composeSiteSEO({previous,ownedUrls:siteSEO.ownedUrls,delta:b});
 const gate=createEvidenceGate({rebuild:async()=>({files,clusters:b.clusters,affiliate,siteSEO})});
 const next={...files,'sitemap.xml':composed.xml};
 const evidence={html:b.html,renderedPages:composed.pages};
 assert.equal(await gate(next,previous,evidence),true);
 await assert.rejects(gate({...next,'sitemap.xml':b.xml},previous,evidence),/Full-site sitemap mismatch/);
 await assert.rejects(gate(next,previous,{...evidence,renderedPages:{...composed.pages,[url]:'b'.repeat(64)}}),/Rendered fingerprint mismatch/);
});
