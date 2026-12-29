import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { applyBrandHead } from '../shared/brand-head.js';
import { applyBrandSocialImage } from '../shared/brand-social.js';
import { applyPageAccessibility } from '../shared/page-accessibility.js';
import { buildLocalizedPath, isTechnicalPath, isFlatCsPage } from '../shared/canonical-page-path.js';

const ORIGIN = 'https://ajsee.cz';
const LANGS = ['cs', 'en', 'de', 'sk', 'pl', 'hu'];
const LOCALES = {cs:'cs_CZ',en:'en_GB',de:'de_DE',sk:'sk_SK',pl:'pl_PL',hu:'hu_HU'};
export const SOCIALS = ['https://www.instagram.com/ajseeofficial/','https://www.facebook.com/profile.php?id=61565404319940','https://x.com/ajseeofficial','https://www.linkedin.com/company/ajsee'];

// One description of AJSEE for every page that identifies the organization.
export const ORGANIZATION_DESCRIPTION = {
  cs: 'AJSEE pomáhá objevovat koncerty, muzikály, festivaly, divadlo a sportovní akce doma i v zahraničí. Vstupenky a ubytování zajišťují partnerští prodejci.',
  en: 'AJSEE helps you discover concerts, musicals, festivals, theatre and sporting events at home and abroad. Tickets and accommodation are provided by partner sellers.',
  de: 'AJSEE hilft dabei, Konzerte, Musicals, Festivals, Theater und Sportveranstaltungen im In- und Ausland zu entdecken. Tickets und Unterkünfte bieten Partner an.',
  sk: 'AJSEE pomáha objavovať koncerty, muzikály, festivaly, divadlo a športové podujatia doma aj v zahraničí. Vstupenky a ubytovanie zabezpečujú partnerskí predajcovia.',
  pl: 'AJSEE pomaga odkrywać koncerty, musicale, festiwale, teatr i wydarzenia sportowe w kraju i za granicą. Bilety i noclegi oferują partnerzy.',
  hu: 'Az AJSEE segít felfedezni a koncerteket, musicaleket, fesztiválokat, színházi előadásokat és sporteseményeket belföldön és külföldön. A jegyeket és a szállást partnerek kínálják.'
};

export function localizedSeoPath(raw, lang) {
  const url = new URL(raw, ORIGIN);
  if (url.origin !== ORIGIN || isTechnicalPath(url.pathname)) return raw;
  url.pathname=buildLocalizedPath(url.pathname,lang);
  return url.href;
}
function meta(doc,selector,value) { doc.querySelector(selector)?.setAttribute('content',value); }

