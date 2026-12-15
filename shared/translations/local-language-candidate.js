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
