import test from 'node:test';
import assert from 'node:assert/strict';
import {createIsolatedRuntimeReader} from './isolated-runtime-reader.mjs';
const namespace='opt-01e3g-test:integration-123';
test('invalid namespaces are denied before storage access',()=>{
 const deny=()=>assert.fail('unexpected I/O');
 for(const n of [undefined,'production','opt-01e3g-test:../production',namespace+':active'])
  assert.throws(()=>createIsolatedRuntimeReader({namespace:n,blobs:{getWithMetadata:deny},redis:{get:deny}}),/Invalid isolated/);
});
test('reader uses only scoped pointer and strong manifest read',async()=>{
 const calls=[],id='a'.repeat(64);
 const reader=createIsolatedRuntimeReader({namespace,
  redis:{async get(key){calls.push(key);return JSON.stringify({id,revision:1});}},
  blobs:{async getWithMetadata(key,opts){calls.push([key,opts]);return null;}}
 });
 assert.deepEqual(Object.keys(reader),['open']);
 await assert.rejects(reader.open(),/Missing or oversized object/);
 assert.deepEqual(calls,[namespace+':active',[namespace+'/manifest/'+id,{type:'json',consistency:'strong'}]]);
});
test('invalid pointer prevents blob access',async()=>{
 const reader=createIsolatedRuntimeReader({namespace,redis:{async get(){return null;}},blobs:{getWithMetadata(){assert.fail('unexpected blob read');}}});
 await assert.rejects(reader.open(),/Invalid pointer/);
});
