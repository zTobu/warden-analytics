# Warden Analytics

The private site keeps Scrims161’s Warden match log and the original December 2026 research archive. Open /matches.html to browse per-game statistics or download all recorded games.

## Updating the match log

POST /api/matches/sync to import the full available Deadlock API match history for account 111324945, hero 25. The server merges by match ID in R2, retains previously seen matches, checks for concurrent writes, and reads back the result. GET /api/matches returns the statistics and the last successful check. If the source is unavailable, the next successful check catches up. The site owner can also request a refresh in the match log.

An unattended task can retrieve the current site URL and private service-access credential with Sites get_site. Send the credential only to that site's origin as OAI-Sites-Authorization: Bearer followed by the token. Never print or store it. Call the sync endpoint, then read the match log and verify checkedAt and recorded count. Report source or access errors without advancing the checkpoint. The Worker fetches the source itself. Updates require no deployment.

## Build

Edit the archive HTML, JS, and data in dist/ and the backend in worker/. Run python scripts/build.py to regenerate dist/server/index.js. Package that Worker and .openai/hosting.json for Sites. The archival downloads contain the original research snapshot. /api/matches exports the current match log.
