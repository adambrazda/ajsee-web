# London Discovery Hub — phase 1 (draft inventory)

Catalogue data is intentionally disconnected from public assets, sitemap, AI Search
and partner redirects. Only validation is integrated into the build. No API
connection or network crawler.
Do not publish the inventory directly.

## Sources and update workflow

- `content/london/catalogue.snapshot.json`: 235 distinct product IDs from the
  user-supplied rendered All Shows and All Attractions HTML exports dated 2026-12-09.
  All 12 attraction category IDs overlap All Shows.
- Drive candidate fields refer to the separate 254-folder working inventory.
  A candidate is not an approved image or verified production match.
  Raw HTML, Drive resource keys and pricing snapshots are not committed.
- Save the fully loaded category pages locally. Re-import into a NEW file:

```sh
python scripts/import-london-catalogue.py --shows "All Shows.html" --attractions "Attractions.html" --date 2026-12-09 --previous content/london/catalogue.snapshot.json --output london-next.json
python -m unittest discover -s tests -p test_london_catalogue.py -v
```

Review counts, identity, conflicts, missing IDs and categories before replacing
the tracked snapshot deliberately. The importer refuses to overwrite an existing
output. Missing IDs are not evidence of closure. Source structure or URL changes
may require adapting the parser; saved pages are not proof of complete coverage.
No live link checks or purchases are performed. URL validation is structural.

## Data contract

- Product identity: TodayTix ID and exact HTTPS white-label detail URL; no
  generated or rewritten seller links.
- Title, venue (optional), poster source URL (optional), source category membership.
- Candidate Drive match, editorial category, geography and variant group;
  candidate metadata retained only when core product attributes match previous
  snapshot. All publication and rights flags reset to review-required on import.
- Multiple seller products may correspond to one experience, e.g. London Eye.
  Candidate group is not an approved merge. Future editorial entities need
  stable AJSEE IDs, reviewed groups and an array of seller product IDs.
- The snapshot has no live prices, availability, precise performance dates
  or confirmed rights. Do not represent a production as on sale merely because
  it appears in an export.

## Next phase / publication gates

1. Confirm London vs regional UK locations; validate Drive candidates and usage rights.
2. Curate unique experience entities, variant labels, descriptions, genre, location,
   verified detail links, image credits and optimized local assets.
3. Build six localized pages using existing Vite/static SEO and navigation patterns;
   preserve current London routes; use existing consent-aware outbound analytics.
4. Add editorial review / freshness policy, safe link behavior, accessibility,
   performance and SEO tests before enabling indexation or production changes.
5. Check permission for ongoing automated access; until then use offline snapshots.

Local validation on 2026-12-09: eight unit tests passed, re-import of both actual
HTML exports with the prior master reproduced all 235 product records exactly,
and attempting to overwrite an existing output was rejected. Full project build
and live link tests are not part of this phase.

## Phase 2 — editorial triage (2026-12-09)

`content/london/catalogue.classification-draft.json` is a separate, unpublished
overlay for the original snapshot, pinned to its Git blob SHA. It covers every
product exactly once. Titles, venues, IDs and variant candidates must agree
with the source. It contains editorial suggestions, not verified claims.

- Geography: 210 London candidates, 8 regional UK candidates, 17 unresolved.
- Genres: 195 assigned candidates, 40 unresolved. Do not equate venue type
  with verified show genre. Audience and accessibility are separate dimensions.
- Existing candidate groups (London Eye and Hillsborough Castle) are preserved,
  not approved. Each seller product remains independently identifiable.
- Existing Drive matches remain candidates: 62 exact normalized titles, 29
  probable aliases, 82 venue/collection candidates, 22 ambiguous, 40 unmatched.
- No live seller URL checks, venue address validation or image-rights approvals
  were performed in this phase.

`npm run london:catalogue:test` runs the nine Python unit tests, including
overlay coverage and identity checks. It is the first mandatory prebuild step.
When replacing the snapshot, regenerate/review the overlay and its source
identity together; the build intentionally rejects a stale overlay. The fixed
235/12 snapshot assertions in the seed test must also be deliberately revised
when a new source inventory is accepted. No publication or routing is enabled.

The expanded test suite and new prebuild integration require a fresh CI run;
the successful earlier preview c74549b does not cover these changes.

## Phase 3 — media source inventory (2026-12-09)

The 91 exact-title and probable-alias priority rows were matched to one folder
each by exact stored folder name and West End / Off-West End root membership.
This confirms folder location only, not the identity of every asset.

`content/london/catalogue.media-draft.json` records these matches and inspected
asset metadata for seven initial productions (ABBA Voyage, Phantom, Hamilton,
Les Misérables, Oliver!, The Lion King, Come Alive!). The inspected sets contain
186 artwork images and 92 production photographs; these counts refer to direct
image files in the selected folders, excluding nested archives. Source copy
filenames were located for four productions. No image or copy bytes were read,
no license or credit was approved, and no source assets were published. The
remaining 84 priority folders require asset-level inspection.

The media overlay is pinned to the same snapshot blob and validated by the
tenth Python test. Only internal inventory IDs and file/folder names are
stored; no private Drive URLs, resource keys or credentials. Verify dates,
promotional wording, correct production/cast, credit and allowed usage before
selecting media. In particular, some source artwork is campaign-specific and
a Phantom copy filename references September 2027. Large originals must be
optimized before integration.

Earlier Netlify preview 456dad2 passed nine catalogue tests; the expanded
ten-test suite requires a new build. No UI, public routes or analytics changes
are included in this phase.
