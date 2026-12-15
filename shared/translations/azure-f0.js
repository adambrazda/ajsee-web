import { MAX_TRANSLATION_SOURCE, MAX_TRANSLATION_OUTPUT } from './translation-limits.js';
// Isolated adapter contract. No production caller; no default transport,
// resource verifier or wired quota store. Configuration alone is NOT
// evidence of a free Azure resource. Do not wire until control-plane
// verification and shared quota reservation are wired and tested.
import { TRANSLATION_LANGUAGES } from './demand.js';
const SOURCE=new Set([...TRANSLATION_LANGUAGES,'fr','it','es','nl']);
const URL_BASE='https://api.cognitive.microsofttranslator.com/translate';
export function createAzureF0Translator({verifyFreeResource,reserveFreeCharacters,fetchImpl,timeoutMs=8000}={}){
 if(typeof verifyFreeResource!=='function'||typeof reserveFreeCharacters!=='function'||typeof fetchImpl!=='function'||
   !Number.isInteger(timeoutMs)||timeoutMs<100||timeoutMs>15000)throw Error('Missing isolated F0 verification or transport');
 return {engine:'azure-translator-f0-v3',async translate(job){
   const {sourceLanguage,targetLanguage,sourceText}=job||{};
   if(!SOURCE.has(sourceLanguage)||!TRANSLATION_LANGUAGES.includes(targetLanguage)||sourceLanguage===targetLanguage||
      typeof sourceText!=='string'||!sourceText.trim()||sourceText.length>MAX_TRANSLATION_SOURCE||/[<>\u0000-\u001f\u007f]/.test(sourceText))throw Error('Invalid translation input');
   // The verifier must obtain current SKU and the key for that SAME dedicated
   // resource using trusted server-side control-plane evidence, never browser inputs.
   const proof=await verifyFreeResource();
   if(proof?.sku!=='F0'||proof.kind!=='TextTranslation'||typeof proof.key!=='string'||!proof.key.trim()||
     typeof proof.region!=='string'||!/^[a-z0-9-]{2,40}$/.test(proof.region))throw Error('Free resource not verified');
   // Reserve conservatively by UTF-16 length. Caller implements atomic
   // shared monthly AND daily caps; no refund on ambiguous transport errors.
   if(await reserveFreeCharacters({characters:sourceText.length})!==true)throw Error('Free quota unavailable');
   const url=new URL(URL_BASE);
   url.search=new URLSearchParams({'api-version':'3.0',from:sourceLanguage,to:targetLanguage,textType:'plain'}).toString();
   let response;
   const controller=new AbortController();
   let timer;
   try{
    const work=async()=>{
      const res=await fetchImpl(url,{method:'POST',redirect:'error',signal:controller.signal,headers:{
       'Content-Type':'application/json','Ocp-Apim-Subscription-Key':proof.key,'Ocp-Apim-Subscription-Region':proof.region
      },body:JSON.stringify([{Text:sourceText}])});
      if(!res?.ok)throw Error('Translator unavailable');
      const body=await res.text();
      if(typeof body!=='string'||body.length>300000)throw Error('Invalid translator response');
      return JSON.parse(body);
    };
    response=await Promise.race([work(),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('Translator deadline'));},timeoutMs);})]);
   }catch{throw Error('F0 translation unavailable');}
   finally{clearTimeout(timer);}
   const translated=response?.[0]?.translations?.[0];
   if(!Array.isArray(response)||response.length!==1||response[0]?.translations?.length!==1||translated?.to!==targetLanguage||
      typeof translated.text!=='string'||!translated.text.trim()||translated.text.trim().length>MAX_TRANSLATION_OUTPUT||
      /[<>\u0000-\u001f\u007f]/.test(translated.text)||translated.text.trim()===sourceText.trim())throw Error('Invalid F0 translation response');
   return translated.text.trim();
 }};
}
