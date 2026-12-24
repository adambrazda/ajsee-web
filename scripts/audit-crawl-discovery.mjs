import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { catalogPreviewBuild } from '../shared/translations/catalog-preview-context.js';

const ORIGIN='https://ajsee.cz';
const key=url=>new URL(url,ORIGIN).pathname.replace(/\/index\.html$/,'/').replace(/\.html$/,'').replace(/\/+$/,'')||'/';

// The static Czech catalogue HTML represents existing sitemap membership. In
// PR 377 only, its language menu also links to runtime-only preview pages.
// Navigation is not a declaration of indexable alternate content. Validate
// the complete menu independently; never synthesize head hreflang or loosen
// the standard alternate contract for any other page or deployment.
const catalogueLanguages=['cs','en','de','sk','pl','hu'];
export function previewCatalogueNavigation(doc,url,targets,env=process.env){
 const parsed=new URL(url),match=parsed.origin===ORIGIN&&parsed.pathname.match(/^\/udalosti\/(akce-[a-f0-9]{24})\/$/);
 const marked=[...doc.querySelectorAll('[data-ate-catalog-preview-nav]')];
 if(!catalogPreviewBuild(env)||!match){
  if(marked.length)throw Error('Unexpected catalogue preview navigation: '+url);
  return null;
 }
 const fail=()=>{throw Error('Invalid catalogue preview navigation: '+url);};
 if(marked.length!==2||doc.documentElement.lang!=='cs'||doc.querySelector('link[rel="canonical"]')?.href!==url||
    doc.querySelector('head link[hreflang]'))fail();
 const expected=new Map(catalogueLanguages.map(l=>[l,ORIGIN+(l==='cs'?'':'/'+l)+'/udalosti/'+match[1]+'/']));
 if(!targets.has(key(url))||catalogueLanguages.slice(1).some(l=>targets.has(key(expected.get(l)))))fail();
 for(const context of ['desktop','mobile']){
  const wrapper=marked.find(node=>node.dataset.ateLanguageSwitcher===context);
  if(!wrapper||wrapper.dataset.ateCatalogPreviewNav!=='1'||!wrapper.classList.contains('language-switcher')||
     !wrapper.classList.contains(context+'-switcher')||!wrapper.closest('.site-header'))fail();
  const links=[...wrapper.querySelectorAll('.lang-btn[data-lang]')];
  if(links.length!==catalogueLanguages.length)fail();
  for(const [i,link] of links.entries()){
   const l=catalogueLanguages[i];
   if(link.tagName!=='A'||link.dataset.lang!==l||link.lang!==l||link.hreflang!==l||
      link.getAttribute('href')!==new URL(expected.get(l)).pathname||
      link.getAttribute('aria-current')!==(l==='cs'?'page':null)||link.hasAttribute('target'))fail();
  }
 }
 if(doc.querySelectorAll('.language-switcher .lang-btn[data-lang]').length!==12)fail();
 return expected;
}

