// Conservative local diagnostic, NOT a calibrated language classifier.
// Never modifies provider-native variants or authorizes external work.
const WORDS={
 cs:'který které která během můžete můžete-li těšit návštěvníci představení vstupenky přijďte zažijete zážitek večer přinese nejznámější představí uslyšíte společně jedinečný hudební české',
 sk:'ktorý ktoré ktorá počas môžete tešiť návštevníci predstavenie vstupenky príďte zažijete zážitok večer prinesie najznámejšie predstaví budete počuť spoločne jedinečný hudobný slovenské',
 en:'the and with will from this your their enjoy evening performance audience tickets experience featuring throughout unforgettable concert',
 de:'und der die das mit für von eine einen einem erleben sie sich abend besucher vorstellung eintrittskarten unvergesslich gemeinsam',
 pl:'oraz który która które podczas będzie można zapraszamy wieczór występ publiczność bilety niezapomniany muzyczny usłyszeć wydarzenie',
 hu:'és hogy egy az koncerten este közönség számára előadás jegyek várjuk élmény során lehetőség felejthetetlen zenei',
 fr:'les des une avec dans pour vous cette spectacle soirée public billets découvrir musique inoubliable pendant',
 it:'della delle degli con una per questa spettacolo serata pubblico biglietti scoprire musica indimenticabile durante',
 es:'los las una con para esta espectáculo noche público entradas descubrir música inolvidable durante',
 nl:'het een voor met van deze tijdens avond voorstelling publiek kaarten beleven muziek onvergetelijk'
};
const markers=Object.fromEntries(Object.entries(WORDS).map(([k,v])=>[k,new Set(v.split(' '))]));
function rank(text){
 const tokens=new Set(text.toLowerCase().normalize('NFC').match(/\p{L}+/gu)||[]);
 return Object.entries(markers).map(([language,words])=>({language,hits:[...words].filter(w=>tokens.has(w)).length})).sort((a,b)=>b.hits-a.hits);
}
export function localLanguageCandidate(text){
 if(typeof text!=='string')return {language:'und',reason:'invalid'};
 const sample=text.slice(0,12000);
 const letters=sample.match(/\p{L}/gu)||[];
 if(letters.length<80)return {language:'und',reason:'short'};
 const scores=rank(sample),[first,second]=scores;
 if(first.hits<5||first.hits-second.hits<3)return {language:'und',reason:'ambiguous'};
 // A sufficiently informative conflicting section invalidates the candidate.
 const words=sample.match(/\p{L}+/gu)||[];
 for(let i=0;i<words.length;i+=100){
  const [a,b]=rank(words.slice(i,i+100).join(' '));
  if(a.hits>=4&&a.hits-b.hits>=2&&a.language!==first.language)return {language:'und',reason:'mixed'};
 }
 return {language:first.language,reason:'candidate'};
}


// Conservative preview eligibility, NOT proof or a general language classifier.
// Ticketmaster joins info and pleaseNote with " — ". Never send a joined text
// if either field has insufficient evidence or disagrees with the declared
// event locale. Check the entire bounded text, not just the diagnostic prefix.
const TM_LANGS=new Set(['cs','en','de','sk','pl','hu']);
const TM_FOREIGN={
 cs:'pouze držitelé držitele průkaz průkazu vozíku doprovod objednávky zakoupit vstupenek bezbariérový',
 sk:'držiteľov držitelia držiteľom preukazu preukaz sprievod sprievodcu vozíku vstupeniek zakúpiť bezbariérový podujatie podujatia',
 en:'holders wheelchair accompanying admission purchases entry booking access accessible restrictions',
 de:'rollstuhl begleitperson einlass ausweis karteninhaber veranstaltung zugang ermäßigung',
 pl:'posiadaczy wózku opiekun wstępu wydarzenia zakupie niepełnosprawności',
 hu:'kerekesszékes kísérő belépés igazolvány jegyvásárlás rendezvény',
 fr:'fauteuil accompagnateur accès détenteurs réservation',
 it:'carrozzina accompagnatore accesso possessori prenotazione',
 es:'discapacidad acompañante acceso titulares reserva',
 nl:'rolstoel begeleider toegang houders reservering'
};
const extraMarkers=Object.fromEntries(Object.entries(TM_FOREIGN).map(([l,s])=>[l,new Set(s.split(' '))]));
function foreignSection(text,declared){
 const tokens=new Set(text.toLowerCase().normalize('NFC').match(/\p{L}+/gu)||[]);
 // Ignore shared words: they cannot establish disagreement.
 for(const [language,words] of Object.entries(extraMarkers)){
  if(language===declared)continue;
  const own=extraMarkers[declared]||new Set();
  const hits=[...words].filter(w=>tokens.has(w)&&!own.has(w)).length;
  if(hits>=2)return true;
 }
 const [a,b]=rank(text);
 return a.language!==declared&&a.hits>=4&&a.hits-b.hits>=2;
}
export function ticketmasterSourceEligibility(source){
 const declared=source?.sourceLanguage,text=source?.sourceText;
 if(!TM_LANGS.has(declared)||source?.sourceEvidence?.[declared]!=='provider-event-locale'||source?.partner?.[declared]!==text)
  return {eligible:false,reason:'unverified-locale'};
 if(typeof text!=='string'||text.length<80||text.length>20000||text.trim()!==text||/[<>\u0000-\u001f\u007f]/.test(text))
  return {eligible:false,reason:'source-bounds'};
 const parts=text.split(/\s+—\s+/);
 if(parts.some(part=>foreignSection(part,declared)))return {eligible:false,reason:'conflicting-language'};
 for(const part of parts){
  const words=part.match(/\p{L}+/gu)||[];
  // Both provider fields must independently support the declared locale.
  if(localLanguageCandidate(part).language!==declared)return {eligible:false,reason:'insufficient-agreement'};
  // Overlapping windows cover long text and avoid hiding a foreign tail behind
  // a long correctly labelled description. No early truncation.
  for(let i=0;i<words.length;i+=50){
   const window=words.slice(i,i+100).join(' ');
   if(foreignSection(window,declared))return {eligible:false,reason:'conflicting-language'};
   if(words.length-i>=40&&localLanguageCandidate(window).language!==declared)
    return {eligible:false,reason:'insufficient-agreement'};
  }
 }
 return {eligible:true,reason:'declared-language-agreement'};
}


