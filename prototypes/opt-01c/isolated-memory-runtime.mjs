// Fixed, one-shot, deploy-local runtime experiment. No production adapters,
// providers, actual Redis, secrets, arbitrary keys or input from callers.
import {cloudVerificationBenchmark} from './verification-cloud.mjs';
import {PAGE_URLS} from './page-storage.mjs';
export const SUBJECT='OPT-01F4E18: isolate runtime comparisons and rehearse daily catalogue capacity';
export const MODES=Object.freeze(['e16','e17']);
export const storeName=mode=>'opt-01f4e18-'+mode+'-v1';
export const SITE='d60f907d-3f5b-4480-aefa-1596440f31c7';
export const pathFor=mode=>'/previews/opt-01f4e18/'+mode+'/';
const alias='deploy-preview-383--ajsee-demo.netlify.app';
const validDeploy=id=>typeof id==='string'&&/^[a-f0-9]{24}$/.test(id);
const validCommit=id=>typeof id==='string'&&/^[a-f0-9]{40}$/.test(id);
const headers={'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"};
const reply=(status,data)=>Response.json(data,{status,headers});
const notFound=()=>reply(404,{error:'not-found'});
export function runtimeAllowed(request,context,mode){
 const u=new URL(request.url),d=context?.deploy;
 return context?.site?.id===SITE&&context?.site?.name==='ajsee-demo'&&d?.context==='deploy-preview'&&d?.published===false&&validDeploy(d.id)&&
  u.protocol==='https:'&&(u.hostname===alias||u.hostname===d.id+'--ajsee-demo.netlify.app')&&u.pathname===pathFor(mode)&&!u.search&&!u.hash;
}
export function markerAllowed(marker,context,now,mode){
 return marker?.version===1&&marker.mode===mode&&marker.site===SITE&&marker.deployId===context.deploy.id&&validCommit(marker.commit)&&
  Number.isSafeInteger(marker.expires)&&marker.expires>now&&marker.expires<=now+86400000;
}
async function smallForm(request){
 if(request.headers.get('content-type')?.split(';')[0]!=='application/x-www-form-urlencoded'||!request.body)return false;
 const reader=request.body.getReader(),chunks=[];let total=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>32){await reader.cancel();return false;}chunks.push(Buffer.from(value));}}
 finally{reader.releaseLock();}
 return Buffer.concat(chunks).toString()==='action=run';
}
export function createIsolatedMemoryRuntime({mode,openStore,clock=Date.now,benchmark=cloudVerificationBenchmark}){
 if(!MODES.includes(mode))throw Error("Invalid runtime mode");
 return async(request,context)=>{
  if(!runtimeAllowed(request,context,mode))return notFound();
  if(!['GET','POST'].includes(request.method))return reply(405,{error:'method'});
  if(request.method==='POST'&&(request.headers.get('origin')!==new URL(request.url).origin||request.headers.get('sec-fetch-site')==='cross-site'||!await smallForm(request)))return reply(403,{error:'invalid-request'});
  try{
   const store=openStore({name:storeName(mode),consistency:'strong'});
   const get=async k=>(await store.getWithMetadata(k,{type:'json',consistency:'strong'}))?.data;
   const marker=await get('marker');
   // A build-produced marker for this exact deploy is required even to read a result.
   if(!markerAllowed(marker,context,clock(),mode))return notFound();
   const report=await get('report');if(report)return reply(report.status==='pass'?200:503,report);
   const claim=await get('claim');
   if(claim)return reply(409,{status:'claimed',message:'One-shot test already claimed; do not retry until a new isolated deploy.'});
   if(request.method==='GET')return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><title>AJSEE isolated runtime test</title><h1>OPT-01F4E18 '+mode+'</h1><p>One isolated Netlify Functions benchmark, with 48 preview pages and a simulated edit. No production writes.</p><form method="post"><button name="action" value="run">Run one test</button></form></html>',{headers:{...headers,'Content-Type':'text/html; charset=utf-8'}});
   const won=await store.setJSON('claim',{version:1,deployId:marker.deployId},{onlyIfNew:true});
   if(won?.modified!==true)return reply(409,{status:'claimed'});
   let result,failed=false,failureReason=null,start=performance.now();
   try{
    const fixture=await get('fixture');
    if(!fixture||fixture.version!==1||fixture.mode!==mode||fixture.deployId!==marker.deployId||fixture.commit!==marker.commit||Object.keys(fixture.html??{}).length!==PAGE_URLS.length)throw Error('fixture');
    let bytes=0;for(const value of Object.values(fixture.html)){if(typeof value!=='string')throw Error('fixture');bytes+=Buffer.byteLength(value);if(bytes>16*1024*1024)throw Error('capacity');}
    result=await benchmark({store,html:fixture.html,memoryMode:true,onlyMode:mode});
   }catch(e){failed=true;failureReason=/^Isolated cloud benchmark failed in [a-z0-9-]+: [A-Za-z]+$|^Isolated benchmark cleanup incomplete$/.test(e?.message)?e.message:'fixture-or-runtime-failure';}
   // Clean only the exact disposable seed payload. The run utility independently
   // deletes and reads back its own random content-addressed keys (not claim/report).
   let fixtureDeleted=false;
   try{await store.delete('fixture');fixtureDeleted=(await store.getWithMetadata('fixture',{type:'json',consistency:'strong'}))==null;}catch{}
   const data={status:!failed&&fixtureDeleted?'pass':'failed',commit:marker.commit,deployId:marker.deployId,mode,fixtureDeleted,
    runtimeMs:Math.round(performance.now()-start),...(failureReason?{failureReason}:{}),...(result?{benchmark:result}:{}),scope:'Netlify Function, one mode per separate function invocation, preseeded content; process peak includes seed; local simulated CAS; no real providers or site-store writes'};
   const saved=await store.setJSON('report',data,{onlyIfNew:true});if(saved?.modified!==true)return reply(503,{status:'report-not-saved'});
   console.log('OPT-01F4E18_RUNTIME '+JSON.stringify(data));
   return reply(data.status==='pass'?200:503,data);
  }catch{return reply(503,{status:'unavailable',message:'Isolated test unavailable; do not retry an uncertain run.'});}
 };
}
