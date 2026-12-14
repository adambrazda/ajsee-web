// Audit log only; never generates public files or starts external requests.
import { readFile } from 'node:fs/promises';
import { reconcileCatalogCohort } from '../shared/event-details/catalog-cohort.js';
if (process.env.CONTEXT === 'deploy-preview') {
  const cohort = JSON.parse(await readFile('content/catalog-review-cohort.json','utf8'));
  const feeds = Object.fromEntries(await Promise.all(['smsticket','colosseumticket'].map(async p =>
    [p, JSON.parse(await readFile('public/data/' + p + '-events.json','utf8'))])));
  const report = reconcileCatalogCohort(cohort, feeds);
  console.log('[catalog cohort] BEGIN fixed review cohort');
  console.log(JSON.stringify(report, null, 2));
  console.log('[catalog cohort] END fixed review cohort');
}