export function finalizeSeoHtml(html) {
  const dom=new JSDOM(html),doc=dom.window.document;
  const lang=LANGS.includes(doc.documentElement.lang)?doc.documentElement.lang:'cs';
  const canonical=doc.querySelector('link[rel="canonical"]')?.href;
  const branded = !!doc.querySelector('.site-header') || !!canonical?.startsWith(ORIGIN + '/');
  if (branded) { applyBrandHead(doc); applyPageAccessibility(doc,lang); applyBrandSocialImage(doc,lang); }
  if(!canonical||!canonical.startsWith(ORIGIN)||doc.querySelector('meta[name="robots"]')?.content.includes('noindex')) {
    const output=branded?dom.serialize():html;
    dom.window.close();return output;
  }
  // Language alternatives must be discoverable without running the dropdown JS.
  // Use the page's own hreflang mapping, including translated London route names.
  for(const button of doc.querySelectorAll('.language-switcher button.lang-btn[data-lang]')) {
    const targetLang=button.dataset.lang;
    if(!LANGS.includes(targetLang))continue;
    const alternate=doc.querySelector(`link[rel="alternate"][hreflang="${targetLang}"]`);
    if(!alternate)continue;
    const target=new URL(alternate.getAttribute('href'),ORIGIN);
    if(target.origin!==ORIGIN)continue;
    const link=doc.createElement('a');
    for(const attr of button.attributes)if(attr.name!=='type')link.setAttribute(attr.name,attr.value);
    link.setAttribute('href',target.pathname+target.search+target.hash);
    link.setAttribute('hreflang',targetLang);
    link.setAttribute('lang',targetLang);
    link.innerHTML=button.innerHTML;
    button.replaceWith(link);
  }
  const h1=doc.querySelector('main h1,h1')?.textContent.trim()||doc.title;
  const pagePath=new URL(canonical).pathname;
  const isEvents=/\/(?:events)\/?$/.test(pagePath);
  const isLondon=doc.body?.dataset.page==='london-musicals';
  const shortBreadcrumb=isEvents?({cs:'Události',en:'Events',de:'Veranstaltungen',sk:'Podujatia',pl:'Wydarzenia',hu:'Események'}[lang]):isLondon?({cs:'Londýnské muzikály',en:'London musicals',de:'Londoner Musicals',sk:'Londýnske muzikály',pl:'Londyńskie musicale',hu:'Londoni musicalek'}[lang]):h1;
  // Match static and runtime destinations for both localized TodayTix CTAs.
  if(isLondon)for(const link of doc.querySelectorAll('a.js-lm-purchase-link[href]')){
    const url=new URL(link.getAttribute('href'),ORIGIN);
    if(url.origin!=='https://ajsee.tixculture.com')continue;
    url.searchParams.set('utm_content',lang);
    link.setAttribute('href',url.href);link.dataset.outboundUrl=url.href;
  }
  const description=doc.querySelector('meta[name="description"]')?.content||'';
  meta(doc,'meta[property="og:locale"]',LOCALES[lang]);
  meta(doc,'meta[property="og:url"]',canonical);
  // Keep intentionally shorter social titles, but never the Czech Events or Blog fallback.
  if(new URL(canonical).pathname.match(/\/(?:events|blog)\/?$/)) {
    meta(doc,'meta[property="og:title"]',doc.title);
    meta(doc,'meta[name="twitter:title"]',doc.title);
    meta(doc,'meta[property="og:description"]',description);
    meta(doc,'meta[name="twitter:description"]',description);
  }
  const navNames=new Map([...doc.querySelectorAll('nav a[href]')].map(a=>[new URL(a.getAttribute('href'),ORIGIN).pathname.replace(/\/+$/,'')||'/',a.textContent.trim()]));
  let hasBreadcrumb=false;
  function normalize(node) {
    if(!node||typeof node!=='object')return;
    if(Array.isArray(node)){node.forEach(normalize);return;}
    const types=Array.isArray(node['@type'])?node['@type']:[node['@type']];
    if(types.includes('Organization')) {
      if(node.name==='AJSEE'||node['@id']===ORIGIN+'/#organization')Object.assign(node,{'@id':ORIGIN+'/#organization',name:'AJSEE',legalName:'AJSEE LTD',url:ORIGIN+'/',description:ORGANIZATION_DESCRIPTION[lang],sameAs:SOCIALS});
      return;
    }
    if(types.includes('WebSite')) {
      node['@id']=ORIGIN+'/#website';node.url=ORIGIN+'/';node.inLanguage=LANGS;return;
    }
    if(types.some(type=>['AboutPage','Blog','CollectionPage','FAQPage','WebPage','ProfilePage','Article','Review','BlogPosting'].includes(type))) {
      const suffix=typeof node['@id']==='string'&&node['@id'].includes('#')?'#'+node['@id'].split('#')[1]:'';
      if(node['@id'])node['@id']=canonical+suffix;
      if(node.url||types.some(type=>['AboutPage','Blog','CollectionPage','FAQPage','ProfilePage'].includes(type)))node.url=canonical;
      node.inLanguage=lang;
      if(types.some(type=>['AboutPage','Blog','CollectionPage','FAQPage','ProfilePage'].includes(type))){
        if(node.name)node.name=h1;if(node.headline)node.headline=h1;if(node.description)node.description=description;
      }
    }
    if(types.includes('BreadcrumbList')){
      hasBreadcrumb=true;
      node['@id']=canonical+'#breadcrumb';
      const items=node.itemListElement||[];
      items.forEach((item,index)=>{
        if(typeof item.item==='string'&&item.item.startsWith(ORIGIN)){
          item.item=localizedSeoPath(item.item,lang);
          const key=new URL(item.item).pathname.replace(/\/+$/,'')||'/';
          if(index===items.length-1){item.item=canonical;item.name=shortBreadcrumb;}
          else if(index===0)item.name='AJSEE';
          else if(navNames.has(key))item.name=navNames.get(key);
        }
      });
    }
    Object.values(node).forEach(normalize);
  }
  let pageSchema=false;
  for(const script of doc.querySelectorAll('script[type="application/ld+json"]')){
    const data=JSON.parse(script.textContent);
    normalize(data);
    const all=JSON.stringify(data);
    if(/"@type":"(?:WebPage|CollectionPage|AboutPage|Blog|ProfilePage|FAQPage|Article|Review)"/.test(all))pageSchema=true;
    script.textContent=all.replace(/</g,'\\u003c');
  }
  if(!pageSchema){
    const script=doc.createElement('script');script.type='application/ld+json';script.id='ajsee-page-jsonld';
    const graph=[{'@type':'WebPage','@id':canonical+'#webpage',url:canonical,name:h1,description,inLanguage:lang,isPartOf:{'@id':ORIGIN+'/#website'},publisher:{'@id':ORIGIN+'/#organization'}}];
    if(!hasBreadcrumb)graph.push({'@type':'BreadcrumbList','@id':canonical+'#breadcrumb',itemListElement:[{'@type':'ListItem',position:1,name:'AJSEE',item:ORIGIN+(lang==='cs'?'/':'/'+lang+'/')},{'@type':'ListItem',position:2,name:shortBreadcrumb,item:canonical}]});
    script.textContent=JSON.stringify({'@context':'https://schema.org','@graph':graph}).replace(/</g,'\\u003c');
    doc.head.appendChild(script);
  }
  // Only normalize the known Czech main routes; never alter partner destinations.
  if(lang==='cs')for(const a of doc.querySelectorAll('a[href]')){
    const href=a.getAttribute('href');
    const pathname=href.split(/[?#]/,1)[0];
    if(isFlatCsPage(pathname)&&pathname.endsWith('/'))a.setAttribute('href',buildLocalizedPath(pathname,'cs')+href.slice(pathname.length));
  }
  const output=dom.serialize();dom.window.close();return output;
}
async function walk(directory){
  for(const entry of await fs.readdir(directory,{withFileTypes:true})){
    const file=path.join(directory,entry.name);
    if(entry.isDirectory()){if(!['assets','admin','previews'].includes(entry.name))await walk(file);}
    else if(entry.name.endsWith('.html')){
      const html=await fs.readFile(file,'utf8');
      // Noindex language versions of title pages use an already finalized shell.
      if(html.includes('<style data-title-pages')&&html.includes('<meta name="robots" content="noindex, follow">'))continue;
      await fs.writeFile(file,finalizeSeoHtml(html));
    }
  }
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){await walk('dist');console.log('[seo] Page identity, localized breadcrumbs and organization normalized');}
