// Server-only admission. Reuse existing Upstash credentials, not TM quota
// counters or its optional off switch. Redis owns the window and expires keys.
import {createHmac} from 'node:crypto';
import {isIP} from 'node:net';
import {withRequestDeadline} from '../src/provider-request.js';

export const APPLICATION_LIMITS=Object.freeze({translation:10,sitemapCandidate:12});
export const APPLICATION_RATE_SCRIPT=`
local raw = redis.call('GET', KEYS[1])
if not raw then
  redis.call('SET', KEYS[1], 1, 'PX', 60000)
  return {1, 60000}
end
local ttl = redis.call('PTTL', KEYS[1])
local count = tonumber(raw)
if not count or count < 1 or count % 1 ~= 0 or ttl < 0 or ttl > 60000 then
  return redis.error_reply('invalid rate counter')
end
if count >= tonumber(ARGV[1]) then return {0, ttl} end
redis.call('INCR', KEYS[1])
return {1, ttl}
`;

export function createApplicationRateLimiter({env=process.env,fetchImpl=globalThis.fetch,timeoutMs=700}={}){
 return async ({scope,ip,origin})=>{
  const unavailable=()=>Error('Application rate limiter unavailable');
  if(!Object.hasOwn(APPLICATION_LIMITS,scope)||typeof ip!=='string'||!isIP(ip))throw unavailable();
  try{
   const url=new URL(env.AJSEE_TM_QUOTA_REDIS_URL);
   const token=env.AJSEE_TM_QUOTA_REDIS_TOKEN;
   const site=new URL(origin);
   if(url.protocol!=='https:'||!/^([a-z0-9-]+)\.upstash\.io$/i.test(url.hostname)||url.port||url.username||url.password||url.search||url.hash||url.pathname!=='/'||
      typeof token!=='string'||!token.trim()||site.protocol!=='https:'||site.origin!==origin)throw unavailable();
   // Normalize IPv6 spelling and IPv4-mapped addresses. Only trusted context.ip
   // reaches here. No raw address, token or request fields enter the key.
   const canonical=isIP(ip)===6?new URL('http://['+ip+']/').hostname.slice(1,-1):ip;
   const mapped=/^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/.exec(canonical);
   const address=mapped?[parseInt(mapped[1],16)>>8,parseInt(mapped[1],16)&255,parseInt(mapped[2],16)>>8,parseInt(mapped[2],16)&255].join('.'):canonical;
   const digest=createHmac('sha256',token).update(JSON.stringify(['ajsee-app-rate-v1',scope,site.origin,address])).digest('hex');
   const key='ajsee:app:rate:v1:'+scope+':'+digest;
   const result=await withRequestDeadline(async signal=>{
    const response=await fetchImpl(url.origin,{method:'POST',redirect:'error',signal,headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(['EVAL',APPLICATION_RATE_SCRIPT,1,key,String(APPLICATION_LIMITS[scope])])});
    if(!response.ok)throw unavailable();
    const payload=await response.json();
    if(payload?.error)throw unavailable();
    return payload?.result;
   },timeoutMs);
   if(!Array.isArray(result)||result.length!==2||![0,1].includes(result[0])||!Number.isInteger(result[1])||result[1]<0||result[1]>60000)throw unavailable();
   return {allowed:result[0]===1,retryAfter:Math.max(1,Math.ceil(result[1]/1000))};
  }catch{throw unavailable();}
 };
}
