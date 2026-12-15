# Warden Analytics

Source repository: [zTobu/warden-analytics](https://github.com/zTobu/warden-analytics), branch `main`.

The private site keeps Scrims161’s Warden match log and the original December 2026 research archive. The home page shows performance statistics, recent form, an economy trend, and a searchable match table. Open /matches.html for the full-width match history or /research.html for the preserved research archive.

## Updating the match log

POST /api/matches/sync imports the full available Deadlock API match history for the account in `worker/config.mjs`. Games on every hero are stored, so the dashboard can compare Warden with the rest of the account; Warden (hero 25) drives the statistics. The server merges by match ID in R2, retains previously seen matches, checks for concurrent writes, and reads back the result. A sync soon after the last successful check returns the stored receipt with `skipped` and `nextSyncAt` instead of calling the API again: within 6 minutes without an API key, because the match-history endpoint allows 10 live Steam requests per hour per IP, and within 1 minute with a key (300 per hour). When the API answers with `Retry-After` (rate limit or load), the wait is shown with the error and stored, and later syncs do not call the API until it has passed. GET /api/matches returns the Warden statistics, a per-hero summary, and the last successful check. If the source is unavailable, the next successful check catches up. Source failures (rate limit, protected account, timeout) return HTTP 502 with the reason, which the dashboard shows; storage failures return a generic 503.

The Worker also exports a `scheduled` handler that runs the same sync. If the host supports cron triggers, configure one (for example every three hours) so the log stays current without pressing Refresh.

An unattended task can retrieve the current site URL and private service-access credential with Sites get_site. Send the credential only to that site's origin as OAI-Sites-Authorization: Bearer followed by the token. Never print or store it. Call the sync endpoint, then read the match log and verify checkedAt and the recorded count (`recorded` counts every hero; `mainHeroGames` counts Warden). Report source or access errors without advancing the checkpoint. The Worker fetches the source itself. Updates require no deployment.

## Build

Edit the archive HTML, JS, and data in dist/ and the backend in worker/. Run python scripts/build.py to regenerate dist/server/index.js. The worker modules import each other for tests and editors; the build bundles them in dependency order into one scope and removes those relative imports. Package that Worker and .openai/hosting.json for Sites. The archival downloads contain the original research snapshot. /api/matches exports the current match log.

## Dashboard development

Run `python scripts/build.py`, then `npm run dev`. The development adapter executes the built Worker Fetch handler using the recovered history and the in-memory R2 adapter in `scripts/memory-bucket.mjs` (also used by the tests); it never writes production storage. The dashboard reads /api/matches, uses Berlin time, and computes metrics for the selected period. Result/search filters narrow the match table; period selection scopes both performance and match history. Detailed reviews use the existing per-match review endpoint.

## Git workflow

Commit source changes to `main` and push to the GitHub `origin`. The repository retains the original GitHub commit and the published site's development history. Site releases use the Sites source repository and publishing workflow with the project identity in `.openai/hosting.json`. Keep API keys in the hosting environment's secret settings. Set `DEADLOCK_API_KEY` there: the Worker sends it as `X-API-Key`, which raises every Deadlock API rate limit (the maintainers hand out keys at no cost).

## Detailed match reviews

The match-history review button opens a full review window. The saved match in the research archive uses the same scoreboard and analysis, with the original coaching note retained underneath. Review tabs cover both teams' statistics and end builds, enemy damage sources and healing, per-item mechanics and measured contributions by affected hero, counterbuy decisions, purchases, deaths, and economy checkpoints.

After each sync, up to 12 reviews are built in the background with `disable_steam=true`, so they only use match data the Deadlock API has already stored and never spend its Steam fallback (2 requests per hour per IP without a key, 20 with one); a match it has not stored yet is retried on a later sync, and opening the review still uses the fallback. Background work stops at the first rate limit. The order is newest matches first: reviews never fetched, then reviews saved before per-match summaries existed, then recent reviews still waiting for the match's damage matrix (retried after six hours). Opening a review applies the same rebuild rules; if a rebuild fails, the earlier review is still served.

`worker/review-details.mjs` constructs version 3 reviews. Generic damage categories form totals; named item and ability damage remain a separate breakdown. Healing, regeneration, healing prevented, and damage use separate matrix stat types. Current catalog effects and upgrade estimates are labeled separately from match measurements. Missing attribution stays unknown rather than implying an item had no value. Cached reviews and item references use version 3 keys so earlier summaries remain preserved.

## Patterns across matches

Whenever a review is built, a summary of about 1 KB is saved beside it under `warden/summaries-v1/`, including souls timelines interpolated at each checkpoint. GET /api/insights combines the summaries (`worker/aggregate.mjs`), so it never re-reads full reviews: win rates against each enemy hero and lane opponent with 95% Wilson ranges, souls at 5/10/15/20 minutes in wins and losses, souls against lane opponents at 10:00, damage taken by type, who kills you most, and item win rates by first purchase. The result is cached in R2 and rebuilt only when a summary is added or replaced. It covers reviewed games only, and item rows show correlation, not cause.

Run `npm test` for sync merging and cooldown, source error handling, review cache refresh, pattern aggregation, scoreboard, damage accounting, item attribution, inventory, and missing-data regression checks. Build with `npm run build` after source changes.