// Czech title pages with an untranslated seller text also exist with a foreign
// interface, deliberately noindex and therefore without hreflang. Their menu is
// accepted only when every such counterpart really exists and stays noindex.
export async function titlePageNavigation(doc,url,directory){
 // London shows are published in English with noindex Czech counterparts.
 const own=new URL(url).pathname,london=own.match(/^\/en(\/destinace\/[a-z]+\/[a-z0-9-]+\/)$/);
 const pathname=london?london[1]:own.replace(/^\/sk\//,'/');
 if(!london&&!/^(?:\/sk)?\/akce\/[a-z]+\/[a-z0-9-]+\/$/.test(pathname)||!doc.querySelector('style[data-title-pages]'))return null;
 const expected=new Map([[london?'en':'cs',ORIGIN+own.replace(/^\/sk\//,'/')]]);
 for(const lang of catalogueLanguages){
  if(expected.has(lang))continue;
  const alternate=doc.querySelector('head link[hreflang="'+lang+'"]');
  if(alternate){expected.set(lang,alternate.getAttribute('href'));continue;}
  const html=await fs.readFile(path.join(directory,lang==='cs'?'':lang,pathname,'index.html'),'utf8').catch(()=>'');
  if(!html.includes('<html lang="'+lang+'"')||!html.includes('<meta name="robots" content="noindex, follow">'))throw Error('Invalid title page counterpart: '+lang+pathname);
  expected.set(lang,ORIGIN+(lang==='cs'?'':'/'+lang)+pathname);
 }
 return expected;
}

export async function auditCrawlDiscovery(directory='dist') {
  const sitemap=new JSDOM(await fs.readFile(path.join(directory,'sitemap.xml'),'utf8'),{contentType:'application/xml'});
  const urls=[...sitemap.window.document.querySelectorAll('loc')].map(node=>node.textContent.trim());
  sitemap.window.close();
  const targets=new Map(urls.map(url=>[key(url),url]));
  const incoming=new Map(urls.map(url=>[url,new Set()])),graph=new Map(),pages=[];
  for(const url of urls) {
    const pathname=new URL(url).pathname;
    const candidates=[path.join(directory,pathname,pathname.endsWith('/')?'index.html':''),path.join(directory,pathname+'.html'),path.join(directory,pathname,'index.html')];
    let file;
    for(const candidate of candidates)if((await fs.stat(candidate).catch(()=>null))?.isFile()){file=candidate;break;}
    if(!file)throw new Error('Missing sitemap page: '+url);
    const dom=new JSDOM(await fs.readFile(file,'utf8'),{url}),doc=dom.window.document;
    const edges=new Set();
    for(const link of doc.querySelectorAll('a[href]')) {
      let target;
      try{target=new URL(link.getAttribute('href'),url);}catch{continue;}
      if(target.origin!==ORIGIN||link.rel.split(/\s+/).includes('nofollow'))continue;
      const destination=targets.get(key(target));
      if(destination&&destination!==url){edges.add(destination);incoming.get(destination).add(url);}
    }
    graph.set(url,edges);
    const previewNavigation=previewCatalogueNavigation(doc,url,targets)||await titlePageNavigation(doc,url,directory);
    const languages=[...doc.querySelectorAll('.language-switcher .lang-btn[data-lang]')].map(link=>({
      lang:link.dataset.lang,tag:link.tagName,href:link.getAttribute('href'),
      expected:previewNavigation?previewNavigation.get(link.dataset.lang):doc.querySelector(`link[rel="alternate"][hreflang="${link.dataset.lang}"]`)?.getAttribute('href')
    }));
    pages.push({url,file,canonical:doc.querySelector('link[rel="canonical"]')?.href,
      noindex:/\bnoindex\b/i.test(doc.querySelector('meta[name="robots"]')?.content||''),languages});
    dom.window.close();
  }
  const depth=new Map([[ORIGIN+'/',0]]),queue=[ORIGIN+'/'];
  for(let i=0;i<queue.length;i++)for(const url of graph.get(queue[i])||[])if(!depth.has(url)){depth.set(url,depth.get(queue[i])+1);queue.push(url);}
  return {total:urls.length,reachable:depth.size,maxDepth:Math.max(...depth.values()),
    unreachable:urls.filter(url=>!depth.has(url)),orphans:urls.filter(url=>!incoming.get(url).size),
    pages:pages.map(page=>({...page,depth:depth.get(page.url)??null,incoming:[...incoming.get(page.url)]}))};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const result=await auditCrawlDiscovery();
  console.log(JSON.stringify(process.argv.includes('--json')?result:{
    total:result.total,reachable:result.reachable,maxDepth:result.maxDepth,
    unreachable:result.unreachable,orphans:result.orphans,
    languageLinks:result.pages.reduce((count,page)=>count+page.languages.filter(link=>link.tag==='A').length,0)
  },null,2));
  if(result.unreachable.length||result.orphans.length)process.exitCode=1;
}
