import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {catalogSlug} from '../../shared/event-details/catalog-cohort.js';
import {validateCatalogApprovals,buildCatalogRecords,renderCatalogRecord} from '../../shared/event-details/catalog-publication.js';
import {fingerprint} from '../../scripts/build-indexnow.mjs';
import {validatePages,changedUrls} from '../../shared/indexnow.js';
import {createChunkedPublication} from './chunked.mjs';
const now=new Date('2026-12-14T22:00:00Z');
const id='smsticket-test',slug=catalogSlug(id),url='https://ajsee.cz/udalosti/'+slug+'/';
const approval={id,approvedAt:now.toISOString(),editorialApproved:true,rightsConfirmed:true,identityReviewed:true,rightsRef:'TEST-only-fixture',description:'Původní testovací redakční text pro ověření datového kontraktu. '.repeat(5).trim()};
const enabled={version:1,enabled:true,entries:[approval]};
const baseline={title:'Koncert',city:'Praha',venue:'Sál',date:'2027-01-10',time:'19:00',category:'concert'};
const seed={id,slug,featured:true,title:baseline.title,category:'concert',startDate:'2027-01-10T19:00:00+01:00',status:'scheduled',
  venue:{name:'Sál',city:'Praha',country:'CZ'},partner:'smsticket',tickets:'https://www.smsticket.cz/vstupenky/1?a_box=example',
  image:{url:'https://ajsee.cz/images/fallbacks/concert0.jpg',alt:''},lastVerifiedAt:now.toISOString(),price:null};
const cohort={entries:[{id,reviewFlags:[]}]};
const report={entries:[{id,slug,baseline,observedAt:now.toISOString()}]};
const plan={candidates:[{id}]};
const seeds=new Map([[id,seed]]);
const shell='<!doctype html><html lang="cs"><head><!--AJSEE_EVENT_HEAD--></head><body><header></header><!--AJSEE_EVENT_BODY--></body></html>';
const snapshot=()=>buildCatalogRecords(enabled,cohort,report,plan,seeds,now);

const names=['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'];
function render(files,clock=now){
 const m=validateCatalogApprovals(JSON.parse(files['approvals.json']));
 const record=JSON.parse(files['catalog.json']).records[0];
 return renderCatalogRecord(shell,record,m.entries[0],clock);
}
function assets(){
 const f=Object.fromEntries(names.map(n=>[n,'{}']));
 f['catalog.json']=JSON.stringify(snapshot());f['approvals.json']=JSON.stringify(enabled);
 f['sitemap.xml']='<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>'+url+'</loc></url></urlset>';
 f['indexnow-manifest.json']=JSON.stringify({version:1,pages:{[url]:fingerprint(render(f).html,url)}});
 return f;
}
function gate(next,prev){
 const f=next.files,p=validatePages(JSON.parse(f['indexnow-manifest.json']).pages);
 const dom=new JSDOM(f['sitemap.xml'],{contentType:'application/xml'});
 try{assert.deepEqual([...dom.window.document.querySelectorAll('loc')].map(n=>n.textContent),Object.keys(p));}finally{dom.window.close();}
 assert.equal(render(f).indexable,true);assert.equal(p[url],fingerprint(render(f).html,url));
 if(prev)assert.deepEqual(changedUrls(JSON.parse(prev.files['indexnow-manifest.json']).pages,p),[]);
 return true;
}
function store(){
 const data=new Map();let pointer=null;
 return createChunkedPublication({key:'opt-01e3g-test:seo-parity-fixture:active',validateSEO:gate,
 blobs:{async getWithMetadata(k){return data.has(k)?{data:data.get(k)}:null;},async setJSON(k,v){if(data.has(k))return {modified:false};data.set(k,v);return {modified:true};}},
 redis:{async get(){return pointer;},async eval(s,k,[old,next]){if(JSON.stringify(pointer??{id:null,revision:0})!==old)return 0;pointer=JSON.parse(next);return 1;}}});
}
test('real AJSEE Czech renderer and IndexNow fingerprint survive chunked roundtrip and rollback',async()=>{
 const p=store(),f=assets(),a=await p.stage(f);assert.equal(await p.activate(a,await p.pointer()),true);
 const read=(await p.read()).files;assert.deepEqual({...read},f);assert.deepEqual(render(read),render(f));
 const late=new Date(+now+86400001);assert.deepEqual(render(read,late),render(f,late));assert.equal(render(read,late).indexable,false);
 const b=await p.stage(f,a);assert.equal(await p.activate(b,await p.pointer()),true);assert.equal(await p.rollback(a,await p.pointer()),true);
 assert.equal((await p.read()).id,a);
});
test('real approval and fingerprint checks block semantic changes and preserve pointer',async()=>{
 const p=store(),f=assets(),a=await p.stage(f);await p.activate(a,await p.pointer());const old=await p.pointer();
 for(const mutate of [x=>{const m=JSON.parse(x['approvals.json']);m.entries[0].rightsConfirmed=false;x['approvals.json']=JSON.stringify(m);},x=>{x['sitemap.xml']=x['sitemap.xml'].replace(url,'https://ajsee.cz/events');},x=>{const m=JSON.parse(x['indexnow-manifest.json']);m.pages[url]='a'.repeat(64);x['indexnow-manifest.json']=JSON.stringify(m);}]){
 const bad={...f};mutate(bad);const b=await p.stage(bad,a);await assert.rejects(p.activate(b,old));assert.deepEqual(await p.pointer(),old);
 }
});
