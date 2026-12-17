// Read-only production operator diagnostic. No translation or storage imports.
import { getUser, verifyRequestOrigin } from '@netlify/identity';
import { createAzureF0Verifier } from '../../shared/translations/azure-f0-verify.js';
const origin='https://ajsee.cz';
const path='/api/ate-verify-f0';
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff'};
const reply=(status,data)=>new Response(JSON.stringify(data),{status,headers});
export function createProductionF0Diagnostic({getUserFn=getUser,verifyOriginFn=verifyRequestOrigin,readEnv=n=>process.env[n],fetchImpl=globalThis.fetch}={}){
 return async(request,context)=>{
  const url=new URL(request.url);
  const deploy=context?.deploy;
  if(url.origin!==origin||url.pathname!==path||url.search||context?.site?.name!=='ajsee-demo'||deploy?.context!=='production'||deploy.published!==true||! /^[a-zA-Z0-9_-]{12,80}$/.test(deploy.id||''))return reply(404,{error:'not-found'});
  if(request.method!=='POST')return reply(405,{error:'method-not-allowed'});
  if(request.headers.get('origin')!==origin||request.headers.get('sec-fetch-site')==='cross-site'||request.body!==null||request.headers.get('x-ajsee-deploy-id')!==deploy.id||request.headers.get('x-ajsee-verify-f0')!=='arm-only')return reply(403,{error:'invalid-request'});
  try{
   verifyOriginFn(request);
   const user=await getUserFn();
   if(!user?.roles?.includes('admin'))return reply(403,{error:'forbidden'});
  }catch{return reply(403,{error:'forbidden'});}
  if(readEnv('AJSEE_ATE_F0_DIAGNOSTIC')!=='true')return reply(404,{error:'not-found'});
  if(readEnv('AJSEE_TRANSLATION_ENABLED')!=='false'||['AJSEE_ATE_DEMAND_ENABLED','AJSEE_ATE_MIGRATE_V2','VITE_GTM_ENABLED','VITE_META_CONSENT_REQUIRED'].some(n=>! [undefined,null,'','false'].includes(readEnv(n))))return reply(409,{error:'unsafe-configuration'});
  try{
   const armOnly=(address,init)=>{
    const u=new URL(address);
    if(u.protocol!=='https:'||!['login.microsoftonline.com','management.azure.com'].includes(u.host))throw Error('Forbidden transport');
    return fetchImpl(address,{...init,redirect:'error'});
   };
   const verify=createAzureF0Verifier({tenantId:readEnv('AZURE_TENANT_ID'),clientId:readEnv('AZURE_CLIENT_ID'),clientSecret:readEnv('AZURE_CLIENT_SECRET'),subscriptionId:readEnv('AZURE_SUBSCRIPTION_ID'),key:readEnv('AZURE_TRANSLATOR_KEY'),region:readEnv('AZURE_TRANSLATOR_REGION'),fetchImpl:armOnly});
   await verify();
   return reply(200,{ok:true,sku:'F0',region:'northeurope',kind:'TextTranslation',keyMatches:true,translationCalls:0,deployId:deploy.id});
  }catch{return reply(503,{error:'azure-verification-unavailable',translationCalls:0});}
 };
}
export default createProductionF0Diagnostic();
export const config={path:'/api/ate-verify-f0'};