// Second, narrowly scoped path for actual provider fields that did not pass the
// original whole-text gate. Azure must independently agree with the locally
// expected language for every transmitted field; no result is assumed correct
// merely because the event locale says so.
// A dominant language can hide a second language in a single provider field.
 // Count independently distinctive foreign vocabulary, not just the winner.
function independentForeignEvidence(tokens,expected){
 const own=markers[expected]||new Set();
 return Object.entries(markers).some(([language,words])=>language!==expected&&
   [...words].filter(word=>tokens.has(word)&&!own.has(word)&&
    !Object.entries(markers).some(([other,set])=>other!==language&&set.has(word))).length>=4);
}
export function ticketmasterFieldPlan(source){
 const previous=ticketmasterSourceEligibility(source);
 if(previous.eligible||!['conflicting-language','insufficient-agreement'].includes(previous.reason))return null;
 const fields=source.ticketmasterFields,declared=source.sourceLanguage;
 if(!Array.isArray(fields)||fields.length<1||fields.length>2||fields.join(' — ')!==source.sourceText||source.sourceText.length>5000)return null;
 const segments=[];
 let allLocallySupported=true;
 for(const text of fields){
  if(typeof text!=='string'||text.trim()!==text||/[<>\u0000-\u001f\u007f]/.test(text))return null;
  const tokens=text.toLowerCase().normalize('NFC').match(/\p{L}+/gu)||[];
  const letters=tokens.join('').length;
  if(tokens.length<5||letters<30)return null;
  const [a,b]=rank(text),unique=new Set(tokens);
  const extra=Object.entries(extraMarkers).map(([language,words])=>({language,hits:[...words].filter(w=>unique.has(w)&&!Object.entries(extraMarkers).some(([l,other])=>l!==language&&other.has(w))).length})).sort((x,y)=>y.hits-x.hits);
  const lexical=a.hits>=4&&a.hits-b.hits>=2?a.language:null;
  const specialized=extra[0].hits>=2&&extra[0].hits>extra[1].hits?extra[0].language:null;
  if(lexical&&specialized&&lexical!==specialized)return null;
  const expected=lexical||specialized||declared;
  if(!TM_LANGS.has(expected)||foreignSection(text,expected)||independentForeignEvidence(unique,expected))return null;
  if(!lexical&&!specialized)allLocallySupported=false;
  // Ambiguous short snippets are not sent; longer snippets with no conflict
  // can be confirmed by the service against the declared language.
  if(!lexical&&!specialized&&letters<80)return null;
  for(let i=0;i<tokens.length;i+=40){
   if(foreignSection(tokens.slice(i,i+80).join(' '),expected))return null;
  }
  segments.push({language:expected,text});
 }
 // Do not reinterpret a lone conflicting text as a different language from
 // its provider label. Mixed support requires an independently matching field.
 if(!segments.some(s=>s.language===declared))return null;
 const mixed=segments.some(s=>s.language!==declared);
 // A mixed field already in the target language may be preserved without an
 // external check only when its own language has affirmative local evidence.
 if(mixed&&!allLocallySupported)return null;
 return {segments,mixed};
}
