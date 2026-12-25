import {getDeployStore} from '@netlify/blobs';
import {getUser,verifyRequestOrigin} from '@netlify/identity';
import {chunkCandidate,createChunkedPublication} from '../../prototypes/opt-01c/chunked.mjs';
const origin='https://deploy-preview-383--ajsee-demo.netlify.app';
const path='/api/opt-01e3m';
const headers={'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff'};
const reply=(status,data)=>Response.json(data,{status,headers});
const names=['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'];
const files=Object.fromEntries(names.map(n=>[n,n.endsWith('.xml')?'<urlset/>':'{}']));
files['catalog.json']=JSON.stringify({synthetic:'ž'.repeat(600000)});
const second={...files,'registry.json':'{"synthetic":2}'};
const check=(v,label)=>{if(!v)throw Error(label);};
export default async function handler(req,ctx){
 const u=new URL(req.url);
 if(u.origin!==origin||u.pathname!==path||u.search||ctx?.site?.id!=='d60f907d-3f5b-4480-aefa-1596440f31c7'||ctx?.deploy?.context!=='deploy-preview'||ctx.deploy.published!==false||!ctx.deploy.id)return reply(404,{error:'not-found'});
 const phase=req.headers.get('x-ajsee-opt-test');
 if(req.method!=='POST'||req.headers.get('origin')!==origin||req.headers.get('sec-fetch-site')==='cross-site'||req.body!==null||!['seed','verify','cleanup'].includes(phase))return reply(403,{error:'request'});
 try{verifyRequestOrigin(req);if(!(await getUser())?.roles?.includes('admin'))return reply(403,{error:'forbidden'});}catch{return reply(403,{error:'forbidden'});}
 const start=Date.now(),timings={get:[],set:[],delete:[]};let step='initial';
 try{
 const raw=getDeployStore({name:'opt-01e3m-isolated-v1',consistency:'strong'});
 const a=chunkCandidate(files),b=chunkCandidate(second,a.id);
 const keys=[...new Set([...a.blocks.keys(),...b.blocks.keys()].map(h=>'block/'+h).concat(['manifest/'+a.id,'manifest/'+b.id]))];
 const timed=async(kind,fn)=>{const t=performance.now();try{return await fn();}finally{timings[kind].push(performance.now()-t);}};
 const store={getWithMetadata(k,o){check(keys.includes(k),'key');return timed('get',()=>raw.getWithMetadata(k,{...o,consistency:'strong'}));},setJSON(k,v,o){check(keys.includes(k),'key');return timed('set',()=>raw.setJSON(k,v,o));}};
 // Read-only synthetic pointer, no Redis connection and no activation.
 const reader=id=>createChunkedPublication({blobs:store,key:'opt-01e3g-test:cloud-blob-fixture:active',redis:{async get(){return id?{id,revision:1}:null;},async eval(){throw Error('Activation forbidden');}},validateSEO:()=>false});
 if(phase==='seed'){
 step='empty';for(const k of keys)check(await store.getWithMetadata(k,{type:'json'})===null,'not-empty');
 step='stage';check(await reader(null).stage(files)===a.id,'manifest-id');
 }else if(phase==='verify'){
 step='persisted';check(JSON.stringify({... (await reader(a.id).read()).files})===JSON.stringify(Object.fromEntries(Object.entries(files).sort())),'roundtrip');
 step='dedup';const before=timings.set.length;check(await reader(null).stage(second,a.id)===b.id,'second-id');
 check(timings.set.length-before===keys.length-(a.blocks.size+1),'dedup');
 step='second-read';const r=await reader(b.id).read();for(const n of names)check(r.files[n]===second[n],'asset');
 step='missing-manifest';let rejected=false;try{await reader(b.id).stage({...second,'catalog.json':'invalid json'},a.id);}catch{rejected=true;}check(rejected,'invalid-candidate');
 }else{
 step='cleanup';for(const k of keys)await timed('delete',()=>raw.delete(k));
 for(const k of keys)check(await store.getWithMetadata(k,{type:'json'})===null,'cleanup');
 }
 const metrics=Object.fromEntries(Object.entries(timings).map(([k,v])=>[k,{count:v.length,totalMs:Math.round(v.reduce((a,b)=>a+b,0)),maxMs:Math.round(Math.max(0,...v))}]));
 return reply(200,{status:'pass',phase,deployId:ctx.deploy.id,scope:'deploy-only',bytes:a.total,uniqueKeys:keys.length,metrics,elapsedMs:Date.now()-start});
 }catch(e){return reply(409,{status:'failed',phase,step,error:e?.name,action:'inspect-before-retry'});}
}
export const config={path:'/api/opt-01e3m',method:'POST'};
