import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySchedulerAllowed,legacyHistoryAllowed} from '../shared/storage/legacy-catalog-capability.js';
const env={AJSEE_LEGACY_CATALOG_MODE:'active'};
const scheduler={context:'production',published:true,id:'a'.repeat(24)};
const history={context:'production',state:'ready',publishedAt:'2026-12-23T03:37:00Z',id:scheduler.id};
test('legacy admission defaults to HOLD',()=>{
 for(const mode of [undefined,'hold','ACTIVE','', 'invalid']){
  const e={AJSEE_LEGACY_CATALOG_MODE:mode};
  assert.equal(legacySchedulerAllowed(scheduler,e),false);
  assert.equal(legacyHistoryAllowed(history,e),false);
 }
});
test('scheduler and history use distinct production evidence',()=>{
 assert.equal(legacySchedulerAllowed(scheduler,env),true);
 assert.equal(legacyHistoryAllowed(history,env),true);
 assert.equal(legacySchedulerAllowed(history,env),false);
 assert.equal(legacyHistoryAllowed(scheduler,env),false);
});
test('preview and malformed deploy IDs are denied',()=>{
 for(const patch of [{context:'deploy-preview'},{context:'branch-deploy'},{id:'invalid'},{id:undefined}]){
  assert.equal(legacySchedulerAllowed({...scheduler,...patch},env),false);
  assert.equal(legacyHistoryAllowed({...history,...patch},env),false);
 }
});
test('invalid publication evidence is denied',()=>{
 assert.equal(legacySchedulerAllowed({...scheduler,published:false},env),false);
 assert.equal(legacyHistoryAllowed({...history,state:'building'},env),false);
 assert.equal(legacyHistoryAllowed({...history,publishedAt:'invalid'},env),false);
});
