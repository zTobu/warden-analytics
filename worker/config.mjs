// The one place that names the tracked player and main hero.
export const accountId = 111324945;
export const heroId = 25;

// A sync started within the cooldown returns the stored receipt instead of calling the API again.
// Match history is limited to 10 live Steam requests per hour per IP without an API key (300 with
// one), so without a key syncs are spaced 6 minutes apart; with a key, one minute is far inside it.
export const syncCooldownWithKeyMs = 60_000;
export const syncCooldownWithoutKeyMs = 360_000;

// A Retry-After longer than this is treated as this long, so a bad header cannot block syncing for days.
export const maxBackoffMs = 6 * 3600_000;
