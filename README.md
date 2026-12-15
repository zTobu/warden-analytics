# Warden Analytics

Source repository: [zTobu/warden-analytics](https://github.com/zTobu/warden-analytics), branch `main`.

The private site keeps Scrims161’s Warden match log and the original December 2026 research archive. The home page shows performance statistics, recent form, an economy trend, and a searchable match table. Open /matches.html for the full-width match history or /research.html for the preserved research archive.

## Updating the match log

POST /api/matches/sync to import the full available Deadlock API match history for account 111324945, hero 25. The server merges by match ID in R2, retains previously seen matches, checks for concurrent writes, and reads back the result. GET /api/matches returns the statistics and the last successful check. If the source is unavailable, the next successful check catches up. The site owner can also request a refresh in the match log.

An unattended task can retrieve the current site URL and private service-access credential with Sites get_site. Send the credential only to that site's origin as OAI-Sites-Authorization: Bearer followed by the token. Never print or store it. Call the sync endpoint, then read the match log and verify checkedAt and recorded count. Report source or access errors without advancing the checkpoint. The Worker fetches the source itself. Updates require no deployment.

## Build

Edit the archive HTML, JS, and data in dist/ and the backend in worker/. Run python scripts/build.py to regenerate dist/server/index.js. Package that Worker and .openai/hosting.json for Sites. The archival downloads contain the original research snapshot. /api/matches exports the current match log.

## Dashboard development

Run `python scripts/build.py`, then `npm run dev`. The development adapter executes the built Worker Fetch handler using the recovered history and an in-memory R2 adapter; it never writes production storage. The dashboard reads /api/matches, uses Berlin time, and computes metrics for the selected period. Result/search filters narrow the match table; period selection scopes both performance and match history. Detailed reviews use the existing per-match review endpoint.

## Git workflow

Commit source changes to `main` and push to the GitHub `origin`. The repository retains the original GitHub commit and the published site's development history. Site releases use the Sites source repository and publishing workflow with the project identity in `.openai/hosting.json`. Keep API keys in the hosting environment's secret settings.

## Detailed match reviews

The match-history review button opens a full review window. The saved match in the research archive uses the same scoreboard and analysis, with the original coaching note retained underneath. Review tabs cover both teams' statistics and end builds, enemy damage sources and healing, per-item mechanics and measured contributions by affected hero, counterbuy decisions, purchases, deaths, and economy checkpoints.

`worker/review-details.mjs` constructs version 3 reviews. Generic damage categories form totals; named item and ability damage remain a separate breakdown. Healing, regeneration, healing prevented, and damage use separate matrix stat types. Current catalog effects and upgrade estimates are labeled separately from match measurements. Missing attribution stays unknown rather than implying an item had no value. Cached reviews and item references use version 3 keys so earlier summaries remain preserved.

Run `npm test` for scoreboard, damage accounting, item attribution, inventory, and missing-data regression checks. Build with `npm run build` after source changes.
