import { MAX_TRANSLATION_SOURCE, MAX_TRANSLATION_OUTPUT } from '../translations/translation-limits.js';
// Planning only. No transport, persistence, rendering or indexation side effects.
// Rights to publish the original do not imply rights to translate it or send
// it to an external translation service.
import { createHash } from 'node:crypto';
import { catalogCurrent,validateCatalogApprovals } from './catalog-publication.js';
import { CONTENT_PROVIDERS,validPartnerContent,sufficientPartnerContent } from './city-partner-content.js';
import { TRANSLATION_LANGUAGES,validateTranslationDemands,resolveExistingDescription } from '../translations/demand.js';
export { TRANSLATION_LANGUAGES };
const knownLang=l=>TRANSLATION_LANGUAGES.includes(l);
const plain=(s,max)=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=max&&!/[<>\u0000-\u001f\u007f]/.test(s);
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const allowedKeys=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
export function validateTranslationPolicy(policy,now=new Date()){
  if(!allowedKeys(policy,['version','enabled','recipeVersion','maxJobs','maxSourceCharacters','providers'])||
    policy.version!==1||typeof policy.enabled!=='boolean'||!/^[a-zA-Z0-9_-]{1,32}$/.test(policy.recipeVersion||'')||
    !Number.isInteger(policy.maxJobs)||policy.maxJobs<1||policy.maxJobs>500||
    !Number.isInteger(policy.maxSourceCharacters)||policy.maxSourceCharacters<1||policy.maxSourceCharacters>500000||
    !allowedKeys(policy.providers,CONTENT_PROVIDERS)||!Number.isFinite(+now))throw Error('Invalid city translation policy');
  for(const provider of CONTENT_PROVIDERS){
    const p=policy.providers[provider];
    if(!allowedKeys(p,['translationsAllowed','externalProcessingAllowed','rightsRef','confirmedAt'])||
      typeof p.translationsAllowed!=='boolean'||typeof p.externalProcessingAllowed!=='boolean'||
      (p.externalProcessingAllowed&&!p.translationsAllowed)||
      (p.translationsAllowed?(!plain(p.rightsRef,160)||!Number.isFinite(Date.parse(p.confirmedAt))||Date.parse(p.confirmedAt)>+now):
        (p.rightsRef!==null||p.confirmedAt!==null)))throw Error('Invalid explicit translation rights: '+provider);
  }
  return policy;
}
// Scope by provider to avoid cross-partner permission/cache leakage. The
// identity of an occurrence, date, price and artwork do not affect translation.
export function translationKey(provider,sourceLanguage,sourceText,targetLanguage,recipeVersion){
  if(!CONTENT_PROVIDERS.includes(provider)||!knownLang(sourceLanguage)||!knownLang(targetLanguage)||sourceLanguage===targetLanguage||
    !plain(sourceText,MAX_TRANSLATION_SOURCE)||!/^[a-zA-Z0-9_-]{1,32}$/.test(recipeVersion||''))throw Error('Invalid translation input');
  return digest([provider,sourceLanguage,sourceText,targetLanguage,recipeVersion]);
}
export function validateTranslationCache(cache,now){
  if(!allowedKeys(cache,['version','entries'])||cache.version!==1||!Array.isArray(cache.entries)||cache.entries.length>50000)throw Error('Invalid translation cache');
  const map=new Map();
  for(const row of cache.entries){
    if(!allowedKeys(row,['key','provider','sourceLanguage','targetLanguage','recipeVersion','description','translatedAt','engine'])||
      !hex(row.key)||map.has(row.key)||!CONTENT_PROVIDERS.includes(row.provider)||!knownLang(row.sourceLanguage)||!knownLang(row.targetLanguage)||
      row.sourceLanguage===row.targetLanguage||!/^[a-zA-Z0-9_-]{1,32}$/.test(row.recipeVersion||'')||!plain(row.description,MAX_TRANSLATION_OUTPUT)||
      !plain(row.engine,100)||!Number.isFinite(Date.parse(row.translatedAt))||Date.parse(row.translatedAt)>+now)throw Error('Invalid cached translation');
    map.set(row.key,row);
  }
  return map;
}
export function planCityTranslations({manifest,snapshot,policy,cache={version:1,entries:[]},blockedKeys=new Set(),demands=[],diagnosticAllLocales=false,trustedVariantsById=new Map(),fullSourcesById=null,now=new Date()}){
  validateTranslationPolicy(policy,now);
  const stats={enabled:policy.enabled,current:0,held:0,rightsBlocked:0,unknownLanguage:0,editorial:0,native:0,cached:0,pending:0,deferred:0,jobs:0,sourceCharacters:0};
  // Disabled means no access to the snapshot/cache, and no outbound work.
  if(!policy.enabled)return {jobs:[],details:[],stats};
  const requested=validateTranslationDemands(demands);
  if(diagnosticAllLocales!==true&&!requested.size)return {jobs:[],details:[],stats};
  if(fullSourcesById!==null&&!(fullSourcesById instanceof Map))throw Error('Invalid full source map');
  if(!(trustedVariantsById instanceof Map))throw Error('Invalid trusted description variants');
  if(!(blockedKeys instanceof Set)||blockedKeys.size>50000||[...blockedKeys].some(k=>!hex(k)))throw Error('Invalid blocked translation keys');
  validateCatalogApprovals(manifest);
  if(manifest.version!==2||!manifest.enabled||snapshot?.version!==1||!Array.isArray(snapshot.records)||
    snapshot.records.length!==manifest.entries.length)throw Error('Invalid translation publication input');
  const approvals=new Map(manifest.entries.map(a=>[a.id,a])),records=new Set(),stored=validateTranslationCache(cache,now),jobsByKey=new Map(),details=[];
  for(const record of [...snapshot.records].sort((a,b)=>a.id.localeCompare(b.id))){
    const approval=approvals.get(record.id);
    if(!approval||records.has(record.id))throw Error('Translation snapshot identity mismatch');
    records.add(record.id);
    if(diagnosticAllLocales!==true&&!requested.has(record.id))continue;
    if(!catalogCurrent(record,approval,now)){stats.held++;continue;}
    stats.current++;
    const provider=record.event.partner,c=approval.partnerContent,p=policy.providers[provider];
    if(!validPartnerContent(provider,c)||!sufficientPartnerContent(c,record.event.title))continue;
    const allowed=p.translationsAllowed&&p.externalProcessingAllowed;
    if(!allowed)stats.rightsBlocked++;
    if(!knownLang(c.language))stats.unknownLanguage++;
    const trusted=trustedVariantsById.get(record.id)||{};
    const full=fullSourcesById?.get(record.id);
    const sourceText=fullSourcesById===null?c.description:full?.sourceText;
    const sourceLanguage=fullSourcesById===null?c.language:full?.sourceLanguage;
    const partner={...(knownLang(c.language)?{[c.language]:c.description}:{}),...full?.partner,...trusted.partner};
    const locales={};
    for(const targetLanguage of diagnosticAllLocales===true?TRANSLATION_LANGUAGES:requested.get(record.id)){
      const existing=resolveExistingDescription({targetLanguage,editorial:trusted.editorial,partner});
      if(existing){locales[targetLanguage]={status:existing.status};stats[existing.status]++;continue;}
      // No automatic work or cached translated output without current rights
      // and known source language. Existing trusted text is not rewritten.
      if(!allowed||!knownLang(sourceLanguage)||sourceLanguage!==c.language||!plain(sourceText,MAX_TRANSLATION_SOURCE))continue;
      const key=translationKey(provider,sourceLanguage,sourceText,targetLanguage,policy.recipeVersion),row=stored.get(key);
      if(row&&row.provider===provider&&row.sourceLanguage===sourceLanguage&&row.targetLanguage===targetLanguage&&
        row.recipeVersion===policy.recipeVersion&&row.description!==sourceText){
        locales[targetLanguage]={status:'cached',key};stats.cached++;continue;
      }
      if(blockedKeys.has(key)){locales[targetLanguage]={status:'deferred',key};stats.deferred++;continue;}
      if(!jobsByKey.has(key)){
        if(jobsByKey.size>=policy.maxJobs||stats.sourceCharacters+sourceText.length>policy.maxSourceCharacters){
          locales[targetLanguage]={status:'deferred',key};stats.deferred++;continue;
        }
        // Only the plain approved description and source/target locale enter
        // the work item. No tickets, URLs, credentials or event metadata.
        jobsByKey.set(key,{key,provider,sourceLanguage,targetLanguage,recipeVersion:policy.recipeVersion,sourceText});
        stats.sourceCharacters+=sourceText.length;
      }
      locales[targetLanguage]={status:'pending',key};stats.pending++;
    }
    if(Object.keys(locales).length)details.push({id:record.id,slug:record.slug,locales});
  }
  stats.jobs=jobsByKey.size;
  return {jobs:[...jobsByKey.values()],details,stats};
}


