// Presentation-only title localization. Never mutate occurrence identity.
// No network or automatic translation of proper names. Exact category-bound
// phrases only; punctuation is not evidence that the whole title is translatable.
import policy from '../../content/city-title-localization-policy.json' with {type:'json'};
const LANGS=['cs','en','de','sk','pl','hu'];
const PROVIDERS=['smsticket','colosseumticket','ticketmaster'];
const phrases=[
 ['Vánoční koncert','Christmas Concert','Weihnachtskonzert','Vianočný koncert','Koncert bożonarodzeniowy','Karácsonyi koncert'],
 ['Novoroční koncert','New Year’s Concert','Neujahrskonzert','Novoročný koncert','Koncert noworoczny','Újévi koncert'],
 ['Akustický koncert','Acoustic Concert','Akustikkonzert','Akustický koncert','Koncert akustyczny','Akusztikus koncert'],
 ['Benefiční koncert','Charity Concert','Benefizkonzert','Benefičný koncert','Koncert charytatywny','Jótékonysági koncert'],
 ['Adventní koncert','Advent Concert','Adventskonzert','Adventný koncert','Koncert adwentowy','Adventi koncert'],
 ['Varhanní koncert','Organ Concert','Orgelkonzert','Organový koncert','Koncert organowy','Orgonakoncert'],
 ['Jarní koncert','Spring Concert','Frühlingskonzert','Jarný koncert','Koncert wiosenny','Tavaszi koncert'],
 ['Letní koncert','Summer Concert','Sommerkonzert','Letný koncert','Koncert letni','Nyári koncert'],
 ['Komorní koncert','Chamber Concert','Kammerkonzert','Komorný koncert','Koncert kameralny','Kamarakoncert']
];
const originalLabels=['Původní název','Original title','Originaltitel','Pôvodný názov','Tytuł oryginalny','Eredeti cím'];
export const titlePlain=s=>typeof s==='string'&&s.length>0&&s.length<=300&&s.trim()===s&&!/[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(s);
const fold=s=>s.normalize('NFC').toLocaleLowerCase('cs');
const phraseFor=s=>phrases.find(row=>row.some(v=>fold(v)===fold(s)));
export function resolveCityTitle(source,lang){
 const original=source?.original;
 const fallback={title:original,original,kind:'original'};
 if(!titlePlain(original)||!LANGS.includes(lang)||!PROVIDERS.includes(source.provider)||policy.providers[source.provider]?.descriptiveTitleTranslationAllowed!==true)return fallback;
 // Czech baseline is deliberately unchanged in this rehearsal: the existing
 // indexed static Czech detail is still the authoritative source.
 if(lang==='cs')return fallback;
 const idx=LANGS.indexOf(lang),label=originalLabels[idx];
 const native=source.native?.[lang];
 if(source.provider==='colosseumticket'&&titlePlain(native)&&native!==original)return {title:native,original,kind:'native',label};
 if(source.category!=='concert')return fallback;
 const whole=phraseFor(original);
 if(whole&&whole[idx]!==original&&fold(whole[idx])!==fold(original))return {title:whole[idx],original,kind:'dictionary',label};
 // Translate only a whole, explicitly delimited descriptive suffix. Leave
 // the preceding artist/work/tour title exactly as supplied by the seller.
 const match=original.match(/^(.+?)(\s+[–—-]\s+)([^–—-]+)$/u);
 if(!match)return fallback;
 const suffix=phraseFor(match[3]);
 if(!suffix||fold(suffix[idx])===fold(match[3]))return fallback;
 const title=match[1]+match[2]+suffix[idx];
 return titlePlain(title)?{title,original,kind:'dictionary',label}:fallback;
}
