import { effectiveCatalogManifest } from '../shared/city-automatic-manifest.js';
import { transitionCityRegistry } from '../shared/city-identity-registry.js';
import fs from 'node:fs/promises';
import { assertCityHistoryProjection } from '../shared/city-release-safety.js';
import { HISTORY_BASELINE,HISTORY_MANIFEST } from '../shared/sitemap-history.js';
import { CANDIDATE_XML } from '../shared/sitemap-candidate.js';
import { verifyPublicationIdentity } from './sitemap-publication.mjs';
const manifest=JSON.parse(await fs.readFile(HISTORY_MANIFEST,'utf8'));
if(['production','deploy-preview'].includes(process.env.CONTEXT)){
  const approval=JSON.parse(await fs.readFile('content/catalog-publication.json','utf8'));
  if(approval.version===2){
    const previous=JSON.parse(await fs.readFile(HISTORY_BASELINE,'utf8'));
    const snapshot=JSON.parse(await fs.readFile('dist/event-detail-assets/catalog.json','utf8'));
    const policy=JSON.parse(await fs.readFile('content/city-partner-content-policy.json','utf8'));
    const effective=effectiveCatalogManifest(approval,snapshot,policy);
    assertCityHistoryProjection({previous,approval:effective,projection:manifest,snapshot});
    if(JSON.stringify(manifest.cityRegistry)!==JSON.stringify(snapshot.cityRegistry))throw Error('Automatic registry differs from bundled snapshot');
    if(snapshot.cityRegistry)transitionCityRegistry(previous.history,manifest.cityRegistry,manifest.pages,new Date(manifest.observedAt));
    console.info('[city release safety] verified baseline and historical identities retained');
  }
}
if(manifest.activation){
  if(await fs.readFile('dist/sitemap.xml','utf8')!==await fs.readFile(CANDIDATE_XML,'utf8')) throw Error('Public sitemap differs from verified build artifact');
  await verifyPublicationIdentity(manifest);
  console.info('[sitemap-history] final static sitemap verified',manifest.activation);
}
