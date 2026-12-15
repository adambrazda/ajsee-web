// Server-only Azure ARM verification. No environment reads or implicit transport.
// A configured key is accepted only if it matches the live dedicated F0 account.
import { timingSafeEqual } from 'node:crypto';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const API='2025-06-01';
const keyOk=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{16,512}$/.test(x);
const safeId=x=>typeof x==='string'&&UUID.test(x);
const secretOk=x=>typeof x==='string'&&x.length>=8&&x.length<=512&&!/\s/.test(x);
const equal=(a,b)=>keyOk(a)&&keyOk(b)&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
export function createAzureF0Verifier({tenantId,clientId,clientSecret,subscriptionId,key,region,fetchImpl,timeoutMs=2500}={}){
 if(![tenantId,clientId,subscriptionId].every(safeId)||!secretOk(clientSecret)||!keyOk(key)||region!=='northeurope'||
   typeof fetchImpl!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<100||timeoutMs>5000)throw Error('Missing Azure verification configuration');
 const resourceId='/subscriptions/'+subscriptionId+'/resourceGroups/ajsee-services/providers/Microsoft.CognitiveServices/accounts/ajsee-translator';
 const base='https://management.azure.com'+resourceId;
 const request=async(url,init)=>{
  const controller=new AbortController();let timer;
  try{
   return await Promise.race([(async()=>{
    const r=await fetchImpl(url,{...init,redirect:'error',signal:controller.signal});
    if(!r?.ok)throw Error('Azure response unavailable');
    const body=await r.text();
    if(typeof body!=='string'||body.length>65536)throw Error('Azure response invalid');
    return JSON.parse(body);
   })(),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('Azure verification deadline'));},timeoutMs);})]);
  }finally{clearTimeout(timer);}
 };
 return async()=>{
  try{
   const token=await request('https://login.microsoftonline.com/'+tenantId+'/oauth2/v2.0/token',{
    method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({
     client_id:clientId,client_secret:clientSecret,grant_type:'client_credentials',scope:'https://management.azure.com/.default'
    }).toString()
   });
   if(token?.token_type?.toLowerCase()!=='bearer'||typeof token.access_token!=='string'||!/^[A-Za-z0-9_.-]{16,32768}$/.test(token.access_token))throw Error('Azure token invalid');
   const headers={Authorization:'Bearer '+token.access_token};
   const getAccount=()=>request(base+'?api-version='+API,{method:'GET',headers});
   const valid=account=>typeof account?.id==='string'&&account.id.toLowerCase()===resourceId.toLowerCase()&&
    account.type?.toLowerCase()==='microsoft.cognitiveservices/accounts'&&account.kind==='TextTranslation'&&
    account.sku?.name==='F0'&&account.location===region&&account.properties?.provisioningState==='Succeeded'&&account.properties?.disableLocalAuth!==true;
   if(!valid(await getAccount()))throw Error('Azure account is not verified F0');
   const keys=await request(base+'/listKeys?api-version='+API,{method:'POST',headers});
   if(!equal(key,keys?.key1)&&!equal(key,keys?.key2))throw Error('Azure key does not match');
   // Recheck immediately after key validation to narrow, not eliminate,
   // the management/data-plane race. No cached SKU or token.
   if(!valid(await getAccount()))throw Error('Azure account changed');
   return {sku:'F0',kind:'TextTranslation',key,region};
  }catch{throw Error('Azure F0 verification unavailable');}
 };
}
