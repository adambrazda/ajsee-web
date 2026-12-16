import { buildLocalizedSeoShadow } from './build-localized-seo-shadow.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { MANIFEST, validatePages } from '../shared/indexnow.js';
import { HISTORY_MANIFEST, HISTORY_BASELINE, projectWithFallback, validateHistory } from '../shared/sitemap-history.js';
import { CANDIDATE_XML } from '../shared/sitemap-candidate.js';
import { REGISTRY_XML, resolvePublication, selectPublicPages } from './sitemap-publication.mjs';

import {historyFingerprint,renderCandidateXml} from './sitemap-artifacts.mjs';
export {historyFingerprint,renderCandidateXml} from './sitemap-artifacts.mjs';

export async function buildSitemapHistory() {
  const index = JSON.parse(await fs.readFile(MANIFEST, 'utf8'));
  if (index.version !== 1) throw Error('Unexpected IndexNow version');
  validatePages(index.pages);
  const xml=await fs.readFile('dist/sitemap.xml','utf8');
  const dom = new JSDOM(xml, { contentType: 'application/xml' });
  const pages = {};
  try {
    for (const node of dom.window.document.querySelectorAll('url')) {
      const url = node.querySelector('loc').textContent.trim();
      if (Object.hasOwn(pages, url) || !Object.hasOwn(index.pages, url)) throw Error('Unexpected sitemap URL: ' + url);
      const route = new URL(url).pathname;
      const hash = /\/udalosti\//.test(route)
        ? historyFingerprint(await fs.readFile(path.join('dist', route + 'index.html'), 'utf8'), url)
        : index.pages[url];
      pages[url] = { hash, date: node.querySelector('lastmod')?.textContent.trim() || null };
    }
  } finally { dom.window.close(); }
  if (Object.keys(pages).length !== Object.keys(index.pages).length) throw Error('History coverage mismatch');
  await fs.mkdir(path.dirname(HISTORY_MANIFEST), { recursive: true });
  const deployId = process.env.DEPLOY_ID || null;
  const observedAt = new Date().toISOString();
  let history=null, verifiedId=null;
  try {
    const snapshot=JSON.parse(await fs.readFile(HISTORY_BASELINE,'utf8'));
    if(deployId && snapshot.deployId===deployId && snapshot.history){
      history=validateHistory(snapshot.history);
      verifiedId=snapshot.publishedDeployId;
    }
  } catch { console.warn('[sitemap-history] stored baseline unavailable at projection'); }
  const {baseline:verified,live,storedFloor,activation}=await resolvePublication({history,verifiedId,observedAt});
  const projected=projectWithFallback(verified,pages,observedAt);
  const proposal=projected.proposal, baseline=projected.baseline;
  if(projected.fallback){
    if(activation?.mode==='history') activation.mode='live-floor';
    console.warn('[sitemap-history] projection fallback; validated date floors retained');
  }
  const proposed=activation?selectPublicPages(pages,proposal.pages,live?.floor||{},storedFloor):proposal.pages;
  const candidateXml=renderCandidateXml(xml,proposed);
  await fs.writeFile(REGISTRY_XML,xml);
  const citySnapshot=JSON.parse(await fs.readFile('dist/event-detail-assets/catalog.json','utf8').catch(error=>{if(error.code==='ENOENT')return '{}';throw error;}));
  const cityRegistry=citySnapshot.cityRegistry;
  if(cityRegistry&&['production','deploy-preview'].includes(process.env.CONTEXT)&&activation?.mode!=='history')throw Error('Automatic registry requires verified history activation');
  await fs.writeFile(HISTORY_MANIFEST, JSON.stringify({ version:2, deployId, observedAt, pages,...(cityRegistry?{cityRegistry}:{}),
    baselineDeployId:baseline?.deployId || null, proposed, activation }));
  await fs.writeFile(CANDIDATE_XML,candidateXml);
  if(activation){
    await fs.writeFile('dist/sitemap.xml',candidateXml);
    console[baseline?'info':'warn']('[sitemap-history] static sitemap activated',activation);
  }
  await buildLocalizedSeoShadow();
  console.log('[sitemap-history] shadow projection', { baseline:!!baseline, ...proposal.counts });
  console.log('[sitemap-history] private candidate:', Object.keys(pages).length, 'URLs; no production writes during build');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildSitemapHistory();
