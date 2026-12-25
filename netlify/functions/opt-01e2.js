import {getDeployStore} from '@netlify/blobs';
import {getUser,verifyRequestOrigin} from '@netlify/identity';
import {candidate} from '../../prototypes/opt-01c/publication.mjs';
import {createDurablePublication} from '../../prototypes/opt-01c/durable.mjs';
const origin='https://deploy-preview-383--ajsee-demo.netlify.app';
const path='/api/opt-01e2';
const headers={'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff'};
const reply=(status,data)=>Response.json(data,{status,headers});
const names=['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'];
const sample=(n,parent=null)=>candidate(Object.fromEntries(names.map(k=>[k,k.endsWith('.xml')?'<urlset/>':JSON.stringify({synthetic:true,n})])),parent);
const check=(v,label)=>{if(!v)throw Error(label);};
export default async function handler(req,ctx){
 const u=new URL(req.url);
 if(u.origin!==origin||u.pathname!==path||u.search||ctx?.site?.id!=='d60f907d-3f5b-4480-aefa-1596440f31c7'||ctx?.deploy?.context!=='deploy-preview'||ctx.deploy.published!==false||!ctx.deploy.id)return reply(404,{error:'not-found'});
 if(req.method!=='POST')return reply(405,{error:'method'});
 const phase=req.headers.get('x-ajsee-opt-test');
 if(req.headers.get('origin')!==origin||req.headers.get('sec-fetch-site')==='cross-site'||req.body!==null||!['seed','verify','cleanup'].includes(phase))return reply(403,{error:'request'});
 try{verifyRequestOrigin(req);if(!(await getUser())?.roles?.includes('admin'))return reply(403,{error:'forbidden'});}catch{return reply(403,{error:'forbidden'});}
 const start=Date.now();let operations=0;let step='initial';let race=null;
 try{
 const raw=getDeployStore({name:'opt-01e2-isolated-v1',consistency:'strong'});
 const store={getWithMetadata(k,o){operations++;return raw.getWithMetadata(k,{...o,consistency:'strong'});},setJSON(k,v,o){operations++;return raw.setJSON(k,v,o);}};
 const p=createDurablePublication(store),a=sample(1),b=sample(2,a.id),c=sample(3,a.id);
 const keys=['active','release/'+a.id,'release/'+b.id,'release/'+c.id];
 if(phase==='seed'){
 check((await p.pointer()).id===null,'not-empty');
 await p.stage(a);check(await p.read()===null,'stage-visible');
 check(await p.activate(a.id,await p.pointer()),'seed-cas');
 }else if(phase==='verify'){
 step='seed-persistence';const old=await p.pointer();check(old.id===a.id&&old.revision===1&&old.etag,'seed-missing');
 check((await p.read()).id===a.id,'persistence');
 step='stage-candidates';await p.stage(b);await p.stage(c);check((await p.read()).id===a.id,'stage-visible');
 const q=createDurablePublication(store);
 step='cas-race';
 const results=await Promise.allSettled([p.activate(b.id,old),q.activate(c.id,old)]);
 race={results:results.map(r=>r.status==='fulfilled'?(r.value===true?'modified':r.value===false?'not-modified':'unexpected'):'rejected'),revision:null,active:null,etagChanged:null};
 const current=await p.pointer();
 race.revision=current.revision;race.active=current.id===a.id?'seed':current.id===b.id?'b':current.id===c.id?'c':'other';race.etagChanged=current.etag!==old.etag;
 check(results.every(r=>r.status==='fulfilled'&&typeof r.value==='boolean')&&results.filter(r=>r.value===true).length===1,'cas-race');
 check(current.id===(results[0].value?b.id:c.id),'cas-winner');
 step='etag';check(current.revision===2&&current.etag!==old.etag,'etag');
 step='atomic-read';check((await p.read()).id===current.id,'atomic-read');
 step='stale-cas';check(await p.activate(b.id,old)===false,'stale-cas');
 step='rollback';check(await p.rollback(a.id,current),'rollback');
 check((await p.read()).id===a.id&&(await p.pointer()).revision===3,'rollback-read');
 // Corrupt input is rejected before any storage write.
 step='integrity';let rejected=false;try{await p.stage({...b,files:{...b.files,'sitemap.xml':'corrupt'}});}catch{rejected=true;}
 check(rejected,'integrity');
 }else{
 for(const key of keys){operations++;await raw.delete(key);}
 for(const key of keys)check(await store.getWithMetadata(key,{type:'json'})===null,'cleanup');
 }
 return reply(200,{status:'pass',phase,deployId:ctx.deploy.id,requestId:ctx.requestId,operations,elapsedMs:Date.now()-start,syntheticBytes:a.bytes,serializedBytes:Buffer.byteLength(JSON.stringify(a)),scope:'deploy-only',race});
 }catch(e){console.error('[opt-01e2]',phase,e?.name);return reply(409,{status:'failed',phase,operations,step,race,action:'inspect-before-retry'});}
}
export const config={path:'/api/opt-01e2',method:'POST'};
