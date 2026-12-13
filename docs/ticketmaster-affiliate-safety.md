# Ticketmaster affiliate safety contract

## Approved architecture for release preparation (2026-12-08)

Impact support identified datacenter traffic filtering and server-side cookie
attribution issues in the previous default. Server-originated click IDs are not
evidence of attribution. PR #352 prepares standard browser routing as the default.
Production activation still requires a successful preview build and explicit release approval.

1. AJSEE validates seller country, destination host and mapped affiliate IDs.
2. Return an uncached 302 to the original validated Impact feed link, or a minimal
   mapped deep link. The browser follows the official tracking chain.
3. No Impact fetch, cookie handling or automatic legacy server retry in standard mode.
4. Unknown feed shapes are logged as untracked seller fallback, not as affiliate success.
5. Keep the current CZ asset 1958979 / program 23901; replace only the known legacy
   asset 2038768 for the validated CZ feed shape.
6. Do not remove browser certificate safeguards or modify Impact sync parameters.

## Evidence and outstanding limitations

Controlled iPhone preview tests on 2026-12-08 recorded clicks for Austria, Czech
Republic and UK. CZ and UK full IDs were checked against Impact CSV exports; AT
report time, campaign, asset and visible ID prefix matched. UK theatre subdomain
and CZ asset replacement were exercised. Conversion/commission attribution has
not yet been verified.

Corporate Windows notebook still stops at www.ojrq.net with
NET::ERR_CERT_AUTHORITY_INVALID. Scope and certificate issuer are unverified.
Ticketmaster and Impact are the appropriate contacts for supported sync settings.
Do not bypass warnings. An explicit untracked seller alternative is a follow-up.

The strict standard feed parser preserves the tested u and optional
utm_medium=affiliate shape. Extra outer metadata, unsupported wrappers or
sanitized inner query mismatches can result in untracked seller fallback.
No new Sub IDs, Shared ID or property parameters are appended by standard mode.
Approved metadata and broader live feed inventory need separate review.
GA4 click instrumentation remains separate and unchanged in code; it is not
proof of Impact conversion. Existing generic European .com mismatch remains.

## Runtime modes and rollback

- standard: default (also legacy adaptive and legacy enabled=true).
- direct: explicit emergency untracked seller route; also legacy enabled=false.
- affiliate: legacy browser builder, diagnostic only.
- server: explicit legacy resolver, known attribution deficiency; not a healthy
  monetization fallback. No automatic server retry from standard.

Check production environment overrides before deployment. An explicit mode wins.
Preview branch override standard remains isolated. For a purchase-flow emergency,
prefer deliberate direct mode if warranted, acknowledging lost attribution.
Revert only the relevant PR or deliberately set an explicit override and redeploy
the affected context; do not revert unrelated releases. Pre-migration main snapshot
44a803aece3b25b822a6044f4d1ea7ca23fe2273 is a Git snapshot, not verified production.

## Guardrails and release checks

Required build guard: npm run ticketmaster:safety.
Behavioral tests: node --test tests/tm-outbound.test.mjs, included in prebuild.
Tests cover default and explicit standard modes, legacy flags, no upstream fetch,
mapped markets, CZ replacement, hostile/mismatched destinations, UK theatre
subdomain and all frozen legacy /go/ routes without upstream fetch. Legacy server behavior remains separately tested.
Mocked tests are not evidence of live attribution.

Before merge: confirm preview build and explicit approval; record the known
corporate TLS and metadata limitations as accepted release risks. Check production
environment for old mode overrides. After release monitor real click reporting
and fallback warnings; verify eligible orders, investigate historical commissions,
check Instagram browser and remaining markets, and track partner support response.
No automated live affiliate clicks or test purchases without approval.

References:
- https://developer.ticketmaster.com/support/faq/
- https://help.impact.com/partner/what-would-you-like-to-learn-about/platform-features/tracking/tracking-links/create-and-manage-links/create-a-deep-link-for-an-ad
- https://help.impact.com/partner/what-would-you-like-to-learn-about/platform-features/tracking/tracking-links/create-and-manage-links/add-reporting-information-to-your-tracking-links

Do not weaken these protections in unrelated changes.

## Legacy shortlinks retirement (2026-12-13)

Stop creating new `/go/` links. Use the canonical event detail or the existing
validated outbound link; never reuse final seller URLs containing historical
click IDs. The 20 active records in AJSEE Shortlinks (tab gid 0) were frozen in
`netlify/functions/go.js` on 2026-12-13 using only slug, to, eid, cc, source
and placement. Existing normalization, uncached 302, unknown-slug fallback,
Netlify routing and robots exclusions remain unchanged. The Google Sheets
runtime dependency is removed; the original sheet is retained as an archive.
Standard mode still uses the approved affiliate mapping and does not add Sub IDs.

Before merge: confirm preview build, check the frozen records against the
source, and verify redirect headers without following live Impact links.
A passing redirect test does not establish order or commission attribution.
Do not delete or unpublish the archive before release verification.
Rollback is the isolated PR revert.
