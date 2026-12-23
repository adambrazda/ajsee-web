import test from 'node:test';
import assert from 'node:assert/strict';
import { createReviewRateLimiter, cleanRateStore, RATE_STORE, WINDOW_MS } from '../shared/review-rate-limit.js';
import { createModernReviewEngagementHandler, config } from '../netlify/functions/review-engagement.js';
import { createRateRetention } from '../netlify/functions/review-rate-retention.js';
const secret = 'test-secret-not-a-real-secret-123456789';
const scope = 'review-engagement-v1';
const ip = '192.0.2.1';
function fixture() {
  const stores = new Map();
  let time = 6000000, revision = 0;
  const getStoreFn = ({name, consistency}) => {
    assert.equal(consistency,'strong');
    if (!stores.has(name)) stores.set(name,new Map());
    const map = stores.get(name);
    return {
      async getWithMetadata(key,opts={}) {const row=map.get(key);return row?{...row,data:opts.type==='text'?JSON.stringify(row.data):row.data}:null;},
      async set(key,body,options) {return this.setJSON(key,JSON.parse(body),options);},
      async setJSON(key,data,options) {
        const previous = map.get(key);
        if (options.onlyIfNew ? previous : previous?.etag !== options.onlyIfMatch) return {modified:false};
        map.set(key,{data,metadata:options.metadata,etag:String(++revision)});
        return {modified:true,etag:String(revision)};
      },
      async list({prefix}) { return {blobs:[...map.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key}))}; },
      async delete(key) { map.delete(key); }
    };
  };
  const make = () => createReviewRateLimiter({getStoreFn,env:{REVIEW_ENGAGEMENT_SALT:secret},now:()=>time});
  return {stores,getStoreFn,make,advance:ms=>time+=ms,now:()=>time};
}
test('shared limit is 60 per minute, resets and isolates preview and client',async()=>{
  const f=fixture(), a=f.make(),b=f.make();
  for(let i=0;i<60;i++) assert.equal((await (i%2?a:b)({scope,ip})).allowed,true);
  assert.deepEqual(await a({scope,ip}),{allowed:false,retryAfter:60});
  assert.equal((await a({scope,ip:'192.0.2.2'})).allowed,true);
  assert.equal((await a({scope:scope+'-preview-329',ip})).allowed,true);
  const keys=[...f.stores.get(RATE_STORE).keys()];
  assert.equal(keys.length,2);
  assert.ok(keys.every(k=>!k.includes(ip)&&/^minute\/\d+\/[a-f0-9]{64}$/.test(k)));
  assert.equal(f.stores.get(RATE_STORE).get(keys[0]).data.count,60);
  f.advance(WINDOW_MS);
  assert.equal((await a({scope,ip})).allowed,true);
  assert.notEqual([...f.stores.get(RATE_STORE).keys()].at(-1).split('/')[2],keys[0].split('/')[2]);
});
test('concurrent increments do not exceed the limit',async()=>{
  const f=fixture(),a=f.make(),b=f.make();
  for(let i=0;i<55;i++) await a({scope,ip});
  const result=await Promise.all(Array.from({length:20},(_,i)=>(i%2?a:b)({scope,ip})));
  assert.equal(result.filter(x=>x.allowed).length,5);
  assert.equal((await a({scope,ip})).allowed,false);
});
test('modern API uses trusted context IP on both paths, blocks writes before handler',async(t)=>{
  const previous=process.env.AJSEE_PROTECTED_WRITE_MODE;
  t.after(()=>{if(previous===undefined)delete process.env.AJSEE_PROTECTED_WRITE_MODE;else process.env.AJSEE_PROTECTED_WRITE_MODE=previous;});
  process.env.AJSEE_PROTECTED_WRITE_MODE='active';
  let called=0, seen=[];
  const h=createModernReviewEngagementHandler({
    rateLimiter:async v=>{seen.push(v);return {allowed:false,retryAfter:12}},
    legacyHandler:async()=>{called++;return {statusCode:200,body:'{}'}}
  });
  for(const path of config.path){
    const res=await h(new Request('https://deploy-preview-329--ajsee-demo.netlify.app'+path,{
      method:'POST',headers:{'x-forwarded-for':'203.0.113.1','x-forwarded-host':'ajsee.cz'},body:'{}'
    }),{ip});
    assert.equal(res.status,429);assert.equal(res.headers.get('retry-after'),'12');
  }
  assert.equal(called,0);
  assert.deepEqual(seen,[{scope:scope+'-preview-329',ip},{scope:scope+'-preview-329',ip}]);
  assert.equal('rateLimit' in config,false);
});
test('storage failure fails closed and never reaches engagement handler',async()=>{
  const h=createModernReviewEngagementHandler({
    rateLimiter:async()=>{throw Error('unavailable')},
    legacyHandler:async()=>{assert.fail('engagement handler must not run')}
  });
  const response=await h(new Request('https://ajsee.cz/api/review-engagement'),{ip});
  assert.equal(response.status,503);
});
test('retention only deletes expired rate buckets and never touches engagement stores',async()=>{
  const f=fixture(),a=f.make();
  await a({scope,ip});await a({scope:scope+'-preview-329',ip});
  const historic=f.getStoreFn({name:scope,consistency:'strong'});
  await historic.setJSON('reads/article/old',{count:1},{onlyIfNew:true});
  f.advance(62*WINDOW_MS);await a({scope,ip});
  const run=createRateRetention({getStoreFn:f.getStoreFn,listStoresFn:async()=>({stores:[...f.stores.keys()]}),now:f.now});
  await run(null,{deploy:{context:'deploy-preview',published:true}});
  assert.equal(f.stores.get(RATE_STORE).size,2);
  await run(null,{deploy:{context:'production',published:true}});
  assert.equal(f.stores.get(RATE_STORE).size,1);
  assert.equal(f.stores.get(RATE_STORE+'-preview-329').size,0);
  assert.equal(f.stores.get(scope).size,1);
});

