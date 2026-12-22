import { MAX_TRANSLATION_SOURCE } from './translation-limits.js';
// Shared, conservative F0 admission ledger. No automatic initialization,
// no refunds and no network calls. One ledger per Azure subscription/site.
// A missing or unreadable ledger blocks translation rather than resetting usage.
export const FREE_DAILY_CHARACTERS=40_000;
export const FREE_MONTHLY_CHARACTERS=1_500_000;
const DAY_MS=86_400_000, WINDOW_DAYS=33, MAX_ATTEMPTS=5;
const idOk=s=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(s);
const int=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
function dayNumber(date){
 if(!(date instanceof Date)||!Number.isFinite(+date))throw Error('Invalid quota clock');
 return Math.floor(+date/DAY_MS);
}
const monthOf=day=>new Date(day*DAY_MS).toISOString().slice(0,7);
// Explicit operator-only seed; caller must verify all prior usage and use
// conditional create. Never invoke as a recovery or from a translation request.
export function newFreeQuotaLedger({subscriptionId,initialCharacters,now=new Date()}){
 if(!idOk(subscriptionId)||!int(initialCharacters,0,FREE_DAILY_CHARACTERS))throw Error('Invalid quota seed');
 const day=dayNumber(now);
 return {version:1,subscriptionId,lastDay:day,days:initialCharacters?[{day,characters:initialCharacters}]:[]};
}
export function validate(state,subscriptionId,today){
 if(!exact(state,['version','subscriptionId','lastDay','days'])||state.version!==1||state.subscriptionId!==subscriptionId||
   !int(state.lastDay,0,today)||!Array.isArray(state.days)||state.days.length>WINDOW_DAYS)throw Error('Invalid free quota ledger');
 let previous=-1;
 for(const entry of state.days){
  if(!exact(entry,['day','characters'])||!int(entry.day,Math.max(0,state.lastDay-WINDOW_DAYS+1),state.lastDay)||
    entry.day<=previous||!int(entry.characters,1,FREE_DAILY_CHARACTERS))throw Error('Invalid free quota entry');
  previous=entry.day;
 }
 return state;
}
export function createFreeQuotaReservation({subscriptionId,store,clock=()=>new Date()}={}){
 if(!idOk(subscriptionId)||typeof store?.read!=='function'||typeof store?.compareAndSet!=='function')throw Error('Missing free quota store');
 return async ({characters}={})=>{
  if(!int(characters,1,MAX_TRANSLATION_SOURCE))return false;
  try{
   for(let attempt=0;attempt<MAX_ATTEMPTS;attempt++){
    const today=dayNumber(clock()),prior=await store.read();
    if(!prior||typeof prior.etag!=='string'||!prior.etag)return false;
    const state=validate(prior.data,subscriptionId,today);
    // Keep current + 32 preceding UTC dates, protecting any ordinary
    // monthly billing window regardless of calendar/billing reset alignment.
    const days=state.days.filter(x=>x.day>=today-WINDOW_DAYS+1);
    const daily=days.find(x=>x.day===today)?.characters||0;
    const month=monthOf(today);
    const monthly=days.filter(x=>monthOf(x.day)===month).reduce((sum,x)=>sum+x.characters,0);
    const rolling=days.reduce((sum,x)=>sum+x.characters,0);
    if(daily+characters>FREE_DAILY_CHARACTERS||monthly+characters>FREE_MONTHLY_CHARACTERS||rolling+characters>FREE_MONTHLY_CHARACTERS)return false;
    const next={...state,lastDay:today,days:[...days.filter(x=>x.day!==today),{day:today,characters:daily+characters}]};
    const result=await store.compareAndSet(prior,next);
    if(result===true)return true;
    if(result!==false)return false;
   }
  }catch{return false;}
  return false;
 };
}
