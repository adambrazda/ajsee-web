// Reuse the already configured Redis service, not Ticketmaster's counters or
// its enable flag. One atomic expiring window per trusted client, across deploys.
import {createHmac} from 'node:crypto';
import {isIP} from 'node:net';
import {withRequestDeadline} from '../../src/provider-request.js';
import {CLIENT_RATE_SCRIPT,REDIS_TIMEOUT_MS} from '../ticketmaster-quota.js';

export const ATE_RATE_LIMIT=10;
export async function checkCatalogDemandRate({ip},{env=process.env,fetchImpl=globalThis.fetch,signal}={}){
 const fail=()=>new Error('Translation rate limiter unavailable');
 try{
  const url=new URL(env.AJSEE_TM_QUOTA_REDIS_URL),token=env.AJSEE_TM_QUOTA_REDIS_TOKEN;
  if(url.protocol!=='https:'||!(/^[a-z0-9-]+\.upstash\.io$/i.test(url.hostname))||
    url.port||url.username||url.password||url.search||url.hash||url.pathname!=='/'||
    typeof token!=='string'||!token.trim()||typeof ip!=='string'||!isIP(ip)||signal?.aborted)throw fail();
  // Canonicalize IPv6, including IPv4-mapped addresses, to prevent aliases.
  let address=isIP(ip)===6?new URL('http://['+ip+']/').hostname.slice(1,-1):ip;
  const mapped=address.match(/^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/);
  if(mapped){const a=parseInt(mapped[1],16),b=parseInt(mapped[2],16);address=[a>>8,a&255,b>>8,b&255].join('.');}
  const hash=createHmac('sha256',token).update('ajsee-ate-demand-v1:'+address).digest('hex');
  const key='ajsee:ate:demand:v1:'+hash;
  const result=await withRequestDeadline(async deadline=>{
   const response=await fetchImpl(url.origin,{method:'POST',redirect:'error',
    signal:signal?AbortSignal.any([deadline,signal]):deadline,
    headers:{authorization:'Bearer '+token,'content-type':'application/json'},
    body:JSON.stringify(['EVAL',CLIENT_RATE_SCRIPT,1,key,String(ATE_RATE_LIMIT)])});
   if(!response.ok)throw fail();
   const body=await response.json();
   if(body.error)throw fail();
   return body.result;
  },REDIS_TIMEOUT_MS);
  if(signal?.aborted||!Array.isArray(result)||result.length!==3||
   !Number.isSafeInteger(result[2])||result[2]<0||result[2]>60000||
   !((result[0]===1&&result[1]==='granted')||(result[0]===0&&result[1]==='client')))throw fail();
  return {allowed:result[0]===1,retryAfter:Math.max(1,Math.ceil(result[2]/1000))};
 }catch{throw fail();}
}
