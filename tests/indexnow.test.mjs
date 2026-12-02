import test from 'node:test';
import assert from 'node:assert/strict';
import { createIndexNow } from '../netlify/functions/indexnow-sync.js';
import { fingerprint } from '../scripts/build-indexnow.mjs';
import { ORIGIN, KEY, KEY_URL, ENDPOINT, changedUrls, validatePages } from '../shared/indexnow.js';

const a=ORIGIN+'/events', b=ORIGIN+'/en/events/', c=ORIGIN+'/blog';
const h='a'.repeat(64), k='b'.repeat(64);
const ctx={deploy:{context:'production',published:true,id:'prod'}};
const html=(text='Hello',script='a',href='/events') => '<html><head><title>Test</title><link rel="canonical" href="'+a+'"></head><body><main><h1>'+text+'</h1><a href="'+href+'">More</a><script>'+script+'</script></main></body></html>';
test('fingerprint ignores runtime scripts but tracks content and link changes',()=>{
  assert.equal(fingerprint(html(),a),fingerprint(html('Hello','b'),a));
  assert.notEqual(fingerprint(html(),a),fingerprint(html('Changed'),a));
  assert.notEqual(fingerprint(html(),a),fingerprint(html('Hello','a','/blog'),a));
  assert.throws(()=>fingerprint(html(),b));
  assert.throws(()=>fingerprint(html().replace('</head>','<meta name="robots" content="noindex"></head>'),a));
});
test('delta includes additions changes removals, not unchanged',()=>{
  assert.deepEqual(changedUrls({[a]:h,[b]:h},{[a]:k,[c]:h}),[c,b,a].sort());
  assert.deepEqual(changedUrls({[a]:h},{[a]:h}),[]);
  for(const url of ['https://evil.example/','https://ajsee.cz/events?q=x','https://ajsee.cz/previews/foo/','https://ajsee.cz/admin/']) assert.throws(()=>validatePages({[url]:h}));
  assert.throws(()=>validatePages({}));
});
function fixture() {
  let state=null,etag=0,clock=1000000,pages={[a]:h,[b]:h},status=200;
  const calls=[];
  const store={
    async getWithMetadata(){return state?{data:structuredClone(state),etag:String(etag)}:null;},
    async setJSON(_key,data,opts){
      if ((opts.onlyIfNew&&state)||(opts.onlyIfMatch&&opts.onlyIfMatch!==String(etag))) return {modified:false};
      state=structuredClone(data);return {modified:true,etag:String(++etag)};
    }
  };
  const run=createIndexNow({getStoreFn:()=>store,loadManifest:async()=>JSON.stringify({version:1,pages}),now:()=>clock,log:{info(){},warn(){},error(){}},
    fetchFn:async(url,options)=>{assert.equal(url,ENDPOINT);const body=JSON.parse(options.body);assert.equal(body.key,KEY);assert.equal(body.keyLocation,KEY_URL);assert.equal(body.host,'ajsee.cz');calls.push(body.urlList);return {status};}});
  return {run,calls,setPages:v=>pages=v,setStatus:v=>status=v,advance:ms=>clock+=ms,state:()=>state};
}
test('only published production; initial submission, unchanged, delta, 202',async()=>{
  const f=fixture();
  for(const deploy of [{context:'deploy-preview',published:false},{context:'production',published:false},{context:'branch-deploy',published:true},{}])
    assert.equal((await f.run(null,{deploy})).status,'skipped-non-production');
  assert.equal(f.calls.length,0);
  assert.equal((await f.run(null,ctx)).status,'accepted');
  assert.equal((await f.run(null,ctx)).status,'unchanged');
  f.setPages({[a]:k,[c]:h});f.setStatus(202);
  assert.equal((await f.run(null,ctx)).http,202);
  assert.deepEqual(f.calls,[[b,a].sort(),[a,b,c].sort()]);
  assert.equal((await f.run(null,ctx)).status,'unchanged');
});
test('failed submission does not advance state; bounded retry',async()=>{
  const f=fixture();await f.run(null,ctx);
  f.setPages({[a]:k});f.setStatus(429);
  assert.equal((await f.run(null,ctx)).status,'retry');
  assert.equal(f.state().pages[a],h);
  assert.equal((await f.run(null,ctx)).status,'deferred');
  f.advance(3600001);f.setStatus(200);
  assert.equal((await f.run(null,ctx)).status,'accepted');
  assert.deepEqual(f.state().pages,{[a]:k});
});
test('concurrent invocations submit only once',async()=>{
  const f=fixture();
  await Promise.all([f.run(null,ctx),f.run(null,ctx)]);
  assert.equal(f.calls.length,1);
});
