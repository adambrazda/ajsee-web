// Private projection of the actual final city HTML. No public file mutation.
import {JSDOM} from 'jsdom';
import {ORIGIN,detailPath} from '../shared/event-details/state.js';
import {cityLocalePath,cityLocaleCopy,CITY_LANGS} from './city-locale-copy.mjs';
import {CITIES} from './build-city-catalog-preview.mjs';

const route=/^\/(?:(en|de|sk|pl|hu)\/)?udalosti\/(akce-[a-f0-9]{24})\/$/;
const select='[data-city-events] [data-city-category] a.detail-text-link[href], [data-city-additional-events] a[href]';

function target(anchor){
 const raw=anchor.getAttribute('href'),u=new URL(raw,ORIGIN);
 const m=u.origin===ORIGIN&&u.pathname.match(route);
 if(!m)return null;
 if(u.search||u.hash||anchor.rel.split(/\s+/).includes('nofollow')||anchor.hasAttribute('data-partner'))throw Error('Invalid city detail anchor');
 return {slug:m[2],language:m[1]||'cs'};
}
export function projectLocalizedCityDocument({doc,city,lang,expected,clusters,urls}){
 if(!CITIES.some(c=>c.slug===city)||!CITY_LANGS.includes(lang)||!(expected instanceof Set)||!(clusters instanceof Map)||!(urls instanceof Set))throw Error('Invalid city link inputs');
 const canonical=ORIGIN+cityLocalePath(city,lang);

  if(doc.documentElement.lang!==lang||doc.querySelector('link[rel=canonical]')?.href!==canonical||
     !urls.has(canonical)||!doc.querySelector('[data-city-events]'))throw Error('City link projection identity mismatch');
  const actual=new Set(),localized=new Set();let fallback=0;
  const languageFor=slug=>lang!=='cs'&&clusters.get(slug)?.variants.has(lang)?lang:'cs';
  for(const a of doc.querySelectorAll(select)){
   const t=target(a);if(!t)continue;
   if(actual.has(t.slug)||!expected.has(t.slug))throw Error('Duplicate or unrelated city occurrence');
   actual.add(t.slug);
   if(languageFor(t.slug)!=='cs')localized.add(ORIGIN+detailPath(t.slug,lang));
   else if(lang!=='cs')fallback++;
  }
  if(actual.size!==expected.size||[...expected].some(s=>!actual.has(s)))throw Error('Incomplete city detail navigation');
  for(const a of doc.querySelectorAll('a[href]')){
   const t=target(a);if(!t)continue;
   if(!actual.has(t.slug)||!a.closest('[data-city-category],[data-city-additional-events]'))throw Error('Unexpected city detail anchor');
   const chosen=languageFor(t.slug),href=detailPath(t.slug,chosen);
   if(!urls.has(ORIGIN+href))throw Error('City link target absent from candidate sitemap');
   if(lang==='cs'){
    if(a.getAttribute('href')!==href)throw Error('Czech detail link changed');
    continue;
   }
   a.setAttribute('href',href);a.hreflang=chosen;
   if(a.matches('a.detail-text-link')){
    const copy=cityLocaleCopy(lang,city),action=chosen===lang?copy.localizedDetail:copy.detail;
    const heading=a.closest('[data-city-category]')?.querySelector('h3')?.textContent?.trim();
    if(!heading)throw Error('Missing city event title');
    a.textContent=action;a.setAttribute('aria-label',action+' · '+heading);
   }
  }
  return {localized:[...localized].sort(),fallback,occurrences:actual.size};
}
export function projectLocalizedCityLinks({html,city,lang,expected,clusters,urls}){
 if(!CITIES.some(c=>c.slug===city)||!CITY_LANGS.includes(lang)||!(expected instanceof Set)||!(clusters instanceof Map)||!(urls instanceof Set))throw Error('Invalid city link inputs');
 const dom=new JSDOM(html,{url:ORIGIN+cityLocalePath(city,lang)});
 try{
  const result=projectLocalizedCityDocument({doc:dom.window.document,city,lang,expected,clusters,urls});
  return {html:lang==='cs'?html:dom.serialize(),...result};
 }finally{dom.window.close();}
}
