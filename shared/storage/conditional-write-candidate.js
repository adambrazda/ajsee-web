// Candidate only: callers must stop on UNKNOWN, never blindly retry.
// Operation IDs must be unique per logical mutation and persisted by callers.
import legacyPilot from '../../content/event-detail-pilot.json' with { type: 'json' };
import { createHash } from 'node:crypto';
import { protectedWritesAllowed } from './protected-write-mode.js';
import { HISTORY_STORE, HISTORY_KEY, nextHistory, validateHistory } from '../sitemap-history.js';
import { legacySchedulerAllowed, legacyHistoryAllowed } from './legacy-catalog-capability.js';
import { dailySlot } from '../daily-refresh-schedule.js';
import { validRunId } from '../daily-refresh.js';
const digest = value => createHash('sha256').update(value).digest('hex');
const validTag = tag => typeof tag === 'string' && tag.trim().length > 0;
// Metadata is a flat JSON object of scalar values; reserved fields are internal.
const reserved = new Set(['ajseeOperationId','ajseePayloadHash','ajseeMetadataHash','__proto__','constructor','prototype']);
function normalizeMetadata(metadata) {
  if (!metadata || ![Object.prototype,null].includes(Object.getPrototypeOf(metadata))) throw new TypeError('Invalid application metadata');
  const entries = Object.entries(metadata);
  for (const [key,value] of entries) {
    if (!key || reserved.has(key) || !(typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) || value === null)) throw new TypeError('Invalid application metadata field');
  }
  return Object.fromEntries(entries.sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0));
}
async function writeWithIntegrity({store,key,data,operationId,previousEtag,create=false,metadata={}}) {
  if (!store || typeof key !== 'string' || !key || typeof operationId !== 'string' || !operationId.trim() ||
      (create ? previousEtag !== undefined : !validTag(previousEtag))) throw new TypeError('Invalid conditional write');
  const body = JSON.stringify(data);
  if (typeof body !== 'string') throw new TypeError('Invalid JSON payload');
  const hash = digest(body);
  const application = normalizeMetadata(metadata);
  const metadataHash = digest(JSON.stringify(application));
  const expectedMetadata = {...application,ajseeOperationId:operationId,ajseePayloadHash:hash,ajseeMetadataHash:metadataHash};
  let result;
  try {
    result = await store.set(key,body,{
      ...(create ? {onlyIfNew:true} : {onlyIfMatch:previousEtag}),
      metadata:expectedMetadata
    });
  } catch {
    // A transport failure does not prove that the write did not happen.
  }
  if (result?.modified === true && validTag(result.etag)) return {status:'COMMITTED',etag:result.etag};
  try {
    const current = await store.getWithMetadata(key,{type:'text',consistency:'strong'});
    if (current && validTag(current.etag) && current.metadata?.ajseeOperationId === operationId &&
        current.metadata?.ajseePayloadHash === hash && current.metadata?.ajseeMetadataHash === metadataHash &&
        Object.keys(current.metadata).length === Object.keys(expectedMetadata).length &&
        Object.entries(expectedMetadata).every(([k,v]) => Object.hasOwn(current.metadata,k) && current.metadata[k] === v) && typeof current.data === 'string' && digest(current.data) === hash) {
      return {status:'RECOVERED',etag:current.etag};
    }
  } catch {
    // Fail closed on unavailable or invalid readback.
  }
  // Even modified:false may follow a committed write subsequently overwritten.
  // Without a durable operation ledger, a conflict cannot be proven here.
  return {status:'UNKNOWN'};
}

export async function conditionalWrite(args) {
  if (!protectedWritesAllowed()) return {status:'UNKNOWN'};
  return writeWithIntegrity(args);
}
// Narrow exception: only ephemeral review rate counters, never arbitrary keys or payloads.
export async function writeReviewRateCounter({getStoreFn,name,key,count,operationId,previousEtag,create=false}) {
  if (!/^review-engagement-rate-v1(?:-preview-\d+|-agent-[a-z0-9-]{1,48})?$/.test(name) ||
      !/^minute\/\d{1,12}\/[a-f0-9]{64}$/.test(key) || !Number.isSafeInteger(count) || count<1 || count>60) throw Error('Invalid rate counter');
  const store=getStoreFn({name,consistency:'strong'});
  return writeWithIntegrity({store,key,data:{count},operationId,previousEtag,create});
}

