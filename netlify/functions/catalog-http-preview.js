// Deliberately isolated HTTP test harness. No real event or provider data;
// uses the production handler with injected synthetic assets and fixed clocks.
import { readFile } from 'node:fs/promises';
import { createEventDetailPage } from './event-detail-page.js';
import { cityDetailSlug } from '../../shared/event-details/city-detail-publication.js';
export const MARKER='generated/catalog-http-preview/marker.json';
const stamp='2026-12-14T22:00:00Z';
const id='smsticket-http-test',slug=cityDetailSlug(id);
const approval={id,baseline:{title:'Syntetický test archivace',city:'Praha',citySlug:'praha',country:'CZ',venue:'Testovací sál',category:'concert',date:'2027-01-10',time:'',startDate:'2027-01-10',endDate:null},
  description:'Syntetický text pouze pro testování HTTP odpovědí mimo produkci. '.repeat(5).trim(),rightsRef:'TEST-ONLY',approvedAt:stamp,editorialApproved:true,rightsConfirmed:true,identityReviewed:true};
const manifest={version:2,enabled:true,entries:[approval]},disabled={version:2,enabled:false,entries:[]};
const record={id,slug,baseline:approval.baseline,approvedAt:stamp,observedAt:null,state:'held',event:null};
const shell='<!doctype html><html lang="cs"><head><!--AJSEE_EVENT_HEAD--></head><body><!--AJSEE_EVENT_BODY--></body></html>';
const headers={'X-Robots-Tag':'noindex, nofollow','Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store'};
const notFound=()=>new Response(null,{status:404,headers});
export function createCatalogHttpPreview({loadMarker=()=>readFile(MARKER,'utf8')}={}){
  return async request=>{
    const url=new URL(request.url);
    const mode=url.pathname.match(/^\/previews\/catalog-http\/(archive|gone|withdrawn|unknown|outage)\/?$/)?.[1];
    if(url.protocol!=='https:'||url.hostname!=='deploy-preview-373--ajsee-demo.netlify.app'||!mode)return notFound();
    let marker;try{marker=JSON.parse(await loadMarker());}catch{return notFound();}
    if(marker.version!==1||marker.enabled!==true||marker.context!=='deploy-preview')return notFound();
    const publication=['withdrawn','unknown'].includes(mode)?disabled:manifest;
    const snapshot={version:1,records:publication.enabled?[record]:[],retiredSlugs:mode==='withdrawn'?[slug]:[]};
    const handler=createEventDetailPage({publication,policy:{productionEnabled:false},now:()=>new Date(mode==='archive'?'2027-01-12T00:00:00Z':'2027-05-01T00:00:00Z'),
      loadAsset:async name=>{
        if(mode==='outage'&&name==='catalog.json')throw Error('Simulated missing asset');
        if(name==='catalog.json')return JSON.stringify(snapshot);
        if(name==='cs.txt')return shell;
        throw Error('Unexpected fixture asset');
      }});
    const result=await handler(new Request(url.origin+'/udalosti/'+slug+'/',{method:request.method}));
    const h=new Headers(result.headers);
    for(const [k,v] of Object.entries(headers))h.set(k,v);
    h.set('X-AJSEE-Catalog-Test',mode);
    const body=request.method==='HEAD'?null:(await result.text()).replace(/<link rel="canonical"[^>]*>/g,'');
    return new Response(body,{status:result.status,headers:h});
  };
}
export default createCatalogHttpPreview();
export const config={path:'/previews/catalog-http/*'};
