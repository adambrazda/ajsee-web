import test from 'node:test';
import assert from 'node:assert/strict';
import {nextHistory} from '../../shared/sitemap-history.js';
import {validateHistoryTransition} from './semantic-history.mjs';
const a='https://ajsee.cz/events',b='https://ajsee.cz/blog/',c='https://ajsee.cz/akce/';
const h='a'.repeat(64),j='b'.repeat(64);
const old={version:2,deployId:'old',publishedAt:'2026-12-17T10:00:00Z',pages:{[a]:{hash:h,date:'2026-12-17'},[b]:{hash:h,date:'2026-12-17'}},retired:{}};
const registry={version:1,entries:[]},observedAt='2026-12-18T10:00:00Z',publicationId='isolated-data-2',renderedPages={[a]:j,[c]:h};
function fixture(){
 const state=nextHistory(old,{version:2,deployId:publicationId,observedAt,pages:Object.fromEntries(Object.entries(renderedPages).map(([u,hash])=>[u,{hash,date:null}])),cityRegistry:registry},{id:publicationId,publishedAt:observedAt}).state;
 return {previous:{'history.json':JSON.stringify(old)},candidate:{'history.json':JSON.stringify(state),'registry.json':JSON.stringify(registry),'indexnow-manifest.json':JSON.stringify({version:1,pages:renderedPages})},options:{observedAt,publicationId,renderedPages}};
}
test('legitimate added changed removed pages preserve history',()=>{const f=fixture();assert.deepEqual(validateHistoryTransition(f.previous,f.candidate,f.options).changed,[a,b,c].sort());});
test('reject lost retirement history, incorrect fingerprints and stale publication',()=>{const f=fixture();const bad=JSON.parse(f.candidate['history.json']);bad.retired={};assert.throws(()=>validateHistoryTransition(f.previous,{...f.candidate,'history.json':JSON.stringify(bad)},f.options),/History transition/);assert.throws(()=>validateHistoryTransition(f.previous,{...f.candidate,'indexnow-manifest.json':JSON.stringify({version:1,pages:{[a]:h}})},f.options),/fingerprint/);assert.throws(()=>validateHistoryTransition(f.previous,f.candidate,{...f.options,publicationId:'old'}),/History transition/);});