// Fixed scheduler destination; never grants access to other protected keys.
export async function writeLegacySchedulerClaim({deploy,getStoreFn,data,previousEtag,create=false}) {
  if (!legacySchedulerAllowed(deploy)) return {status:'UNKNOWN'};
  if (!Number.isSafeInteger(data?.slot) || dailySlot(data.slot)!==data.slot ||
      !validRunId(data.runId) || typeof data.claimedAt!=='string' ||
      !Number.isFinite(Date.parse(data.claimedAt)) ||
      dailySlot(Date.parse(data.claimedAt))!==data.slot ||
      (create ? previousEtag!==undefined : !validTag(previousEtag))) throw Error('Invalid legacy scheduler claim');
  const store=getStoreFn({name:'daily-production-refresh-v1',consistency:'strong'});
  return writeWithIntegrity({store,key:'latest',data:{slot:data.slot,runId:data.runId,claimedAt:data.claimedAt},operationId:data.runId,previousEtag,create});
}

export async function writeLegacySitemapHistory({deploy,getStoreFn,manifest,previous,operationId,previousEtag,create=false}) {
  if (!legacyHistoryAllowed(deploy)) return {status:'UNKNOWN'};
  if (create ? previousEtag!==undefined || previous!=null : !validTag(previousEtag) || !previous) throw Error('Invalid history write condition');
  if (manifest.cityRegistry && manifest.activation?.mode!=='history') throw Error('Registry requires verified activation');
  const next=nextHistory(previous,manifest,deploy);
  if (!next) return {status:'UNCHANGED'};
  validateHistory(next.state);
  const store=getStoreFn({name:HISTORY_STORE,consistency:'strong'});
  return writeWithIntegrity({store,key:HISTORY_KEY,data:next.state,operationId,previousEtag,create});
}

 // Fixed pilot snapshot destination; no arbitrary store or key.
export async function writeLegacyPilotSnapshot({deploy,getStoreFn,data,operationId,previousEtag,create=false}) {
  if (!legacySchedulerAllowed(deploy)) return {status:'UNKNOWN'};
  if (data?.version!==1 || !Number.isFinite(Date.parse(data.generatedAt)) ||
      !Array.isArray(data.events) || data.events.length!==legacyPilot.events.length ||
      new Set(data.events.map(e=>e.id)).size!==legacyPilot.events.length ||
      legacyPilot.events.some(e=>!data.events.some(row=>row.id===e.id&&row.partner===e.partner)))
    throw Error('Invalid legacy pilot snapshot');
  const store=getStoreFn({name:'event-details-v1',consistency:'strong'});
  return writeWithIntegrity({store,key:'current',data,operationId,previousEtag,create});
}

 // Legacy homepage snapshot: fixed destination and validated recommendations.
export async function writeLegacyHomeSnapshot({deploy,getStoreFn,data,operationId,previousEtag,create=false}) {
  if (!legacySchedulerAllowed(deploy)) return {status:'UNKNOWN'};
  if (data?.version!==1 || !Number.isFinite(Date.parse(data.generatedAt)) ||
      !Array.isArray(data.events) || !Array.isArray(data.recommendedIds) ||
      data.recommendedIds.length<6 || new Set(data.recommendedIds).size!==data.recommendedIds.length ||
      data.recommendedIds.some(id=>typeof id!=='string'||!data.events.some(event=>event.id===id)) ||
      !data.sources || Object.keys(data.sources).length===0 ||
      Object.values(data.sources).some(source=>source?.state!=='ok') ||
      (create ? previousEtag!==undefined : !validTag(previousEtag)))
    throw Error('Invalid legacy homepage snapshot');
  const store=getStoreFn({name:'home-featured-v1',consistency:'strong'});
  return writeWithIntegrity({store,key:'current',data,operationId,previousEtag,create});
}

export async function writeLegacyFeaturedPage({deploy,getStoreFn,data,operationId,previousEtag,create=false}) {
  if (!legacySchedulerAllowed(deploy) && !legacyHistoryAllowed(deploy)) return {status:'UNKNOWN'};
  if (typeof data?.id!=='string' || !data.id || data.featured!==true ||
      data.slug!=='tip-'+digest(data.id).slice(0,20) ||
      !Number.isFinite(Date.parse(data.lastVerifiedAt)) ||
      typeof data.title!=='string' || !data.title.trim() ||
      !Number.isFinite(Date.parse(data.startDate)) ||
      !['ticketmaster','smsticket','colosseumticket'].includes(data.partner) ||
      (create ? previousEtag!==undefined : !validTag(previousEtag)))
    throw Error('Invalid legacy featured page');
  const store=getStoreFn({name:'home-featured-details-v1',consistency:'strong'});
  return writeWithIntegrity({store,key:data.slug,data,operationId,previousEtag,create});
}
