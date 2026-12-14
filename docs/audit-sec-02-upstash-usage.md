# SEC-02 — monthly Upstash usage monitoring (phase 1)

## Scope and design

Independent of the hourly Ticketmaster quota monitor and the daily refresh heartbeat. The documented Upstash Developer API GET /v2/redis/stats/{id} returns total_monthly_requests for the current month. Use that single integer, not a sum of daily or per-command charts. Fixed free-tier limit 500,000, matching the operator's current plan. Compare API value with console before enabling. The provider may update statistics asynchronously; no guarantee of immediate billing visibility. No Redis data-plane requests, writes, SCAN, key reads, provider reservations, affiliate changes or new dependencies. Only one management GET per scheduled invocation; at most 744 ordinary hourly invocations in a 31-day month. Two canonical published-deploy reads and up to two empty Healthchecks pings per healthy invocation. This adds small Netlify compute/requests, not a separate production build or a guaranteed zero-cost operation.

Schedule at :05 UTC each hour, accepted window :05–:15, opt-in and published production only. Check canonical deploy before reading stats and again before pings. Invalid configuration, timeout, malformed stats or unknown publication cannot report healthy. No retries; all errors sanitized. No response payload, database ID, user email, credential, or ping URL in logs. Stats from upstream only, no direct verification of individual commands. Free-tier quota must be reassessed if plan changes.

| Monthly commands | Status | Notification |
|---|---|---|
| 0–99,999 | healthy | both success pings |
| 100,000–249,999 | watch | log only, both pings |
| 250,000–349,999 | warning | warning check goes down |
| 350,000–449,999 | elevated | log escalation; warning remains down |
| 450,000–499,999 | critical | critical check also goes down |
| >=500,000 | exhausted | both checks down |

Missing/unknown data also withholds both heartbeats. Alert after the configured grace period, not immediate, and not a separate notification at every logged band. At rollover, healthy provider count restores both checks. Do not force traffic or exhaust the quota to test. No p50/p95 client-side latency aggregation here; analyze existing sanitized runtime logs separately (provider service latency is not network/client latency).

## Activation — not part of this draft

1. Confirm a native Upstash account and a dedicated Developer API key with **Read Only** permission. If the account UI does not offer read-only permission, stop: do not use a write-capable key or reuse the Redis REST token. Developer keys can be account-wide; verify the offered scope and expiry, select the narrowest available scope, and schedule key rotation before expiry. Use the actual database ID and the account email for Basic auth. Never put actual secrets in the repository, chat or build-scoped variables.
2. Create two independent Healthchecks checks: AJSEE – Upstash Usage Warning (50%) and AJSEE – Upstash Usage Critical (90%), simple period 1 hour, grace 20 minutes, existing verified email notification destination. Confirm plan capacity and pause until activation. Do not reuse the existing daily refresh or Ticketmaster quota URLs, or any other check.
3. Set AJSEE_UPSTASH_USAGE_DB_ID, AJSEE_UPSTASH_USAGE_EMAIL, AJSEE_UPSTASH_USAGE_API_KEY, AJSEE_UPSTASH_USAGE_WARNING_PING_URL, AJSEE_UPSTASH_USAGE_CRITICAL_PING_URL as Functions-only Production-context variables, sensitive values marked secret. Leave AJSEE_UPSTASH_USAGE_ENABLED absent/false until explicit release approval. Do not expose keys to preview/build.
4. Verify read-only GET against the console count using a local operator-side request with credentials kept out of logs/history. Do not enable automatic upgrades or billing.
5. After approved shared release, set/activate enabled=true according to Netlify environment deployment requirements, unpause checks at the appropriate time, confirm scheduled function registration, one real stats log and both pings. If env updates require a new deploy, configure before the single approved release. Confirm notification using an isolated test check, not by falsifying real stats or exhausting quotas.
6. If disabled later, pause both checks and remove/revoke unused credentials. Verify no real secrets in preview; fixture-only automated tests. No production merge or deploy authorized by this draft.

References: https://upstash.com/docs/devops/developer-api/redis/get_database_stats ; https://upstash.com/docs/devops/developer-api/authentication ; https://upstash.com/docs/devops/developer-api/introduction .
