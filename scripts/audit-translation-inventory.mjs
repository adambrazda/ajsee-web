// ATE inventory audit: read-only, no external requests, no text in diagnostics.
import { JSDOM } from 'jsdom';
import { createHash } from 'node:crypto';
const LANGS=['cs','en','de','sk','pl','hu'];
const PRIORITY=['cs','sk','en','de','pl','hu'];
const PROVIDERS=['smsticket','colosseumticket','ticketmaster'];
const length=s=>Array.from(s).length;
const hash=s=>createHash('sha256').update(s).digest('hex');
export function auditTranslationInventory(feeds){
  const dom=new JSDOM('');
  const template=dom.window.document.createElement('template');
  const clean=raw=>{
    if(typeof raw!=='string'||raw.length>100000)return '';
    template.innerHTML=raw;
    template.content.querySelectorAll('script,style,template,noscript,iframe,object,embed,svg,math,[hidden]').forEach(n=>n.remove());
    template.content.querySelectorAll('br,p,div,li,section,h1,h2,h3,h4,table,tr').forEach(n=>n.append(dom.window.document.createTextNode(' ')));
    const s=template.content.textContent.replace(/[<>\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim();
    template.innerHTML='';
    return s;
  };
  const providers={};
  try{
    for(const provider of PROVIDERS){
      const feed=feeds[provider],rows=Array.isArray(feed?.events)?feed.events:[],seen=new Set(),groups=new Map(),unknown=new Map();
      const p={scope:provider==='ticketmaster'?'bounded-six-city-sample':'available-local-feed',
        observedAt:feed?.generatedAt||feed?.syncedAt||null,coverage:feed?.coverage?Object.fromEntries(Object.entries(feed.coverage).map(([k,v])=>[k,{state:v.state,received:v.received,total:v.total,observedAt:v.observedAt}])):null,
        available:Array.isArray(feed?.events),rows:rows.length,occurrences:0,invalidOrDuplicate:0,missingDescription:0,unknownSourceLanguage:0,
        over2000Characters:0,sourceLanguages:Object.fromEntries(LANGS.map(l=>[l,0])),
        nativeCoverage:Object.fromEntries(LANGS.map(l=>[l,0]))};
      for(const row of rows){
        if(row?.partner!==provider||typeof row.id!=='string'||!row.id||seen.has(row.id)){p.invalidOrDuplicate++;continue;}
        seen.add(row.id);p.occurrences++;
        const variants={};
        if(provider==='ticketmaster'){
          const s=clean(row.description?.cs),lang=row.catalogSourceLanguage;
          if(s)variants[LANGS.includes(lang)?lang:'und']=s;
        }else if(typeof row.description==='string'){const s=clean(row.description);if(s)variants.und=s;}
        else for(const lang of LANGS){const s=clean(row.description?.[lang]);if(s)variants[lang]=s;}
        const source=PRIORITY.find(l=>variants[l])||'und',value=variants[source];
        if(!value){p.missingDescription++;continue;}
        if(length(value)>2000)p.over2000Characters++;
        if(source==='und'){p.unknownSourceLanguage++;unknown.set(hash(value),length(value));continue;}
        p.sourceLanguages[source]++;
        for(const lang of LANGS)if(variants[lang])p.nativeCoverage[lang]++;
        const key=hash(JSON.stringify([source,value]));
        if(!groups.has(key))groups.set(key,{characters:length(value),missing:new Set()});
        const group=groups.get(key);
        for(const lang of LANGS)if(!variants[lang])group.missing.add(lang);
      }
      p.uniqueKnownDescriptions=groups.size;
      p.uniqueUnknownDescriptions=unknown.size;
      p.uniqueKnownSourceCharacters=[...groups.values()].reduce((n,g)=>n+g.characters,0);
      p.uniqueUnknownSourceCharacters=[...unknown.values()].reduce((n,c)=>n+c,0);
      p.missingTranslationJobs=[...groups.values()].reduce((n,g)=>n+g.missing.size,0);
      p.estimatedTargetCharacters=[...groups.values()].reduce((n,g)=>n+g.characters*g.missing.size,0);
      p.unknownWorstCaseTargetCharacters=p.uniqueUnknownSourceCharacters*LANGS.length;
      providers[provider]=p;
    }
  }finally{dom.window.close();}
  return {version:1,mode:'read-only',providers,paidRequests:0,additionalProviderRequests:0,
    notes:['Source labels are provider metadata, not language detection.','Character estimates exclude titles and count source code points per target.','Missing targets are unioned across occurrences of an identical source; existing variants may reduce actual work further.','No freshness guarantee beyond source evidence; Ticketmaster is not a full inventory.','Monthly changes require repeated observations.']};
}
