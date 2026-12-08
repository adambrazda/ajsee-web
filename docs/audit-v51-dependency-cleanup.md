# Audit v51 – SEC-01 / MAINT-01

A1 removes ten obsolete development dependencies, Webpack scripts/configuration and hello.cjs. A2 applies npm-generated targeted runtime dependency updates. A1/A2 passed Netlify preview and clean npm verification at a276e8b: 58 full-tree findings (7 critical, 37 high), zero with --omit=dev. The original audit v51 recorded 98 full and 7 production findings.

A3 candidate: netlify-cli 27.23.1, Vite 5.4.21, Sharp 0.35.6. The exact manifest and 1845 changed lockfile entries are taken from npm output in GitHub Actions run 48057197243. Candidate clean installation, CLI version checks and Sharp WebP smoke test passed; npm audit reported 21 findings (1 critical, 7 high, 13 moderate), zero with --omit=dev. The home-image test failed because the workflow omitted generation of its fixtures. The permanent workflow now generates the images before testing. This is not a verified A3 release yet.

Before merge: clean npm ci, semantic lockfile regeneration, production audit gate, development tool and image checks, green Netlify preview for the exact head, and manual smoke checks for partner routing, locales and catalog freshness. Remaining development findings must be reviewed; no forced audit fixes or downgrade to obsolete CLI versions. Preserve the verified A2 commit as a rollback option. No production changes until merge.

The npm audit is a dependency advisory scan, not proof of overall site security.
