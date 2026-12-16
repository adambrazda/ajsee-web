import test from 'node:test';
import { CLIENT_LIMITS } from '../shared/ticketmaster-quota.js';
import { config as learningConfig } from '../netlify/functions/ai-search-learning.js';
import assert from 'node:assert/strict';
import {config as translationConfig} from '../netlify/functions/ate-translate.js';
import {config as sitemapConfig} from '../netlify/functions/sitemap-candidate.js';
import {createApplicationRateLimiter,APPLICATION_LIMITS,APPLICATION_RATE_SCRIPT} from '../shared/application-rate-limit.js';

import aiHandler, {
  config as aiConfig
} from '../netlify/functions/ai-event-search.js';

import ticketmasterEventsDefault, {
  legacyHandler as ticketmasterEventsHandler,
  config as ticketmasterEventsConfig
} from '../netlify/functions/ticketmasterEvents.js';

import ticketmasterCitySuggestDefault, {
  legacyHandler as ticketmasterCitySuggestHandler,
  config as ticketmasterCitySuggestConfig
} from '../netlify/functions/ticketmasterCitySuggest.js';

function assertRateLimit(
  config,
  {
    path,
    limit
  }
) {
  assert.equal(
    config?.path,
    path
  );

  assert.deepEqual(
    config?.rateLimit,
    {
      action:
        'rate_limit',

      windowLimit:
        limit,

      windowSize:
        60,

      aggregateBy: [
        'ip',
        'domain'
      ]
    }
  );
}

test(
  'AI Search has strict per-IP rate limiting',
  () => {
    assert.equal(
      typeof aiHandler,
      'function'
    );

    assertRateLimit(
      aiConfig,
      {
        path:
          '/api/ai-event-search',

        limit:
          6
      }
    );
  }
);

test(
  'Ticketmaster Events keeps legacy handler and exposes modern protected wrapper',
  () => {
    assert.equal(
      typeof ticketmasterEventsHandler,
      'function'
    );

    assert.equal(
      typeof ticketmasterEventsDefault,
      'function'
    );

    assert.equal(ticketmasterEventsConfig.path, '/.netlify/functions/ticketmasterEvents');
    assert.equal(ticketmasterEventsConfig.rateLimit, undefined);
    assert.equal(CLIENT_LIMITS.events, 60);
  }
);

test(
  'Ticketmaster City Suggest keeps legacy handler and exposes modern protected wrapper',
  () => {
    assert.equal(
      typeof ticketmasterCitySuggestHandler,
      'function'
    );

    assert.equal(
      typeof ticketmasterCitySuggestDefault,
      'function'
    );

    assert.equal(ticketmasterCitySuggestConfig.path, '/.netlify/functions/ticketmasterCitySuggest');
    assert.equal(ticketmasterCitySuggestConfig.rateLimit, undefined);
    assert.equal(CLIENT_LIMITS.cities, 30);
  }
);

test('AI keeps both platform rules within the Personal plan limit', () => {
  assert.equal(aiConfig.rateLimit.windowLimit, 6);
  assert.equal(learningConfig.rateLimit.windowLimit, 60);
  assert.equal([aiConfig, learningConfig, ticketmasterEventsConfig, ticketmasterCitySuggestConfig,translationConfig,sitemapConfig].filter(c=>c.rateLimit).length,2);
});


