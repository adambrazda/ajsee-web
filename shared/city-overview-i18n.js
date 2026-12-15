// Same generated copy as the initial HTML. Keep the existing DOM and
// image nodes, so language changes do not reload photos or reset filters.
export function installCityOverviewLanguage(document,translations){
  const win=document.defaultView,section=document.querySelector('[data-city-catalogue]');
  if(!win||!section||section.dataset.cityLanguageReady==='1')return;
  const cards=[...section.querySelectorAll('.city-card')];
  const apply=lang=>{
    const t=Object.hasOwn(translations,lang)?translations[lang]:null;
    if(!t||t.cards.length!==cards.length)return;
    section.querySelector('h2').textContent=t.title;
    section.querySelector(':scope > p').textContent=t.lead;
    for(const [i,card] of cards.entries()){
      const c=t.cards[i],name=card.querySelector('.city-name-link'),action=card.querySelector('.city-action'),photo=card.querySelector('.city-photo-link'),image=photo.querySelector('img'),caption=card.querySelector('figcaption');
      name.textContent=c.name;
      card.querySelector('.city-teaser').textContent=c.teaser;
      card.querySelector('.city-card-copy > p:not(.city-teaser)').textContent=c.count;
      action.firstChild.textContent=c.action;
      action.setAttribute('aria-label',c.actionLabel);
      photo.setAttribute('aria-label',c.photoLabel);
      image.alt=c.alt;
      image.removeAttribute('lang');
      caption.firstChild.textContent=c.creditPrefix;
      caption.lastChild.textContent=c.creditSuffix;
      for(const a of [name,action,photo]){
        a.setAttribute('href',c.href);
        a.setAttribute('hreflang',lang);
      }
    }
    section.lang=lang;
  };
  section.dataset.cityLanguageReady='1';
  const refresh=event=>apply(event?.detail?.lang||document.documentElement.lang);
  win.addEventListener('AJSEE:langChanged',refresh);
  win.addEventListener('ajsee:lang-changed',refresh);
  win.addEventListener('pageshow',refresh);
  refresh();
}
