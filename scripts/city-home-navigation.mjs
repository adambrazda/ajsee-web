// Home uses the same server-rendered city cards as Events. The base writer
// uses Czech routes; the localized publication stage connects actual language routes.
import { readFile,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { cityLocalePath } from './city-locale-copy.mjs';
import { CITIES,cityNavigation } from './build-city-catalog-preview.mjs';

export const HOME_CITY_LANGS=['cs','en','de','sk','pl','hu'];
export const homeCityFile=lang=>lang==='cs'?'index.html':lang+'/index.html';
const copy={
  cs:{title:'Kam vyrazíte za zážitky?',lead:'Objevte koncerty, divadlo a sport ve svém oblíbeném městě.',action:'Prohlédnout akce',count:n=>n+' vybraných termínů',photo:'Foto',crop:'výřez'},
  en:{title:'Where will your next adventure take you?',lead:'Discover concerts, theatre and sport in your favourite cities. City guides are in Czech.',action:'Explore events',count:n=>n+' selected dates',photo:'Photo',crop:'cropped',
    names:['Prague','Brno','Ostrava','Plzeň','Zlín','Bratislava'],
    teasers:['Major concerts, famous theatres and evenings in the historic centre.','Live music, opera at the Janáček Theatre and lively Brno clubs.','Musicals, industrial scenery and a distinctive festival atmosphere.','The J. K. Tyl Theatre, concerts and football in a city famous for beer.','Theatre, music and distinctive Baťa architecture.','Theatre evenings, concerts and walks along the Danube.']},
  de:{title:'Wohin geht Ihr nächster Ausflug?',lead:'Entdecken Sie Konzerte, Theater und Sport in Ihren Lieblingsstädten. Die Stadtübersichten sind auf Tschechisch.',action:'Veranstaltungen entdecken',count:n=>n+' ausgewählte Termine',photo:'Foto',crop:'Ausschnitt',
    names:['Prag','Brünn','Ostrava','Pilsen','Zlín','Bratislava'],
    teasers:['Große Konzerte, berühmte Bühnen und Abende in der Altstadt.','Live-Musik, Oper im Janáček-Theater und lebendige Clubs.','Musicals, Industriekulissen und besondere Festivalatmosphäre.','J.-K.-Tyl-Theater, Konzerte und Fußball in der berühmten Bierstadt.','Theater, Musik und einzigartige Baťa-Architektur.','Theaterabende, Konzerte und Spaziergänge an der Donau.']},
  sk:{title:'Kam vyrazíte za zážitkami?',lead:'Objavte koncerty, divadlo a šport vo svojich obľúbených mestách. Mestské prehľady sú v češtine.',action:'Pozrieť podujatia',count:n=>n+' vybraných termínov',photo:'Foto',crop:'výrez',
    names:['Praha','Brno','Ostrava','Plzeň','Zlín','Bratislava'],
    teasers:['Veľké koncerty, slávne divadelné scény a večery v historickom centre.','Živá hudba, opera v Janáčkovom divadle a atmosféra brnianskych klubov.','Muzikály, industriálne kulisy a nezameniteľná festivalová atmosféra.','Divadlo J. K. Tyla, koncerty a futbal v meste preslávenom pivom.','Divadlo, hudba a jedinečná baťovská architektúra.','Divadelné večery, koncerty a prechádzky popri Dunaji.']},
  pl:{title:'Dokąd wybierzesz się po wrażenia?',lead:'Odkrywaj koncerty, teatr i sport w ulubionych miastach. Przewodniki miejskie są po czesku.',action:'Zobacz wydarzenia',count:n=>n+' wybranych terminów',photo:'Zdjęcie',crop:'kadr',
    names:['Praga','Brno','Ostrawa','Pilzno','Zlín','Bratysława'],
    teasers:['Wielkie koncerty, słynne teatry i wieczory na starówce.','Muzyka na żywo, opera w Teatrze Janáčka i atmosfera lokalnych klubów.','Musicale, industrialne scenerie i niepowtarzalny klimat festiwali.','Teatr J. K. Tyla, koncerty i piłka nożna w mieście słynącym z piwa.','Teatr, muzyka i wyjątkowa architektura Baťy.','Wieczory teatralne, koncerty i spacery nad Dunajem.']},
  hu:{title:'Merre indulnál élményekért?',lead:'Fedezd fel kedvenc városaid koncertjeit, színházi és sporteseményeit. A városi ajánlók cseh nyelvűek.',action:'Események felfedezése',count:n=>n+' válogatott időpont',photo:'Fotó',crop:'kivágás',
    names:['Prága','Brno','Ostrava','Plzeň','Zlín','Pozsony'],
    teasers:['Nagyszabású koncertek, híres színházak és esték a történelmi belvárosban.','Élő zene, opera a Janáček Színházban és pezsgő klubélet.','Musicalek, ipari helyszínek és különleges fesztiválhangulat.','J. K. Tyl Színház, koncertek és futball a söréről híres városban.','Színház, zene és egyedi Baťa-építészet.','Színházi esték, koncertek és séták a Duna partján.']}
};
export function insertHomeCityNavigation(doc,cities,lang){
  const t=copy[lang];
  const banners=doc.querySelectorAll('main .home-partners--tickets');
  if(!t||banners.length!==1||doc.documentElement.lang!==lang||doc.querySelector('[data-city-catalogue],#city-catalogue-title'))throw Error('Invalid homepage city navigation anchor: '+lang);
  const template=doc.createElement('template');
  template.innerHTML=cityNavigation(cities,{publicRoutes:true});
  const section=template.content.querySelector('[data-city-catalogue]');
  const style=template.content.querySelector('[data-city-visuals]');
  if(!section||!style)throw Error('Shared city navigation missing');
  section.classList.add('home-container','home-city-catalogue');
  section.querySelector('h2').textContent=t.title;
  section.querySelector(':scope > p').textContent=t.lead;
  for(const [i,card] of [...section.querySelectorAll('.city-card')].entries()){
    const city=cities[i],index=CITIES.findIndex(c=>c.slug===city.slug),name=t.names?.[index]||city.name;
    card.querySelector('.city-name-link').textContent=name;
    card.querySelector('.city-teaser').textContent=t.teasers?.[index]||city.teaser;
    card.querySelector('.city-card-copy > p:not(.city-teaser)').textContent=t.count(city.items.length);
    const action=card.querySelector('.city-action');
    action.firstChild.textContent=t.action+' ';
    action.setAttribute('aria-label',t.action+' – '+name);
    const photo=card.querySelector('.city-photo-link');
    photo.setAttribute('aria-label',t.action+' – '+name);
    // Keep the approved descriptive alt text, marked as Czech rather than
    // pretending we have translated the source photograph metadata.
    if(lang!=='cs')photo.querySelector('img').setAttribute('lang','cs');
    const caption=card.querySelector('figcaption');
    caption.firstChild.textContent=t.photo+': ';
    if(caption.lastChild.nodeType===3)caption.lastChild.textContent=' · '+t.crop;
    for(const a of card.querySelectorAll('.city-photo-link,.city-name-link,.city-action'))a.setAttribute('hreflang','cs');
  }
  doc.head.append(style);
  banners[0].after(section);
  verifyHomeCityNavigation(doc,lang,true);
}
export function verifyHomeCityNavigation(doc,lang,enabled,{localized=false}={}){
  const sections=[...doc.querySelectorAll('[data-city-catalogue]')];
  if(!enabled){if(sections.length)throw Error('Disabled homepage city navigation: '+lang);return;}
  const section=sections[0],banner=doc.querySelector('main .home-partners--tickets');
  if(sections.length!==1||doc.querySelectorAll('#city-catalogue-title').length!==1||!banner||banner.nextElementSibling!==section||
    section.querySelector('h2')?.textContent!==copy[lang].title||section.querySelector(':scope > p')?.textContent!==(localized&&lang!=='cs'?copy[lang].lead.split('. ')[0]+'.':copy[lang].lead))throw Error('Homepage city navigation placement or copy mismatch: '+lang);
  const cards=[...section.querySelectorAll('.city-card')];
  if(cards.length!==CITIES.length)throw Error('Homepage city count mismatch: '+lang);
  for(const [i,card] of cards.entries()){
    const href=cityLocalePath(CITIES[i].slug,localized?lang:'cs');
    for(const selector of ['.city-photo-link','.city-name-link','.city-action']){
      const link=card.querySelector(selector);
      if(!link||link.getAttribute('href')!==href||link.getAttribute('hreflang')!==(localized?lang:'cs')||link.hasAttribute('target')||link.rel.split(/\s+/).includes('nofollow'))throw Error('Invalid homepage city link: '+lang);
    }
    const image=card.querySelector('.city-photo-link img');
    if(!image?.alt||image.getAttribute('loading')!=='lazy'||!image.hasAttribute('width')||!image.hasAttribute('height')||card.querySelectorAll('figcaption a').length!==2)throw Error('Invalid homepage city artwork: '+lang);
  }
}
export async function writeHomeCityNavigation(dist,cities){
  for(const lang of HOME_CITY_LANGS){
    const path=join(dist,homeCityFile(lang)),dom=new JSDOM(await readFile(path,'utf8'));
    try{insertHomeCityNavigation(dom.window.document,cities,lang);await writeFile(path,dom.serialize());}
    finally{dom.window.close();}
  }
}
export async function verifyHomeCityPages(dist,enabled,options={}){
  for(const lang of HOME_CITY_LANGS){
    const dom=new JSDOM(await readFile(join(dist,homeCityFile(lang)),'utf8'));
    try{verifyHomeCityNavigation(dom.window.document,lang,enabled,options);}
    finally{dom.window.close();}
  }
}
