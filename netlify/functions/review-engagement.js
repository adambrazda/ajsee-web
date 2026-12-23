import { protectedWritesAllowed } from '../../shared/storage/protected-write-mode.js';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { getStore } from '@netlify/blobs';
import { createReviewRateLimiter } from '../../shared/review-rate-limit.js';

import {conditionalWrite} from '../../shared/storage/conditional-write-candidate.js';

async function protectedEngagementCreate(store,key,createdAt,metadata) {
  const result=await conditionalWrite({store,key,data:{createdAt},operationId:randomUUID(),create:true,metadata});
  if (['COMMITTED','RECOVERED'].includes(result.status)) return true;
  const existing=await store.getWithMetadata(key,{type:'json',consistency:'strong'});
  if (existing?.etag && typeof existing.data?.createdAt==='string' && existing.metadata?.type===metadata.type && existing.metadata?.slug===metadata.slug) return false;
  throw createHttpError(503,'review-engagement-unavailable');
}

const STORE_NAME = 'review-engagement-v1';
const MAX_BODY_BYTES = 4096;

const ALLOWED_ACTIONS = new Set([
  'qualified_read',
  'like',
  'unlike'
]);

function getRequestHeader(
  headers = {},
  name
) {
  const normalizedName = String(name)
    .trim()
    .toLowerCase();

  for (
    const [key, value]
    of Object.entries(headers)
  ) {
    if (
      String(key).toLowerCase() ===
      normalizedName
    ) {
      return String(value || '').trim();
    }
  }

  return '';
}

function getRequestHostname(event = {}) {
  const headers = event.headers || {};

  const forwardedHost = getRequestHeader(
    headers,
    'x-forwarded-host'
  );

  const host =
    forwardedHost ||
    getRequestHeader(headers, 'host');

  return host
    .split(',')[0]
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, '');
}

function resolveStoreName(event = {}) {
  const hostname = getRequestHostname(event);

  const deployPreviewMatch = hostname.match(
    /^deploy-preview-(\d+)--/
  );

  if (deployPreviewMatch) {
    return (
      STORE_NAME +
      '-preview-' +
      deployPreviewMatch[1]
    );
  }

  const agentPreviewMatch = hostname.match(
    /^agent-([a-z0-9-]+)--/
  );

  if (agentPreviewMatch) {
    return (
      STORE_NAME +
      '-agent-' +
      agentPreviewMatch[1].slice(0, 48)
    );
  }

  return STORE_NAME;
}

const RESPONSE_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff'
};

function jsonResponse(
  statusCode,
  body,
  extraHeaders = {}
) {
  return {
    statusCode,
    headers: {
      ...RESPONSE_HEADERS,
      ...extraHeaders
    },
    body: JSON.stringify(body)
  };
}

function emptyResponse(statusCode, headers = {}) {
  return {
    statusCode,
    headers: {
      ...RESPONSE_HEADERS,
      ...headers
    },
    body: ''
  };
}

function createHttpError(statusCode, code) {
  const error = new Error(code);
  error.statusCode = statusCode;
  error.code = code;

  return error;
}

function normalizeSlug(value = '') {
  const slug = String(value)
    .trim()
    .toLowerCase();

  if (
    slug.length < 3 ||
    slug.length > 120 ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
  ) {
    throw createHttpError(
      400,
      'invalid-review-slug'
    );
  }

  return slug;
}

function normalizeVisitorId(
  value = '',
  { optional = false } = {}
) {
  const visitorId = String(value).trim();

  if (!visitorId && optional) {
    return '';
  }

  if (
    visitorId.length < 16 ||
    visitorId.length > 128 ||
    !/^[A-Za-z0-9_-]+$/.test(visitorId)
  ) {
    throw createHttpError(
      400,
      'invalid-visitor-id'
    );
  }

  return visitorId;
}

// New reactions require an explicitly configured server secret. Legacy
// hashes are lookup-only; they never authorize a new write.
function reactionHashes(slug, visitorId, env) {
  const secret = env.REVIEW_ENGAGEMENT_SALT || '';
  const primary = secret.length >= 32
    ? createHmac('sha256', secret).update('reaction-v2:' + slug + ':' + visitorId).digest('hex')
    : '';
  const legacy = visitorId.startsWith('rr_') ? [] : [
    env.REVIEW_ENGAGEMENT_LEGACY_SALT, env.REVIEW_ENGAGEMENT_SALT,
    env.NETLIFY_SITE_ID, 'ajsee-review-engagement-v1'
  ].filter(Boolean).map(salt => createHash('sha256').update(salt + ':' + visitorId).digest('hex'));
  return { primary, candidates: [...new Set([primary, ...legacy].filter(Boolean))] };
}

