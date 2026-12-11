# SEC-02B — bounded Ticketmaster lookups (audit v62)

Stage A manual acceptance: 8/8 confirmed by operator on 2026-12-11. Stage B is stacked in draft PR #361; no production release.

- Exact countries and strict known cities with existing local coordinate records require zero Ticketmaster calls. Existing city identity and scope rules stay authoritative. Unknown cities retain city, venue-keyword, event-keyword and alternate-locale discovery, up to 4 requests, 500 ms per attempt and 1400 ms overall (including body; best effort within JS scheduling).
- Identical overlapping lookups share work in one warm function instance; at most 8 distinct lookups run per instance. 429 pauses new upstream calls in that instance; local/cached data still works. Partial results remain usable but are not stored as complete, and empty results are retryable. Browser honors partial marker and bounds its cache to 256 entries.
- Server city cache: 512 entries / estimated 2 MiB; events cache: 128 entries / estimated 16 MiB. LRU, expiry, oversize skip; budgets estimate strings, not whole process RAM. Retain stale event responses for existing 45-minute window after fresh TTL expires.
- Trade-off: rare locations can return fewer remote suggestions than unlimited prior fan-out; local city catalogue remains in use. No global limit claim: independent function instances, preview/production, scheduled jobs and builds are outside these per-instance controls. Stage C owns platform rule registration and shared quota protection.
- Regression tests use mocks only. Preview acceptance: six languages, regional cities, known cities, country scopes, AI radius, Near Me, repeat/rapid typing, event pagination and affiliate links. No live stress test.
