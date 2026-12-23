# IndexNow

The build generates a verification text file at the domain root and a manifest of semantic hashes for canonical sitemap URLs. No outbound request occurs during the build. The Netlify scheduled function `indexnow-sync` runs every 15 minutes on the currently published production deploy only. First run submits all canonical URLs; later runs submit additions, changed hashes and URLs removed from the sitemap (a recheck, not a claim that the URL is 404). HTTP 200/202 advance the acknowledged snapshot in the strongly consistent `indexnow-v1` blob store. Errors retain the previous snapshot and retry no sooner than an hour. A conditional-write lease guards concurrent runs. In the OPT-01 candidate, ambiguous submission or settlement retains a hold; lease expiry alone does not authorize resend. Delivery is not exactly-once.

Inspect Netlify Functions > indexnow-sync > logs for `[indexnow] accepted`, HTTP status and count. `Run now` on the published deploy can trigger a check; previews intentionally skip. A 200/202 is acceptance, not proof of crawling or indexing. Bing Webmaster Tools > IndexNow is a separate dashboard; no Bing account or Google token is needed for API submission. Runtime-only changes to event details outside the sitemap/build are not automatically detected in this version. Removing an URL from sitemap does not itself deindex it. The public verification key is not a secret. Do not delete the accepted snapshot to force resubmission.

## Production verification diagnostics

Before submitting a nonempty delta, fetch the exact public key URL without following redirects, require HTTP 200, text/plain and matching key content. Logs distinguish key-verification and submission failures, include a bounded error response from the API, and explicitly report unchanged runs. Existing retry cooldown remains in force across deploys. A successful preflight proves accessibility from Netlify, not necessarily from the search engine's crawler.

## Reliability and operation (PR #326)

The manifest is generated at `generated/indexnow/manifest.json`, outside the publish directory, and included explicitly in the scheduled function bundle. The verification text file stays public. The existing `indexnow-v1` / `accepted` record and fingerprint algorithm are unchanged; no forced initial resubmission.

Consecutive failures use delays of 1, 2, 4, 8, 16, then 24 hours (24-hour cap on the interval, not a limit on attempts). From the third failure, the retry log is error-level. Successful HTTP 200 or 202 resets the counter; a 202 acknowledges receipt but key validation is pending. Do not retry unchanged URLs solely because of 202. Review Bing Webmaster Tools if validation remains pending. Logs for unchanged and deferred runs include the previous HTTP status, acceptance time, snapshot size and verification status; the snapshot size is not the previous batch size. Existing snapshots without a verification field are read using their HTTP code. A legacy cooldown is honored. All timestamps in logs are UTC ISO strings.

Use the `accepted` blob to check the latest HTTP code and acceptance time, or inspect the new unchanged log. Never clear production state simply to test deduplication. No public diagnostics endpoint is added. A 200 confirms successful submission, not indexing. A missing manifest or storage error is logged and fails closed. Production checks: key 200, old public manifest no longer served as JSON, unchanged or incremental accepted batch, correct status, and no new full resend unless content actually requires it.

## Delta diagnostics

Successful IndexNow submissions log `count` (batch size), `addedCount`, `changedCount`, `removedCount` (the three disjoint components of the batch) and `acceptedCount` (size of the newly acknowledged manifest). A later unchanged run does not reconstruct the previous batch. No change to submission or retry behavior. The sitemap recorder separately logs `[sitemap-history] published delta` only after a successful conditional state write, comparing the active stored URL sets and showing changed content, date-only changes, additions (including returns), and removals. Each list has a full count and at most twenty sorted URLs plus an omitted count. Initial publication logs only a total. No full hashes, provider links or credentials are logged. This compares stored publications, not Search Console indexing or every runtime detail change.

## OPT-01 candidate recovery retention (H4D)

This is a candidate policy, not authorization to deploy or run recovery.
IndexNow keeps consumed authorization IDs in the accepted snapshot, with a maximum of 1,000 recovery entries. At 800 entries arrange a read-only capacity review; this is a manual operational threshold, not an implemented alert. At 1,000 entries further recovery fails closed. Never truncate, reset or restore an older snapshot without preserving all consumed IDs. Normal submissions must preserve recovery history. Legacy lastRecovery-only records remain replay protected. Invalid or inconsistent history blocks recovery.

Moderation and translation reserve authorization IDs using separate create-only keys under moderation-recovery-authorizations/ and translation-recovery-authorizations/. These keys are not completion records and must not be deleted on expiry, failure or routine cleanup. No automatic TTL, compaction or deletion is authorized. Retain them pending a reviewed retention and privacy policy; restrict access to operator and evidence identifiers. Monitor count and storage usage read-only before enabling live recovery.

A future migration requires a durable replay ledger, verified complete migration, concurrency fencing, rollback that cannot resurrect consumed IDs, and independent validation. No cross-key atomicity is assumed. The existing limit is deliberately retained; this step does not implement unbounded recovery capacity or an external ledger.
