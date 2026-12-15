# GROW-05O — release runbook

## Scope and approval

GROW-05M visual design is locked. GROW-05N passed the 15 December 2026 deploy-preview build: 112 detail/catalogue tests; 111 feed/refresh tests; isolated sitemap 454 URLs (249 existing + 6 city pages + 199 eligible details), 232 listing candidates, 33 held for insufficient description. These counts are observations, not fixed release targets. The next build must use fresh data. Neither preview nor a successful rehearsal authorizes a production release.

GROW-05O keeps all three committed publication gates disabled. No deploy hook, production Blob write, IndexNow submission or merge to main is triggered by this stage.

## Pre-activation acceptance

1. Deploy Preview #373 must be green with all required tests. The private enabled writer must exercise the same implementation as production, actual catalogue and city final verifiers, and the refresh-status marker. Look for [city activation rehearsal].
2. [city activation crawl rehearsal] must show all sitemap URLs reachable from the homepage without JS, zero orphans and unreachable URLs, correct canonical/robots metadata and no false language alternatives.
3. [city activation registry rehearsal] must show the real recorder executed against an injected CAS store, zero preview/real writes, first simulated write accepted, repeat ignored, changed floor rejected and forward rollback preserving registry identities with HTTP 410 on withdrawn detail. The store is in memory; this is not evidence of an actual production write.
4. [city indexing rehearsal] must show the same candidate URL count in sitemap, IndexNow and history, zero extra Ticketmaster queries, private output removed, real build unchanged. Real public sitemap remains the baseline count. Existing UX tests must remain green.
5. Check the current published deploy and verified history agree; no simultaneous releases. Check the existing daily scheduler and heartbeat configuration are enabled in the production environment (do not print secret values). Confirm the scheduler can use the existing build hook for main. Do not start a build merely to inspect configuration.

## Activation change — only after explicit owner authorization

Prepare one atomic commit containing these three configuration changes; do not activate any one separately:
- content/city-catalog-publication.json: enabled true; providers smsticket, colosseumticket and ticketmaster each have factualListingsConfirmed true, rightsRef AJSEE-OWNER-CONFIRMED-CONTENT-POLICY-V1, approvedAt the recorded owner confirmation timestamp (2026-12-15T00:00:00+01:00, as in the existing content policy). Use the existing owner confirmation, not fabricated per-event editorial approvals.
- content/catalog-publication.json: version 2, enabled true, entries [].
- content/city-partner-content-policy.json: productionEnabled true; preserve ownerConfirmed and the three providers' original rights settings.

Review config diff and current main compatibility. Run a protected enabled candidate build before release if available; otherwise rely on the private rehearsal plus all production build guards and explicitly disclose the remaining limitation. Do not publish an enabled candidate on an unprotected review host as an indexable alternate origin. Only merge/publish the approved release after explicit authorization. A failed build must leave current production intact.

## Production acceptance (after authorization and release)

- Confirm canonical production deploy ID matches the completed build and all three gates. Check [city automatic publication], [city publication verified], [catalog integration verified] and verified history.
- Read production sitemap and confirm all six /akce/{praha,brno,ostrava,plzen,zlin,bratislava}/ routes; all and only currently eligible new details; no preview paths or fictional language variants. Compare counts and actual URL membership with generated IndexNow and history manifests. Existing public URLs must not disappear as a consequence of catalog activation; independently expiring legacy events may legitimately change.
- Check all six public city URLs return 200, have self canonical and no noindex; inspect actual initial HTML links from /events, including photo, title, button and back navigation. Verify representative eligible detail per available provider with GET/HEAD, canonical, visible text, photo, correct Event schema and valid affiliate destinations without purchasing. Check invalid route returns 404.
- Confirm register-sitemap-history recorded this exact production deploy; read history identity/count and compare refresh-status.json cityCatalog and sitemap. Inspect IndexNow submission result and submit/refresh the canonical sitemap in Google Search Console using the authorized workflow; never interpret submission as guaranteed indexing.
- Existing daily hook 03:37 UTC (04:37 CET / 05:37 CEST), heartbeat 04:27 UTC. Verify two following actual refresh cycles: published deploy and fresh feed observations, matching registry/marker/sitemap, stable surviving URLs and monitored heartbeat. Avoid running extra partner calls or creating duplicate schedules.
- Monitor source freshness, held/expired counts, coverage (Ticketmaster bounded sample), 5,000 registry and 50,000 permanent route caps, overall sitemap 10,000 configured maximum.

## Stop / rollback

Block release if the baseline is missing/mismatched, stale sources, any verification fails, or crawl/affiliate/robots contract differs. After activation, if a production check fails, inspect the published identity and recorder status first. Never republish an older immutable deployment or delete stored history. If an actual registry write is missing, recover/verify that exact published manifest and recorded baseline before attempting any new v2 build; the fail-closed history guard intentionally blocks an unverifiable replacement. Do not improvise or bypass with emergency mode.

If history is verified and withdrawal is necessary, make a **new forward build** disabling all three gates together: city providers {}, detail entries [], content productionEnabled false. Preserve the existing history and known detail route hashes; verify removal of city pages and detail URLs from sitemap, native current links removed, known withdrawn details return 410/noindex/no-store. A later authorized reactivation may use the retained factual records when still valid. Real rollback has not been performed.

## Evidence limitations

The rehearsal uses genuine build-time inventory and the production writer, but no real enabled production deploy, storage write, hosted HTTP route, live search-engine submission, or consecutive daily production releases has been executed. The simulated first release and rollback exercise the real recorder with an injected in-memory store and a verified stored floor; they are not a full hosted rollback build. Google indexation remains a post-release measurement, not an acceptance claim about the rehearsal.
