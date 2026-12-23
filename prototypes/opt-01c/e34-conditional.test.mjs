import test from 'node:test';
import assert from 'node:assert/strict';
import {writeConditional} from './e34-conditional.mjs';

test('conditional adapter preserves JSON and exact preconditions',async()=>{
 for(const condition of [{onlyIfNew:true},{onlyIfMatch:'etag-1'}]){
  const calls=[];
  const store={async set(...args){calls.push(args);return {modified:true};}};
  assert.deepEqual(await writeConditional(store,'block/test',{value:1},condition),{modified:true});
  assert.deepEqual(calls,[['block/test','{"value":1}',condition]]);
 }
});
test('invalid preconditions never reach storage',async()=>{
 const store={async set(){assert.fail('unexpected write');}};
 for(const condition of [{},{onlyIfNew:false},{onlyIfMatch:''},{onlyIfNew:true,onlyIfMatch:'etag'}])
  await assert.rejects(writeConditional(store,'block/test',{},condition),/missing-precondition/);
});
test('uncertain responses fail closed without retry',async()=>{
 for(const response of [undefined,{}, {modified:'true'}]){
  let calls=0;
  await assert.rejects(writeConditional({async set(){calls++;return response;}},'block/test',{}, {onlyIfNew:true}),/uncertain-write/);
  assert.equal(calls,1);
 }
});
test('contention is returned and transport errors are not retried',async()=>{
 assert.deepEqual(await writeConditional({async set(){return {modified:false};}},'block/test',{}, {onlyIfNew:true}),{modified:false});
 let calls=0;
 await assert.rejects(writeConditional({async set(){calls++;throw Error('lost acknowledgement');}},'block/test',{}, {onlyIfNew:true}),/lost acknowledgement/);
 assert.equal(calls,1);
});