function readTokenHash(slug, token) {
  if (typeof token !== 'string' || !/^rd_[a-f0-9]{32,36}$/.test(token)) {
    throw createHttpError(400, 'invalid-read-token');
  }
  return 'v2-' + createHash('sha256').update(slug + ':' + token).digest('hex');
}

function getRequestBody(event) {
  const rawBody = event?.body || '';

  if (!rawBody) {
    return {};
  }

  const decoded = event.isBase64Encoded
    ? Buffer.from(rawBody, 'base64').toString('utf8')
    : rawBody;

  if (
    Buffer.byteLength(decoded, 'utf8') >
    MAX_BODY_BYTES
  ) {
    throw createHttpError(
      413,
      'request-body-too-large'
    );
  }

  try {
    const value = JSON.parse(decoded);

    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value)
    ) {
      throw new Error(
        'Body must be a JSON object.'
      );
    }

    return value;
  } catch {
    throw createHttpError(
      400,
      'invalid-json-body'
    );
  }
}

async function readEngagementState(store, slug, hashes = []) {
  const [likesResult, readsResult, ...visitorLikes] = await Promise.all([
    store.list({ prefix: 'likes/' + slug + '/', directories: false }),
    store.list({ prefix: 'reads/' + slug + '/', directories: false }),
    ...hashes.map(hash => store.getMetadata('likes/' + slug + '/' + hash))
  ]);
  return {
    slug,
    likes: Array.isArray(likesResult?.blobs) ? likesResult.blobs.length : 0,
    qualifiedReads: Array.isArray(readsResult?.blobs) ? readsResult.blobs.length : 0,
    likedByVisitor: visitorLikes.some(Boolean)
  };
}

async function writeEngagementAction({ store, slug, hashes, action, readToken }) {
  const createdAt = new Date().toISOString();
  if (action === 'qualified_read') {
    return protectedEngagementCreate(store,'reads/' + slug + '/' + readTokenHash(slug, readToken),createdAt,{type:'qualified_read',slug,createdAt});
  }
  const keys = hashes.candidates.map(hash => 'likes/' + slug + '/' + hash);
  const existing = (await Promise.all(keys.map(key => store.getMetadata(key))))
    .map((metadata, index) => metadata ? keys[index] : null).filter(Boolean);
  if (action === 'unlike') {
    if (!protectedWritesAllowed()) throw createHttpError(503,'protected-writes-held');
    await Promise.all(existing.map(key => store.delete(key)));
    if ((await Promise.all(keys.map(key=>store.getMetadata(key)))).some(Boolean)) throw createHttpError(503,'review-engagement-unavailable');
    return existing.length > 0;
  }
  if (existing.length) return false;
  if (!hashes.primary) throw createHttpError(503, 'reaction-configuration-unavailable');
  return protectedEngagementCreate(store,'likes/' + slug + '/' + hashes.primary,createdAt,{type:'like',slug,createdAt});
}