test('application counters share atomic Redis windows across instances, separate scopes and hosts and hide raw IP',async()=>{
 const env={AJSEE_TM_QUOTA_MODE:'off',AJSEE_TM_QUOTA_REDIS_URL:'https://fixture.upstash.io',AJSEE_TM_QUOTA_REDIS_TOKEN:'fixture-token-not-secret'};
 const counts=new Map();let calls=0;
 const fetchImpl=async(url,init)=>{
  calls++;assert.equal(url,'https://fixture.upstash.io');assert.equal(init.redirect,'error');assert.equal(init.headers.authorization,'Bearer '+env.AJSEE_TM_QUOTA_REDIS_TOKEN);
  const [command,script,n,key,limit]=JSON.parse(init.body);assert.equal(command,'EVAL');assert.equal(script,APPLICATION_RATE_SCRIPT);assert.equal(n,1);assert.match(key,/^ajsee:app:rate:v1:(translation|sitemapCandidate):[a-f0-9]{64}$/);assert.ok(!init.body.includes(env.AJSEE_TM_QUOTA_REDIS_TOKEN));assert.ok(!init.body.includes('192.0.2.10'));
  assert.match(script,/redis.call\('SET', KEYS\[1\], 1, 'PX', 60000\)/);const count=counts.get(key)||0;if(count>=Number(limit))return Response.json({result:[0,30001]});counts.set(key,count+1);return Response.json({result:[1,60000]});
 };
 assert.deepEqual(APPLICATION_LIMITS,{translation:10,sitemapCandidate:12});
 const one=createApplicationRateLimiter({env,fetchImpl}),two=createApplicationRateLimiter({env,fetchImpl});
 const input={scope:'translation',ip:'192.0.2.10',origin:'https://ajsee.cz'};
 const results=await Promise.all(Array.from({length:11},(_,i)=>(i%2?one:two)(input)));
 assert.equal(results.filter(x=>x.allowed).length,10);assert.deepEqual(results.find(x=>!x.allowed),{allowed:false,retryAfter:31});
 assert.equal((await one({...input,ip:'::ffff:192.0.2.10'})).allowed,false);
 assert.equal((await one({...input,ip:'192.0.2.11'})).allowed,true);
 assert.equal((await one({...input,scope:'sitemapCandidate'})).allowed,true);
 assert.equal((await one({...input,origin:'https://deploy-preview-380--ajsee-demo.netlify.app'})).allowed,true);
 assert.equal(calls,15);
 const diagnostic={...input,scope:'sitemapCandidate'};
 const remaining=await Promise.all(Array.from({length:12},(_,i)=>(i%2?one:two)(diagnostic)));
 assert.equal(remaining.filter(x=>x.allowed).length,11);
 assert.equal(remaining.filter(x=>!x.allowed).length,1);
});
test('application admission fails closed without trusted IP, valid configuration or an exact bounded Redis reply',async()=>{
 const env={AJSEE_TM_QUOTA_REDIS_URL:'https://fixture.upstash.io',AJSEE_TM_QUOTA_REDIS_TOKEN:'fixture-token-not-secret'};
 const input={scope:'translation',ip:'192.0.2.10',origin:'https://ajsee.cz'};
 for(const bad of [{...input,ip:undefined},{...input,ip:'unknown'},{...input,scope:'other'},{...input,origin:'http://ajsee.cz'}])await assert.rejects(createApplicationRateLimiter({env,fetchImpl:()=>assert.fail('transport')})(bad),/unavailable/);
 for(const badEnv of [{},{...env,AJSEE_TM_QUOTA_REDIS_URL:'https://evil.example'},{...env,AJSEE_TM_QUOTA_REDIS_URL:'https://fixture.upstash.io/path'}])await assert.rejects(createApplicationRateLimiter({env:badEnv,fetchImpl:()=>assert.fail('transport')})(input),/unavailable/);
 for(const respond of [()=>{throw Error('secret')},()=>new Response('',{status:503}),()=>Response.json({error:'secret'}),()=>Response.json({result:[1,60001]}),()=>Response.json({result:[true,60000]}),()=>Response.json({result:[0,-1]})]){
  let calls=0;await assert.rejects(createApplicationRateLimiter({env,fetchImpl:async()=>{calls++;return respond();}})(input),{message:'Application rate limiter unavailable'});assert.equal(calls,1);
 }
 let calls=0;await assert.rejects(createApplicationRateLimiter({env,timeoutMs:10,fetchImpl:()=>{calls++;return new Promise(()=>{});}})(input),/unavailable/);assert.equal(calls,1);
});
