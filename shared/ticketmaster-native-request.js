// Modern Fetch API entry points retain the internal legacy response contract.
import { acceptsTicketmasterRequest, validTicketmasterEventsQuery, validTicketmasterCityQuery } from './ticketmaster-api-security.js';
import { checkTicketmasterClientRate } from './ticketmaster-quota.js';

export async function runTicketmasterRequest(request, legacyHandler, { endpoint, ip } = {}) {
  const url = new URL(request.url);
  const query = Object.fromEntries(url.searchParams);
  const error = (status, message, retryMs = 0) => Response.json({ error: message }, {
    status, headers: { 'cache-control': 'no-store', ...(retryMs ? { 'retry-after': String(Math.max(1, Math.ceil(retryMs / 1000))) } : {}) }
  });
  if (url.searchParams.size !== Object.keys(query).length) return error(400, 'Duplicate query parameters');
  const event = { httpMethod: request.method, rawUrl: request.url,
    headers: Object.fromEntries(request.headers), queryStringParameters: query };
  // Cheap origin, method and input validation precede the shared client gate.
  // Leave their original response shapes to the legacy handler.
  if (request.method === 'GET' && acceptsTicketmasterRequest(event) &&
      (endpoint === 'events' ? validTicketmasterEventsQuery(query) : validTicketmasterCityQuery(query))) {
    try {
      const rate = await checkTicketmasterClientRate({ endpoint, ip }, { signal: request.signal });
      if (!rate.allowed) return error(429, 'Too many requests', Math.max(1000, rate.retryMs));
    } catch { return error(503, 'Ticketmaster temporarily unavailable', 1000); }
  }
  const response = await legacyHandler(event);
  return new Response([204,205,304].includes(response.statusCode) ? null : response.body,
    { status: response.statusCode, headers: response.headers });
}
