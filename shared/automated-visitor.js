// Crawlers that ignore robots.txt follow ticket links and would count as
// affiliate clicks. Every current browser states on its own where a visit comes
// from (Sec-Fetch-*); a script that only borrows a browser's name does not.
// A false answer never blocks anyone: the visitor still reaches the same event.
const ROBOT = /(?<!cu)bot\b|crawl|spider|slurp|headless|externalhit|externalagent|webindexer|facebookcatalog|python|curl\/|wget|scrapy|axios|go-http|okhttp|java\/|^node/i;

export function isAutomatedVisitor(headers) {
  // Internal calls without any request headers are not a visit.
  if (!headers) return false;
  const values = Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), String(value ?? '')]));
  const agent = values['user-agent'] || '';
  if (!agent.trim() || ROBOT.test(agent)) return true;
  // A link loaded in advance is not a click.
  if (/prefetch|prerender/i.test((values['sec-purpose'] || '') + (values.purpose || ''))) return true;
  if (values['sec-fetch-site']) return false;
  const version = pattern => Number(agent.match(pattern)?.[1] || 0);
  return version(/\bChrome\/(\d+)/) >= 80 || version(/\bFirefox\/(\d+)/) >= 90 || (/\bSafari\//.test(agent) && version(/\bVersion\/(\d+)/) >= 17);
}
