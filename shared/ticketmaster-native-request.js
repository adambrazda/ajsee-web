// Modern Fetch API entry points retain the internal legacy response contract.
export async function runTicketmasterRequest(request, legacyHandler) {
  const url = new URL(request.url);
  const query = Object.fromEntries(url.searchParams);
  if (url.searchParams.size !== Object.keys(query).length) {
    return Response.json({ error: 'Duplicate query parameters' }, { status: 400, headers: { 'cache-control': 'no-store' } });
  }
  const response = await legacyHandler({
    httpMethod: request.method, rawUrl: request.url,
    headers: Object.fromEntries(request.headers), queryStringParameters: query
  });
  return new Response([204,205,304].includes(response.statusCode) ? null : response.body,
    { status: response.statusCode, headers: response.headers });
}
