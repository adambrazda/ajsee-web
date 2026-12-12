import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { collectHomeFeaturedSources, createHomeFeaturedSnapshot } from '../shared/home-featured-source.js';
import { prepareHomeFeaturedPublication } from '../shared/event-details/featured.js';
import { saveEventLandings } from './event-landing-pages.mjs';

const root = new URL('../', import.meta.url);
const config = JSON.parse(await readFile(new URL('content/home/featured.json', root), 'utf8'));
const now = new Date();
const localFeeds = {};
if (!process.argv.includes('--from-production')) {
  for (const provider of ['smsticket', 'colosseumticket']) {
    try { localFeeds[provider] = JSON.parse(await readFile(new URL(`public/data/${provider}-events.json`, root), 'utf8')); }
    catch { /* A missing local source can be read from the published site. */ }
  }
}
const sources = await collectHomeFeaturedSources({ localFeeds, apiKey: process.env.TM_API_KEY || process.env.TICKETMASTER_API_KEY || '', now,
  quotaLane: process.env.CONTEXT === 'production' ? 'maintenance' : 'public' });
const { snapshot } = prepareHomeFeaturedPublication(createHomeFeaturedSnapshot(sources, config, { now }));
if (snapshot.events.length < 6) throw new Error('Cannot build a complete six-card homepage recommendation pool');
await mkdir(new URL('public/data/', root), { recursive: true });
await writeFile(new URL('public/data/home-featured-events.json', root), JSON.stringify(snapshot));
await saveEventLandings(sources.events, now);
console.log(`[home tips] ${snapshot.events.length} candidates; ${JSON.stringify(snapshot).length} bytes; sources ${Object.entries(snapshot.sources).map(([name, value]) => `${name}:${value.state}`).join(', ')}`);
