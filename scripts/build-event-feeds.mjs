import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packEventFeed, unpackEventFeed } from '../shared/event-feed.js';
import { eventTime } from '../src/event-pagination.js';
import { withProviderDateRange } from '../src/provider-event-dates.js';
import { isLocalEventDateAvailable } from '../src/event-calendar.js';

const DAY = 86400000;

async function writeFeed(file, contents) {
  const temporary = `${file}.tmp-${process.pid}`;
  try {
    await writeFile(temporary, contents, 'utf8');
    await rename(temporary, file);
  } finally { await rm(temporary, { force: true }); }
}

export async function buildEventFeeds(dataDir = path.resolve('public/data'), { now = new Date() } = {}) {
  const results = [];
  const listingThrough = now.getTime() + 7 * DAY;
  const activeSince = new Date(now.getTime() - DAY);
  for (const provider of ['smsticket', 'colosseumticket']) {
    const original = path.join(dataDir, `${provider}-events.json`);
    const output = path.join(dataDir, `${provider}-events.compact.json`);
    const upcoming = path.join(dataDir, `${provider}-events.upcoming.json`);
    let raw;
    try { raw = await readFile(original, 'utf8'); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      // Local development may not have the optional Colosseum snapshot yet.
      await rm(output, { force: true });
      await rm(upcoming, { force: true });
      continue;
    }
    const payload = JSON.parse(raw);
    const serialized = JSON.stringify(packEventFeed(payload));
    // Every build checks every field, occurrence and metadata value after a
    // complete wire round trip before publishing the smaller alternative.
    assert.deepEqual(unpackEventFeed(JSON.parse(serialized)), payload);
    await mkdir(dataDir, { recursive: true });
    await writeFeed(output, serialized);
    // Keep already-started events that are still open, and allow for timezone
    // normalization in the adapters when choosing the last guaranteed day.
    const events = payload.events.filter(event => {
      const occurrence = withProviderDateRange(event);
      return eventTime(occurrence) <= listingThrough + DAY &&
        isLocalEventDateAvailable(occurrence, activeSince, { allowBooking: provider === 'smsticket' });
    });
    const earlyPayload = JSON.stringify(packEventFeed({ events, listingThrough }));
    await writeFeed(upcoming, earlyPayload);
    results.push({ provider, events: payload.events.length,
      originalBytes: Buffer.byteLength(raw), compactBytes: Buffer.byteLength(serialized),
      upcomingBytes: Buffer.byteLength(earlyPayload) });
  }
  return results;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  for (const result of await buildEventFeeds()) console.log('[event-feeds]', JSON.stringify(result));
}
