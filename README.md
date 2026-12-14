# Warden Analytics

A private, static repository of Scrims161's saved Warden match reviews and item research. The records are snapshots from the connected analytics conversation, saved on December 14, 2026. They are not a live API feed.

## Files

- `dist/index.html`, `dist/styles.css`, `dist/app.js`: responsive, buildless site
- `dist/data/analytics.json`: structured saved records and provenance
- `dist/data/warden-laning-items.csv`: the nine item/timing findings reported in the conversation
- `dist/data/match-154230711-checkpoints.csv`: reported purchase checkpoints, not the complete match timeline
- `dist/data/*.md`: saved analysis transcripts
- `.openai/hosting.json`: existing Sites identity and static output

The available-history totals and item effects are dated snapshots. Item lift is observational, in percentage points, with the original uncertainty intervals. It is not a causal ranking or a current-patch guarantee. The source conversation's complete raw CSV files were stored on another computer and are not represented as available here.

No dependency installation or build is required. Serve `dist/` with any static server for local development. Use the Sites workflow to publish this project without changing its audience.