export function createReviewEngagementHandler({
  connectLambdaFn = null,
  getStoreFn = getStore,
  env = process.env
} = {}) {
  return async function reviewEngagementHandler(
    event = {}
  ) {
    const method = String(
      event.httpMethod || 'GET'
    ).toUpperCase();

    if (method === 'OPTIONS') {
      return emptyResponse(204, {
        'Access-Control-Allow-Methods':
          'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers':
          'Content-Type, X-AJSEE-Visitor-ID',
        Allow: 'GET, POST, OPTIONS'
      });
    }

    if (
      method !== 'GET' &&
      method !== 'POST'
    ) {
      return jsonResponse(
        405,
        {
          error: 'method-not-allowed'
        },
        {
          Allow: 'GET, POST, OPTIONS'
        }
      );
    }

    if (method === 'POST' && !protectedWritesAllowed()) return jsonResponse(503,{error:'protected-writes-held'});
    try {
      if (
        typeof connectLambdaFn === 'function'
      ) {
        connectLambdaFn(event);
      }

      const store = getStoreFn({
        name: resolveStoreName(event),
        consistency: 'strong'
      });

      if (method === 'GET') {
        const query =
          event.queryStringParameters || {};

        const slug = normalizeSlug(
          query.slug || ''
        );

        const requestHeaders =
          event.headers || {};

        const visitorHeader =
          requestHeaders['x-ajsee-visitor-id'] ||
          requestHeaders['X-AJSEE-Visitor-ID'] ||
          '';

        const visitorId = normalizeVisitorId(
          visitorHeader || query.visitorId || '',
          { optional: true }
        );

        const hashes = visitorId ? reactionHashes(slug, visitorId, env).candidates : [];

        const state =
          await readEngagementState(
            store,
            slug,
            hashes
          );

        return jsonResponse(200, state);
      }

      const body = getRequestBody(event);

      const slug = normalizeSlug(
        body.slug || ''
      );

      const action = String(
        body.action || ''
      ).trim();

      if (!ALLOWED_ACTIONS.has(action)) {
        throw createHttpError(
          400,
          'invalid-action'
        );
      }

      const isRead = action === 'qualified_read';
      if (isRead && body.visitorId) throw createHttpError(400, 'visitor-id-not-allowed-for-read');
      const hashes = isRead ? { primary: '', candidates: [] }
        : reactionHashes(slug, normalizeVisitorId(body.visitorId || ''), env);

      const modified =
        await writeEngagementAction({
          store,
          slug,
          hashes,
          action,
          readToken: body.readToken
        });

      const state =
        await readEngagementState(
          store,
          slug,
          hashes.candidates
        );

      return jsonResponse(200, {
        ...state,
        action,
        modified
      });
    } catch (error) {
      const statusCode =
        Number(error?.statusCode) || 503;

      const code =
        error?.code ||
        'review-engagement-unavailable';

      if (statusCode >= 500) {
        console.error(
          '[review-engagement]',
          error
        );
      }

      return jsonResponse(statusCode, {
        error: code
      });
    }
  };
}

function requestToLegacyEvent(request) {
  const url = new URL(request.url);

  const headers = Object.fromEntries(
    request.headers.entries()
  );

  // The public Request URL is the reliable deploy host.
  // This preserves preview-specific Blobs isolation even
  // when the runtime omits the original Host header.
  delete headers['x-forwarded-host'];
  headers.host = url.host;

  return {
    httpMethod: String(
      request.method || 'GET'
    ).toUpperCase(),

    headers,

    queryStringParameters:
      Object.fromEntries(
        url.searchParams.entries()
      )
  };
}

export function createModernReviewEngagementHandler({
  legacyHandler = createReviewEngagementHandler(),
  rateLimiter = createReviewRateLimiter()
} = {}) {
  return async function modernReviewEngagementHandler(
    request,
    _context
  ) {
    const event = requestToLegacyEvent(request);
    if (event.httpMethod === 'POST' && !protectedWritesAllowed()) return new Response(JSON.stringify({error:'protected-writes-held'}),{status:503,headers:RESPONSE_HEADERS});

    if (event.httpMethod === 'GET' || event.httpMethod === 'POST') {
      try {
        const allowed = await rateLimiter({ scope: resolveStoreName(event), ip: _context?.ip });
        if (!allowed.allowed) return new Response(JSON.stringify({ error: 'rate-limit-exceeded' }), {
          status: 429, headers: { ...RESPONSE_HEADERS, 'Retry-After': String(allowed.retryAfter) }
        });
      } catch {
        // Never log addresses, secret values or hashes. Fail closed if storage is unavailable.
        console.warn('[review-engagement] rate limiter unavailable');
        return new Response(JSON.stringify({ error: 'rate-limiter-unavailable' }), {
          status: 503, headers: { ...RESPONSE_HEADERS, 'Retry-After': '60' }
        });
      }
    }

    if (
      event.httpMethod !== 'GET' &&
      event.httpMethod !== 'HEAD'
    ) {
      event.body = await request.text();
    }

    const result = await legacyHandler(event);

    const status = Number(
      result?.statusCode
    ) || 200;

    const body = [204, 205, 304].includes(status)
      ? null
      : result?.body ?? '';

    return new Response(body, {
      status,
      headers: result?.headers || {}
    });
  };
}

export default
  createModernReviewEngagementHandler();

// Keep both routes; the distributed server-side limiter does not consume an edge rule.
export const config = {
  path: ['/api/review-engagement', '/.netlify/functions/review-engagement']
};