test('two simultaneous requests from one visitor are both admitted and both counted',async()=>{
  const f=fixture(),a=f.make(),b=f.make();
  const result=await Promise.all([a({scope,ip}),b({scope,ip})]);
  assert.deepEqual(result.map(x=>x.allowed),[true,true]);
  assert.equal([...f.stores.get(RATE_STORE).values()][0].data.count,2);
});

test('storage outage is not retried or admitted; own lost acknowledgement recovers',async()=>{
 for(const mode of ['before','lost']){
  const f=fixture();let writes=0;
  const getStoreFn=opts=>{const store=f.getStoreFn(opts),original=store.set.bind(store);store.set=async(...args)=>{writes++;if(mode==='before')throw Error('offline');await original(...args);return {modified:false};};return store;};
  const limiter=createReviewRateLimiter({getStoreFn,env:{REVIEW_ENGAGEMENT_SALT:secret},now:f.now});
  assert.equal((await limiter({scope,ip})).allowed,mode==='lost');assert.equal(writes,1);
 }
});

test('HOLD blocks POST before limiter and preserves rate-limited GET',async(t)=>{
  const previous=process.env.AJSEE_PROTECTED_WRITE_MODE;
  t.after(()=>{if(previous===undefined)delete process.env.AJSEE_PROTECTED_WRITE_MODE;else process.env.AJSEE_PROTECTED_WRITE_MODE=previous;});
  process.env.AJSEE_PROTECTED_WRITE_MODE='hold';
  let calls=0, reads=0, allow=true;
  const h=createModernReviewEngagementHandler({
    rateLimiter:async()=>{calls++;return {allowed:allow,retryAfter:12}},
    legacyHandler:async(event)=>{assert.equal(event.httpMethod,'GET');reads++;return {statusCode:200,body:'{}'}}
  });
  const url='https://ajsee.cz/api/review-engagement';
  assert.equal((await h(new Request(url,{method:'POST',body:'{}'}),{ip})).status,503);
  assert.equal(calls,0);assert.equal(reads,0);
  assert.equal((await h(new Request(url),{ip})).status,200);
  assert.equal(calls,1);assert.equal(reads,1);
  allow=false;
  assert.equal((await h(new Request(url),{ip})).status,429);
  assert.equal(calls,2);assert.equal(reads,1);
});
