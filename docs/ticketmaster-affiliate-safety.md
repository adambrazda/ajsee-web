# Ticketmaster affiliate safety contract

This document describes a revenue-critical production invariant.

## Why this exists

Ticketmaster affiliate links run through Impact. The Impact redirect chain can include
`ticketmaster.evyy.net` and the sync domain `ojrq.net`.

Some corporate DNS / firewall products, including pfBlockerNG DNSBL, can block or
intercept `ojrq.net`. If the customer's browser is sent directly through that chain,
the purchase journey can stop on a TLS/certificate error before Ticketmaster opens.

AJSEE previously solved this in May 2026 with a Netlify outbound function that inspected
the chain server-side. That protection was later removed during an affiliate-routing
refactor. The regression reappeared in production in October 2026.

## Non-negotiable production invariant

In the default production mode:

1. The browser opens the AJSEE Netlify outbound endpoint.
2. Netlify builds the correct Impact tracking link.
3. Netlify resolves the Impact / `ojrq.net` redirect chain server-side.
4. The browser receives only the final Ticketmaster / allowed seller URL.
5. The final URL should carry affiliate evidence such as `clickId`, `irgwc=1`,
   `ircid`, `camefrom`, or AJSEE's Impact campaign/source values.
6. If server-side Impact resolution fails, the browser must fall back directly to the
   seller. It must not be exposed to `ticketmaster.evyy.net` or `ojrq.net`.

This prioritizes a working purchase journey while preserving affiliate attribution
whenever Impact is operational.

## Current Ticketmaster Czech Republic mapping

- AJSEE Impact partner ID: `7218577`
- Asset ID: `1958979`
- Program ID: `23901`
- Partner property ID: `8292139`

The previous CZ asset `2038768` is legacy-only and must not become the generated
default again.

## Emergency modes

`TM_IMPACT_TRACKING_MODE=server`
: Default and required production behavior.

`TM_IMPACT_TRACKING_MODE=affiliate`
: Emergency diagnostic override. This exposes the raw Impact chain to the browser and
  can fail on DNSBL / ad-blocking networks. Do not use as the normal production mode.

`TM_IMPACT_TRACKING_MODE=direct`
: Emergency bypass. Purchase flow remains available, but affiliate attribution can be
  lost.

Legacy `adaptive` maps to `server`.

## Guardrails

Every production build runs:

`npm run ticketmaster:safety`

The guard fails the build if the default server-side resolver, current CZ asset, direct
failure fallback, required tests, or other critical invariants disappear.

Behavioral regression tests live in:

`tests/tm-outbound.test.mjs`

Those tests are also included in the required prebuild test suite.

## Change policy

Any change to `netlify/functions/tmOutbound.js`, Ticketmaster Impact IDs, redirect
handling, or the safety guard must be treated as revenue-critical.

Before merging such a change:

- verify Netlify deploy preview,
- test on a normal network,
- test on a network that blocks `ojrq.net`,
- confirm the final Ticketmaster URL contains affiliate evidence,
- confirm the browser never visits `ojrq.net` in normal server mode,
- verify Impact reporting after its normal reporting delay.

Do not remove or weaken these protections as part of unrelated Ticketmaster, event-card,
tracking, or redirect refactors.


## Experimental standard browser integration — not approved for production

Incident opened 2026-12-07: Impact recorded the direct iPhone test, while
several server-originated clicks were not found in the reports at review
time. These are observations, not proof of data-centre filtering or lost
commission. The support investigation remains open.

The isolated branch `feature/ticketmaster-standard-impact` adds an explicit
`TM_IMPACT_TRACKING_MODE=standard` candidate. The existing `server`,
`affiliate`, `direct` and legacy mode selection are retained unchanged.
The default remains `server`. No public query parameter enables the new mode.

References:
- https://developer.ticketmaster.com/support/faq/ — API/feed URLs receive
  affiliate tracking when the publisher account is linked.
- https://help.impact.com/partner/what-would-you-like-to-learn-about/platform-features/tracking/tracking-links/create-and-manage-links/create-a-deep-link-for-an-ad
  — manual deep links use the full tracking link and percent-encoded `u`.
- https://help.impact.com/partner/what-would-you-like-to-learn-about/platform-features/tracking/tracking-links/create-and-manage-links/add-reporting-information-to-your-tracking-links
  — prefer platform-generated tracking parameters; do not strip brand metadata.

The candidate returns a 302 to the validated Impact URL without fetching
Impact, managing cookies or handling sync redirects on Netlify. It preserves
the observed official feed URL shape (`u` and optional `utm_medium=affiliate`)
and retains current CZ asset policy. Direct seller URLs use a minimal deep
link constructed from the existing mapped asset. All other feed shapes
(including unknown metadata) require review: the candidate logs a direct
seller fallback, not an attributed result. This strict policy is intentional
for an untrusted public endpoint, but is a release blocker until representative
live API samples and Impact guidance confirm the allowed metadata and correct
campaigns. The current legacy browser mode still uses the original builder.

No new Sub IDs, Shared ID or property parameters are appended in this candidate;
these should be generated/configured through Impact or explicitly approved
before release. Existing GA4 link activation measurement remains unchanged.
The events entry points no longer add UI-language parameters to an embedded
provider Impact link. This is not a guarantee of paid click or sale attribution.

### Preview and rollback

1. Open a draft PR from the candidate branch; never merge while support is pending.
2. Confirm a Netlify Deploy Preview exists. Configure
   `TM_IMPACT_TRACKING_MODE=standard` only for the isolated preview/branch deploy,
   with Functions scope; do not alter production or all shared previews.
   If isolation is not possible, do not change the setting. Redeploy that preview
   if needed and verify its function logs show the standard browser route.
3. Before any live click, agree the test method with Impact. Use the same
   event, device/network, and test flag across controlled comparisons. Do not
   automate live clicks or place test purchases without approval.
4. Verify current assets/allowed landing paths, representative feed shapes,
   real click classification, cookie/consent behavior, a qualifying order,
   mobile/desktop and the corporate DNS/TLS problem.
5. For rollback, retain/set `TM_IMPACT_TRACKING_MODE=server` in the relevant
   context and redeploy if necessary. The current server implementation is
   untouched. The pre-change main snapshot is
   `44a803aece3b25b822a6044f4d1ea7ca23fe2273` (Git snapshot, not an independently
   verified Netlify production deployment). Do not roll back unrelated releases.

Run `node --test tests/tm-outbound.test.mjs` and
`npm run ticketmaster:safety`. Mocked tests are not evidence of Impact
attribution. Do not approve the candidate until support confirms the
architecture, and the purchase journey and commercial attribution pass.
