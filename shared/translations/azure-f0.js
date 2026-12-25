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
 const execute=async({targetLanguage,sourceLanguage,texts})=>{
   const proof=await verifyFreeResource();
   if(proof?.sku!=='F0'||proof.kind!=='TextTranslation'||typeof proof.key!=='string'||!proof.key.trim()||
     typeof proof.region!=='string'||!/^[a-z0-9-]{2,40}$/.test(proof.region))throw Error('Free resource not verified');
   if(await reserveFreeCharacters({characters:texts.reduce((sum,text)=>sum+text.length,0)})!==true)throw Error('Free quota unavailable');
   const url=new URL(URL_BASE);
   url.search=new URLSearchParams({'api-version':'3.0',...(sourceLanguage?{from:sourceLanguage}:{}),to:targetLanguage,textType:'plain'}).toString();
   const controller=new AbortController();
   let timer;
   try{
    const work=async()=>{
      const res=await fetchImpl(url,{method:'POST',redirect:'error',signal:controller.signal,headers:{
       'Content-Type':'application/json','Ocp-Apim-Subscription-Key':proof.key,'Ocp-Apim-Subscription-Region':proof.region
      },body:JSON.stringify(texts.map(Text=>({Text})))});
      if(!res?.ok)throw Error('Translator unavailable');
      const body=await res.text();
      if(typeof body!=='string'||body.length>300000)throw Error('Invalid translator response');
      return JSON.parse(body);
    };
    return await Promise.race([work(),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('Translator deadline'));},timeoutMs);})]);
   }catch{throw Error('F0 translation unavailable');}
   finally{clearTimeout(timer);}
 };
 return {engine:'azure-translator-f0-v3',async translate(job){
   const {sourceLanguage,targetLanguage,sourceText}=job||{};
   if(!SOURCE.has(sourceLanguage)||!TRANSLATION_LANGUAGES.includes(targetLanguage)||sourceLanguage===targetLanguage||
      typeof sourceText!=='string'||!sourceText.trim()||sourceText.length>MAX_TRANSLATION_SOURCE||/[<>\u0000-\u001f\u007f]/.test(sourceText))throw Error('Invalid translation input');
   const response=await execute({targetLanguage,sourceLanguage,texts:[sourceText]});
   const translated=response?.[0]?.translations?.[0];
   if(!Array.isArray(response)||response.length!==1||response[0]?.translations?.length!==1||translated?.to!==targetLanguage||
      typeof translated.text!=='string'||!translated.text.trim()||translated.text.trim().length>MAX_TRANSLATION_OUTPUT||
      /[<>\u0000-\u001f\u007f]/.test(translated.text)||translated.text.trim()===sourceText.trim())throw Error('Invalid F0 translation response');
   return translated.text.trim();
 },
 // Paragraphs of several descriptions in one request. The source language is
 // detected per paragraph: Czech listings also carry English or Slovak texts.
 async translateTexts({texts,targetLanguage}={}){
   if(!TRANSLATION_LANGUAGES.includes(targetLanguage)||!Array.isArray(texts)||texts.length<1||texts.length>1000||
     texts.some(text=>typeof text!=='string'||!text.trim()||/[<>\u0000-\u001f\u007f]/.test(text))||
     texts.reduce((sum,text)=>sum+text.length,0)>MAX_TRANSLATION_SOURCE)throw Error('Invalid translation input');
   const response=await execute({targetLanguage,texts});
   if(!Array.isArray(response)||response.length!==texts.length)throw Error('Invalid F0 translation response');
   return response.map((item,i)=>{
     if(item?.detectedLanguage?.language===targetLanguage)return texts[i];
     const translated=item?.translations?.[0],text=typeof translated?.text==='string'?translated.text.trim():'';
     if(item?.translations?.length!==1||translated.to!==targetLanguage||!text||text.length>MAX_TRANSLATION_OUTPUT||/[<>\u0000-\u001f\u007f]/.test(text))throw Error('Invalid F0 translation response');
     return text;
   });
 },
 async translateSegments({segments,targetLanguage}={}){
   if(!TRANSLATION_LANGUAGES.includes(targetLanguage)||!Array.isArray(segments)||segments.length<1||segments.length>2||
     segments.some(s=>!TRANSLATION_LANGUAGES.includes(s?.language)||typeof s.text!=='string'||!s.text.trim()||s.text.trim()!==s.text||/[<>\u0000-\u001f\u007f]/.test(s.text))||
     segments.reduce((sum,s)=>sum+s.text.length,0)>5000)throw Error('Invalid field translation input');
   const pending=segments.filter(s=>s.language!==targetLanguage);
   if(!pending.length)throw Error('No field translation needed');
   // Omit from for per-item autodetection; no separate paid detect request.
   const response=await execute({targetLanguage,texts:pending.map(s=>s.text)});
   if(!Array.isArray(response)||response.length!==pending.length)throw Error('Invalid field translation response');
   const outputs=response.map((r,i)=>{
     const detected=r?.detectedLanguage,t=r?.translations?.[0];
     if(detected?.language!==pending[i].language||typeof detected.score!=='number'||!Number.isFinite(detected.score)||detected.score<0.85||detected.score>1||
       r?.translations?.length!==1||t?.to!==targetLanguage||typeof t.text!=='string'||!t.text.trim()||t.text.trim()===pending[i].text||
       t.text.length>MAX_TRANSLATION_OUTPUT||/[<>\u0000-\u001f\u007f]/.test(t.text))throw Error('Invalid field translation response');
     return t.text.trim();
   });
   let cursor=0;
   const result=segments.map(s=>s.language===targetLanguage?s.text:outputs[cursor++]).join(' — ');
   if(result.length>MAX_TRANSLATION_OUTPUT)throw Error('Invalid field translation response');
   return result;
 }
 };
}
