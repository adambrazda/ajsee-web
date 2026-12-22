import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {getStore} from '@netlify/blobs';
import {conditionalWrite} from '../shared/storage/conditional-write-candidate.js';
const metadata={type:'article-comment',slug:'fixture',createdAt:'2026-01-01T00:00:00Z',schemaVersion:'1'};
const args={key:'fixture',data:{id:1},operationId:'fixture-operation',create:true,metadata};
test('application metadata survives confirmed and recovered writes',async()=>{
 for(const mode of ['normal','lost','missing','changed','removed','extra','hash']){
  let row,writes=0;
  const store={async set(key,body,opts){writes++;row={data:body,etag:'v1',metadata:{...opts.metadata}};for(const [k,v] of Object.entries(metadata))assert.equal(row.metadata[k],v);
   if(mode==='changed')row.metadata.slug='other';
   if(mode==='removed')delete row.metadata.slug;
   if(mode==='extra')row.metadata.extra='other';
   if(mode==='hash')row.metadata.ajseeMetadataHash='other';
   return mode==='normal'?{modified:true,etag:'v1'}:mode==='missing'?{modified:true}:{modified:false};
  },async getWithMetadata(){return row;}};
  const result=await conditionalWrite({...args,store});
  assert.equal(result.status,mode==='normal'?'COMMITTED':['lost','missing'].includes(mode)?'RECOVERED':'UNKNOWN',mode);assert.equal(writes,1);
 }
});
test('reserved and invalid metadata is rejected before any write',async()=>{
 let writes=0;const store={set(){writes++;}};
 for(const invalid of [{ajseeOperationId:'spoof'},{ajseePayloadHash:'spoof'},{ajseeMetadataHash:'spoof'},JSON.parse('{"__proto__":"spoof"}'),{nested:{}},{bad:undefined},{bad:Infinity},null,[]]){
  await assert.rejects(conditionalWrite({...args,store,metadata:invalid}),TypeError);
 }
 assert.equal(writes,0);
});
test('SDK 11.1.7 transports application and security metadata with conditional write',async()=>{
 const requests=[];
 const store=getStore({name:'opt-01-offline-test',siteID:'00000000-0000-4000-8000-000000000001',token:'offline-test-token',consistency:'strong',fetch:async(input,init)=>{
  const req=new Request(input,init);
  const headers=Object.fromEntries(req.headers);
  delete headers.authorization;
  const body=await req.text();
  requests.push({method:req.method,headers,body,url:req.url});
  if(req.headers.get('accept')==='application/json;type=signed-url')return Response.json({url:'https://offline.invalid/write'});
  return new Response(null,{status:200,headers:{etag:'"v1"'}});
 }});
 const result=await conditionalWrite({...args,store});
 assert.equal(result.status,'COMMITTED');
 const put=requests.find(r=>r.method==='PUT'&&r.url==='https://offline.invalid/write');
 assert.ok(put);assert.equal(put.headers['if-none-match'],'*');assert.equal(put.body,JSON.stringify(args.data));
 const signed=requests.filter(r=>r.headers.accept==='application/json;type=signed-url');
 assert.equal(signed.length,1);
 assert.equal(requests.length,2);
 const decode=value=>{
  assert.equal(typeof value,'string');
  assert.match(value,/^b64;[A-Za-z0-9+/]+={0,2}$/);
  return JSON.parse(Buffer.from(value.slice(4),'base64').toString('utf8'));
 };
 const signedMetadata=decode(signed[0].headers['netlify-blobs-metadata']);
 const putMetadata=decode(put.headers['x-amz-meta-user']);
 const hash=value=>createHash('sha256').update(value).digest('hex');
 const expected={...metadata,ajseeOperationId:args.operationId,ajseePayloadHash:hash(JSON.stringify(args.data)),ajseeMetadataHash:hash(JSON.stringify(Object.fromEntries(Object.entries(metadata).sort(([a],[b])=>a<b?-1:a>b?1:0))))};
 assert.deepEqual(signedMetadata,expected);
 assert.deepEqual(putMetadata,expected);
 console.log('Both SDK metadata headers: exact application fields, operation ID and SHA-256 hashes verified');
});
