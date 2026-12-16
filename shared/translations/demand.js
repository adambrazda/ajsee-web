// Shared, side-effect-free description resolution. Inputs come from trusted
// catalogue/editorial data, never from a browser-supplied source text.
export const TRANSLATION_LANGUAGES=Object.freeze(['cs','en','de','sk','pl','hu']);
const known=l=>TRANSLATION_LANGUAGES.includes(l);
export function validateTranslationDemands(demands=[]){
  if(!Array.isArray(demands)||demands.length>50)throw Error('Invalid translation demand batch');
  const byId=new Map();
  for(const d of demands){
    if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).length!==2||
      !Object.hasOwn(d,'id')||!Object.hasOwn(d,'targetLanguage')||
      typeof d.id!=='string'||!d.id.trim()||d.id.length>200||/[<>\u0000-\u001f\u007f]/.test(d.id)||
      !known(d.targetLanguage))throw Error('Invalid translation demand');
    if(!byId.has(d.id))byId.set(d.id,new Set());
    byId.get(d.id).add(d.targetLanguage);
  }
  return byId;
}
function ownText(variants,lang){
  return variants&&Object.hasOwn(variants,lang)&&typeof variants[lang]==='string'&&variants[lang].trim()?variants[lang]:null;
}
// Cached text must already have been validated against the exact source
// fingerprint and current rights by the caller.
export function resolveExistingDescription({targetLanguage,editorial,partner,cached}){
  if(!known(targetLanguage))throw Error('Invalid target language');
  const edited=ownText(editorial,targetLanguage);
  if(edited!==null)return {status:'editorial',description:edited};
  const native=ownText(partner,targetLanguage);
  if(native!==null)return {status:'native',description:native};
  if(typeof cached==='string'&&cached.trim())return {status:'cached',description:cached};
  return null;
}
