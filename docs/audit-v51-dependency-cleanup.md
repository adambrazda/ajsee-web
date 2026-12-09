# Audit v51 – SEC-01 / MAINT-01

Baseline audit v51: 98 full-tree findings (8 critical, 59 high), 7 production-tree findings.

A1 removed ten obsolete development dependencies, Webpack scripts/configuration and hello.cjs. Clean install and semantic npm lockfile regeneration verified at 43039f4: 63 full-tree findings.

A2 applied targeted npm-generated runtime updates. Verified at a276e8b: 58 full-tree findings, zero with --omit=dev.

A3 upgraded Netlify CLI to 27.23.1, Vite to 5.4.21 and Sharp to 0.35.6. Netlify preview and GitHub Actions run 48064462780 passed at c04691a: 21 full-tree findings (1 critical, 7 high, 13 moderate), zero production-tree findings. All four generated home-image tests passed.

A4 applies the exact 55 lockfile changes from GitHub Actions run 48067960232, with unchanged package.json. The candidate passed clean installation, tool startup, generated home-image tests (4), Colosseum tests (71), analytics tests (87). Candidate audit: 14 full-tree findings (0 critical, 2 high, 12 moderate), zero with --omit=dev. Final committed head must independently pass CI and Netlify preview.

Remaining findings include Vite and tar (high), glob, esbuild and the Netlify CLI/archiver dependency chain (moderate). Investigate tar/glob dependency constraints separately; do not force audit fixes or downgrade Netlify CLI to 15.4.1 merely to satisfy npm audit. Major Vite migration requires independent compatibility testing.

Permanent dependency workflow checks clean installation, semantic lockfile regeneration, no critical full-tree findings, zero production-tree findings, tool startup, image generation, Colosseum and analytics tests. Before merge check exact head's Netlify preview and manually smoke-test partner routing, locales and catalog freshness. No production changes until merge.

The npm audit is a dependency advisory scan, not proof of overall site security. Development dependencies can affect build or deployed artifacts; zero production-tree findings does not remove that risk.
