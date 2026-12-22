import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { createReviewEngagementHandler, createModernReviewEngagementHandler } from '../netlify/functions/review-engagement.js';
import { initReviewReactions } from '../src/review-reactions.js';
import { CONSENT_KEY } from '../src/utils/analytics-config.js';
const slug='test-review', oldId='rv_12345678901234567890123456789012';
const secret='test-secret-not-a-real-secret-123456789';
const token='rd_'+'a'.repeat(32);
const legacyHash=(salt,id)=>createHash('sha256').update(salt+':'+id).digest('hex');
function fixture(env={REVIEW_ENGAGEMENT_SALT:secret,NETLIFY_SITE_ID:'legacy-site'}){
  const map=new Map(), metadata=new Map();
  const store={
    async list({prefix}){return {blobs:[...map.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key}))}},
    async getMetadata(key){return map.has(key)?{metadata:{}}:null},
    async getWithMetadata(key,opts={}){return map.has(key)?{data:opts.type==='text'?JSON.stringify(map.get(key)):map.get(key),metadata:metadata.get(key)||{},etag:'etag-'+key}:null},
    async set(key,body,opts){if(opts.onlyIfNew&&map.has(key))return {modified:false};map.set(key,JSON.parse(body));metadata.set(key,opts.metadata);return {modified:true,etag:'etag-'+key}},
    async delete(key){map.delete(key)}
  };
  const handler=createReviewEngagementHandler({getStoreFn:()=>store,env});
  const call=async(method,body={},id='')=>{
    const response=await handler({httpMethod:method,headers:id?{'x-ajsee-visitor-id':id}:{},queryStringParameters:{slug},body:JSON.stringify({slug,...body})});
    return {status:response.statusCode,...JSON.parse(response.body)};
  };
  return {map,call,store};
}
test('anonymous reads retain historical counts and deduplicate a retried token',async()=>{
  const {map,call}=fixture();
  map.set('reads/'+slug+'/'+legacyHash('legacy-site',oldId),{createdAt:'old'});
  map.set('likes/'+slug+'/'+legacyHash('legacy-site',oldId),{createdAt:'old'});
  assert.equal((await call('GET')).qualifiedReads,1);
  const first=await call('POST',{action:'qualified_read',readToken:token});
  assert.equal(first.qualifiedReads,2);assert.equal(first.likes,1);assert.equal(first.likedByVisitor,false);
  const retry=await call('POST',{action:'qualified_read',readToken:token});
  assert.equal(retry.modified,false);assert.equal(retry.qualifiedReads,2);
  assert.equal((await call('POST',{action:'qualified_read',visitorId:oldId,readToken:token})).status,400);
  assert.equal((await call('POST',{action:'qualified_read'})).status,400);
  assert.equal((await call('GET',{},oldId)).likedByVisitor,true);
});
test('legacy reactions remain removable; new likes use explicit HMAC',async()=>{
  const {map,call}=fixture();
  for(const salt of ['legacy-site','ajsee-review-engagement-v1',secret]){
    const id=oldId+salt.slice(0,3);
    const key='likes/'+slug+'/'+legacyHash(salt,id);
    map.set(key,{createdAt:'old'});
    assert.equal((await call('GET',{},id)).likedByVisitor,true);
    assert.equal((await call('POST',{action:'like',visitorId:id})).modified,false);
    assert.equal((await call('POST',{action:'unlike',visitorId:id})).modified,true);
    assert.equal(map.has(key),false);
  }
  const id='rr_'+'b'.repeat(32);
  assert.equal((await call('POST',{action:'like',visitorId:id})).modified,true);
  const hash=createHmac('sha256',secret).update('reaction-v2:'+slug+':'+id).digest('hex');
  assert.ok(map.has('likes/'+slug+'/'+hash));
  assert.equal((await call('POST',{action:'like',visitorId:id})).modified,false);
  assert.equal((await call('POST',{action:'unlike',visitorId:id})).likes,0);
});
test('missing secret blocks new likes but preserves reads and legacy removal',async()=>{
  const {map,call}=fixture({NETLIFY_SITE_ID:'legacy-site'});
  map.set('likes/'+slug+'/'+legacyHash('legacy-site',oldId),{});
  assert.equal((await call('GET',{},oldId)).likedByVisitor,true);
  assert.equal((await call('POST',{action:'unlike',visitorId:oldId})).status,200);
  assert.equal((await call('POST',{action:'like',visitorId:'rr_'+'b'.repeat(32)})).status,503);
  assert.equal((await call('POST',{action:'qualified_read',readToken:token})).status,200);
});
test('browser creates ID only on click; read neither transmits ID nor resets like',async()=>{
  const dom=new JSDOM('<html lang="en"><body><article class="review-detail" data-review-slug="test-review"><div class="review-content">Text</div><div class="review-engagement"><div class="review-engagement__content"></div><div class="review-engagement__actions"></div><p class="review-engagement__status"></p></div></article></body></html>',{url:'https://ajsee.cz/reviews/test-review/',pretendToBeVisual:true});
  const win=dom.window,requests=[],events=[];
  const old=Object.fromEntries(['window','document','fetch'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
  let tick;
  win.setInterval=fn=>{tick=fn;return 1};win.clearInterval=()=>{};
  win.gtag=(...args)=>events.push(args);
  let likes=3,reads=4,liked=false;
  const fetch=async(url,options)=>{
    const body=options.body?JSON.parse(options.body):null;
    requests.push({body,headers:options.headers});
    if(body?.action==='like'){liked=true;likes++;}
    if(body?.action==='unlike'){liked=false;likes--;}
    if(body?.action==='qualified_read')reads++;
    return {ok:true,json:async()=>({likes,qualifiedReads:reads,likedByVisitor:body?.action==='qualified_read'?false:liked,modified:true})};
  };
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  try{
    for(const [key,value] of Object.entries({window:win,document:win.document,fetch}))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
    const button=initReviewReactions();await flush();
    assert.equal(win.localStorage.length,0);
    assert.equal(requests[0].headers.has('X-AJSEE-Visitor-ID'),false);
    button.click();await flush();
    const id=win.localStorage.getItem('ajsee.review.visitor.v1:'+slug);
    assert.match(id,/^rr_/);
    assert.equal(button.getAttribute('aria-pressed'),'true');
    for(let i=0;i<30;i++)tick();
    await flush();
    const read=requests.find(r=>r.body?.action==='qualified_read').body;
    assert.match(read.readToken,/^rd_/);
    assert.equal('visitorId' in read,false);
    assert.equal(win.localStorage.length,1);
    assert.equal(button.getAttribute('aria-pressed'),'true');
    assert.equal(events.length,0);
    win.localStorage.setItem(CONSENT_KEY,JSON.stringify({analytics:true}));
    button.click();await flush();
    assert.equal(events.filter(e=>e[1]==='review_like_toggle').length,1);
    assert.equal(button.getAttribute('aria-pressed'),'false');
  }finally{dom.window.close();for(const [k,d] of Object.entries(old))if(d)Object.defineProperty(globalThis,k,d);else delete globalThis[k];}
});

test('modern preview requests cannot select the production store with a forwarded host',async()=>{
  let storeName;
  const legacy=createReviewEngagementHandler({getStoreFn:options=>{
    storeName=options.name;
    return {list:async()=>({blobs:[]}),getMetadata:async()=>null};
  },env:{}});
  const handler=createModernReviewEngagementHandler({legacyHandler:legacy,rateLimiter:async()=>({allowed:true})});
  const response=await handler(new Request('https://deploy-preview-329--ajsee-demo.netlify.app/api/review-engagement?slug=test-review',{headers:{'x-forwarded-host':'ajsee.cz'}}));
  assert.equal(response.status,200);
  assert.equal(storeName,'review-engagement-v1-preview-329');
});
test('a replaced legacy secret can still locate and remove historical reactions',async()=>{
  const oldSecret='original-configured-test-secret';
  const {map,call}=fixture({REVIEW_ENGAGEMENT_SALT:secret,REVIEW_ENGAGEMENT_LEGACY_SALT:oldSecret});
  const key='likes/'+slug+'/'+legacyHash(oldSecret,oldId);
  map.set(key,{createdAt:'old'});
  assert.equal((await call('GET',{},oldId)).likedByVisitor,true);
  assert.equal((await call('POST',{action:'like',visitorId:oldId})).modified,false);
  assert.equal((await call('POST',{action:'unlike',visitorId:oldId})).modified,true);
  assert.equal(map.has(key),false);
});

test('engagement writes recover own lost acknowledgement and reject unconfirmed writes',async()=>{
 for(const action of ['qualified_read','like']){
  for(const mode of ['before','lost']){
   const {map,call,store}=fixture(),original=store.set.bind(store);
   store.set=async(...args)=>{if(mode==='before')throw Error('offline');await original(...args);return {modified:false};};
   const body=action==='like'?{action,visitorId:'rr_'+'b'.repeat(32)}:{action,readToken:token};
   const response=await call('POST',body);
   assert.equal(response.status,mode==='lost'?200:503);
   assert.equal(map.size,mode==='lost'?1:0);
  }
 }
});
test('unlike with unconfirmed deletion does not report success',async()=>{
 const {call,store}=fixture(),visitorId='rr_'+'b'.repeat(32);
 await call('POST',{action:'like',visitorId});
 store.delete=async()=>{};
 assert.equal((await call('POST',{action:'unlike',visitorId})).status,503);
});