// Isolated, read-only pilot: three distinct eligible descriptions per seller.
// The committed activation flag is never changed; no store or transport is used.
export function planCityTranslationPilot({manifest,snapshot,policy,now=new Date()}){
  validateTranslationPolicy(policy,now);
  const denied={translationsAllowed:false,externalProcessingAllowed:false,rightsRef:null,confirmedAt:null};
  const jobs=[],providers={};
  for(const provider of CONTENT_PROVIDERS){
    const isolated={...policy,enabled:true,maxJobs:15,maxSourceCharacters:30000,
      providers:Object.fromEntries(CONTENT_PROVIDERS.map(p=>[p,p===provider?policy.providers[p]:denied]))};
    const plan=planCityTranslations({manifest,snapshot,policy:isolated,diagnosticAllLocales:true,now});
    const groups=new Map();
    for(const job of plan.jobs){
      const identity=JSON.stringify([job.sourceLanguage,job.sourceText]);
      if(!groups.has(identity))groups.set(identity,[]);
      groups.get(identity).push(job);
    }
    const selected=[...groups.values()].filter(group=>group.length===5&&
      new Set(group.map(job=>job.targetLanguage)).size===5).slice(0,3);
    const selectedJobs=selected.flat();
    jobs.push(...selectedJobs);
    providers[provider]={descriptions:selected.length,jobs:selectedJobs.length,
      sourceCharacters:selectedJobs.reduce((n,job)=>n+job.sourceText.length,0),
      sourceLanguages:[...new Set(selectedJobs.map(job=>job.sourceLanguage))].sort(),
      unknownLanguage:plan.stats.unknownLanguage};
  }
  return {jobs,summary:{mode:'dry-run',status:jobs.length===45?'ready':'insufficient-eligible-content',
    providers,descriptions:jobs.length/5,jobs:jobs.length,
    sourceCharacters:jobs.reduce((n,job)=>n+job.sourceText.length,0),
    paidRequests:0,publicationChanged:false}};
}
