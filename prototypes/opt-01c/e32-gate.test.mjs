import test from 'node:test';
import assert from 'node:assert/strict';
import {gate,start,page,origin} from './e32-gate.mjs';
const ctx={site:{id:'d60f907d-3f5b-4480-aefa-1596440f31c7'},deploy:{context:'deploy-preview',published:false,id:'a'.repeat(24)}};
const marker={deploy:ctx.deploy.id,commit:'b'.repeat(40),expires:Date.now()+60000};
const open=()=>({get:async()=>marker});
const form=(source=origin,body='day=4')=>new Request(origin+start,{method:'POST',headers:{origin:source,'content-type':'application/x-www-form-urlencoded'},body});
test('E33 preview accepts the fixed request and read-only status',async()=>{
  assert.equal((await gate(form(),ctx,start,open)).commit,marker.commit);
  for(const day of [1,2,3,4]) assert.equal((await gate(form(origin,'day='+day),ctx,start,open)).day,day);
  assert.ok(await gate(new Request(origin+page),ctx,page,open));
});
test('E33 rejects other sites, published or production deploys and arbitrary requests before storage',async()=>{
  const deny=()=>assert.fail('unexpected storage');
  for(const d of [{context:'production'},{published:true},{id:''}]){
    assert.equal(await gate(form(),{...ctx,deploy:{...ctx.deploy,...d}},start,deny),undefined);
  }
  assert.equal(await gate(form(),{...ctx,site:{}},start,deny),undefined);
  for(const r of [form('https://ajsee.cz'),form(origin,'day=0'),form(origin,'day=5'),form(origin,'day=2&day=3'),form(origin,'action=run'),new Request(origin+start),new Request('https://ajsee.cz'+start)]){
    assert.equal(await gate(r,ctx,start,deny),undefined);
  }
});
test('E33 rejects expired or mismatched markers',async()=>{
  for(const m of [{expires:1},{deploy:'b'.repeat(24)},{commit:'bad'}]){
    assert.equal(await gate(form(),ctx,start,()=>({get:async()=>({...marker,...m})})),undefined);
  }
});
