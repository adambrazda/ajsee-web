// Real, individually credited Commons photographs. The URLs are generated
// using Wikimedia's standard hashed file layout; use only the selected files.
import { createHash } from 'node:crypto';
import { approvedArtwork,FALLBACK } from './city-partner-content.js';
import { partnerImage,partnerSrcset } from '../partner-image.js';
export const CITY_PHOTOS=Object.freeze({
  "praha": {
    "file": "20190817 Widok na Most Karola i Zamek na Hradczanach z Wieży Staromiejskiej Mostu Karola 2037 5629.jpg",
    "author": "Jakub Hałun",
    "license": "4.0",
    "alt": "Karlův most a Pražský hrad za soumraku ze Staroměstské mostecké věže"
  },
  "brno": {
    "file": "Scape of Historical Center of Brno at Sunset 2.jpg",
    "author": "Jaroslav A. Polák",
    "license": "3.0",
    "alt": "Historické centrum Brna při západu slunce z věže katedrály na Petrově"
  },
  "ostrava": {
    "file": "Dolní Vítkovice from Tieto Towers (cropped).jpg",
    "author": "Oleksandr Dede",
    "license": "4.0",
    "alt": "Pohled z Tieto Towers na industriální krajinu Dolních Vítkovic v Ostravě"
  },
  "plzen": {
    "file": "Plzeň, Náměstí Republiky (srpen 2024).jpg",
    "author": "Vojtasekd",
    "license": "4.0",
    "licenseType": "by",
    "alt": "Náměstí Republiky v Plzni v srpnu 2024"
  },
  "zlin": {
    "file": "Zlín, Baťův mrakodrap v noci.jpg",
    "author": "Palickap",
    "license": "4.0",
    "alt": "Baťův mrakodrap ve Zlíně v noci"
  },
  "bratislava": {
    "file": "View to Bratislava castle at night.jpg",
    "author": "Ekaterina Polischuk",
    "license": "4.0",
    "alt": "Večerní panorama Bratislavy s hradem, mostem SNP a odrazy na Dunaji"
  }
});
const e=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
export function cityPhotoUrls(photo){
  const filename=photo.file.replaceAll(' ','_'),encoded=encodeURIComponent(filename);
  const h=createHash('md5').update(filename).digest('hex');
  const root='https://upload.wikimedia.org/wikipedia/commons/thumb/'+h[0]+'/'+h.slice(0,2)+'/'+encoded+'/';
  return {small:root+'330px-'+encoded,large:root+'960px-'+encoded,source:'https://commons.wikimedia.org/wiki/File:'+encoded,license:'https://creativecommons.org/licenses/'+(photo.licenseType==='by'?'by':'by-sa')+'/'+photo.license+'/'};
}
// Original dimensions from the two approved Commons file pages. Only these
// heroes need the full composition; thumbnails and the other four heroes stay unchanged.
const FULL_CITY_HERO=Object.freeze({ostrava:[3805,2480],plzen:[4080,2296]});
export function cityPhotoMarkup(slug,{hero=false,href='',cityName=''}={}){
  const photo=CITY_PHOTOS[slug];if(!photo)return '';
  const u=cityPhotoUrls(photo);
  const full=hero&&Object.hasOwn(FULL_CITY_HERO,slug);
  const height=full?Math.round(960*FULL_CITY_HERO[slug][1]/FULL_CITY_HERO[slug][0]):hero?400:540;
  const image='<img src="'+e(hero?u.large:u.small)+'" srcset="'+e(u.small+' 330w, '+u.large+' 960w')+'" sizes="'+(hero?'(min-width: 1000px) 960px, 100vw':'(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw')+'" width="960" height="'+height+'" alt="'+e(photo.alt)+'" referrerpolicy="no-referrer" decoding="async" loading="'+(hero?'eager':'lazy')+'"'+(hero?' fetchpriority="high"':'')+'>';
  const linked=!hero&&href?'<a class="city-photo-link" href="'+e(href)+'" aria-label="'+e('Akce – '+cityName)+'">'+image+'</a>':image;
  return '<figure class="city-photo'+(hero?' city-photo--hero':'')+(full?' city-photo--full':'')+'">'+linked+'<figcaption>Foto: <a href="'+e(u.source)+'" target="_blank" rel="noopener noreferrer">'+e(photo.author)+'</a> · <a href="'+e(u.license)+'" target="_blank" rel="noopener noreferrer">CC '+(photo.licenseType==='by'?'BY':'BY-SA')+' '+e(photo.license)+'</a>'+(full?'':' · výřez')+'</figcaption></figure>';
}
export function eventThumbnail(item){
  const original=approvedArtwork(item.provider,item.artwork),sizes=partnerSrcset(original,[480,720,1080]);
  const large=original&&item.artworkLarge?approvedArtwork(item.provider,item.artworkLarge):null;
  const common=' alt="" width="160" height="120" loading="lazy" decoding="async" referrerpolicy="no-referrer"';
  // Ticket.cz supplies the same poster 242 and 1200 px wide; high-density
  // screens take the sharp one. The blurred copy reuses the small file.
  return '<div class="city-event-thumbnail">'+(original?'<img src="'+e(partnerImage(original,80))+'"'+common+' aria-hidden="true" data-city-thumbnail-fill>':'')+
    '<img src="'+e(original||FALLBACK)+'"'+(large?' srcset="'+e(original+' 242w, '+large+' 1200w')+'" sizes="200px"':sizes?' srcset="'+e(sizes)+'" sizes="(max-width: 640px) 90vw, (max-width: 1023px) 45vw, 372px"':'')+common+(original?' data-city-thumbnail-original':'')+'></div>';
}
// Scope all changes to the new catalogue, leave the existing recommendations,
// legacy event details and /events search cards untouched.
const CITY_BACK_CSS='.detail-main .city-back{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:8px 14px;border:1px solid currentColor;border-radius:12px;text-decoration:none;font-weight:600;margin:0 0 14px}.detail-main .city-back:focus-visible{outline:2px solid currentColor;outline-offset:3px}.detail-main .city-back:hover{text-decoration:underline}';
export const CITY_VISUAL_CSS='<style data-city-visuals>'+
'[data-city-catalogue] .city-card-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:clamp(12px,2vw,24px);align-items:stretch}'+
'@media(min-width:640px){[data-city-catalogue] .city-card-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}'+
'@media(min-width:1024px){[data-city-catalogue] .city-card-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}'+
'[data-city-catalogue] .city-card{display:flex;flex-direction:column;min-width:0;gap:8px;overflow:hidden;padding:0;border-radius:20px}'+
'[data-city-catalogue] .city-card-copy{display:flex;flex-direction:column;flex:1;padding:0 18px 18px;gap:8px}[data-city-catalogue] .city-card-copy p,[data-city-catalogue] .city-card-copy h3{margin:0}[data-city-catalogue] .city-card-copy .city-action{margin-top:auto;padding-top:8px}'+
'.city-photo{margin:0;min-width:0}.city-photo img{display:block;width:100%;height:auto;aspect-ratio:16/9;object-fit:cover;background:#dfe9e8}.city-photo figcaption{font-size:.75rem;line-height:1.45;padding:5px 12px;color:inherit}.city-photo figcaption a{text-decoration:underline;color:inherit}.city-photo--hero{margin:16px 0 24px}.city-photo--hero img{aspect-ratio:12/5;max-height:420px;border-radius:20px}.city-photo--hero figcaption{padding-inline:0}'+
'.city-photo--hero.city-photo--full{width:100%;max-width:960px;margin-inline:auto}.city-photo--hero.city-photo--full img{aspect-ratio:auto;max-height:none;height:auto;object-fit:contain;background:transparent}'+
'[data-city-catalogue] .city-photo-link{display:block;cursor:pointer}[data-city-catalogue] .city-photo-link:hover img{filter:brightness(.94)}[data-city-catalogue] .city-photo-link:focus-visible{outline:3px solid currentColor;outline-offset:-4px;position:relative;z-index:1}[data-city-catalogue] .city-name-link{color:inherit;text-decoration:none}[data-city-catalogue] .city-name-link:hover{text-decoration:underline}[data-city-catalogue] .city-name-link:focus-visible{outline:2px solid currentColor;outline-offset:3px}'+
// The generic body:is(...) .detail-related-card rule is more specific than the old city selector.
'.detail-main [data-city-events] .detail-related-grid{grid-template-columns:minmax(0,1fr)}'+
'@media(min-width:640px){.detail-main [data-city-events] .detail-related-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(min-width:1000px){.detail-main [data-city-events] .detail-related-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}'+
'.detail-main [data-city-events] .city-event-card{display:flex;flex-direction:column;align-items:stretch;gap:0;padding:0;min-width:0;position:relative;overflow:hidden}'+
'.detail-main [data-city-events] .city-event-card[hidden]{display:none}'+
'[data-city-events] .city-event-card-copy{min-width:0;overflow-wrap:anywhere;display:flex;flex-direction:column;flex:1;gap:8px;padding:16px 18px 18px}[data-city-events] .city-event-card-copy p,[data-city-events] .city-event-card-copy h3{margin:0}[data-city-events] .city-event-thumbnail{position:relative;aspect-ratio:16/9;width:100%;min-width:0;overflow:hidden;background:var(--detail-soft,#eef4f1)}[data-city-events] .city-event-thumbnail img{position:relative;display:block;width:100%;height:100%;object-fit:contain;object-position:center}'+
// Landscape artwork fills the frame. Posters stay complete over their own blurred colours.
'[data-city-events] .city-event-thumbnail img[data-city-thumbnail-wide]{object-fit:cover}[data-city-events] .city-event-thumbnail img[data-city-thumbnail-fill]{position:absolute;inset:0;object-fit:cover;filter:blur(18px) brightness(.8);transform:scale(1.2)}'+
// The whole card leads to its single destination.
'[data-city-events] .city-event-card .detail-text-link::after{content:"";position:absolute;inset:0}'+
'.detail-main .city-all-events{margin:28px 0 0}.detail-main .city-all-events a{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:10px 24px;border-radius:999px;background:var(--detail-button,#173b47);color:var(--detail-button-text,#fff);font-weight:600;text-decoration:none}.detail-main .city-all-events a:hover{background:var(--detail-button-hover,#0f2b35)}.detail-main .city-all-events a:focus-visible{outline:3px solid currentColor;outline-offset:3px;outline-color:var(--detail-ink,#14303e)}'+
'@media(max-width:760px){.detail-main [data-city-overview-bar]{position:sticky;top:var(--city-header-height,calc(var(--header-h,76px) + 1px));z-index:5;display:flex;align-items:center;padding:6px 0 8px;margin-bottom:8px;background:var(--detail-bg,#fafbf8)}.detail-main [data-city-overview-bar] .city-back{margin:0;background:var(--detail-surface,#fff);color:var(--detail-ink,#14303e);font-size:.875rem;max-width:100%;line-height:1.4}.detail-main [data-city-events] :is(a,input,label),.detail-main [data-city-additional-events] :is(a,summary){scroll-margin-top:calc(var(--city-header-height,77px) + var(--city-overview-height,64px) + 12px)}}'+
'.detail-main .city-original-title{display:block;font-size:.875rem;line-height:1.4;margin:0;color:var(--detail-ink,#14303e);overflow-wrap:anywhere;font-weight:400}'+
'[data-city-category][hidden]{display:none}'+CITY_BACK_CSS+
'</style>';
export const CITY_DETAIL_CSS='<style data-city-detail-visuals>'+
'.detail-main .detail-artwork[data-city-artwork] .detail-image-wrap{background:#e8efee;border:0;overflow:hidden;aspect-ratio:8/5;display:flex;align-items:center;justify-content:center}.detail-main .detail-artwork[data-city-artwork] .detail-image{width:100%;height:100%;object-fit:contain;display:block;background:transparent}.detail-main .detail-artwork[data-city-artwork] .detail-image-wrap img{max-width:100%;max-height:100%}'+
'.detail-main .city-original-title{font-size:.875rem;line-height:1.4;margin:0;color:var(--detail-ink,#14303e);overflow-wrap:anywhere;font-weight:400}'+
CITY_BACK_CSS+
'</style>';
const cityNames={praha:'v Praze',brno:'v Brně',ostrava:'v Ostravě',plzen:'v Plzni',zlin:'ve Zlíně',bratislava:'v Bratislavě'};
export function cityOverviewBackLink({preview=false}={}){
  const href=preview?'/previews/catalog-cities/':'/events#city-catalogue-title';
  return '<a class="city-back" data-city-overview-back href="'+href+'"><span aria-hidden="true">←</span> Zpět na přehled měst</a>';
}
// Retain the single native return link. On mobile its containing bar sticks
// within the city content, below the measured site header, not over the footer.
export function installCityOverviewBack(document){
  const win=document.defaultView,bar=document.querySelector('[data-city-overview-bar]'),link=bar?.querySelector('[data-city-overview-back]');
  if(!win||!link)return;
  // A direct visit, external referrer or private preview keeps the safe
  // existing href. Only an exact same-origin homepage may change the target.
  try{
    if(/^\/(?:[a-z]{2}\/)?events\/?#city-catalogue-title$/.test(link.getAttribute('href'))&&document.referrer){
      const ref=new URL(document.referrer),homePaths=['/','/en/','/de/','/sk/','/pl/','/hu/'];
      if(ref.origin===win.location.origin&&homePaths.includes(ref.pathname))link.setAttribute('href',ref.pathname+'#city-catalogue-title');
    }
  }catch{/* native fallback */}
  const main=bar.closest('.detail-main'),header=document.querySelector('.site-header');
  if(!main)return;
  const measure=()=>{
    const h=header?.getBoundingClientRect().height||0,b=bar.getBoundingClientRect().height||0;
    if(h>0)main.style.setProperty('--city-header-height',Math.ceil(h)+'px');
    if(b>0)main.style.setProperty('--city-overview-height',Math.ceil(b)+'px');
  };
  measure();
  if(typeof win.ResizeObserver==='function'){
    const observer=new win.ResizeObserver(measure);
    if(header)observer.observe(header);
    observer.observe(bar);
  }
  win.addEventListener('resize',measure,{passive:true});
}
export function cityBackLink(slug,{preview=false}={}){
  if(!Object.hasOwn(cityNames,slug))return '';
  const href=(preview?'/previews/catalog-cities/':'/akce/')+slug+'/';
  return '<a class="city-back" data-city-back href="'+href+'"><span aria-hidden="true">←</span> Zpět na akce '+cityNames[slug]+'</a>';
}
// Native href always works. Only use history.back for an exact, same-origin
// city referrer AND an entry saved by a click from that city page.
export function installCityBack(document){
  const link=document.querySelector('[data-city-back]'),win=document.defaultView;
  if(!link||!win)return;
  // A Czech detail can have been opened from a localized city guide.
  // Match only the identical city slug on this origin, not arbitrary history.
  try{
    const ref=new URL(document.referrer),here=new URL(win.location.href);
    const target=new URL(link.href),prefix=ref.pathname.match(/^\/(en|de|sk|pl|hu)(\/akce\/[a-z]+\/)$/);
    if(ref.origin===here.origin&&prefix&&prefix[2]===target.pathname)link.setAttribute('href',ref.pathname);
  }catch{/* native fallback */}
  link.addEventListener('click',event=>{
    if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    try{
      const target=new URL(link.href),ref=new URL(document.referrer),here=new URL(win.location.href);
      const saved=JSON.parse(win.sessionStorage.getItem('ajsee-city-return:'+target.pathname)||'null');
      if(ref.origin!==here.origin||ref.pathname!==target.pathname||saved?.target!==here.pathname||win.history.length<2)return;
      event.preventDefault();win.history.back();
    }catch{/* no storage or valid referrer: native link */}
  });
}
// Restore only when returning from the exact selected detail; no tracking or
// network calls, and no global filter or scroll modifications.
export function installCityReturn(document){
  const win=document.defaultView,root=document.querySelector('[data-city-events]');
  if(!win||!root)return;
  const key='ajsee-city-return:'+win.location.pathname;
  root.addEventListener('click',event=>{
    if(event.defaultPrevented||event.button!==0||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey)return;
    const link=event.target.closest('a'),card=link?.closest('[data-city-category]');
    if(!card||link.target==='_blank')return;
    try{
      const dest=new URL(link.href);
      if(dest.origin!==win.location.origin||!/^\/(?:previews\/catalog-cities\/detail\/tip-[a-f0-9]{20}|(?:(?:en|de|sk|pl|hu)\/)?(?:udalosti\/akce-[a-f0-9]{24}|akce\/[a-z]+\/[a-z0-9-]+))\/$/.test(dest.pathname))return;
      win.sessionStorage.setItem(key,JSON.stringify({target:dest.pathname,category:root.querySelector('[data-city-filter]:checked')?.value||'all',scroll:win.scrollY,card:card.id}));
    }catch{/* storage unavailable: browser back still works */}
  });
  const restore=()=>{
    try{
      const state=JSON.parse(win.sessionStorage.getItem(key)||'null');
      if(!state)return;
      const ref=document.referrer?new URL(document.referrer):null;
      const back=win.performance.getEntriesByType?.('navigation')?.[0]?.type==='back_forward';
      if(!back&&!(ref?.origin===win.location.origin&&ref.pathname===state.target))return;
      win.sessionStorage.removeItem(key);
      const control=[...root.querySelectorAll('[data-city-filter]')].find(x=>x.value===state.category);
      if(control){control.checked=true;control.dispatchEvent(new win.Event('change',{bubbles:true}));}
      const card=document.getElementById(state.card),focus=card&&!card.hidden?card.querySelector('h3 a,.detail-text-link'):control;
      focus?.focus({preventScroll:true});
      if(Number.isFinite(state.scroll)&&state.scroll>=0)win.requestAnimationFrame(()=>win.scrollTo(0,state.scroll));
    }catch{/* disabled storage, no restoration */}
  };
  win.addEventListener('pageshow',event=>{if(event.persisted){try{win.sessionStorage.removeItem(key);}catch{}return;}restore();});
  restore();
}
export function installThumbnailFallback(document){
  const fallback='/images/fallbacks/concert0.jpg';
  for(const image of document.querySelectorAll('[data-city-thumbnail-original]')){
    const reset=()=>{image.removeAttribute('data-city-thumbnail-original');image.removeAttribute('srcset');image.parentElement?.querySelector('[data-city-thumbnail-fill]')?.remove();image.src=fallback;};
    const fit=()=>{if(image.naturalWidth>=image.naturalHeight*1.15)image.setAttribute('data-city-thumbnail-wide','');};
    image.addEventListener('error',reset,{once:true});
    image.addEventListener('load',fit);
    if(image.complete&&image.naturalWidth===0)reset();
    else if(image.complete)fit();
  }
}
