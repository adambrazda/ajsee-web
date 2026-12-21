// Explicit, immutable Deploy Preview, verified via Netlify API before this
// measurement was added. No production URL, credentials, scripts or provider calls.
import {JSDOM} from 'jsdom';
import {dependentRoutes} from './daily-dependent-pages.mjs';
import {benchmark} from './storage-benchmark.mjs';
import {compressedBenchmark} from './page-storage-benchmark.mjs';
import {memoryBenchmark} from './memory-benchmark.mjs';
import {verificationBenchmark} from './verification-benchmark.mjs';

const origin='https://6b28dd544fbbe8ad73ffd49c--ajsee-demo.netlify.app';
const commit='1cb3dfbf434d4c99bf83d53d022affd06ed5e0c1';
const MAX_PAGE=8*1024*1024,MAX_TOTAL=64*1024*1024;
const normalized=path=>path==='/'?path:path.replace(/\/$/,'');
async function collect(route){
 const pathname=new URL(route.url).pathname;
 let url=origin+pathname;
 for(let i=0;i<2;i++){
  const result=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(15000),headers:{accept:'text/html','user-agent':'AJSEE-OPT-01F4E14-preview-benchmark/1.0'}});
  if([301,302,307,308].includes(result.status)){
   const redirected=new URL(result.headers.get('location')||'',url);
   await result.body?.cancel();
   if(redirected.origin!==origin||redirected.search||redirected.hash||normalized(redirected.pathname)!==normalized(pathname)||redirected.href===url)throw Error('Unexpected redirect: '+pathname);
   url=redirected.href;continue;
  }
  if(result.status!==200||!result.headers.get('content-type')?.includes('text/html')||!result.body)throw Error('Preview HTML unavailable: '+pathname+' '+result.status);
  const chunks=[];let total=0;
  for await(const part of result.body){
   total+=part.length;if(total>MAX_PAGE)throw Error('Preview HTML too large: '+pathname);chunks.push(part);
  }
  const html=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
  const dom=new JSDOM(html,{url:route.url});
  try{
   const doc=dom.window.document;
   const canonical=doc.querySelectorAll('head link[rel=canonical]');
   if(canonical.length!==1||canonical[0].getAttribute('href')!==route.url||doc.documentElement.lang!==route.lang||doc.querySelectorAll('main').length!==1)throw Error('Preview identity mismatch: '+pathname);
   if(route.kind==='guide'&&doc.querySelectorAll('[data-city-events]').length!==1)throw Error('Missing city catalog: '+pathname);
   if(route.kind!=='guide'&&doc.querySelectorAll('[data-city-catalogue]').length!==1)throw Error('Missing city overview: '+pathname);
  }finally{dom.window.close();}
  return html;
 }
 throw Error('Preview redirect limit: '+pathname);
}
if(dependentRoutes.length!==48)throw Error('Unexpected coverage');
let total=0;
const html={};
for(const route of dependentRoutes){
 const body=await collect(route);total+=Buffer.byteLength(body);
 if(total>MAX_TOTAL)throw Error('Preview payload too large');
 html[route.url]=body;
}
console.log('OPT-01F4E14: loaded '+Object.keys(html).length+' verified static preview documents; commit '+commit);
if(process.argv.includes('--memory'))console.log('OPT-01F4E17_REAL '+JSON.stringify(memoryBenchmark(html,{source:'immutable-preview:'+commit})));
else if(process.argv.includes('--verification'))console.log('OPT-01F4E16_REAL '+JSON.stringify(verificationBenchmark(html,{source:'immutable-preview:'+commit})));
else if(process.argv.includes('--compressed'))console.log('OPT-01F4E15_REAL '+JSON.stringify(await compressedBenchmark(html,{source:'immutable-preview:'+commit})));
else console.log('OPT-01F4E14_REAL '+JSON.stringify(await benchmark(html,{source:'immutable-preview:'+commit})));
