import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveCityRouteBaseline,assertCityHistoryProjection } from '../shared/city-release-safety.js';
import { cityDetailSlug } from '../shared/event-details/city-detail-publication.js';
import { nextHistory } from '../shared/sitemap-history.js';
import { createCatalogHttpPreview } from '../netlify/functions/catalog-http-preview.js';
const env={CONTEXT:'production',DEPLOY_ID:'next'},disabled={version:2,enabled:false,entries:[]};
const slug=cityDetailSlug('smsticket-test'),url='https://ajsee.cz/udalosti/'+slug+'/',base='https://ajsee.cz/events';
const pages={[base]:{hash:'a'.repeat(64),date:null},[url]:{hash:'b'.repeat(64),date:null}};
const history={version:2,deployId:'published',publishedAt:'2026-12-14T22:00:00Z',pages,retired:{}};
const baseline={deployId:'next',publishedDeployId:'published',history};
test('missing, corrupt or mismatched history blocks v2 enabled and disabled hosted builds, including rollback',()=>{
  for(const manifest of [disabled,{...disabled,enabled:true}]){
    for(const previous of [null,{...baseline,publishedDeployId:null},{...baseline,deployId:'older'},{...baseline,publishedDeployId:'older'},{...baseline,history:{...history,pages:{}}}]){
      assert.throws(()=>resolveCityRouteBaseline(previous,manifest,env));
      assert.throws(()=>resolveCityRouteBaseline(previous,manifest,{...env,CONTEXT:'deploy-preview'}));
    }
  }
  assert.deepEqual(resolveCityRouteBaseline(null,disabled,{CONTEXT:'dev'}).retiredSlugs,[]);
  assert.throws(()=>resolveCityRouteBaseline(baseline,{...disabled,enabled:true},{CONTEXT:'dev'}));
});
test('forward rollback preserves published URL identity and stale rollback cannot rewrite history',()=>{
  const retired=resolveCityRouteBaseline(baseline,disabled,env);
  assert.deepEqual(retired.retiredSlugs,[slug]);
  const next=nextHistory(history,{version:2,deployId:'next',observedAt:'2026-12-15T00:00:00Z',pages:{[base]:pages[base]}},{id:'next',publishedAt:'2026-12-15T00:01:00Z'});
  assert.deepEqual(next.state.cityDetailRoutes,[slug]);
  assert.equal(nextHistory(next.state,{version:2,deployId:'published',observedAt:history.publishedAt,pages},{id:'published',publishedAt:history.publishedAt}),null);
  assert.deepEqual(resolveCityRouteBaseline({deployId:'later',publishedDeployId:'next',history:next.state},disabled,{...env,DEPLOY_ID:'later'}).retiredSlugs,[slug]);
});
const marker=JSON.stringify({version:1,enabled:true,context:'deploy-preview'});
const handle=createCatalogHttpPreview({loadMarker:async()=>marker});
const origin='https://deploy-preview-373--ajsee-demo.netlify.app';
test('HTTP fixture is restricted to correct preview host, path and build marker; disabled or absent marker never invokes it',async()=>{
  for(const handler of [createCatalogHttpPreview({loadMarker:async()=>JSON.stringify({version:1,enabled:false,context:'production'})}),createCatalogHttpPreview({loadMarker:async()=>{throw Error('absent');}})]){
    assert.equal((await handler(new Request(origin+'/previews/catalog-http/archive/'))).status,404);
  }
  assert.equal((await handle(new Request('https://ajsee.cz/previews/catalog-http/archive/'))).status,404);
  assert.equal((await handle(new Request(origin+'/previews/catalog-http/other/'))).status,404);
});
test('HTTP fixture invokes real handler for archive, gone, withdrawn, unknown, and asset outage on GET and HEAD',async()=>{
  for(const [mode,status] of Object.entries({archive:200,gone:410,withdrawn:410,unknown:404,outage:503})){
    for(const method of ['GET','HEAD']){
      const res=await handle(new Request(origin+'/previews/catalog-http/'+mode+'/',{method}));
      assert.equal(res.status,status);assert.equal(res.headers.get('X-AJSEE-Catalog-Test'),mode);
      assert.equal(res.headers.get('X-Robots-Tag'),'noindex, nofollow');assert.equal(res.headers.get('Cache-Control'),'no-store');
      if(method==='HEAD')assert.equal(res.body,null);
      else{const html=await res.text();assert.ok(!html.includes('detail-cta')&&!html.includes('application/ld+json')&&!html.includes('rel="canonical"'));}
    }
  }
  const post=await handle(new Request(origin+'/previews/catalog-http/archive/',{method:'POST'}));
  assert.equal(post.status,405);
});

test('late sitemap fallback or mismatched tombstones cannot pass release verification',()=>{
  const projection={deployId:'next',baselineDeployId:'published',activation:{mode:'history',floorDeployId:'published',storedFloorDeployId:'published'}};
  const input={previous:baseline,approval:disabled,projection,snapshot:{retiredSlugs:[slug]}};
  assert.doesNotThrow(()=>assertCityHistoryProjection(input,env));
  assert.throws(()=>assertCityHistoryProjection({...input,projection:{...projection,activation:{...projection.activation,mode:'live-floor'}}},env));
  assert.throws(()=>assertCityHistoryProjection({...input,projection:{...projection,baselineDeployId:'other'}},env));
  assert.throws(()=>assertCityHistoryProjection({...input,snapshot:{}},env));
  assert.throws(()=>assertCityHistoryProjection({...input,previous:null},env));
});
