// Temporary read-only operator diagnostic for PR 377. Never translates.
import { getUser, verifyRequestOrigin } from '@netlify/identity';
import { createAzureF0Verifier } from '../../shared/translations/azure-f0-verify.js';
const origin='https://deploy-preview-377--ajsee-demo.netlify.app';
const path='/api/translation-verify-preview';
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff'};
const reply=(status,data)=>new Response(JSON.stringify(data),{status,headers});
export function createTranslationVerifyPreview({getUserFn=getUser,verifyOriginFn=verifyRequestOrigin,readEnv=name=>process.env[name],fetchImpl=globalThis.fetch}={}){
 return async (request,context)=>{
  const url=new URL(request.url);
  if(url.origin!==origin||url.pathname!==path||url.search||context?.deploy?.context!=='deploy-preview'||context?.site?.name!=='ajsee-demo'||context?.deploy?.published!==false)return reply(404,{error:'not-found'});
  if(request.method!=='POST')return reply(405,{error:'method-not-allowed'});
  if(request.headers.get('origin')!==origin||request.headers.get('sec-fetch-site')==='cross-site'||request.body!==null)return reply(403,{error:'invalid-request'});
  try{
   verifyOriginFn(request);
   const user=await getUserFn();
   if(!user?.roles?.includes('admin'))return reply(403,{error:'forbidden'});
  }catch{return reply(403,{error:'forbidden'});}
  if(readEnv('AJSEE_TRANSLATION_ENABLED')!=='false')return reply(409,{error:'translation-must-remain-disabled'});
  try{
   const verify=createAzureF0Verifier({tenantId:readEnv('AZURE_TENANT_ID'),clientId:readEnv('AZURE_CLIENT_ID'),clientSecret:readEnv('AZURE_CLIENT_SECRET'),subscriptionId:readEnv('AZURE_SUBSCRIPTION_ID'),key:readEnv('AZURE_TRANSLATOR_KEY'),region:readEnv('AZURE_TRANSLATOR_REGION'),fetchImpl});
   await verify();
   return reply(200,{ok:true,sku:'F0',region:'northeurope',kind:'TextTranslation',keyMatches:true,translationEnabled:false,translationCalls:0});
  }catch{return reply(503,{error:'azure-verification-unavailable',translationCalls:0});}
 };
}
export default createTranslationVerifyPreview();
export const config={path:'/api/translation-verify-preview'};
