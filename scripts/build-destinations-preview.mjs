import { readFile, mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { resolve } from 'node:path';
import { build as viteBuild } from 'vite';
import { validCalendarDay, isLocalEventDateAvailable, calendarDay } from '../src/event-calendar.js';
import { reviewCards } from '../src/blog-content.js';

// Isolated review surface. No production routes, sitemap entries, or analytics.
// External reference photos are opt-in only; partner originals are not published.
if (process.env.CONTEXT !== 'deploy-preview') process.exit(0);
const root = 'dist/previews/destinations';
 // Read the canonical catalogue DOM rather than maintaining a second template.
 // Keep this contract check isolated to deploy previews until runtime integration.
 const canonicalCatalogue = new JSDOM(await readFile('events.html', 'utf8')).window.document;
 const catalogueSection = canonicalCatalogue.querySelector('#upcoming-events');
 const catalogueModal = canonicalCatalogue.querySelector('#eventModal');
 assert(catalogueSection && catalogueModal, 'Canonical catalogue markup missing');
 for (const selector of ['#events-filters-form', '#events-upcoming-title', '#tm-status', '#tm-error', '#eventsList']) {
   assert.equal(catalogueSection.querySelectorAll(selector).length, 1, 'Canonical catalogue contract: '+selector);
 }
 assert(catalogueModal.querySelector('#modalClose'), 'Canonical modal close control missing');
 const destinationCatalogueSection = catalogueSection.cloneNode(true);
 destinationCatalogueSection.setAttribute('data-catalogue-destination', 'london');
 // Staging fixture only: never mount a second catalogue runtime on the pilot.

const snapshot = JSON.parse(await readFile('content/london/catalogue.snapshot.json', 'utf8'));
const ids = ['302','25118','22807','37379'];
const catalogueCategories = new Map([
 ['302','musical'],['25118','music'],['22807','attraction'],['37379','immersive'],
 ['308','musical'],['20561','musical'],['304','musical'],['313','musical'],['44232','musical'],
 ['47105','play'],['333','play'],['345','play'],['22813','attraction'],['22815','attraction'],['23162','attraction'],
 ["300","musical"],["40713","musical"],["305","musical"],["12201","musical"],["25334","play"],["27101","attraction"]
]);
const products = [...catalogueCategories.keys()].map(id => {
  const product = snapshot.products.find(p => p.todaytix_id === id);
  assert(product && product.publication_status === 'review_required');
  return product;
});
const eyeIds=['22807','22813','22815','23162'];
const eyeOptions=eyeIds.map(id=>products.find(p=>p.todaytix_id===id));
assert(eyeOptions.every(Boolean));
const visibleProducts=products.filter(p=>!eyeIds.slice(1).includes(p.todaytix_id));
const experienceTitle=(p,lang)=>p.todaytix_id==='22807'?'London Eye':displayTitle(p,lang);
const optionCopy={
 cs:['4 možnosti vstupenek','Porovnat možnosti vstupenek','Počet zážitků'],
 en:['4 ticket options','Compare ticket options','Experiences'],
 de:['4 Ticketoptionen','Ticketoptionen vergleichen','Erlebnisse'],
 sk:['4 možnosti vstupeniek','Porovnať možnosti vstupeniek','Počet zážitkov'],
 pl:['4 opcje biletów','Porównaj opcje biletów','Liczba atrakcji'],
 hu:['4 jegylehetőség','Jegylehetőségek összehasonlítása','Élmények']
};
// Original editorial card hooks; no price, availability or performance-date claims.
const cardHooks = {
"300": {
    "cs": "Barikády, naděje a boj o druhou šanci. Příběh Jeana Valjeana provází hudba, která zasáhne i bez znalosti románu.",
    "en": "Barricades, hope and the fight for a second chance. Jean Valjean’s story is carried by a stirring score.",
    "de": "Barrikaden, Hoffnung und der Kampf um eine zweite Chance. Jean Valjeans Geschichte wird von bewegender Musik getragen.",
    "sk": "Barikády, nádej a boj o druhú šancu. Príbeh Jeana Valjeana sprevádza strhujúca hudba.",
    "pl": "Barykady, nadzieja i walka o drugą szansę. Historii Jeana Valjeana towarzyszy poruszająca muzyka.",
    "hu": "Barikádok, remény és küzdelem a második esélyért. Jean Valjean történetét magával ragadó zene kíséri."
  },
  "305": {
    "cs": "Co když se malá knihomolka rozhodne vzepřít světu dospělých? Matilda má na své straně fantazii, odvahu a pořádnou dávku humoru.",
    "en": "What happens when a book-loving girl challenges the grown-ups? Matilda has imagination, courage and plenty of wit on her side.",
    "de": "Was passiert, wenn eine kleine Leseratte den Erwachsenen trotzt? Matilda hat Fantasie, Mut und jede Menge Witz.",
    "sk": "Čo ak sa malá knihomoľka postaví svetu dospelých? Matilda má na svojej strane fantáziu, odvahu a poriadnu dávku humoru.",
    "pl": "Co się stanie, gdy mała miłośniczka książek przeciwstawi się dorosłym? Matilda ma po swojej stronie wyobraźnię, odwagę i humor.",
    "hu": "Mi történik, ha egy könyvmoly kislány szembeszáll a felnőttekkel? Matilda oldalán a képzelet, a bátorság és a humor áll."
  },
  "12201": {
    "cs": "Šest manželek Jindřicha VIII. si bere mikrofon. Tudorovské dějiny tentokrát vyprávějí samy královny v rytmu popu.",
    "en": "Henry VIII’s six wives take the microphone. Tudor history gets a pop soundtrack, told by the queens themselves.",
    "de": "Die sechs Frauen Heinrichs VIII. greifen zum Mikrofon. Tudor-Geschichte mit Pop-Sound, erzählt von den Königinnen selbst.",
    "sk": "Šesť manželiek Henricha VIII. sa chopí mikrofónu. Tudorovské dejiny tentoraz rozprávajú samotné kráľovné v rytme popu.",
    "pl": "Sześć żon Henryka VIII przejmuje mikrofon. Historia Tudorów w rytmie popu, opowiedziana przez same królowe.",
    "hu": "VIII. Henrik hat felesége mikrofont ragad. Tudor-történelem popzenére, ezúttal a királynék szemszögéből."
  },
  "25334": {
    "cs": "Vražda, svědectví a pochybnosti o vině. Agathu Christie tentokrát zažijete v historickém jednacím sále County Hall.",
    "en": "Murder, testimony and doubts about guilt. Experience Agatha Christie in the historic chamber of County Hall.",
    "de": "Mord, Zeugenaussagen und Zweifel an der Schuld. Erleben Sie Agatha Christie im historischen Sitzungssaal der County Hall.",
    "sk": "Vražda, svedectvá a pochybnosti o vine. Agathu Christie tentoraz zažijete v historickej rokovacej sále County Hall.",
    "pl": "Morderstwo, zeznania i wątpliwości co do winy. Poznaj Agathę Christie w zabytkowej sali obrad County Hall.",
    "hu": "Gyilkosság, tanúvallomások és kétségek a bűnösségről. Agatha Christie története a County Hall történelmi tanácstermében."
  },
  "27101": {
    "cs": "Korunovační klenoty, krkavci a staletí britských dějin za hradbami pevnosti na břehu Temže.",
    "en": "Crown Jewels, ravens and centuries of British history within a fortress beside the Thames.",
    "de": "Kronjuwelen, Raben und Jahrhunderte britischer Geschichte hinter den Mauern einer Festung an der Themse.",
    "sk": "Korunovačné klenoty, krkavce a stáročia britských dejín za hradbami pevnosti na brehu Temže.",
    "pl": "Klejnoty koronne, kruki i wieki brytyjskiej historii za murami twierdzy nad Tamizą.",
    "hu": "Koronaékszerek, hollók és a brit történelem évszázadai a Temze parti erőd falai között."
  },
  "40713": {
    "cs": "Viktoriánský Londýn, kapesní zloději a chlapec, který se odvážil požádat o víc. Dickensův svět v rytmu muzikálu.",
    "en": "Victorian London, pickpockets and a boy who dared to ask for more. Dickens’s world set to music.",
    "de": "Viktorianisches London, Taschendiebe und ein Junge, der es wagte, mehr zu verlangen. Dickens’ Welt als Musical.",
    "sk": "Viktoriánsky Londýn, vreckári a chlapec, ktorý sa odvážil požiadať o viac. Dickensov svet v rytme muzikálu.",
    "pl": "Wiktoriański Londyn, kieszonkowcy i chłopiec, który odważył się poprosić o więcej. Świat Dickensa w rytmie musicalu.",
    "hu": "Viktoriánus London, zsebtolvajok és egy fiú, aki mert többet kérni. Dickens világa musicalritmusban."
  },
  "302": {
    "cs": "Africká savana ožívá přímo před vašima očima. Disneyho příběh v monumentální divadelní podobě.",
    "en": "The African savanna comes to life before your eyes. Disney’s story on a spectacular theatrical scale.",
    "de": "Die afrikanische Savanne erwacht vor Ihren Augen zum Leben. Disneys Geschichte in einer monumentalen Bühnenfassung.",
    "sk": "Africká savana ožíva priamo pred vašimi očami. Disneyho príbeh vo veľkolepej divadelnej podobe.",
    "pl": "Afrykańska sawanna ożywa na Twoich oczach. Opowieść Disneya w widowiskowej odsłonie teatralnej.",
    "hu": "Az afrikai szavanna a szemed előtt kel életre. A Disney története monumentális színpadi formában."
  },
  "304": {
    "cs": "Tři možní otcové, jedna svatba a hity skupiny ABBA. Řecké léto na jevišti londýnského West Endu.",
    "en": "Three possible fathers, one wedding and ABBA’s hits. A Greek summer on the West End stage.",
    "de": "Drei mögliche Väter, eine Hochzeit und die Hits von ABBA. Griechischer Sommer auf der West-End-Bühne.",
    "sk": "Traja možní otcovia, jedna svadba a hity skupiny ABBA. Grécke leto na javisku londýnskeho West Endu.",
    "pl": "Trzech potencjalnych ojców, jeden ślub i przeboje ABBY. Greckie lato na scenie West Endu.",
    "hu": "Három lehetséges apa, egy esküvő és az ABBA slágerei. Görög nyár a West End színpadán."
  },
  "308": {
    "cs": "Tajemství pod pařížskou operou, osudová láska a strhující hudba Andrewa Lloyda Webbera.",
    "en": "Secrets beneath the Paris Opera, fateful love and Andrew Lloyd Webber’s sweeping score.",
    "de": "Geheimnisse unter der Pariser Oper, schicksalhafte Liebe und Andrew Lloyd Webbers mitreißende Musik.",
    "sk": "Tajomstvo pod parížskou operou, osudová láska a strhujúca hudba Andrewa Lloyda Webbera.",
    "pl": "Tajemnice pod paryską operą, przeznaczenie i miłość oraz porywająca muzyka Andrew Lloyda Webbera.",
    "hu": "Titkok a párizsi opera alatt, végzetes szerelem és Andrew Lloyd Webber magával ragadó zenéje."
  },
  "313": {
    "cs": "Co se v zemi Oz odehrálo před příchodem Dorotky? Příběh nečekaného přátelství dvou čarodějek.",
    "en": "What happened in Oz before Dorothy arrived? The story of an unlikely friendship between two witches.",
    "de": "Was geschah in Oz, bevor Dorothy ankam? Die Geschichte einer ungewöhnlichen Freundschaft zwischen zwei Hexen.",
    "sk": "Čo sa v krajine Oz odohralo pred príchodom Dorotky? Príbeh nečakaného priateľstva dvoch čarodejníc.",
    "pl": "Co wydarzyło się w krainie Oz, zanim przybyła Dorotka? Historia niezwykłej przyjaźni dwóch czarownic.",
    "hu": "Mi történt Óz birodalmában Dorothy érkezése előtt? Két boszorkány váratlan barátságának története."
  },
  "333": {
    "cs": "Odlehlý penzion, sněhová bouře a vrah mezi hosty. Dokážete rozluštit záhadu Agathy Christie dřív než ostatní?",
    "en": "An isolated guesthouse, a snowstorm and a murderer among the guests. Can you solve Agatha Christie’s mystery?",
    "de": "Eine abgelegene Pension, ein Schneesturm und ein Mörder unter den Gästen. Können Sie Agatha Christies Rätsel lösen?",
    "sk": "Odľahlý penzión, snehová búrka a vrah medzi hosťami. Dokážete rozlúštiť záhadu Agathy Christie?",
    "pl": "Odludny pensjonat, śnieżyca i morderca wśród gości. Czy rozwiążesz zagadkę Agathy Christie?",
    "hu": "Egy eldugott panzió, hóvihar és egy gyilkos a vendégek között. Meg tudod fejteni Agatha Christie rejtélyét?"
  },
  "345": {
    "cs": "Když se při divadelním představení pokazí úplně všechno, začíná ta pravá komedie.",
    "en": "When absolutely everything goes wrong in a theatre performance, the real comedy begins.",
    "de": "Wenn bei einer Theateraufführung wirklich alles schiefgeht, beginnt die eigentliche Komödie.",
    "sk": "Keď sa počas divadelného predstavenia pokazí úplne všetko, začína sa tá pravá komédia.",
    "pl": "Kiedy podczas spektaklu wszystko idzie nie tak, zaczyna się prawdziwa komedia.",
    "hu": "Amikor egy színházi előadáson minden elromlik, akkor kezdődik az igazi komédia."
  },
  "20561": {
    "cs": "Americké dějiny v rytmu hip-hopu. Muzikál, který přepisuje pravidla hudebního divadla.",
    "en": "American history to a hip-hop beat. A musical that rewrites the rules of musical theatre.",
    "de": "Amerikanische Geschichte im Hip-Hop-Rhythmus. Ein Musical, das die Regeln des Musiktheaters neu schreibt.",
    "sk": "Americké dejiny v rytme hip-hopu. Muzikál, ktorý prepisuje pravidlá hudobného divadla.",
    "pl": "Amerykańska historia w rytmie hip-hopu. Musical, który na nowo definiuje teatr muzyczny.",
    "hu": "Amerikai történelem hiphopritmusra. A musical, amely újraírja a zenés színház szabályait."
  },
  "22807": {
    "cs": "Westminster, Temže a panorama Londýna z výšky. Dopřejte si půlhodinu s výhledem na město.",
    "en": "Westminster, the Thames and London’s skyline from above. Enjoy half an hour overlooking the city.",
    "de": "Westminster, die Themse und Londons Skyline von oben. Genießen Sie eine halbe Stunde mit Blick über die Stadt.",
    "sk": "Westminster, Temža a panoráma Londýna z výšky. Doprajte si polhodinu s výhľadom na mesto.",
    "pl": "Westminster, Tamiza i panorama Londynu z góry. Podaruj sobie pół godziny z widokiem na miasto.",
    "hu": "Westminster, a Temze és London látképe a magasból. Élvezz fél órát a város fölött."
  },
  "25118": {
    "cs": "Jaké by to bylo zažít skupinu ABBA na vrcholu její slávy? Digitální technologie, živá kapela a ikonické hity.",
    "en": "What if you could experience ABBA in their prime? Digital artistry, a live band and iconic hits.",
    "de": "Wie wäre es, ABBA auf dem Höhepunkt ihrer Karriere zu erleben? Digitale Technik, eine Liveband und legendäre Hits.",
    "sk": "Aké by to bolo zažiť skupinu ABBA na vrchole jej slávy? Digitálne technológie, živá kapela a ikonické hity.",
    "pl": "Jak by to było zobaczyć ABBĘ u szczytu sławy? Cyfrowa technologia, zespół na żywo i kultowe przeboje.",
    "hu": "Milyen lenne az ABBA-t fénykorában látni? Digitális technológia, élő zenekar és legendás slágerek."
  },
  "37379": {
    "cs": "Vstupte do světa Největšího showmana. Akrobacie a cirkus z bezprostřední blízkosti.",
    "en": "Step into the world of The Greatest Showman. Experience acrobatics and circus up close.",
    "de": "Tauchen Sie in die Welt von The Greatest Showman ein. Erleben Sie Akrobatik und Zirkus aus nächster Nähe.",
    "sk": "Vstúpte do sveta Najväčšieho showmana. Akrobacia a cirkus z bezprostrednej blízkosti.",
    "pl": "Wejdź do świata Króla rozrywki. Akrobatyka i sztuka cyrkowa z bliska.",
    "hu": "Lépj be A legnagyobb showman világába. Akrobatika és cirkusz testközelből."
  },
  "44232": {
    "cs": "Medvídek z Peru, kufřík a marmeládové sendviče. Paddingtonovo londýnské dobrodružství v muzikálové podobě.",
    "en": "A bear from Peru, a suitcase and marmalade sandwiches. Paddington’s London adventure in musical form.",
    "de": "Ein Bär aus Peru, ein Koffer und Marmeladenbrote. Paddingtons Londoner Abenteuer als Musical.",
    "sk": "Medvedík z Peru, kufrík a marmeládové sendviče. Paddingtonovo londýnske dobrodružstvo v muzikálovej podobe.",
    "pl": "Miś z Peru, walizka i kanapki z marmoladą. Londyńska przygoda Paddingtona w musicalowej odsłonie.",
    "hu": "Egy perui medve, egy bőrönd és narancslekváros szendvicsek. Paddington londoni kalandja musicalként."
  },
  "47105": {
    "cs": "Vraťte se do kouzelnického světa s další generací rodiny Potterových. Magie, která se odehrává přímo na jevišti.",
    "en": "Return to the wizarding world with the next generation of the Potter family. Magic unfolding live on stage.",
    "de": "Kehren Sie mit der nächsten Generation der Familie Potter in die Zauberwelt zurück. Magie live auf der Bühne.",
    "sk": "Vráťte sa do čarodejníckeho sveta s ďalšou generáciou rodiny Potterovcov. Mágia priamo na javisku.",
    "pl": "Wróć do świata czarodziejów z kolejnym pokoleniem rodziny Potterów. Magia dzieje się na żywo na scenie.",
    "hu": "Térj vissza a varázsvilágba a Potter család következő nemzedékével. Varázslat élőben a színpadon."
  }
};
const liveCopy = {
  "cs": [
    "Koncerty a sport v Londýně",
    "Vyberte si konkrétní termín koncertu nebo sportovní události z nabídky Ticketmaster UK.",
    "Koncerty",
    "Sport",
    "Načíst koncerty",
    "Načíst sportovní události",
    "Načítáme události…",
    "V tomto výběru jsme nenašli žádné události s potvrzeným datem a místem konání.",
    "Nabídku se nepodařilo načíst. Zkuste to později nebo otevřete přehled událostí.",
    "Výběr událostí nemusí být úplný.",
    "Vybrat vstupenky",
    "Všechny koncerty v Londýně",
    "Všechny sportovní události v Londýně",
    "Termíny a dostupnost ověřte u Ticketmaster. Časy jsou místní.",
    "Události se načítají až na vyžádání.",
    "Výběr událostí",
    "Termín byl změněn – ověřte u prodejce."
  ],
  "en": [
    "Concerts and sport in London",
    "Choose a dated concert or sporting event from Ticketmaster UK.",
    "Concerts",
    "Sport",
    "Load concerts",
    "Load sports events",
    "Loading events…",
    "No events with a confirmed date and venue were found in this selection.",
    "Could not load events. Try later or open the event catalogue.",
    "This selection may be incomplete.",
    "View ticket options",
    "All London concerts",
    "All London sports events",
    "Check dates and availability with Ticketmaster. Times are local.",
    "Events are loaded only on request.",
    "Event selection",
    "Date changed – check with the seller."
  ],
  "de": [
    "Konzerte und Sport in London",
    "Entdecken Sie Konzerte und Sportveranstaltungen mit Termin von Ticketmaster UK.",
    "Konzerte",
    "Sport",
    "Konzerte laden",
    "Sportveranstaltungen laden",
    "Veranstaltungen werden geladen…",
    "In dieser Auswahl wurden keine Veranstaltungen mit bestätigtem Termin und Ort gefunden.",
    "Veranstaltungen konnten nicht geladen werden. Versuchen Sie es später oder öffnen Sie den Veranstaltungskatalog.",
    "Diese Auswahl ist möglicherweise unvollständig.",
    "Tickets auswählen",
    "Alle Konzerte in London",
    "Alle Sportveranstaltungen in London",
    "Termine und Verfügbarkeit bei Ticketmaster prüfen. Ortszeit.",
    "Veranstaltungen werden erst auf Anfrage geladen.",
    "Veranstaltungsauswahl",
    "Termin geändert – beim Anbieter prüfen."
  ],
  "sk": [
    "Koncerty a šport v Londýne",
    "Vyberte si konkrétny termín koncertu alebo športového podujatia z ponuky Ticketmaster UK.",
    "Koncerty",
    "Šport",
    "Načítať koncerty",
    "Načítať športové podujatia",
    "Načítavame podujatia…",
    "V tomto výbere sme nenašli podujatia s potvrdeným dátumom a miestom konania.",
    "Ponuku sa nepodarilo načítať. Skúste to neskôr alebo otvorte prehľad podujatí.",
    "Výber podujatí nemusí byť úplný.",
    "Vybrať vstupenky",
    "Všetky koncerty v Londýne",
    "Všetky športové podujatia v Londýne",
    "Termíny a dostupnosť si overte u Ticketmaster. Časy sú miestne.",
    "Podujatia sa načítavajú až na vyžiadanie.",
    "Výber podujatí",
    "Termín sa zmenil – overte u predajcu."
  ],
  "pl": [
    "Koncerty i sport w Londynie",
    "Wybierz koncert lub wydarzenie sportowe z konkretną datą z oferty Ticketmaster UK.",
    "Koncerty",
    "Sport",
    "Wczytaj koncerty",
    "Wczytaj wydarzenia sportowe",
    "Wczytywanie wydarzeń…",
    "W tym wyborze nie znaleziono wydarzeń z potwierdzoną datą i miejscem.",
    "Nie udało się wczytać wydarzeń. Spróbuj później lub otwórz katalog.",
    "Wybór może być niepełny.",
    "Wybierz bilety",
    "Wszystkie koncerty w Londynie",
    "Wszystkie wydarzenia sportowe w Londynie",
    "Sprawdź terminy i dostępność w Ticketmaster. Godziny lokalne.",
    "Wydarzenia wczytują się na żądanie.",
    "Wybór wydarzeń",
    "Termin zmieniony – sprawdź u sprzedawcy."
  ],
  "hu": [
    "Koncertek és sport Londonban",
    "Válassz konkrét időponttal rendelkező koncertet vagy sporteseményt a Ticketmaster UK kínálatából.",
    "Koncertek",
    "Sport",
    "Koncertek betöltése",
    "Sportesemények betöltése",
    "Események betöltése…",
    "Ebben a válogatásban nincs megerősített dátummal és helyszínnel rendelkező esemény.",
    "Az események nem tölthetők be. Próbáld később, vagy nyisd meg az eseménykatalógust.",
    "A válogatás nem feltétlenül teljes.",
    "Jegyek kiválasztása",
    "Minden londoni koncert",
    "Minden londoni sportesemény",
    "Az időpontokat és a jegyek elérhetőségét a Ticketmasternél ellenőrizd. Helyi idő.",
    "Az események kérésre töltődnek be.",
    "Eseményválogatás",
    "Az időpont megváltozott – ellenőrizd az értékesítőnél."
  ]
};
const initLondonLive = function initLondonLive({fetchEvents,validCalendarDay,isLocalEventDateAvailable,calendarDay},doc=document){
 const root=doc.querySelector('#london-live');if(!root)return;
 const lang=doc.documentElement.lang;
 const copy=JSON.parse(root.dataset.copy);
 const list=root.querySelector('.live-events'),status=root.querySelector('.live-status'),buttons=[...root.querySelectorAll('[data-live-kind]')];
 const cache=new Map();let busy=false,selected='';const period=root.querySelector('[data-live-period]');
 const make=(tag,value,className)=>{const e=doc.createElement(tag);if(value)e.textContent=value;if(className)e.className=className;return e;};
 function safeOutbound(event){
  try{const u=new URL(event.tickets,doc.location.href);
   if(u.origin!==doc.location.origin||u.pathname!=='/.netlify/functions/tmOutbound'||u.searchParams.get('cc')!=='GB'||!u.searchParams.get('eid')||!u.searchParams.get('to'))return '';
   if(event.id!=='ticketmaster-'+u.searchParams.get('eid'))return '';
   return u.pathname+u.search;
  }catch{return '';}
 }
 function render(result,kind){
  list.replaceChildren();let n=0;const seen=new Set();const rejected={};
  const ordered=[...result.events];const dayCounts=new Map();const ranked=ordered.map(event=>{const day=event.dateAvailability?.startLocalDate||'';const rank=dayCounts.get(day)||0;dayCounts.set(day,rank+1);return {event,rank};}).sort((a,b)=>a.rank-b.rank);
  for(const {event} of ranked){
   const date=validCalendarDay(event.dateAvailability?.startLocalDate);
   const name=event.title?.[lang]||event.title?.en;
   const venue=event.venue?.name;
   const href=safeOutbound(event);
   const actualCategory=event.category;
   const sale=String(event.saleStatus||'').toLowerCase();
   const reason=!event.id?'id':seen.has(event.id)?'duplicate':event.partner!=='ticketmaster'?'partner':event.location?.country!=='GB'?'country':event.location?.city!=='London'?'city':!event.location?.actualCity?'actualCity':!name?'name':!venue?'venue':!href?'outbound':!date?'date':date<calendarDay(new Date(),'Europe/London')?'pastStart':event.dateAvailability?.dateTBA||event.dateAvailability?.dateTBD?'unconfirmedDate':!isLocalEventDateAvailable(event)?'unavailableDate':['cancelled','canceled','postponed'].includes(sale)?'saleStatus':!(kind==='sport'?actualCategory==='sport':['concert','festival'].includes(actualCategory))?'category':'';
   if(reason){rejected[reason]=(rejected[reason]||0)+1;continue;}
   seen.add(event.id);
   const card=make('article','','live-card');
   const media=make('div','','live-media');
   try{const image=new URL(event.image);if(image.protocol==='https:'&&['s1.ticketm.net','images.universe.com'].includes(image.hostname)){const img=make('img');img.src=image.href;img.alt='';img.loading='lazy';img.decoding='async';img.width=640;img.height=360;img.addEventListener('error',()=>img.remove(),{once:true});media.append(img);}}catch{}
   card.append(media);
   card.append(make('h3',name),make('p',venue,'live-venue'));
   const day=new Intl.DateTimeFormat(lang,{dateStyle:'long',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'));
   const time=event.dateAvailability?.startLocalTime;
   const knownTime=typeof time==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time)&&!event.dateAvailability?.timeTBA&&!event.dateAvailability?.noSpecificTime;
   card.append(make('p',day+(knownTime?' · '+time.slice(0,5):''),'live-date'));
   if(sale==='rescheduled')card.append(make('p',copy[16],'live-note'));
   const a=make('a',copy[10]+' · Ticketmaster ↗','live-ticket');a.href=href;a.target='_blank';a.rel='noopener noreferrer';card.append(a);list.append(card);if(++n===12)break;
  }
  const diagnostic={kind,received:result.events.length,shown:n,rejected,incomplete:result.incomplete};
  root.dataset.liveDiagnostic=JSON.stringify(diagnostic);
  console.info('[AJSEE London live]',diagnostic);
  status.textContent=n?copy[15]+': '+n+' · '+copy[9]:(result.incomplete||result.events.length>0)?copy[8]:copy[7];
 }
 async function load(kind){
  if(busy||!['concert','sport'].includes(kind))return;
  selected=kind;for(const b of buttons)b.setAttribute('aria-pressed',String(b.dataset.liveKind===kind));
  const days=Number(period?.value||90);const cacheKey=kind+':'+days;const hit=cache.get(cacheKey);if(hit&&Date.now()-hit.at<60000){render(hit,kind);return;}
  busy=true;if(period)period.disabled=true;for(const b of buttons)b.disabled=true;list.replaceChildren();status.textContent=copy[6];root.setAttribute('aria-busy','true');
  try{
   const events=await fetchEvents({locale:lang,filters:{city:'London',cityLabel:'London',cityCountryCode:'GB',countryCode:'GB',ticketmasterLocaleMode:'unrestricted',category:kind,size:48,sort:'nearest',dateFrom:calendarDay(new Date(),'Europe/London'),dateTo:calendarDay(new Date(Date.now()+days*86400000),'Europe/London'),paginationMode:'cursor',providerDeadline:Date.now()+6000}});
   if(!Array.isArray(events))throw new Error('Invalid event response');
   const result={events,incomplete:!events.pageInfo||Boolean(events.pageInfo.interrupted||events.pageInfo.hasMore),at:Date.now()};
   if(!result.incomplete||events.length)cache.set(cacheKey,result);
   render(result,kind);
  }catch{status.textContent=copy[8];}
  finally{busy=false;if(period)period.disabled=false;root.setAttribute('aria-busy','false');for(const b of buttons)b.disabled=false;}
 }
 for(const b of buttons)b.addEventListener('click',()=>load(b.dataset.liveKind));
 period?.addEventListener('change',()=>load(selected||'concert'));
 return {load};
};
function liveMarkup(lang,eventsPath){
 const l=liveCopy[lang];
 const periods={cs:['Termín návštěvy','7 dní','30 dní','3 měsíce','12 měsíců'],en:['Visit dates','7 days','30 days','3 months','12 months'],de:['Reisezeitraum','7 Tage','30 Tage','3 Monate','12 Monate'],sk:['Termín návštevy','7 dní','30 dní','3 mesiace','12 mesiacov'],pl:['Termin wizyty','7 dni','30 dni','3 miesiące','12 miesięcy'],hu:['Látogatás időszaka','7 nap','30 nap','3 hónap','12 hónap']}[lang];
 const eventLink=kind=>{const url=new URL(eventsPath,'https://preview.invalid');assert.equal(url.origin,'https://preview.invalid');url.searchParams.set('city','London');url.searchParams.set('cityCc','GB');url.searchParams.set('countryCode','GB');url.searchParams.set('segment',kind);return url.pathname+url.search;};
 return '<section class="wrap london-live" id="london-live" aria-labelledby="live-heading" data-copy="'+esc(JSON.stringify(l))+'"><h2 id="live-heading">'+esc(l[0])+'</h2><p>'+esc(l[1])+'</p><div class="live-actions"><button type="button" data-live-kind="concert" aria-pressed="false">'+esc(l[2])+'</button><button type="button" data-live-kind="sport" aria-pressed="false">'+esc(l[3])+'</button><label class="live-period">'+esc(periods[0])+' <select data-live-period>'+[7,30,90,365].map((days,i)=>'<option value="'+days+'"'+(days===90?' selected':'')+'>'+esc(periods[i+1])+'</option>').join('')+'</select></label></div><p class="live-status" role="status">'+esc(l[14])+'</p><div class="live-events"></div><p class="live-note">'+esc(l[13])+'</p><div class="live-links"><a href="'+esc(eventLink('concert'))+'">'+esc(l[11])+' →</a><a href="'+esc(eventLink('sport'))+'">'+esc(l[12])+' →</a></div></section>';
}
const refs = [
  ['https://cdn.prod.website-files.com/625fe7fccc8e1d517ac37399/681b7c71588dff390cd8f27a_Circle%20of%20Life%20spread%20by%20Deen%20Van%20Meer%20%281%29.jpg','https://www.thelyceumtheatre.com/shows/disneys-the-lion-king','Lyceum Theatre · Deen Van Meer'],
  ['https://cdn-lnp.dataweavers.io/-/media/images/london/visit/whats-on/music/abba-voyage/abba-voyage-2023-images/dancing-queen-abba-voyage-abba-arena-london-1280x720-credit-johan-persson.jpg?h=360&hash=0AB329A8D2CD6B53799F26015FAB7CE0&rev=a88189c8b467480c82a1c1f2b9625c26&w=640','https://www.visitlondon.com/things-to-do/event/49130050-abba-voyage-at-the-abba-arena','Visit London · Johan Persson'],
  ['https://www.londoneye.com/media/xthg1dq4/usf-le-core-experience-2949-1.jpg?format=webp&height=460&quality=80&width=600','https://www.londoneye.com/','The London Eye · official reference'],
  ['https://www.visitlondon.com/-/media/images/london/visit/things-to-do/immersive-experiences/come-alive/come-alive-london-theatre-direct-luke-dyson-1920x1080.jpg?h=1080&hash=538A37EE7E13C0347A05D7EA4EA4890E&rev=61920e11b16748d38199bf0956d896f4&w=1920','https://www.visitlondon.com/blog/behind-the-scenes-come-alive','Visit London · Luke Dyson']
];
const copy = {
 cs:['Londýn','Cestujte za tím, co milujete.','Muzikály na West Endu, činohra, koncerty, sport a další výjimečné zážitky na jednom místě.','Prozkoumat zážitky','Co chcete v Londýně zažít?','Muzikály','Koncerty a hudební show','Atrakce','Netradiční show a zážitky','Události','Ubytování','Magazín'],
 en:['London','Travel for what you love.','West End musicals, theatre, live music, sport and experiences worth travelling for.','Explore experiences','Discover your London','Musicals','Music','Attractions','Immersive shows','Events','Accommodation','Magazine'],
 de:['London','Reisen Sie für das, was Sie lieben.','West-End-Musicals, Theater, Livemusik, Sport und Erlebnisse, für die sich eine Reise lohnt.','Erlebnisse entdecken','Entdecken Sie Ihr London','Musicals','Musik','Attraktionen','Immersive Shows','Veranstaltungen','Unterkünfte','Magazin'],
 sk:['Londýn','Cestujte za tým, čo milujete.','Muzikály West Endu, divadlo, živá hudba, šport a zážitky, za ktorými sa oplatí cestovať.','Preskúmať zážitky','Objavte svoj Londýn','Muzikály','Hudba','Atrakcie','Imerzívne šou','Podujatia','Ubytovanie','Magazín'],
 pl:['Londyn','Podróżuj za tym, co kochasz.','Musicale West Endu, teatr, muzyka na żywo, sport i przeżycia, dla których warto podróżować.','Odkryj przeżycia','Odkryj swój Londyn','Musicale','Muzyka','Atrakcje','Pokazy immersyjne','Wydarzenia','Noclegi','Magazyn'],
 hu:['London','Utazz azért, amit szeretsz.','West End-musicalek, színház, élőzene, sport és élmények, amelyekért érdemes utazni.','Fedezd fel az élményeket','Fedezd fel a te Londonodat','Musicalek','Zene','Látnivalók','Immerzív előadások','Események','Szállás','Magazin']
};
const filterCopy = {
 cs:['Vše','Činohra','Hledat podle názvu nebo místa konání','Kategorie','Výsledky','Nic jsme nenašli. Zkuste jiný název nebo vyberte jinou kategorii.','Vybrat vstupenky'],
 en:['All','Plays','Search by title or venue','Category','Results','No matching experiences. Try a different title or category.','View ticket options'],
 de:['Alle','Schauspiel','Nach Titel oder Spielstätte suchen','Kategorie','Ergebnisse','Keine passenden Erlebnisse. Versuchen Sie einen anderen Titel oder eine andere Kategorie.','Ticketangebote ansehen'],
 sk:['Všetko','Činohra','Hľadať názov alebo miesto','Kategória','Výsledky','Žiadne zodpovedajúce zážitky. Skúste iný názov alebo kategóriu.','Zobraziť ponuku vstupeniek'],
 pl:['Wszystko','Teatr','Szukaj tytułu lub miejsca','Kategoria','Wyniki','Brak pasujących atrakcji. Spróbuj innego tytułu lub kategorii.','Sprawdź ofertę biletów'],
 hu:['Összes','Színház','Keresés cím vagy helyszín szerint','Kategória','Találatok','Nincs megfelelő találat. Próbálj másik címet vagy kategóriát.','Jegylehetőségek megtekintése']
};

const editorial = {
"300": {
    "slug": "les-miserables",
    "venue": "Sondheim Theatre",
    "source": "https://london.lesmis.com/about-the-show/",
    "text": {
      "cs": [
        "Barikády, naděje a boj o druhou šanci. Příběh Jeana Valjeana provází hudba, která zasáhne i bez znalosti románu.",
        "Muzikál podle Victora Huga sleduje osudy lidí ve Francii 19. století. Valjean se snaží začít nový život, zatímco jej pronásleduje inspektor Javert.",
        ""
      ],
      "en": [
        "Barricades, hope and the fight for a second chance. Jean Valjean’s story is carried by a stirring score.",
        "Based on Victor Hugo’s novel, the musical follows lives in nineteenth-century France as Valjean seeks a fresh start and Javert pursues him.",
        ""
      ],
      "de": [
        "Barrikaden, Hoffnung und der Kampf um eine zweite Chance. Jean Valjeans Geschichte wird von bewegender Musik getragen.",
        "Nach Victor Hugos Roman erzählt das Musical vom Frankreich des 19. Jahrhunderts und Valjeans Suche nach einem neuen Leben, verfolgt von Javert.",
        ""
      ],
      "sk": [
        "Barikády, nádej a boj o druhú šancu. Príbeh Jeana Valjeana sprevádza strhujúca hudba.",
        "Muzikál podľa Victora Huga sleduje osudy ľudí vo Francúzsku 19. storočia. Valjean sa snaží začať nový život, kým ho prenasleduje Javert.",
        ""
      ],
      "pl": [
        "Barykady, nadzieja i walka o drugą szansę. Historii Jeana Valjeana towarzyszy poruszająca muzyka.",
        "Musical według powieści Victora Hugo ukazuje XIX-wieczną Francję. Valjean próbuje rozpocząć nowe życie, ścigany przez Javerta.",
        ""
      ],
      "hu": [
        "Barikádok, remény és küzdelem a második esélyért. Jean Valjean történetét magával ragadó zene kíséri.",
        "Victor Hugo regénye nyomán a musical a 19. századi Franciaországba vezet, ahol Valjean új életet keres, Javert pedig üldözi.",
        ""
      ]
    }
  },
  "305": {
    "slug": "matilda",
    "venue": "Cambridge Theatre",
    "source": "https://uk.matildathemusical.com/about/",
    "text": {
      "cs": [
        "Co když se malá knihomolka rozhodne vzepřít světu dospělých? Matilda má na své straně fantazii, odvahu a pořádnou dávku humoru.",
        "Royal Shakespeare Company přenesla příběh Roalda Dahla na jeviště s písněmi Tima Minchina. Hrdinka se odmítá smířit s nespravedlností.",
        ""
      ],
      "en": [
        "What happens when a book-loving girl challenges the grown-ups? Matilda has imagination, courage and plenty of wit on her side.",
        "The Royal Shakespeare Company brings Roald Dahl’s story to the stage with songs by Tim Minchin, following a heroine who refuses to accept injustice.",
        ""
      ],
      "de": [
        "Was passiert, wenn eine kleine Leseratte den Erwachsenen trotzt? Matilda hat Fantasie, Mut und jede Menge Witz.",
        "Die Royal Shakespeare Company bringt Roald Dahls Geschichte mit Liedern von Tim Minchin auf die Bühne. Matilda will sich mit Ungerechtigkeit nicht abfinden.",
        ""
      ],
      "sk": [
        "Čo ak sa malá knihomoľka postaví svetu dospelých? Matilda má na svojej strane fantáziu, odvahu a poriadnu dávku humoru.",
        "Royal Shakespeare Company preniesla príbeh Roalda Dahla na javisko s piesňami Tima Minchina. Hrdinka sa odmieta zmieriť s nespravodlivosťou.",
        ""
      ],
      "pl": [
        "Co się stanie, gdy mała miłośniczka książek przeciwstawi się dorosłym? Matilda ma po swojej stronie wyobraźnię, odwagę i humor.",
        "Royal Shakespeare Company przeniosła opowieść Roalda Dahla na scenę z piosenkami Tima Minchina. Bohaterka nie godzi się na niesprawiedliwość.",
        ""
      ],
      "hu": [
        "Mi történik, ha egy könyvmoly kislány szembeszáll a felnőttekkel? Matilda oldalán a képzelet, a bátorság és a humor áll.",
        "A Royal Shakespeare Company Roald Dahl történetét Tim Minchin dalaival vitte színpadra. Matilda nem hajlandó elfogadni az igazságtalanságot.",
        ""
      ]
    }
  },
  "12201": {
    "slug": "six",
    "venue": "Vaudeville Theatre",
    "source": "https://sixthemusical.com/london/about/",
    "text": {
      "cs": [
        "Šest manželek Jindřicha VIII. si bere mikrofon. Tudorovské dějiny tentokrát vyprávějí samy královny v rytmu popu.",
        "SIX spojuje muzikál s formátem popového koncertu. Každá z královen vypráví svůj příběh po svém, v doprovodu živé kapely.",
        ""
      ],
      "en": [
        "Henry VIII’s six wives take the microphone. Tudor history gets a pop soundtrack, told by the queens themselves.",
        "SIX blends musical theatre with a pop concert, giving each queen her own voice alongside a live band.",
        ""
      ],
      "de": [
        "Die sechs Frauen Heinrichs VIII. greifen zum Mikrofon. Tudor-Geschichte mit Pop-Sound, erzählt von den Königinnen selbst.",
        "SIX verbindet Musical und Popkonzert. Jede Königin erzählt ihre Geschichte auf eigene Weise, begleitet von einer Liveband.",
        ""
      ],
      "sk": [
        "Šesť manželiek Henricha VIII. sa chopí mikrofónu. Tudorovské dejiny tentoraz rozprávajú samotné kráľovné v rytme popu.",
        "SIX spája muzikál s formátom popového koncertu. Každá kráľovná rozpráva svoj príbeh po svojom v sprievode živej kapely.",
        ""
      ],
      "pl": [
        "Sześć żon Henryka VIII przejmuje mikrofon. Historia Tudorów w rytmie popu, opowiedziana przez same królowe.",
        "SIX łączy musical z koncertem popowym. Każda królowa opowiada własną historię przy akompaniamencie zespołu na żywo.",
        ""
      ],
      "hu": [
        "VIII. Henrik hat felesége mikrofont ragad. Tudor-történelem popzenére, ezúttal a királynék szemszögéből.",
        "A SIX a musicalt popkoncerttel ötvözi. Minden királyné a saját történetét meséli el élő zenekar kíséretében.",
        ""
      ]
    }
  },
  "25334": {
    "slug": "witness-for-the-prosecution",
    "venue": "London County Hall",
    "source": "https://witnesscountyhall.com/the-show/about",
    "text": {
      "cs": [
        "Vražda, svědectví a pochybnosti o vině. Agathu Christie tentokrát zažijete v historickém jednacím sále County Hall.",
        "Soudní drama sleduje případ Leonarda Volea. Prostředí někdejšího jednacího sálu londýnské rady vytváří atmosféru soudního procesu.",
        ""
      ],
      "en": [
        "Murder, testimony and doubts about guilt. Experience Agatha Christie in the historic chamber of County Hall.",
        "The courtroom drama follows Leonard Vole’s case, staged in the former debating chamber of London’s council to evoke the atmosphere of a trial.",
        ""
      ],
      "de": [
        "Mord, Zeugenaussagen und Zweifel an der Schuld. Erleben Sie Agatha Christie im historischen Sitzungssaal der County Hall.",
        "Das Gerichtsdrama folgt dem Fall Leonard Vole im ehemaligen Sitzungssaal des Londoner Rates, der die Atmosphäre eines Prozesses schafft.",
        ""
      ],
      "sk": [
        "Vražda, svedectvá a pochybnosti o vine. Agathu Christie tentoraz zažijete v historickej rokovacej sále County Hall.",
        "Súdna dráma sleduje prípad Leonarda Volea. Bývalá rokovacia sála londýnskej rady vytvára atmosféru súdneho procesu.",
        ""
      ],
      "pl": [
        "Morderstwo, zeznania i wątpliwości co do winy. Poznaj Agathę Christie w zabytkowej sali obrad County Hall.",
        "Dramat sądowy śledzi sprawę Leonarda Vole’a. Dawna sala obrad londyńskiej rady tworzy atmosferę procesu.",
        ""
      ],
      "hu": [
        "Gyilkosság, tanúvallomások és kétségek a bűnösségről. Agatha Christie története a County Hall történelmi tanácstermében.",
        "A tárgyalótermi dráma Leonard Vole ügyét követi. A londoni tanács egykori ülésterme bírósági tárgyalás hangulatát idézi.",
        ""
      ]
    }
  },
  "27101": {
    "slug": "tower-of-london",
    "venue": "Tower of London",
    "source": "https://www.hrp.org.uk/tower-of-london/visit/",
    "text": {
      "cs": [
        "Korunovační klenoty, krkavci a staletí britských dějin za hradbami pevnosti na břehu Temže.",
        "Projděte historické prostory Toweru a objevte britské korunovační klenoty. Na návštěvu doporučuje správce památky vyhradit alespoň dvě hodiny.",
        ""
      ],
      "en": [
        "Crown Jewels, ravens and centuries of British history within a fortress beside the Thames.",
        "Explore the Tower’s historic spaces and discover the Crown Jewels. Historic Royal Palaces recommends allowing at least two hours for a visit.",
        ""
      ],
      "de": [
        "Kronjuwelen, Raben und Jahrhunderte britischer Geschichte hinter den Mauern einer Festung an der Themse.",
        "Entdecken Sie die historischen Räume des Towers und die Kronjuwelen. Historic Royal Palaces empfiehlt mindestens zwei Stunden für den Besuch.",
        ""
      ],
      "sk": [
        "Korunovačné klenoty, krkavce a stáročia britských dejín za hradbami pevnosti na brehu Temže.",
        "Prejdite historické priestory Toweru a objavte britské korunovačné klenoty. Správca pamiatky odporúča vyhradiť si aspoň dve hodiny.",
        ""
      ],
      "pl": [
        "Klejnoty koronne, kruki i wieki brytyjskiej historii za murami twierdzy nad Tamizą.",
        "Odkryj zabytkowe wnętrza Tower i brytyjskie klejnoty koronne. Historic Royal Palaces zaleca przeznaczyć na wizytę co najmniej dwie godziny.",
        ""
      ],
      "hu": [
        "Koronaékszerek, hollók és a brit történelem évszázadai a Temze parti erőd falai között.",
        "Fedezd fel a Tower történelmi tereit és a brit koronaékszereket. A Historic Royal Palaces legalább két órát javasol a látogatásra.",
        ""
      ]
    }
  },
  "40713": {
    "slug": "oliver",
    "venue": "Gielgud Theatre",
    "source": "https://london.oliverthemusical.com/",
    "text": {
      "cs": [
        "Viktoriánský Londýn, kapesní zloději a chlapec, který se odvážil požádat o víc. Dickensův svět v rytmu muzikálu.",
        "Příběh Olivera Twista dostává jevištní podobu s hudbou Lionela Barta. Na londýnské inscenaci spolupracovali Cameron Mackintosh a režisér a choreograf Matthew Bourne.",
        ""
      ],
      "en": [
        "Victorian London, pickpockets and a boy who dared to ask for more. Dickens’s world set to music.",
        "Oliver Twist’s story comes to the stage with Lionel Bart’s score, in a production reimagined by Cameron Mackintosh and Matthew Bourne.",
        ""
      ],
      "de": [
        "Viktorianisches London, Taschendiebe und ein Junge, der es wagte, mehr zu verlangen. Dickens’ Welt als Musical.",
        "Oliver Twists Geschichte erklingt mit Lionel Barts Musik in einer von Cameron Mackintosh und Matthew Bourne neu gestalteten Inszenierung.",
        ""
      ],
      "sk": [
        "Viktoriánsky Londýn, vreckári a chlapec, ktorý sa odvážil požiadať o viac. Dickensov svet v rytme muzikálu.",
        "Príbeh Olivera Twista ožíva s hudbou Lionela Barta v inscenácii, ktorú nanovo vytvorili Cameron Mackintosh a Matthew Bourne.",
        ""
      ],
      "pl": [
        "Wiktoriański Londyn, kieszonkowcy i chłopiec, który odważył się poprosić o więcej. Świat Dickensa w rytmie musicalu.",
        "Historia Olivera Twista ożywa przy muzyce Lionela Barta w inscenizacji przygotowanej na nowo przez Camerona Mackintosha i Matthew Bourne’a.",
        ""
      ],
      "hu": [
        "Viktoriánus London, zsebtolvajok és egy fiú, aki mert többet kérni. Dickens világa musicalritmusban.",
        "Twist Olivér története Lionel Bart zenéjével elevenedik meg Cameron Mackintosh és Matthew Bourne újragondolt színpadi változatában.",
        ""
      ]
    }
  },
  "302": {
    "slug": "the-lion-king",
    "source": "https://www.thelionking.co.uk/about-the-show",
    "venue": "Lyceum Theatre",
    "text": {
      "cs": [
        "Lví král ožívá na jevišti",
        "Mladý lev Simba vyrůstá v africké savaně. Musí najít odvahu postavit se vlastní minulosti a převzít odpovědnost za své království.",
        "Inscenace režisérky Julie Taymor propojuje hereckou akci, masky, loutky a tanec. Známý příběh tak na jevišti získává úplně novou podobu."
      ],
      "en": [
        "Disney’s story on stage",
        "Simba grows up in the African savanna and must find the courage to embrace his responsibilities.",
        "Julie Taymor’s staging combines performers, masks, puppetry and choreography, offering a different way to experience the familiar story."
      ],
      "de": [
        "Disneys Geschichte auf der Bühne",
        "Simba wächst in der afrikanischen Savanne auf und muss den Mut finden, Verantwortung zu übernehmen.",
        "Julie Taymors Inszenierung vereint Schauspiel, Masken, Puppenspiel und Choreografie."
      ],
      "sk": [
        "Disneyho príbeh na javisku",
        "Simba vyrastá v africkej savane a hľadá odvahu prevziať zodpovednosť za svoje kráľovstvo.",
        "Réžia Julie Taymor spája hercov, masky, bábky a choreografiu."
      ],
      "pl": [
        "Opowieść Disneya na scenie",
        "Simba dorasta na afrykańskiej sawannie i musi odnaleźć odwagę, by wziąć odpowiedzialność za królestwo.",
        "Inscenizacja Julie Taymor łączy aktorstwo, maski, lalki i choreografię."
      ],
      "hu": [
        "Disney története a színpadon",
        "Simba az afrikai szavannán nő fel, és meg kell találnia a bátorságot, hogy felelősséget vállaljon királyságáért.",
        "Julie Taymor rendezése a színészi játékot, a maszkokat, a bábokat és a koreográfiát ötvözi."
      ]
    }
  },
  "22807": {
    "slug": "london-eye",
    "source": "https://www.londoneye.com/plan-your-visit/information-and-support/faqs/",
    "venue": "London Eye",
    "text": {
      "cs": [
        "Londýn z ptačí perspektivy",
        "Při zhruba půlhodinové jízdě v prosklené kabině se před vámi postupně otevírá výhled na Londýn.",
        "Londýn si můžete prohlédnout z výšky a návštěvu doplnit plavbou po Temži. Kromě běžného vstupu najdete v nabídce také přednostní vstup, kombinovanou vstupenku a samostatnou plavbu."
      ],
      "en": [
        "London from another perspective",
        "A rotation of around 30 minutes in a glass pod reveals panoramic views of the capital.",
        "Standard admission is one option. The catalogue also includes separate fast-track and river-cruise products."
      ],
      "de": [
        "London aus einer anderen Perspektive",
        "Während einer rund 30-minütigen Fahrt in einer Glaskabine eröffnet sich der Blick über die britische Hauptstadt.",
        "Neben dem Standardeintritt enthält der Katalog separate Angebote für bevorzugten Zugang und Flussfahrten."
      ],
      "sk": [
        "Londýn z inej perspektívy",
        "Počas približne tridsaťminútovej jazdy v sklenenej kabíne sa pred vami otvára panoráma britskej metropoly.",
        "Katalóg obsahuje aj samostatné možnosti prednostného vstupu a plavby po Temži."
      ],
      "pl": [
        "Londyn z innej perspektywy",
        "Podczas około 30-minutowego obrotu w szklanej kapsule można podziwiać panoramę stolicy.",
        "Katalog obejmuje również odrębne opcje szybszego wejścia i rejsu po Tamizie."
      ],
      "hu": [
        "London más szemszögből",
        "A körülbelül 30 perces utazás során az üvegkabinból fokozatosan feltárul a brit főváros panorámája.",
        "A katalógus külön gyorsított belépési és folyami hajózási lehetőségeket is tartalmaz."
      ]
    }
  },
  "25118": {
    "slug": "abba-voyage",
    "source": "https://abbavoyage.com/faqs/",
    "venue": "ABBA Arena",
    "text": {
      "cs": [
        "ABBA na pódiu v digitální podobě",
        "Čtyři členy skupiny ABBA uvidíte v digitální podobě, za doprovodu živé kapely. Pro tento koncert vznikla v Londýně speciální aréna.",
        "Známé hity, živá kapela a velkolepá světelná show se tu potkávají s digitální technologií. ABBA Voyage se tak vymyká běžnému koncertu."
      ],
      "en": [
        "A concert in another dimension",
        "Digital versions of the members of ABBA perform alongside a live band in an arena designed for this concert.",
        "Music meets lighting and visual effects, combining live performance with digital artistry."
      ],
      "de": [
        "Ein Konzert in einer anderen Dimension",
        "Digitale Abbilder der ABBA-Mitglieder treten mit einer Liveband in einer eigens dafür konzipierten Arena auf.",
        "Musik, Licht und visuelle Effekte verbinden Liveperformance mit digitaler Kunst."
      ],
      "sk": [
        "Koncert v inej dimenzii",
        "Digitálne podoby členov skupiny ABBA vystupujú so živou kapelou v aréne navrhnutej pre tento koncert.",
        "Hudba sa spája so svetelnými a vizuálnymi efektmi."
      ],
      "pl": [
        "Koncert w innym wymiarze",
        "Cyfrowe wizerunki członków ABBA występują z zespołem grającym na żywo w specjalnie zaprojektowanej arenie.",
        "Muzyka spotyka się z efektami świetlnymi i wizualnymi."
      ],
      "hu": [
        "Koncert egy másik dimenzióban",
        "Az ABBA tagjainak digitális másai élő zenekarral lépnek fel a koncerthez tervezett arénában.",
        "A zene, a fények és a vizuális effektek az élő előadást digitális művészettel ötvözik."
      ]
    }
  },
  "37379": {
    "slug": "come-alive",
    "source": "https://comealiveshow.com/about",
    "venue": "Empress Museum",
    "text": {
      "cs": [
        "Cirkus, který vás vtáhne do děje",
        "Cirkusová show inspirovaná filmem Největší showman se koná v prostoru Empress Museum v londýnské čtvrti Earl’s Court.",
        "Ještě před hlavním představením se můžete vydat na průzkum prostor a užít si vystoupení z bezprostřední blízkosti."
      ],
      "en": [
        "More than a traditional show",
        "Inspired by The Greatest Showman, this circus spectacular takes place at the Empress Museum in Earl’s Court.",
        "The experience starts before the main show, with spaces to explore and close-up performances."
      ],
      "de": [
        "Mehr als eine klassische Show",
        "Die von The Greatest Showman inspirierte Zirkusshow findet im Empress Museum in Earl’s Court statt.",
        "Schon vor der Hauptshow können Besucher die Räume erkunden und Darbietungen aus nächster Nähe erleben."
      ],
      "sk": [
        "Viac než klasické predstavenie",
        "Cirkusová šou inšpirovaná filmom Najväčší showman sa odohráva v Empress Museum v štvrti Earl’s Court.",
        "Zážitok sa začína už pred hlavnou šou, objavovaním priestorov a vystúpeniami zblízka."
      ],
      "pl": [
        "Więcej niż tradycyjne widowisko",
        "Widowisko cyrkowe inspirowane filmem Król rozrywki odbywa się w Empress Museum w dzielnicy Earl’s Court.",
        "Przed głównym spektaklem można odkrywać przestrzenie i oglądać występy z bliska."
      ],
      "hu": [
        "Több mint egy hagyományos előadás",
        "A legnagyobb showman ihlette cirkuszi produkciónak az Earl’s Court negyedben található Empress Museum ad otthont.",
        "Az élmény már a főműsor előtt elkezdődik: a látogatók felfedezhetik a helyszínt és közelről láthatnak előadásokat."
      ]
    }
  }
};
const detailLabels = {
  "cs": [
    "Více o zážitku",
    "Zpět na přehled zážitků",
    "O zážitku",
    "Proč si to nenechat ujít",
    "Místo konání",
    "Vstupenky",
    "Aktuální termíny, ceny a dostupnost vstupenek najdete u našeho prodejního partnera TodayTix.",
    "Zdroj informací",
    "Další zážitky v Londýně",
    "Další možnosti vstupenek",
    "Zobrazit referenční fotografii",
    "Pracovní náhled · fotografie zatím nejsou schválené ke zveřejnění"
  ],
  "en": [
    "Explore details",
    "Back to London experiences",
    "About the experience",
    "Why experience it live",
    "Venue",
    "Tickets",
    "Check dates, prices and availability with our ticketing partner TodayTix.",
    "Information source",
    "More London experiences",
    "Other ways to visit",
    "Show reference photo",
    "Review only · images not cleared for publication"
  ],
  "de": [
    "Mehr erfahren",
    "Zurück zu London-Erlebnissen",
    "Über das Erlebnis",
    "Warum live erleben?",
    "Spielort",
    "Tickets",
    "Termine, Preise und Verfügbarkeit beim Ticketpartner TodayTix prüfen.",
    "Informationsquelle",
    "Weitere London-Erlebnisse",
    "Weitere Besuchsoptionen",
    "Referenzfoto anzeigen",
    "Vorschau · Bilder nicht zur Veröffentlichung freigegeben"
  ],
  "sk": [
    "Zistiť viac",
    "Späť na londýnske zážitky",
    "O zážitku",
    "Prečo zažiť naživo",
    "Miesto",
    "Vstupenky",
    "Termíny, ceny a dostupnosť si overte u partnera TodayTix.",
    "Zdroj informácií",
    "Ďalšie zážitky v Londýne",
    "Ďalšie možnosti návštevy",
    "Zobraziť referenčnú fotografiu",
    "Pracovný náhľad · fotografie nie sú schválené na publikovanie"
  ],
  "pl": [
    "Dowiedz się więcej",
    "Wróć do atrakcji Londynu",
    "O wydarzeniu",
    "Dlaczego warto zobaczyć na żywo",
    "Miejsce",
    "Bilety",
    "Sprawdź terminy, ceny i dostępność u partnera TodayTix.",
    "Źródło informacji",
    "Więcej atrakcji Londynu",
    "Inne opcje wizyty",
    "Pokaż zdjęcie referencyjne",
    "Podgląd · zdjęcia niezatwierdzone do publikacji"
  ],
  "hu": [
    "További részletek",
    "Vissza a londoni élményekhez",
    "Az élményről",
    "Miért érdemes élőben átélni?",
    "Helyszín",
    "Jegyek",
    "Az időpontokat, árakat és elérhetőséget a TodayTix partnernél ellenőrizd.",
    "Információforrás",
    "További londoni élmények",
    "Egyéb látogatási lehetőségek",
    "Referenciafotó megjelenítése",
    "Előnézet · a képek közzététele még nem jóváhagyott"
  ]
};
const detailIds=Object.keys(editorial);
const detailFile = (lang,id) => lang+'-'+editorial[id].slug+'.html';

const practical = {
  "302": {
    "address": "21 Wellington Street, London WC2E 7RQ, United Kingdom",
    "duration": 150,
    "interval": true,
    "age": 3,
    "recommended": 6,
    "source": "https://www.thelionking.co.uk/",
    "access": "https://www.thelionking.co.uk/access"
  },
  "22807": {
    "address": "Riverside Building, County Hall, Westminster Bridge Road, London SE1 7PB, United Kingdom",
    "duration": 30,
    "age": 0,
    "accompanyUnder": 16,
    "adultAge": 18,
    "source": "https://www.londoneye.com/plan-your-visit/information-and-support/faqs/",
    "addressSource": "https://www.londoneye.com/plan-your-visit/before-you-visit/directions/",
    "access": "https://www.londoneye.com/plan-your-visit/information-and-support/faqs/"
  },
  "25118": {
    "address": "Pudding Mill Lane, London E15 2RU, United Kingdom",
    "duration": 100,
    "interval": false,
    "age": 3,
    "accompanyUnder": 16,
    "adultAge": 18,
    "danceRecommended": 12,
    "source": "https://abbavoyage.com/faqs/",
    "access": "https://abbavoyage.com/accessibility/"
  },
  "37379": {
    "address": "Empress Place, London SW6 1TT, United Kingdom",
    "duration": 100,
    "interval": true,
    "preShow": 60,
    "age": 5,
    "accompanyUnder": 18,
    "source": "https://comealiveshow.com/faqs",
    "access": "https://comealiveshow.com/faqs"
  }
};
const practicalCopy = {
  "cs": [
    "Praktické informace",
    "Adresa",
    "Délka",
    "Věkové podmínky",
    "Přibližně",
    "včetně přestávky",
    "bez přestávky",
    "doprovodný program před představením",
    "Vstup od {n} let",
    "Doporučeno od {n} let",
    "Bez věkového omezení",
    "Návštěvníci mladší {n} let musí mít dospělý doprovod.",
    "Doprovázející osoba musí mít alespoň 18 let.",
    "Taneční parket je doporučený od {n} let.",
    "Přístupnost a podmínky návštěvy",
    "Podle informací provozovatele k 9. 12. 2026. Aktuální podmínky si ověřte před návštěvou.",
    "Zdroj praktických informací",
    "Zdroj adresy",
    "West End očima AJSEE",
    "Tipy na představení, osobní dojmy a příběhy ze světa londýnského divadla.",
    "Přečíst článek"
  ],
  "en": [
    "Plan your visit",
    "Address",
    "Duration",
    "Age policy",
    "Approx.",
    "including interval",
    "without interval",
    "pre-show experience",
    "Ages {n}+",
    "Recommended for ages {n}+",
    "All ages",
    "Guests under {n} must be accompanied by an adult.",
    "Accompanying adults must be aged 18+.",
    "Dance floor recommended for ages {n}+.",
    "Accessibility and visitor policies",
    "Checked with the operator on 9 December 2026. Recheck before visiting.",
    "Visitor information source",
    "Address source",
    "West End through AJSEE’s eyes",
    "Inspiration and stories behind the shows from our magazine.",
    "Read article"
  ],
  "de": [
    "Besuch planen",
    "Adresse",
    "Dauer",
    "Altersregelung",
    "Ca.",
    "inklusive Pause",
    "ohne Pause",
    "Programm vor der Show",
    "Ab {n} Jahren",
    "Empfohlen ab {n} Jahren",
    "Alle Altersgruppen",
    "Unter {n} Jahren nur in Begleitung eines Erwachsenen.",
    "Begleitpersonen müssen mindestens 18 Jahre alt sein.",
    "Tanzfläche empfohlen ab {n} Jahren.",
    "Barrierefreiheit und Besuchsregeln",
    "Am 9. Dezember 2026 beim Veranstalter geprüft. Bitte vor dem Besuch erneut prüfen.",
    "Quelle der Besuchsinformationen",
    "Adressquelle",
    "Das West End aus AJSEE-Sicht",
    "Inspiration und Geschichten hinter den Shows aus unserem Magazin.",
    "Artikel lesen"
  ],
  "sk": [
    "Praktické informácie",
    "Adresa",
    "Trvanie",
    "Vekové podmienky",
    "Približne",
    "vrátane prestávky",
    "bez prestávky",
    "program pred šou",
    "od {n} rokov",
    "Odporúčané od {n} rokov",
    "Všetky vekové skupiny",
    "Osoby mladšie ako {n} rokov len v sprievode dospelého.",
    "Sprievod musí mať aspoň 18 rokov.",
    "Tanečný parket odporúčaný od {n} rokov.",
    "Prístupnosť a ďalšie podmienky",
    "Overené 9. 12. 2026 u prevádzkovateľa. Pred návštevou si overte aktuálne podmienky.",
    "Zdroj praktických informácií",
    "Zdroj adresy",
    "West End očami AJSEE",
    "Inšpirácia a príbehy inscenácií z nášho magazínu.",
    "Prečítať článok"
  ],
  "pl": [
    "Zaplanuj wizytę",
    "Adres",
    "Czas trwania",
    "Zasady dotyczące wieku",
    "Ok.",
    "z przerwą",
    "bez przerwy",
    "program przed spektaklem",
    "Od {n} lat",
    "Zalecane od {n} lat",
    "Wszystkie grupy wiekowe",
    "Osoby poniżej {n} lat tylko pod opieką osoby dorosłej.",
    "Opiekun musi mieć co najmniej 18 lat.",
    "Parkiet taneczny zalecany od {n} lat.",
    "Dostępność i zasady wizyty",
    "Sprawdzono u organizatora 9 grudnia 2026 r. Przed wizytą sprawdź aktualne zasady.",
    "Źródło informacji praktycznych",
    "Źródło adresu",
    "West End oczami AJSEE",
    "Inspiracje i historie spektakli z naszego magazynu.",
    "Przeczytaj artykuł"
  ],
  "hu": [
    "Tervezd meg a látogatást",
    "Cím",
    "Időtartam",
    "Korhatár",
    "Kb.",
    "szünettel együtt",
    "szünet nélkül",
    "előzetes program",
    "{n} éves kortól",
    "Ajánlott {n} éves kortól",
    "Minden korosztály",
    "{n} év alatt csak felnőtt kíséretében.",
    "A kísérőnek legalább 18 évesnek kell lennie.",
    "A tánctér {n} éves kortól ajánlott.",
    "Akadálymentesség és látogatási feltételek",
    "Ellenőrizve a szervezőnél 2026. december 9-én. Látogatás előtt ellenőrizd az aktuális feltételeket.",
    "Látogatási információk forrása",
    "Cím forrása",
    "A West End az AJSEE szemével",
    "Inspiráció és az előadások történetei magazinunkból.",
    "Cikk elolvasása"
  ]
};
const reviewIndex=JSON.parse(await readFile('public/content/reviews/index.json','utf8'));
const publishedReviews=(Array.isArray(reviewIndex)?reviewIndex:reviewIndex.items).filter(item=>item.status==='published'&&item.published===true&&!item.previewOnly);
const editorialSlugs=['10-west-end-musicals-worth-travelling-to-london-for','why-west-end-changed-how-i-experience-live-theatre','phantom-of-the-opera-2026'];
// Display labels do not modify the source product identity or purchase URL.
const csProductTitles = {
 '22807':'London Eye – běžný vstup',
 '22813':'London Eye – přednostní vstup',
 '22815':'London Eye – vstup a plavba po Temži',
 '23162':'London Eye – plavba po Temži'
};
const displayTitle = (product,lang) => lang==='cs'?(csProductTitles[product.todaytix_id]||product.title):product.title;
const galleryCopy = {
  "cs": [
    "Fotogalerie",
    "Fotografie zážitku",
    "Plakát z katalogu",
    "Předchozí snímek",
    "Další snímek",
    "Přidat vlastní fotografie",
    "Až 6 fotografií. Zůstanou pouze v tomto prohlížeči.",
    "Vlastní fotografie – autorství neověřeno",
    "Snímek se nepodařilo načíst.",
    "Obrazový podklad: TodayTix (referenční)",
    "Zobrazit referenční fotografie a plakáty",
    "Skrýt referenční fotografie a plakáty",
    "Fotografie zatím nejsou schválené ke zveřejnění."
  ],
  "en": [
    "Gallery",
    "Experience photo",
    "Catalogue poster",
    "Previous image",
    "Next image",
    "Add your own photos",
    "Up to 6 photos. Files stay in this browser.",
    "Local photo – credit not verified",
    "Image could not be loaded.",
    "Image source: TodayTix (reference)",
    "Show reference photos and posters",
    "Hide reference photos and posters",
    "Images are not yet cleared for publication."
  ],
  "de": [
    "Galerie",
    "Erlebnisfoto",
    "Katalogplakat",
    "Vorheriges Bild",
    "Nächstes Bild",
    "Eigene Fotos hinzufügen",
    "Bis zu 6 Fotos. Dateien bleiben in diesem Browser.",
    "Lokales Foto – Urheber nicht geprüft",
    "Bild konnte nicht geladen werden.",
    "Bildquelle: TodayTix (Referenz)",
    "Referenzfotos und Plakate anzeigen",
    "Referenzfotos und Plakate ausblenden",
    "Bilder noch nicht zur Veröffentlichung freigegeben."
  ],
  "sk": [
    "Fotogaléria",
    "Fotografia zážitku",
    "Plagát z katalógu",
    "Predchádzajúca snímka",
    "Ďalšia snímka",
    "Pridať vlastné fotografie",
    "Najviac 6 fotografií. Zostanú iba v tomto prehliadači.",
    "Vlastná fotografia – autorstvo neoverené",
    "Snímku sa nepodarilo načítať.",
    "Zdroj obrázka: TodayTix (referenčný)",
    "Zobraziť referenčné fotografie a plagáty",
    "Skryť referenčné fotografie a plagáty",
    "Fotografie zatiaľ nie sú schválené na zverejnenie."
  ],
  "pl": [
    "Galeria",
    "Zdjęcie atrakcji",
    "Plakat z katalogu",
    "Poprzednie zdjęcie",
    "Następne zdjęcie",
    "Dodaj własne zdjęcia",
    "Do 6 zdjęć. Pliki pozostaną w tej przeglądarce.",
    "Zdjęcie lokalne – autorstwo niezweryfikowane",
    "Nie udało się wczytać obrazu.",
    "Źródło obrazu: TodayTix (referencja)",
    "Pokaż zdjęcia i plakaty referencyjne",
    "Ukryj zdjęcia i plakaty referencyjne",
    "Zdjęcia niezatwierdzone do publikacji."
  ],
  "hu": [
    "Fotógaléria",
    "Élményfotó",
    "Katalógusplakát",
    "Előző kép",
    "Következő kép",
    "Saját fotók hozzáadása",
    "Legfeljebb 6 fotó. A fájlok ebben a böngészőben maradnak.",
    "Helyi fotó – szerzőség nem ellenőrzött",
    "A kép nem tölthető be.",
    "Képforrás: TodayTix (referencia)",
    "Referenciafotók és plakátok megjelenítése",
    "Referenciafotók és plakátok elrejtése",
    "A képek közzététele még nem jóváhagyott."
  ]
};
function cataloguePoster(product){
 const url=new URL(product.poster_source_url);
 assert(url.protocol==='https:'&&url.hostname==='images.ctfassets.net'&&!url.username&&!url.password);
 return product.poster_source_url;
}
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const css = [
':root{color-scheme:light;--bg:#f7faf9;--ink:#153b47;--muted:#526971;--surface:#fff;--line:#d5e2de;--accent:#087573;--hero:#101c26;--heroInk:#f8fafc;--heroMuted:#c4d2d6;--highlight:#9ee6d7}',
'@media(prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#10191e;--ink:#edf5f4;--muted:#bdcece;--surface:#17262c;--line:#35494d;--accent:#9ee6d7}}',
'*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 Inter,system-ui,sans-serif}a{color:inherit}button,input{font:inherit}button{cursor:pointer}a:focus-visible,button:focus-visible,input:focus-visible,summary:focus-visible{outline:3px solid #d58b39;outline-offset:4px}h1,h2,h3,p,figure{margin:0}img{display:block;max-width:100%}',
'.wrap{width:min(1240px,calc(100% - 48px));margin-inline:auto}.header{background:var(--surface);border-bottom:1px solid var(--line)}.nav{display:flex;align-items:center;gap:24px;min-height:76px;flex-wrap:wrap}.logo{margin-right:auto}.logo img{object-fit:contain}.nav a{text-decoration:none;font-weight:600}.nav .current{color:var(--accent);border-bottom:2px solid currentColor}.locale{font-size:13px;display:flex;gap:10px;flex-wrap:wrap}.locale a[aria-current]{text-decoration:underline;font-weight:700}',
'.hero{background:var(--hero);color:var(--heroInk);padding:56px 0 42px}.hero-top{display:grid;grid-template-columns:minmax(0,0.8fr) minmax(0,1.2fr);gap:42px;align-items:center}.eyebrow{font-size:12px;letter-spacing:.15em;font-weight:700;text-transform:uppercase;color:var(--highlight)}h1{font-size:clamp(54px,7vw,98px);line-height:1.04;letter-spacing:-.05em;margin:12px 0 18px;font-family:"Plus Jakarta Sans",Inter,system-ui,sans-serif}.claim{font-size:clamp(22px,3vw,34px);line-height:1.25;font-weight:650;letter-spacing:-.025em}.intro{margin-top:16px;color:var(--heroMuted);max-width:44ch}.cta{display:inline-flex;align-items:center;gap:12px;background:#a6e9dc;color:#102b30;font-weight:700;text-decoration:none;padding:12px 20px;border-radius:10px;margin-top:24px}',
'.tile{min-width:0}.visual{aspect-ratio:16/9;background:#20313b;border:1px solid #52616a;border-radius:14px;display:grid;place-items:center;overflow:hidden;position:relative}.visual img{width:100%;height:100%;object-fit:contain;position:absolute;inset:0}.visual img[hidden]{display:none}.placeholder{color:#d8e3e5;text-align:center;padding:16px;font-size:14px}.tile a{text-decoration:none;display:block}.tile a:hover .name{text-decoration:underline}.name{display:block;font-weight:700;font-size:18px;margin-top:9px;line-height:1.3}.kind{font-size:13px;color:var(--heroMuted)}.secondary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px;margin-top:26px}',
'.review{padding:18px 0;border-bottom:1px solid var(--line);font-size:14px;background:var(--surface)}.review .wrap{display:flex;flex-wrap:wrap;gap:12px;align-items:center}.review button{border:1px solid var(--line);background:var(--surface);color:var(--ink);border-radius:8px;padding:8px 12px}.review p{flex:1;min-width:220px;color:var(--muted)}.review details{width:100%}.review input[type=file]{max-width:100%}.review label{overflow-wrap:anywhere}.review summary{cursor:pointer}.files{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:12px 0}.files label{display:grid;gap:4px;min-width:0}.files input{width:100%;font-size:13px}.source{font-size:12px;color:var(--heroMuted);display:none}.references .source{display:inline-block;text-decoration:underline}.catalogue{padding:48px 0 64px}h2{font-size:clamp(26px,4vw,36px);line-height:1.2}.catalogue p{color:var(--muted);margin:12px 0 20px}.cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.filters{display:flex;flex-wrap:wrap;gap:12px;align-items:end;margin:20px 0}.filters label{display:grid;gap:5px;font-weight:600;flex:1;min-width:0}.filters input,.filters select{font:inherit;width:100%;min-height:44px;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:8px;padding:8px 12px}.filters select:focus-visible{outline:3px solid #d58b39;outline-offset:3px}.filter-status{min-height:24px;color:var(--muted);margin:0 0 12px}.card[hidden],#no-results[hidden]{display:none}.card a{overflow-wrap:anywhere}.card{background:var(--surface);border:1px solid var(--line);padding:20px;border-radius:14px;scroll-margin-top:16px}.card h3{line-height:1.3;font-size:20px}.card small{color:var(--muted)}.card a{display:inline-block;margin-top:12px;color:var(--accent);font-weight:650}.footer{border-top:1px solid var(--line);padding:24px 0;color:var(--muted)}',
'@media(max-width:850px){.hero-top{grid-template-columns:1fr;gap:28px}.hero{padding-top:36px}.nav{gap:16px}.locale{width:100%;padding-bottom:10px}.secondary{gap:12px}.name{font-size:16px}}@media(max-width:540px){.wrap{width:calc(100% - 32px)}.nav{gap:12px;font-size:14px}.logo{width:100%;margin:0}.logo img{width:48px;height:42px}.secondary{grid-template-columns:repeat(2,minmax(0,1fr))}.secondary .tile:last-child{grid-column:1/-1}.cards,.files{grid-template-columns:1fr}.filters{flex-direction:column;align-items:stretch}.hero{padding-bottom:28px}.hero-top{gap:24px}.review p{min-width:0;flex-basis:100%}}'
].join('\n') + '\n.detail{padding:34px 0 64px}.detail-breadcrumb{display:flex;gap:8px;flex-wrap:wrap;font-size:14px;color:var(--muted);margin-bottom:28px}.detail h1{font-size:clamp(36px,6vw,68px);line-height:1.12;letter-spacing:-.04em;margin:12px 0}.detail .eyebrow{color:var(--accent)}.detail-lead{font-size:clamp(21px,3vw,30px);line-height:1.3;font-weight:650;margin-bottom:16px}.detail-top{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);align-items:start;gap:32px}.detail-photo{background:var(--hero);color:var(--heroInk);padding:16px;border-radius:14px}.detail-photo .visual{margin-bottom:12px}.detail-photo button{color:var(--heroInk);background:transparent;border:1px solid #718894;border-radius:8px;padding:8px 12px}.detail-photo a{display:block;color:var(--heroMuted);font-size:12px;margin-top:8px}.detail-section{margin-top:32px}.detail-section h2{margin-bottom:12px}.detail-section p{max-width:70ch}.detail-ticket{padding:24px;border:1px solid var(--line);border-radius:14px;background:var(--surface);margin-top:28px}.detail-ticket .cta{margin-top:12px}.detail-related{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:12px}.detail-related a{display:block;padding:16px;border:1px solid var(--line);border-radius:10px;background:var(--surface);font-weight:600}.detail-note{color:var(--muted);font-size:13px;margin-top:20px}.detail-source{font-size:14px;color:var(--accent)}.card .detail-link{display:block;margin-top:12px}.detail-photo img[hidden]{display:none}@media(max-width:850px){.detail-top{grid-template-columns:1fr}.detail-related{grid-template-columns:1fr}}';
function practicalSection(id,lang){
 const p=practical[id];
 const [heading,address,duration,age,approx,withInterval,withoutInterval,preShow,minimum,recommended,allAges,companion,adult,dance,access,verified,sourceLabel,addressLabel]=practicalCopy[lang];
 const ageText=[p.age===0?allAges:minimum.replace('{n}',p.age)];
 if(p.recommended)ageText.push(recommended.replace('{n}',p.recommended));
 if(p.accompanyUnder)ageText.push(companion.replace('{n}',p.accompanyUnder));
 if(p.adultAge)ageText.push(adult);
 if(p.danceRecommended)ageText.push(dance.replace('{n}',p.danceRecommended));
 const durationText=approx+' '+new Intl.NumberFormat(lang,{style:'unit',unit:'minute',unitDisplay:'long'}).format(p.duration)+(p.interval===undefined?'':' · '+(p.interval?withInterval:withoutInterval))+(p.preShow?' + '+new Intl.NumberFormat(lang,{style:'unit',unit:'minute',unitDisplay:'long'}).format(p.preShow)+' '+preShow:'');
 const ext=(url,label)=>'<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+esc(label)+'</a>';
 return '<section class="detail-section practical" aria-labelledby="practical-title"><h2 id="practical-title">'+esc(heading)+'</h2><dl class="practical-grid"><div><dt>'+esc(address)+'</dt><dd data-fact="address">'+esc(p.address)+'</dd></div><div><dt>'+esc(duration)+'</dt><dd data-fact="duration">'+esc(durationText)+'</dd></div><div><dt>'+esc(age)+'</dt><dd data-fact="age">'+ageText.map(t=>'<span>'+esc(t)+'</span>').join('')+'</dd></div></dl><p class="practical-links">'+ext(p.access,access)+' · '+ext(p.source,sourceLabel)+(p.addressSource?' · '+ext(p.addressSource,addressLabel):'')+'</p><p class="detail-note">'+esc(verified)+'</p></section>';
}
function galleryMarkup(product,idx,lang){
 const [heading,photo,poster,prev,next,add,localNote,localCredit,error,posterCredit,show,hide,review]=galleryCopy[lang];
 return '<section class="detail-photo gallery" aria-labelledby="gallery-title" data-photo="'+esc(refs[idx]?.[0])+'" data-photo-source="'+esc(refs[idx]?.[1])+'" data-photo-credit="'+esc(refs[idx]?.[2])+'" data-poster="'+esc(cataloguePoster(product))+'" data-poster-source="'+esc(product.purchase_url)+'" data-poster-credit="'+esc(posterCredit)+'" data-local-credit="'+esc(localCredit)+'" data-error="'+esc(error)+'" data-photo-label="'+esc(photo)+'" data-poster-label="'+esc(poster)+'" data-show="'+esc(show)+'" data-hide="'+esc(hide)+'"><h2 id="gallery-title">'+esc(heading)+'</h2><figure><div class="visual"><span class="placeholder">'+esc(displayTitle(product,lang))+'</span><img hidden alt="" referrerpolicy="no-referrer" decoding="async" width="960" height="540"></div><figcaption><span class="gallery-credit" hidden></span><a class="gallery-source" hidden target="_blank" rel="noopener noreferrer"></a></figcaption></figure><div class="gallery-controls"><button class="gallery-toggle" type="button" aria-pressed="false">'+esc(show)+'</button><button class="gallery-prev" type="button" aria-label="'+esc(prev)+'" disabled>←</button><span class="gallery-count" role="status">0 / 0</span><button class="gallery-next" type="button" aria-label="'+esc(next)+'" disabled>→</button></div><p class="gallery-status" role="status"></p><details class="gallery-local"><summary>'+esc(add)+'</summary><p>'+esc(localNote)+'</p><input type="file" class="gallery-files" aria-label="'+esc(add)+'" accept="image/jpeg,image/png,image/webp,image/avif" multiple></details><p class="gallery-note">'+esc(review)+'</p></section>';
}
const js = String.raw`
const figures=[...document.querySelectorAll('.tile')];
const active=new Map();
const local=new Map();
let refs=false;
const posters=[...document.querySelectorAll('.catalogue-poster')];
function setPosters(show){
 for(const figure of posters){
  const img=figure.querySelector('img'),placeholder=figure.querySelector('.poster-placeholder'),credit=figure.querySelector('figcaption'),error=figure.querySelector('.poster-error');
  img.hidden=true;placeholder.hidden=false;credit.hidden=true;error.hidden=true;
  img.onload=()=>{if(refs){img.hidden=false;placeholder.hidden=true;credit.hidden=false;error.hidden=true;}};
  img.onerror=()=>{img.hidden=true;placeholder.hidden=false;credit.hidden=true;error.hidden=!refs;};
  // Explicit opt-in; hidden lazy images never intersect the viewport.
  // Eager loading starts the request even while the fallback is displayed.
  if(show)img.src=figure.dataset.poster;else img.removeAttribute('src');
 }
}
function setPhoto(index,url){
 const figure=figures[index],img=figure.querySelector('img'),placeholder=figure.querySelector('.placeholder');
 img.hidden=true;placeholder.hidden=false;
 img.onload=()=>{img.hidden=false;placeholder.hidden=true;};
 img.onerror=()=>{img.hidden=true;placeholder.hidden=false;};
 if(url)img.src=url;else img.removeAttribute('src');
}
document.querySelector('#references').addEventListener('click',e=>{
 refs=!refs;document.body.classList.toggle('references',refs);
 e.currentTarget.setAttribute('aria-pressed',String(refs));
 e.currentTarget.textContent=refs?e.currentTarget.dataset.hide:e.currentTarget.dataset.show;
 setPosters(refs);
 figures.forEach((f,i)=>setPhoto(i,local.get(i)||(refs?f.dataset.reference:'')));
});
function useLocal(i,file){
 if(!Number.isInteger(i)||i<0||i>=figures.length)return;
 if(active.has(i))URL.revokeObjectURL(active.get(i));
 local.delete(i);active.delete(i);
 if(file&&file.type.startsWith('image/')){const url=URL.createObjectURL(file);local.set(i,url);active.set(i,url);}
 setPhoto(i,local.get(i)||(refs?figures[i].dataset.reference:''));
}
document.querySelectorAll('[data-file]').forEach(input=>input.addEventListener('change',()=>{useLocal(Number(input.dataset.file),input.files[0]);document.querySelector('#local-count').textContent=local.size+' / 4';}));
const batch=document.querySelector('#local-batch');
const fileNames=['lion-king','abba-voyage','london-eye','come-alive'];
batch.addEventListener('change',()=>{
 for(const file of batch.files){const i=fileNames.indexOf(file.name.toLowerCase().replace(/\.[^.]+$/,''));if(i>=0&&file.type.startsWith('image/'))useLocal(i,file);}
 document.querySelector('#local-count').textContent=local.size+' / 4';
 batch.value='';
});
window.addEventListener('pagehide',()=>active.forEach(url=>URL.revokeObjectURL(url)));
const search=document.querySelector('#catalogue-search'),category=document.querySelector('#catalogue-category');
const cards=[...document.querySelectorAll('.card[data-category]')];
const categoryButtons=[...document.querySelectorAll('[data-category-filter]')];
for(const button of categoryButtons)button.addEventListener('click',()=>{category.value=button.dataset.categoryFilter;filter();});
const normalize=value=>value.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase().trim();
function filter(){
 const q=normalize(search.value);
 let n=0;
 for(const card of cards){
  const show=(category.value==='all'||category.value===card.dataset.category)&&(!q||normalize(card.dataset.search).includes(q));
  card.hidden=!show;if(show)n++;
 }
 for(const button of categoryButtons)button.setAttribute('aria-pressed',String(button.dataset.categoryFilter===category.value));
 document.querySelector('#result-count').textContent=String(n);
 document.querySelector('#no-results').hidden=n!==0;
}
if(search && category){
search.addEventListener('input',filter);
category.addEventListener('change',filter);
filter();
}
`;
await mkdir(root,{recursive:true});
 // Use Vite's actual built catalogue assets, including hashed CSS and JS.
 const builtCatalogue = new JSDOM(await readFile('dist/events.html', 'utf8')).window.document;
 const catalogueAssets = [...builtCatalogue.querySelectorAll('head link[rel="stylesheet"], head link[rel="modulepreload"], script[type="module"][src]')];
 assert(catalogueAssets.some(node => node.matches('script[type="module"][src]')), 'Built catalogue entry missing');
 assert(catalogueAssets.some(node => node.matches('link[rel="stylesheet"]')), 'Built catalogue styles missing');
 for (const node of catalogueAssets) {
   const attr = node.tagName === 'SCRIPT' ? 'src' : 'href';
   const url = new URL(node.getAttribute(attr), 'https://preview.invalid/events.html');
   assert.equal(url.origin, 'https://preview.invalid', 'Unexpected external catalogue asset');
   node.setAttribute(attr, url.pathname + url.search);
 }
 const catalogueAssetMarkup = catalogueAssets.map(node => node.outerHTML).join('');
 await writeFile(root+'/catalogue-contract.html', '<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Catalogue integration fixture</title><script>window.__AJSEE_EVENTS_OWNS_FILTERS = true;</script>'+catalogueAssetMarkup+'</head><body data-page="events"><main id="main">'+destinationCatalogueSection.outerHTML+catalogueModal.outerHTML+'</main></body></html>');

await writeFile(root+'/pilot.css',css+'\n.practical-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:16px 0}.practical-grid>div{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:18px}.practical-grid dt{font-size:13px;font-weight:650;color:var(--muted);margin-bottom:6px}.practical-grid dd{margin:0;overflow-wrap:anywhere}.practical-grid dd span{display:block}.practical-links{font-size:14px;color:var(--accent);line-height:1.9}.editorial{padding:0 0 48px}.editorial p{margin:12px 0;color:var(--muted)}.editorial .card a{display:block}.editorial .card h3{margin:0 0 8px}@media(max-width:850px){.practical-grid{grid-template-columns:1fr}}');
await writeFile(root+'/pilot.css',(await readFile(root+'/pilot.css','utf8'))+'\n'+".catalogue .cards{gap:18px}.catalogue .card[data-category]{display:grid;grid-template-columns:minmax(100px,36%) minmax(0,1fr);gap:18px;padding:14px;align-items:start}.catalogue .card[data-category][hidden]{display:none}.catalogue-poster{min-width:0}.poster-frame{aspect-ratio:2/3;background:#20313b;color:#e3efec;border-radius:10px;overflow:hidden;position:relative;display:grid;place-items:center}.poster-frame img{width:100%;height:100%;object-fit:contain;position:absolute;inset:0}.poster-frame img[hidden]{display:none}.poster-placeholder{text-align:center;padding:8px;font-size:clamp(12px,1.3vw,16px);font-weight:650;overflow-wrap:anywhere}.catalogue-poster figcaption{font-size:11px;color:var(--muted);line-height:1.35;margin-top:5px}.catalogue-card-copy{display:flex;flex-direction:column;align-items:flex-start;gap:8px;min-width:0;height:100%}.catalogue-card-copy h3{overflow-wrap:anywhere;font-size:clamp(18px,2vw,24px)}.catalogue-card-copy .detail-link{margin-top:4px}.catalogue-card-copy .ticket-link{margin-top:auto;display:inline-flex;align-items:center;min-height:44px;background:var(--accent);color:var(--surface);padding:8px 12px;border-radius:8px;text-decoration:none;line-height:1.35}.catalogue-card-copy .ticket-link:hover{text-decoration:underline}.gallery h2{font-size:22px;margin-bottom:12px}.gallery .visual{aspect-ratio:16/10}.gallery-controls{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:12px 0}.gallery-controls button{min-height:44px}.gallery-controls button:disabled{opacity:.55;cursor:default}.gallery-toggle{margin-right:auto}.gallery-count{font-variant-numeric:tabular-nums}.gallery-source[hidden],.gallery-credit[hidden]{display:none}.gallery-credit,.gallery-source,.gallery-note,.gallery-status,.gallery-local p{font-size:13px;color:var(--heroMuted)}.gallery-local{margin-top:12px}.gallery-local summary{cursor:pointer}.gallery-local input{max-width:100%;margin:8px 0}.gallery-note{margin-top:12px}.gallery-status:empty{display:none}@media(max-width:850px){.catalogue .cards{grid-template-columns:1fr}}@media(max-width:540px){.catalogue .card[data-category]{grid-template-columns:minmax(90px,34%) minmax(0,1fr);gap:12px;padding:12px}.catalogue-card-copy .ticket-link{font-size:14px}.gallery-controls .gallery-toggle{flex-basis:100%}}");
await writeFile(root+'/pilot.css',(await readFile(root+'/pilot.css','utf8'))+'\n'+".hero-top>.tile .visual{aspect-ratio:4/3;background:var(--hero);border:0}.hero .secondary .visual{background:var(--hero);border:0;border-radius:12px;aspect-ratio:16/9;width:100%}.hero .tile .visual img{object-fit:contain}.hero .tile .visual img:not([hidden]){border-radius:12px}.hero .secondary .tile .visual img{object-fit:cover;object-position:center;width:100%;height:100%}.hero .secondary .tile:nth-child(2) .visual img{object-position:center 45%}.catalogue .poster-error{font-size:12px;line-height:1.35;color:var(--muted);margin:5px 0 0}.catalogue .poster-error[hidden]{display:none}@media(min-width:851px){.hero-top{grid-template-columns:minmax(0,.9fr) minmax(0,1.1fr);gap:40px}}");
await writeFile(root+'/pilot.css',(await readFile(root+'/pilot.css','utf8'))+'\n'+".category-grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px;margin:24px 0}.category-choice{display:flex;flex-direction:column;align-items:flex-start;gap:6px;min-height:112px;padding:14px;border:1px solid var(--line);border-radius:12px;background:var(--surface);color:var(--ink);text-align:left;line-height:1.35}.category-choice:hover{border-color:var(--accent)}.category-choice[aria-pressed=true]{border:2px solid var(--accent);padding:13px;background:var(--accent);color:var(--surface)}.category-icon{font-size:24px;line-height:1}.category-name{font-weight:650;font-size:14px;overflow-wrap:anywhere}.category-count{font-size:13px;margin-top:auto}.option-count{font-size:13px;color:var(--muted);font-weight:600}.ticket-options{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin-top:16px}.ticket-option{padding:18px;border:1px solid var(--line);border-radius:12px;background:var(--surface);display:flex;flex-direction:column;align-items:flex-start;justify-content:space-between;gap:12px}.ticket-option h3{font-size:18px}.ticket-option .cta{margin-top:0;font-size:14px}#ticket-options{scroll-margin-top:20px}@media(max-width:850px){.category-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(max-width:540px){.category-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.ticket-options{grid-template-columns:1fr}}");
await writeFile(root+'/pilot.css',(await readFile(root+'/pilot.css','utf8'))+'\n'+".catalogue .card[data-category]{align-items:stretch}.catalogue .card-hook{margin:2px 0 6px;font-size:15px;line-height:1.55;color:var(--ink);overflow-wrap:anywhere}.catalogue .card-venue{color:var(--muted);font-size:14px;line-height:1.4}.catalogue-card-copy .ticket-link{margin-top:auto}.catalogue-card-copy .detail-link{margin-top:0}.catalogue .card[data-category] .catalogue-card-copy{height:auto}.catalogue .card[data-category] .ticket-link{max-width:100%;overflow-wrap:anywhere}@media(max-width:540px){.catalogue .card-hook{font-size:14px;line-height:1.5}.catalogue .card-venue{font-size:13px}}");
await writeFile(root+'/pilot.css',(await readFile(root+'/pilot.css','utf8'))+'\n'+".london-live{padding:0 0 48px}.london-live>p{margin:12px 0;color:var(--muted)}.live-actions,.live-links{display:flex;flex-wrap:wrap;gap:12px;margin:16px 0}.live-actions button{min-height:44px;padding:10px 18px;border:1px solid var(--accent);border-radius:8px;color:var(--accent);background:var(--surface);font-weight:650}.live-actions button[aria-pressed=true]{background:var(--accent);color:var(--surface)}.live-period{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:14px}.live-period select{min-height:44px;border:1px solid var(--accent);border-radius:8px;padding:8px;color:var(--accent);background:var(--surface)}.live-actions button:disabled{opacity:.6;cursor:default}.live-events{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}.live-card{display:flex;flex-direction:column;align-items:flex-start;gap:8px;padding:18px;border:1px solid var(--line);border-radius:12px;background:var(--surface);min-width:0}.live-media{width:calc(100% + 36px);margin:-18px -18px 4px;aspect-ratio:16/9;background:var(--line);overflow:hidden;border-radius:11px 11px 0 0}.live-media img{width:100%;height:100%;object-fit:cover;display:block}.live-card h3{line-height:1.35;overflow-wrap:anywhere;font-size:1.1rem}.live-card .live-ticket{align-self:stretch;justify-content:center}.live-card small,.live-venue,.live-note{color:var(--muted);font-size:14px}.live-date{font-weight:650}.live-ticket{margin-top:auto;display:inline-flex;align-items:center;min-height:44px;color:var(--surface);background:var(--accent);padding:8px 12px;border-radius:8px;text-decoration:none;font-weight:650;font-size:14px;overflow-wrap:anywhere}.live-links a{font-weight:650;color:var(--accent)}@media(max-width:850px){.live-events{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:540px){.live-events{grid-template-columns:1fr}}");
await writeFile(root+'/pilot.js',js);
const virtualEntry='virtual:ajsee-london-live';
const virtualId='\0'+virtualEntry;
const liveSource='import { fetchEvents } from '+JSON.stringify(resolve('src/adapters/ticketmaster.js'))+';\nimport { validCalendarDay,isLocalEventDateAvailable,calendarDay } from '+JSON.stringify(resolve('src/event-calendar.js'))+';\n('+initLondonLive.toString()+')({fetchEvents,validCalendarDay,isLocalEventDateAvailable,calendarDay});';
const liveBuild=await viteBuild({configFile:false,publicDir:false,logLevel:'warn',plugins:[{name:'ajsee-london-live-preview',resolveId(id){if(id===virtualEntry)return virtualId;},load(id){if(id===virtualId)return liveSource;}}],build:{write:false,minify:false,target:'es2020',rollupOptions:{input:virtualEntry,output:{format:'es',inlineDynamicImports:true,entryFileNames:'london-live.js'}}}});
const chunks=(Array.isArray(liveBuild)?liveBuild:[liveBuild]).flatMap(result=>result.output||[]);
assert.equal(chunks.length,1);
assert.equal(chunks[0].type,'chunk');
await writeFile(root+'/london-live.js',chunks[0].code);
const detailJs = String.raw`
const gallery=document.querySelector('.gallery');
const toggle=gallery.querySelector('.gallery-toggle'),img=gallery.querySelector('img'),placeholder=gallery.querySelector('.placeholder');
const prev=gallery.querySelector('.gallery-prev'),next=gallery.querySelector('.gallery-next'),count=gallery.querySelector('.gallery-count');
const source=gallery.querySelector('.gallery-source'),credit=gallery.querySelector('.gallery-credit'),status=gallery.querySelector('.gallery-status');
const refs=[
 {url:gallery.dataset.photo,href:gallery.dataset.photoSource,credit:gallery.dataset.photoCredit,label:gallery.dataset.photoLabel},
 {url:gallery.dataset.poster,href:gallery.dataset.posterSource,credit:gallery.dataset.posterCredit,label:gallery.dataset.posterLabel}
].filter(item=>item.url);
let external=false,locals=[],index=0,version=0;
function render(){
 const list=[...(external?refs:[]),...locals];
 index=Math.max(0,Math.min(index,list.length-1));
 const item=list[index],current=++version;
 img.hidden=true;placeholder.hidden=false;status.textContent='';
 source.hidden=true;source.removeAttribute('href');source.textContent='';credit.hidden=true;credit.textContent='';
 img.removeAttribute('src');
 count.textContent=list.length?(index+1)+' / '+list.length:'0 / 0';
 prev.disabled=index===0;next.disabled=index>=list.length-1;
 if(!item){img.alt='';return;}
 img.alt=item.label;
 if(item.href){source.href=item.href;source.textContent=item.credit;source.hidden=false;}
 else{credit.textContent=item.credit;credit.hidden=false;}
 img.onload=()=>{if(current===version){img.hidden=false;placeholder.hidden=true;}};
 img.onerror=()=>{if(current===version){img.hidden=true;placeholder.hidden=false;status.textContent=gallery.dataset.error;}};
 img.src=item.url;
}
toggle.addEventListener('click',()=>{
 external=!external;index=0;toggle.setAttribute('aria-pressed',String(external));toggle.textContent=external?gallery.dataset.hide:gallery.dataset.show;render();
});
prev.addEventListener('click',()=>{index--;render();});
next.addEventListener('click',()=>{index++;render();});
gallery.querySelector('.gallery-files').addEventListener('change',e=>{
 const files=[...e.target.files].filter(f=>['image/jpeg','image/png','image/webp','image/avif'].includes(f.type)).slice(0,6);
 for(const item of locals)URL.revokeObjectURL(item.url);
 locals=files.map(file=>({url:URL.createObjectURL(file),label:file.name,credit:gallery.dataset.localCredit}));
 index=external?refs.length:0;render();
});
window.addEventListener('pagehide',e=>{if(!e.persisted)for(const item of locals)URL.revokeObjectURL(item.url);});
render();
`;
await writeFile(root+'/detail.js',detailJs);
for(const [lang,c] of Object.entries(copy)){
 const [city,claim,intro,cta,heading,...labels]=c;
 const prefix=lang==='cs'?'':'/'+lang;
 const builtHome=await readFile('dist'+prefix+'/index.html','utf8');
 const shell=new JSDOM(builtHome);
 const lookup=(key,fallback)=>shell.window.document.querySelector('.main-nav a[data-i18n-key="'+key+'"]')?.getAttribute('href')||fallback;
 const urls=[lookup('nav-events',prefix+'/events'),lookup('nav-accommodation',prefix+'/accommodation.html'),lookup('nav-blog',prefix+'/blog.html')];
 shell.window.close();
 const locales=Object.keys(copy).map(l=>'<a href="/previews/destinations/'+l+'.html" data-destination-locale="'+l+'" lang="'+l+'"'+(l===lang?' aria-current="page"':'')+'>'+l.toUpperCase()+'</a>').join('');
 const names=['The Lion King','ABBA Voyage','London Eye','Come Alive!'];
 const [all,play,searchLabel,categoryLabel,resultLabel,empty,ticketLabel]=filterCopy[lang];
 const categoryNames={musical:labels[0],music:labels[1],attraction:labels[2],immersive:labels[3],play};
 const categoryIcons={all:'✦',musical:'♫',play:'◈',music:'♪',attraction:'◎',immersive:'✧'};
 const categoryOrder=['all','musical','play','music','attraction','immersive'];
 const categoryCounts=Object.fromEntries(categoryOrder.map(key=>[key,key==='all'?visibleProducts.length:visibleProducts.filter(p=>catalogueCategories.get(p.todaytix_id)===key).length]));
 const categoryGrid='<div class="category-grid" role="group" aria-label="'+esc(categoryLabel)+'">'+categoryOrder.map(key=>'<button type="button" class="category-choice" data-category-filter="'+key+'" aria-pressed="'+(key==='all')+'"><span class="category-icon" aria-hidden="true">'+categoryIcons[key]+'</span><span class="category-name">'+esc(key==='all'?all:categoryNames[key])+'</span><span class="category-count">'+categoryCounts[key]+'</span></button>').join('')+'</div>';
 const filters='<div class="filters"><label for="catalogue-search">'+esc(searchLabel)+'<input type="search" id="catalogue-search" autocomplete="off"></label><label for="catalogue-category">'+esc(categoryLabel)+'<select id="catalogue-category"><option value="all">'+esc(all)+'</option>'+Object.entries(categoryNames).map(([key,label])=>'<option value="'+key+'">'+esc(label)+'</option>').join('')+'</select></label></div><div class="filter-status" role="status">'+esc(optionCopy[lang][2])+': <span id="result-count">'+visibleProducts.length+'</span></div><p id="no-results" hidden>'+esc(empty)+'</p>';
 const tile=i=>'<figure class="tile" data-reference="'+esc(refs[i][0])+'"><a class="hero-detail-link" href="'+esc(detailFile(lang,ids[i]))+'"><div class="visual"><span class="placeholder">'+esc(names[i])+'</span><img hidden alt="'+esc(names[i])+'" referrerpolicy="no-referrer" decoding="async" width="960" height="540"></div><figcaption><span class="name">'+esc(names[i])+'</span><span class="kind">'+esc(labels[i])+'</span></figcaption></a><a class="source" href="'+esc(refs[i][1])+'" target="_blank" rel="noopener noreferrer">'+esc(refs[i][2])+'</a></figure>';
 const more=detailLabels[lang][0];
 assert.equal(Object.keys(cardHooks).length,visibleProducts.length);
 for(const p of visibleProducts){
  const hook=cardHooks[p.todaytix_id]?.[lang];
  assert(typeof hook==='string'&&hook.trim().length>=45&&hook.length<=220,'Missing or oversized card hook '+p.todaytix_id+' '+lang);
 }
 assert.equal(new Set(visibleProducts.map(p=>cardHooks[p.todaytix_id][lang])).size,visibleProducts.length);
 const poster=p=>'<figure class="catalogue-poster" data-poster="'+esc(cataloguePoster(p))+'"><div class="poster-frame"><span class="poster-placeholder" aria-hidden="true">'+esc(displayTitle(p,lang))+'</span><img hidden alt="" loading="eager" decoding="async" referrerpolicy="no-referrer" width="300" height="450"></div><p class="poster-error" hidden>'+esc(galleryCopy[lang][8])+'</p><figcaption hidden>'+esc(galleryCopy[lang][9])+'</figcaption></figure>';
 const searchText=p=>p.todaytix_id==='22807'?eyeOptions.map(o=>o.title+' '+displayTitle(o,lang)).join(' '):p.title+' '+displayTitle(p,lang)+' '+(p.venue||'');
 const cards=visibleProducts.map(p=>'<article class="card" id="show-'+esc(p.todaytix_id)+'" data-category="'+catalogueCategories.get(p.todaytix_id)+'" data-search="'+esc(searchText(p))+'">'+poster(p)+'<div class="catalogue-card-copy"><small>'+esc(categoryNames[catalogueCategories.get(p.todaytix_id)])+'</small><h3>'+esc(experienceTitle(p,lang))+'</h3>'+(p.todaytix_id==='22807'?'<span class="option-count">'+esc(optionCopy[lang][0])+'</span>':'')+''+(p.venue?'<div class="card-venue">'+esc(p.venue)+'</div>':'')+'<p class="card-hook">'+esc(cardHooks[p.todaytix_id][lang])+'</p>'+(editorial[p.todaytix_id]?'<a class="detail-link" href="'+detailFile(lang,p.todaytix_id)+'">'+esc(more)+' <span class="detail-arrow" aria-hidden="true">→</span></a>':'')+(p.todaytix_id==='22807'?'<a class="ticket-link" href="'+detailFile(lang,p.todaytix_id)+'#ticket-options">'+esc(optionCopy[lang][1])+' →</a>':'<a class="ticket-link" href="'+esc(p.purchase_url)+'" target="_blank" rel="noopener noreferrer">'+esc(ticketLabel)+' · TodayTix ↗</a>')+'</div></article>').join('');
 const note=lang==='cs'?'Pracovní náhled: fotografie zatím nejsou schválené ke zveřejnění. Ceny a dostupnost vstupenek se neověřují v reálném čase.':'Review only: external reference photos, not cleared for publication. Prices and availability not verified.';
 const readingLabels=practicalCopy[lang].slice(18);
 const readingCards=reviewCards(publishedReviews,lang);
 const readingItems=editorialSlugs.map(slug=>{const card=readingCards.find(item=>item.slug===slug);assert(card,'Missing published AJSEE editorial '+slug);assert(typeof card.href==='string'&&card.href.startsWith('/')&&!card.href.startsWith('//'));return card;});
 const reading='<section class="wrap editorial" aria-labelledby="reading-title"><h2 id="reading-title">'+esc(readingLabels[0])+'</h2><p>'+esc(readingLabels[1])+'</p><div class="cards">'+readingItems.map(card=>'<article class="card"><h3>'+esc(card.title)+'</h3><p>'+esc(card.lead)+'</p><a href="'+esc(card.href)+'">'+esc(readingLabels[2])+' →</a></article>').join('')+'</div></section>';
 const html='<!doctype html><html lang="'+lang+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>'+esc(city)+' | AJSEE Destinations – '+(lang==='cs'?'pracovní náhled':'preview')+'</title><link rel="stylesheet" href="/fonts/inter.css"><link rel="stylesheet" href="/fonts/plus-jakarta-sans.css"><link rel="stylesheet" href="pilot.css"><script defer src="pilot.js"></script><script type="module" src="london-live.js"></script></head><body><header class="header"><nav class="wrap nav" aria-label="AJSEE"><a class="logo" href="'+prefix+'/"><img src="/images/logo-ajsee-header.png" alt="AJSEE" width="64" height="56"></a><a href="'+esc(urls[0])+'">'+esc(labels[4])+'</a><a class="current" href="'+lang+'.html" aria-current="page">'+esc(city)+'</a><a href="'+esc(urls[1])+'">'+esc(labels[5])+'</a><a href="'+esc(urls[2])+'">'+esc(labels[6])+'</a><div class="locale" aria-label="'+(lang==='cs'?'Jazyk':'Language')+'">'+locales+'</div></nav></header><aside class="review"><div class="wrap"><p>'+esc(note)+'</p><button id="references" type="button" aria-pressed="false" data-show="'+esc(galleryCopy[lang][10])+'" data-hide="'+esc(galleryCopy[lang][11])+'">'+esc(galleryCopy[lang][10])+'</button><details><summary>'+(lang==='cs'?'Vyzkoušet vlastní fotografie (jen v tomto prohlížeči)':'Try local files (browser only)')+'</summary><p>'+ (lang==='cs'?'Vyberte současně rozbalené soubory lion-king.webp, abba-voyage.webp, come-alive.webp a případně london-eye.webp. Soubory neopouštějí prohlížeč.':'Select the extracted files lion-king.webp, abba-voyage.webp, come-alive.webp and optionally london-eye.webp together. Files never leave your browser.')+'</p><label>'+(lang==='cs'?'Vybrat více fotografií':'Select multiple photos')+' <input id="local-batch" type="file" accept="image/*" multiple></label> <output id="local-count" aria-live="polite"></output><div class="files">'+names.map((n,i)=>'<label>'+esc(n)+'<input type="file" accept="image/*" data-file="'+i+'"></label>').join('')+'</div></details></div></aside><main><section class="hero"><div class="wrap"><div class="hero-top"><div><p class="eyebrow">AJSEE Destinations</p><h1>'+esc(city)+'</h1><p class="claim">'+esc(claim)+'</p><p class="intro">'+esc(intro)+'</p><a class="cta" href="#experiences">'+esc(cta)+' ↓</a></div>'+tile(0)+'</div><div class="secondary">'+[1,2,3].map(tile).join('')+'</div></div></section><section class="wrap catalogue" id="experiences"><h2>'+esc(heading)+'</h2><p>'+esc(note)+'</p>'+categoryGrid+filters+'<div class="cards">'+cards+'</div></section>'+liveMarkup(lang,urls[0])+reading+'</main><footer class="footer"><div class="wrap">AJSEE Destinations · '+esc(city)+' · '+(lang==='cs'?'pracovní náhled':'preview')+'</div></footer></body></html>';
 const dom=new JSDOM(html,{runScripts:'outside-only',url:'https://preview.invalid/previews/destinations/'+lang+'.html'});
 const doc=dom.window.document;
 assert.equal(doc.querySelectorAll('h1').length,1);
 assert.equal(doc.querySelectorAll('.tile').length,4);
 assert.equal(doc.querySelectorAll('.tile img[src]').length,0);
 assert.equal(doc.querySelectorAll('.catalogue-poster').length,18);
 assert.equal(doc.querySelectorAll('.catalogue-poster img[src]').length,0);
 assert.equal(doc.querySelector('meta[name=robots]').content,'noindex,nofollow');
 for(const a of doc.querySelectorAll('a[href^="#"]'))assert(doc.getElementById(a.hash.slice(1)));
 for(const a of doc.querySelectorAll('.card .ticket-link'))assert(products.some(p=>p.purchase_url===a.href)||a.getAttribute('href')===detailFile(lang,'22807')+'#ticket-options');
 assert.equal(doc.querySelectorAll('[data-category-filter]').length,6);
 assert.equal(doc.querySelector('#show-22807 .ticket-link').getAttribute('href'),detailFile(lang,'22807')+'#ticket-options');
 for(const id of eyeIds.slice(1))assert.equal(doc.getElementById('show-'+id),null);
 assert.equal(doc.querySelectorAll('.card .detail-link').length,10);
 assert.equal(doc.querySelectorAll('.editorial .card').length,3);
 for(const a of doc.querySelectorAll('.editorial .card a'))assert(readingItems.some(item=>item.href===a.getAttribute('href')));
 for(const id of detailIds)assert.equal(doc.querySelector('#show-'+id+' .detail-link').getAttribute('href'),detailFile(lang,id));
 assert.equal(doc.querySelectorAll('#experiences .card').length,18);
 assert.equal(doc.querySelectorAll('#experiences .card-hook').length,18);
 for(const p of visibleProducts)assert.equal(doc.querySelector('#show-'+p.todaytix_id+' .card-hook').textContent,cardHooks[p.todaytix_id][lang]);
 if(lang==='cs'){
  assert.equal(doc.querySelector('.hero h1').textContent,'Londýn');
  assert.equal(doc.querySelector('.hero .claim').textContent,'Cestujte za tím, co milujete.');
  assert.equal(doc.querySelector('.hero .intro').textContent,'Muzikály na West Endu, činohra, koncerty, sport a další výjimečné zážitky na jednom místě.');
  assert.equal(doc.querySelector('#experiences h2').textContent,'Co chcete v Londýně zažít?');
  assert.equal(doc.querySelector('#show-22807 h3').textContent,'London Eye');
 }
 dom.window.eval(js);
 const referenceButton=doc.querySelector('#references');
 referenceButton.click();
 assert.equal(doc.querySelectorAll('.catalogue-poster img[src]').length,18);
 const samplePoster=doc.querySelector('#show-302 .catalogue-poster');
 const sampleImage=samplePoster.querySelector('img');
 assert.equal(sampleImage.getAttribute('src'),cataloguePoster(products.find(p=>p.todaytix_id==='302')));
 for(const image of doc.querySelectorAll('.catalogue-poster img'))assert.equal(image.getAttribute('loading'),'eager');
 sampleImage.dispatchEvent(new dom.window.Event('load'));
 assert.equal(sampleImage.hidden,false);
 assert.equal(samplePoster.querySelector('.poster-placeholder').hidden,true);
 assert.equal(samplePoster.querySelector('figcaption').hidden,false);
 sampleImage.dispatchEvent(new dom.window.Event('error'));
 assert.equal(sampleImage.hidden,true);
 assert.equal(samplePoster.querySelector('.poster-error').hidden,false);
 referenceButton.click();
 assert.equal(samplePoster.querySelector('.poster-error').hidden,true);
 sampleImage.dispatchEvent(new dom.window.Event('load'));
 assert.equal(sampleImage.hidden,true);
 assert.equal(doc.querySelectorAll('.catalogue-poster img[src]').length,0);
 const search=doc.querySelector('#catalogue-search'),category=doc.querySelector('#catalogue-category');
 const visible=()=>doc.querySelectorAll('#experiences .card:not([hidden])').length;
 assert.equal(visible(),18);
 doc.querySelector('[data-category-filter="play"]').click();assert.equal(visible(),4);assert.equal(category.value,'play');
 assert.equal(doc.querySelector('[data-category-filter="play"]').getAttribute('aria-pressed'),'true');
 category.value='attraction';category.dispatchEvent(new dom.window.Event('change'));assert.equal(visible(),2);
 assert.equal(doc.querySelector('[data-category-filter="attraction"]').getAttribute('aria-pressed'),'true');
 search.value='river cruise';search.dispatchEvent(new dom.window.Event('input'));assert.equal(visible(),1);
 search.value='';category.value='play';category.dispatchEvent(new dom.window.Event('change'));
 search.value='mousetrap';search.dispatchEvent(new dom.window.Event('input'));assert.equal(visible(),1);
 search.value='zz-no-match';search.dispatchEvent(new dom.window.Event('input'));assert.equal(visible(),0);assert.equal(doc.querySelector('#no-results').hidden,false);
 search.value='';category.value='all';category.dispatchEvent(new dom.window.Event('change'));assert.equal(visible(),18);
 const heroLinks=[...doc.querySelectorAll('.tile .hero-detail-link')];
 assert.equal(heroLinks.length,ids.length);
 for(const [i,link] of heroLinks.entries()){
  assert.equal(link.getAttribute('href'),detailFile(lang,ids[i]));
  assert.equal(link.getAttribute('href'),doc.querySelector('#show-'+ids[i]+' .detail-link').getAttribute('href'));
 }
 assert.equal(doc.querySelector('.hero .cta').getAttribute('href'),'#experiences');
 const live=doc.querySelector('#london-live');
 assert.equal(live.querySelectorAll('[data-live-kind]').length,2);
 for(const [i,a] of [...live.querySelectorAll('.live-links a')].entries()){
  const u=new URL(a.href);assert.equal(u.searchParams.get('city'),'London');assert.equal(u.searchParams.get('cityCc'),'GB');assert.equal(u.searchParams.get('segment'),i?'sport':'concert');
 }
 let liveRequests=0;
 const today=calendarDay(new Date(),'Europe/London');
 const testEvent={id:'ticketmaster-test',partner:'ticketmaster',title:{[lang]:'Test concert'},category:'concert',location:{city:'London',actualCity:'London',country:'GB'},venue:{name:'Test venue'},dateAvailability:{startLocalDate:today,timezone:'Europe/London'},tickets:'/.netlify/functions/tmOutbound?to=https%3A%2F%2Fwww.ticketmaster.co.uk%2Fevent%2Ftest&eid=test&cc=GB',saleStatus:'onsale'};
 const liveControl=initLondonLive({validCalendarDay,isLocalEventDateAvailable,calendarDay,fetchEvents:async({filters})=>{
  liveRequests++;assert.equal(filters.city,'London');assert.equal(filters.cityCountryCode,'GB');assert.equal(filters.paginationMode,'cursor');
  if(filters.category==='sport')throw new Error('test offline');
  return [testEvent,{...testEvent,id:'ticketmaster-outside',location:{city:'Manchester',actualCity:'Manchester',country:'GB'}},{...testEvent,saleStatus:'cancelled'},{...testEvent,tickets:'https://example.com/'}];
 }},doc);
 assert.equal(liveRequests,0);
 await liveControl.load('concert');assert.equal(liveRequests,1);assert.equal(live.querySelectorAll('.live-card').length,1);assert.equal(live.querySelector('.live-ticket').getAttribute('href'),testEvent.tickets);
 await liveControl.load('concert');assert.equal(liveRequests,1);
 await liveControl.load('sport');assert.equal(liveRequests,2);assert.equal(live.querySelectorAll('.live-card').length,0);assert.equal(live.querySelector('.live-status').textContent,liveCopy[lang][8]);
 dom.window.close();
 // Preserve the editorial pilot and mount the canonical catalogue only once.
 const integratedHtml=html
  .replace('<link rel="stylesheet" href="pilot.css">','<script>window.__AJSEE_EVENTS_OWNS_FILTERS = true;window.addEventListener("click",function(e){var a=e.target.closest("a[data-destination-locale]");if(!a||e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;e.preventDefault();e.stopImmediatePropagation();location.assign("/previews/destinations/"+a.dataset.destinationLocale+".html");},true);</script>'+catalogueAssetMarkup+'<link rel="stylesheet" href="pilot.css">')
  .replace('<script type="module" src="london-live.js"></script>','')
  .replace('<body>','<body data-page="events">')
  .replace(categoryGrid+filters,'')
  .replace(liveMarkup(lang,urls[0]),'<div class="wrap destination-shared-catalogue">'+destinationCatalogueSection.outerHTML+'</div>')
  .replace('</body>',catalogueModal.outerHTML+'</body>');
 const integratedDoc=new JSDOM(integratedHtml).window.document;
 for(const a of integratedDoc.querySelectorAll('[data-destination-locale]')) assert.equal(a.getAttribute('href'),'/previews/destinations/'+a.dataset.destinationLocale+'.html');
 assert.equal(integratedDoc.querySelectorAll('.tile').length,4);
 assert.equal(integratedDoc.querySelectorAll('#experiences .card-hook').length,18);
 assert.equal(integratedDoc.querySelectorAll('#events-filters-form').length,1);
 assert.equal(integratedDoc.querySelectorAll('#eventModal').length,1);
 assert.equal(integratedDoc.querySelectorAll('#catalogue-search,#london-live').length,0);
 assert(integratedDoc.querySelector('#experiences').compareDocumentPosition(integratedDoc.querySelector('#upcoming-events')) & 4);
 await writeFile(root+'/'+lang+'.html',integratedHtml);
 if(lang==='cs')await writeFile(root+'/index.html',integratedHtml);
 const [moreLabel,back,about,why,venueLabel,tickets,bookingNote,sourceLabel,relatedLabel,variantLabel,photoLabel,reviewLabel]=detailLabels[lang];
 for(const id of detailIds){
  const entry=editorial[id],p=products.find(product=>product.todaytix_id===id);
  const [lead,description,reason]=entry.text[lang];
  const idx=ids.indexOf(id);
  const header=html.slice(html.indexOf('<header'),html.indexOf('</header>')+9)
   .replace(locales,Object.keys(copy).map(l=>'<a href="'+detailFile(l,id)+'" lang="'+l+'"'+(l===lang?' aria-current="page"':'')+'>'+l.toUpperCase()+'</a>').join(''));
  const related=ids.filter(other=>other!==id).slice(0,3).map(other=>'<a href="'+detailFile(lang,other)+'">'+esc(displayTitle(products.find(product=>product.todaytix_id===other),lang))+'</a>').join('');
  const variants=id==='22807'?'<section class="detail-section" id="ticket-options"><h2>'+esc(optionCopy[lang][1])+'</h2><div class="ticket-options">'+eyeOptions.map(variant=>'<article class="ticket-option" data-option-id="'+esc(variant.todaytix_id)+'"><h3>'+esc(displayTitle(variant,lang))+'</h3><a class="cta" href="'+esc(variant.purchase_url)+'" target="_blank" rel="noopener noreferrer">'+esc(ticketLabel)+' · TodayTix ↗</a></article>').join('')+'</div></section>':'';
  const page='<!doctype html><html lang="'+lang+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>'+esc(experienceTitle(p,lang))+' | AJSEE Destinations – '+(lang==='cs'?'pracovní náhled':'preview')+'</title><link rel="stylesheet" href="/fonts/inter.css"><link rel="stylesheet" href="/fonts/plus-jakarta-sans.css"><link rel="stylesheet" href="pilot.css"><script defer src="detail.js"></script></head><body>'+header+'<main class="wrap detail"><nav class="detail-breadcrumb" aria-label="AJSEE Destinations"><a href="'+lang+'.html#experiences">'+esc(back)+'</a><span aria-hidden="true">/</span><span>'+esc(experienceTitle(p,lang))+'</span></nav><div class="detail-top"><div><p class="eyebrow">AJSEE Destinations · '+esc(city)+' · '+esc(categoryNames[catalogueCategories.get(id)])+'</p><h1>'+esc(experienceTitle(p,lang))+'</h1><p class="detail-lead">'+esc(lead)+'</p><p>'+esc(venueLabel)+': '+esc(entry.venue)+'</p><section class="detail-ticket"><h2>'+esc(tickets)+'</h2><p>'+esc(bookingNote)+'</p><a class="cta ticket-link" href="'+esc(id==='22807'?'#ticket-options':p.purchase_url)+'"'+(id==='22807'?'':' target="_blank" rel="noopener noreferrer"')+'>'+esc(id==='22807'?optionCopy[lang][1]:ticketLabel)+' '+(id==='22807'?'↓':'↗')+'</a></section></div>'+galleryMarkup(p,idx,lang)+'</div><section class="detail-section"><h2>'+esc(about)+'</h2><p>'+esc(description)+'</p></section>'+(reason?'<section class="detail-section"><h2>'+esc(why)+'</h2><p>'+esc(reason)+'</p></section>':'')+(practical[id]?practicalSection(id,lang):'')+variants+'<p class="detail-note">'+esc(sourceLabel)+': <a class="detail-source" href="'+esc(entry.source)+'" target="_blank" rel="noopener noreferrer">'+esc(new URL(entry.source).hostname)+'</a> · 2026-12-09</p><section class="detail-section"><h2>'+esc(relatedLabel)+'</h2><div class="detail-related">'+related+'</div></section><p class="detail-note">'+esc(reviewLabel)+'</p></main><footer class="footer"><div class="wrap">AJSEE Destinations · '+esc(city)+' · '+(lang==='cs'?'pracovní náhled':'preview')+'</div></footer></body></html>';
  const d=new JSDOM(page,{runScripts:'outside-only',url:'https://preview.invalid/previews/destinations/'+detailFile(lang,id)});
  const doc=d.window.document;
  assert.equal(doc.querySelectorAll('h1').length,1);
  assert.equal(doc.querySelector('h1').textContent,experienceTitle(p,lang));
  assert.equal(doc.querySelector('.ticket-link').getAttribute('href'),id==='22807'?'#ticket-options':p.purchase_url);
  if(id==='22807'){
   const options=[...doc.querySelectorAll('#ticket-options .ticket-option')];
   assert.equal(options.length,4);
   options.forEach((option,i)=>{assert.equal(option.dataset.optionId,eyeIds[i]);assert.equal(option.querySelector('a').getAttribute('href'),eyeOptions[i].purchase_url);});
  }
  assert.equal(doc.querySelector('meta[name=robots]').content,'noindex,nofollow');
  assert.equal(doc.querySelectorAll('.detail-photo img[src]').length,0);
  assert.equal(doc.querySelectorAll('.detail-related a').length,3);
  assert.equal(doc.querySelectorAll('.locale a').length,6);
  assert.equal(doc.querySelector('.detail-source').getAttribute('href'),entry.source);
  if(practical[id]){
  assert.equal(doc.querySelector('[data-fact="address"]').textContent,practical[id].address);
  assert.equal(doc.querySelectorAll('.practical-grid dt').length,3);
  assert(doc.querySelector('[data-fact="duration"]').textContent.includes(String(practical[id].duration)));
  assert(doc.querySelector('[data-fact="age"]').textContent.length>0);
  assert([...doc.querySelectorAll('.practical-links a')].some(a=>a.getAttribute('href')===practical[id].source));
  }else assert.equal(doc.querySelector('.practical-grid'),null);
  assert.equal(doc.querySelectorAll('.gallery').length,1);
  d.window.eval(detailJs);
  const gallery=doc.querySelector('.gallery'),toggle=gallery.querySelector('.gallery-toggle'),img=gallery.querySelector('img'),next=gallery.querySelector('.gallery-next'),prev=gallery.querySelector('.gallery-prev');
  assert.equal(img.hasAttribute('src'),false);
  assert.equal(next.disabled,true);
  toggle.click();
  if(idx>=0){
  assert.equal(img.getAttribute('src'),refs[idx][0]);
  assert.equal(gallery.querySelector('.gallery-count').textContent,'1 / 2');
  next.click();
  assert.equal(img.getAttribute('src'),cataloguePoster(p));
  assert.equal(gallery.querySelector('.gallery-count').textContent,'2 / 2');
  assert.equal(gallery.querySelector('.gallery-source').getAttribute('href'),p.purchase_url);
  assert.equal(next.disabled,true);
  prev.click();
  assert.equal(img.getAttribute('src'),refs[idx][0]);
  }else{
   assert.equal(img.getAttribute('src'),cataloguePoster(p));
   assert.equal(gallery.querySelector('.gallery-count').textContent,'1 / 1');
   assert.equal(next.disabled,true);
   assert.equal(gallery.querySelector('.gallery-source').getAttribute('href'),p.purchase_url);
  }
  img.dispatchEvent(new d.window.Event('error'));
  assert.equal(img.hidden,true);
  assert.equal(gallery.querySelector('.gallery-status').textContent,galleryCopy[lang][8]);
  toggle.click();
  assert.equal(img.hasAttribute('src'),false);
  assert.equal(gallery.querySelector('.gallery-source').hasAttribute('href'),false);
  assert.equal(gallery.querySelector('.gallery-count').textContent,'0 / 0');
  d.window.close();
  await writeFile(root+'/'+detailFile(lang,id),page);
 }
}
console.log('[destinations] Six localized review pages; 18 experience cards with 21 ticket products; 60 localized editorial detail pages; search, practical information, published editorial, poster, gallery and London live-event checks; opt-in reference images only.');
