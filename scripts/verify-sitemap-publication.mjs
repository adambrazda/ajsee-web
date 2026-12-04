import fs from 'node:fs/promises';
import { HISTORY_MANIFEST } from '../shared/sitemap-history.js';
import { CANDIDATE_XML } from '../shared/sitemap-candidate.js';
import { verifyPublicationIdentity } from './sitemap-publication.mjs';
const manifest=JSON.parse(await fs.readFile(HISTORY_MANIFEST,'utf8'));
if(manifest.activation){
  if(await fs.readFile('dist/sitemap.xml','utf8')!==await fs.readFile(CANDIDATE_XML,'utf8')) throw Error('Public sitemap differs from verified build artifact');
  await verifyPublicationIdentity(manifest);
  console.info('[sitemap-history] final static sitemap verified',manifest.activation);
}
