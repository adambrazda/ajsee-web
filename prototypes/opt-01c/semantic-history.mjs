import {nextHistory,validateHistory} from '../../shared/sitemap-history.js';
import {validatePages,changedUrls} from '../../shared/indexnow.js';
import {isDeepStrictEqual} from 'node:util';
// Offline history gate. Rendered-page hashes must be supplied by a trusted renderer.
export function validateHistoryTransition(previous,candidate,{observedAt,publicationId,renderedPages}){
 const old=validateHistory(JSON.parse(previous['history.json']));
 const next=validateHistory(JSON.parse(candidate['history.json']));
 const registry=JSON.parse(candidate['registry.json']);
 const manifest=JSON.parse(candidate['indexnow-manifest.json']);
 const pages=validatePages(renderedPages);
 if(manifest.version!==1||!isDeepStrictEqual(manifest.pages,pages))throw Error('IndexNow fingerprint mismatch');
 const projected=nextHistory(old,{version:2,deployId:publicationId,observedAt,pages:Object.fromEntries(Object.entries(pages).map(([url,hash])=>[url,{hash,date:null}])),cityRegistry:registry},{id:publicationId,publishedAt:observedAt});
 if(!projected||!isDeepStrictEqual(projected.state,next))throw Error('History transition mismatch');
 return {changed:changedUrls(Object.fromEntries(Object.entries(old.pages).map(([url,e])=>[url,e.hash])),pages)};
}
