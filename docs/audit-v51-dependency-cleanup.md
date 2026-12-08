# Audit v51 – SEC-01 / MAINT-01, phase A1

Scope: remove unused legacy Webpack scripts/configuration and image CLI packages; retain Vite, sharp library, Netlify CLI and all runtime dependencies. Remove the unused hello function. No application, partner routing, billing or scheduled refresh changes.

The lockfile is a conservative reachability-pruned candidate from the existing npm v3 lock, not the output of a fresh npm resolution. Retained package versions, integrity hashes and package metadata are unchanged. The root lock metadata now matches package.json, including the already locked @netlify/identity dependency. Before merging, validate with Node 24 and npm, using a clean checkout:
- npm ci
- npm install --package-lock-only --ignore-scripts --no-audit --no-fund
- inspect any lockfile diff, commit the npm-generated lock if necessary, and run npm ci again
- npm audit --json and npm audit --omit=dev --json (record severity counts and remaining paths)
- normal Netlify Deploy Preview and all required build tests
- confirm the preview no longer exposes the hello handler; verify partner click paths, all locales and data refresh regression tests.

Do not use npm audit fix --force. Remaining vulnerability remediation (Netlify CLI, @netlify/blobs, Vite, sharp, cross-env and other paths identified by the fresh audit) is a separate phase. This PR must not be merged on the basis of static lockfile checks alone.
