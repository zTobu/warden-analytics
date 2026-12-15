import {accountId, heroId, syncCooldownWithKeyMs, syncCooldownWithoutKeyMs, maxBackoffMs} from './config.mjs';

const historyURL = 'https://api.deadlock-api.com/v1/players/' + accountId + '/match-history';
const key = 'warden/' + accountId + '/history-v1.json';
// Shared by manual and scheduled syncs, including requests running on different Workers.
const backoffKey = 'warden/' + accountId + '/sync-backoff-v1.json';

// An upstream failure whose message is safe and useful to show to the site owner.
// `status` is the API's HTTP status and `retryAfter` the seconds it asked us to wait, when known.
export class SourceError extends Error {
  constructor(message, {status = null, retryAfter = null} = {}) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

function nonnegative(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function result(row) {
  switch (row.player_match_outcome) {
    case 1: return 'Win';
    case 2: case 3: case 4: return 'Loss';
    case 5: return 'Unscored';
    default:
      if ([0, 1].includes(row.match_result) && [0, 1].includes(row.player_team)) {
        return row.player_team === row.match_result ? 'Win' : 'Loss';
      }
      return 'Unknown';
  }
}

// Every hero is kept so Warden results can be compared with the rest of the account's games.
export function record(row) {
  if (row.account_id !== accountId || !Number.isInteger(row.hero_id)) return null;
  if (!Number.isSafeInteger(row.match_id) || row.match_id < 1) throw Error('Match ID missing');
  return {
    id: row.match_id, hero: row.hero_id, start: nonnegative(row.start_time), result: result(row),
    kills: nonnegative(row.player_kills), deaths: nonnegative(row.player_deaths),
    assists: nonnegative(row.player_assists), seconds: nonnegative(row.match_duration_s),
    souls: nonnegative(row.net_worth), lastHits: nonnegative(row.last_hits), denies: nonnegative(row.denies)
  };
}

export const isMainHero = row => row.hero === heroId;

function rate(value, seconds) {
  return value !== null && seconds > 0 ? Math.round(value * 600 / seconds) / 10 : null;
}

export function analyse(row, previous) {
  const withEconomy = previous.filter(game => game.souls !== null && game.seconds > 0);
  const baseline = rate(withEconomy.reduce((sum, game) => sum + game.souls, 0),
    withEconomy.reduce((sum, game) => sum + game.seconds, 0));
  const soulsPerMinute = rate(row.souls, row.seconds);
  return {...row, soulsPerMinute, lastHitsPerMinute: rate(row.lastHits, row.seconds),
    kdaRatio: [row.kills, row.deaths, row.assists].every(Number.isFinite)
      ? Math.round(100 * (row.kills + row.assists) / Math.max(1, row.deaths)) / 100 : null,
    previousGames: withEconomy.length, priorSoulsPerMinute: baseline,
    economyDifference: baseline !== null && soulsPerMinute !== null ? Math.round(10 * (soulsPerMinute - baseline)) / 10 : null};
}

export async function readArchive(bucket, recovered = []) {
  const object = await bucket.get(key);
  const state = object ? await object.json() : {matches: recovered.map(record).filter(Boolean), checkedAt: null};
  // Archives written before every hero was kept hold only main-hero games.
  state.matches = state.matches.map(row => row.hero == null ? {...row, hero: heroId} : row);
  return {state, etag: object?.etag};
}

const chronological = (a, b) => (a.start ?? 0) - (b.start ?? 0) || a.id - b.id;

function heroSummary(rows, names = new Map()) {
  const byHero = new Map();
  for (const row of rows) {
    const entry = byHero.get(row.hero) || {heroId: row.hero, name: names.get(row.hero) || 'Hero ' + row.hero, games: 0, wins: 0, losses: 0};
    entry.games++;
    if (row.result === 'Win') entry.wins++;
    if (row.result === 'Loss') entry.losses++;
    byHero.set(row.hero, entry);
  }
  return [...byHero.values()].map(entry => ({...entry, isMain: entry.heroId === heroId,
    winRate: entry.wins + entry.losses ? Math.round(1000 * entry.wins / (entry.wins + entry.losses)) / 10 : null}))
    .sort((a, b) => b.games - a.games);
}

export function report(state, heroNames) {
  const previous = [];
  const matches = state.matches.filter(isMainHero).sort(chronological).map(row => {
    const analysis = analyse(row, previous);
    previous.push(row);
    if (previous.length > 10) previous.shift();
    return analysis;
  }).reverse();
  const wins = matches.filter(row => row.result === 'Win').length;
  const losses = matches.filter(row => row.result === 'Loss').length;
  return {checkedAt: state.checkedAt, total: matches.length, wins, losses,
    winRate: wins + losses ? Math.round(1000 * wins / (wins + losses)) / 10 : null, matches,
    heroes: heroSummary(state.matches, heroNames)};
}

// Seconds from a Retry-After header, which may be a number of seconds or an HTTP date.
export function retryAfterSeconds(value, now = Date.now()) {
  if (!value) return null;
  const text = String(value).trim();
  const seconds = /^\d+$/.test(text) ? Number(text) : Math.ceil((Date.parse(text) - now) / 1000);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, maxBackoffMs / 1000) : null;
}

export function waitText(seconds) {
  if (seconds < 90) return seconds + ' s';
  const minutes = Math.ceil(seconds / 60);
  return minutes < 90 ? minutes + ' min' : Math.round(minutes / 6) / 10 + ' h';
}

function describeFailure(status, body) {
  const code = body.match(/(?:error code|error)[ :]+(10[0-9]{2})/i)?.[1];
  if (status === 429) return 'rate limited';
  if (status === 503) return 'busy';
  if (status === 504) return 'query timed out';
  if (/protected account|protected user/i.test(body)) return 'protected account';
  if (/forbidden.*domain|domain forbidden|not allowed.*host/i.test(body)) return 'domain restriction';
  if (/just a moment|cf-chl|challenge-platform/i.test(body)) return 'browser challenge';
  if (code) return 'provider error ' + code;
  return body.length < 240 ? body.replace(/<[^>]+>/g, ' ').trim().slice(0, 160) || 'empty response' : 'provider denied request';
}

export async function fetchSource(url, getter, apiKey, timeout) {
  const headers = {Accept: 'application/json', 'User-Agent': 'WardenAnalytics/1.0 (personal match tracker)'};
  if (apiKey) headers['X-API-Key'] = apiKey;
  let response;
  try {
    response = await getter(url, {headers, signal: AbortSignal.timeout(timeout)});
  } catch (error) {
    throw new SourceError('Deadlock API unreachable (' + (error.name === 'TimeoutError' ? 'timed out' : 'network error') + ')');
  }
  if (!response.ok) {
    const body = (await response.text()).slice(0, 12000);
    const retryAfter = retryAfterSeconds(response.headers.get('Retry-After'));
    const wait = retryAfter ? '; retry in ' + waitText(retryAfter) : response.status === 429 ? '; retry later' : '';
    throw new SourceError('Deadlock API returned HTTP ' + response.status + ' (' + describeFailure(response.status, body) + wait + ')',
      {status: response.status, retryAfter});
  }
  try { return await response.json(); }
  catch { throw new SourceError('Deadlock API returned invalid JSON'); }
}

export function writeCondition(object) {
  return {onlyIf: object ? {etagMatches: object.etag} : {etagDoesNotMatch: '*'}};
}

function skippedSync(state, skipped, nextSyncAt) {
  return {checkedAt: state.checkedAt, imported: 0, recorded: state.matches.length,
    mainHeroGames: state.matches.filter(isMainHero).length, skipped, nextSyncAt};
}

export async function sync(bucket, getHistory = fetch, recovered = [], apiKey,
  {now = Date.now, cooldownMs = apiKey ? syncCooldownWithKeyMs : syncCooldownWithoutKeyMs} = {}) {
  // Read the reservation first so a competing sync cannot finish between the
  // history read and an unconditional claim. A crashed Worker expires naturally.
  const gate = await bucket.get(backoffKey);
  const backoff = gate ? await gate.json() : null;
  const current = await readArchive(bucket, recovered);
  const next = Date.parse(current.state.checkedAt) + cooldownMs;
  if (next > now()) return skippedSync(current.state, 'checked recently', new Date(next).toISOString());
  const remaining = Date.parse(backoff?.until) - now();
  if (remaining > 0) {
    if (backoff.pending) return skippedSync(current.state, 'sync in progress', backoff.until);
    const seconds = Math.ceil(remaining / 1000);
    throw new SourceError('Deadlock API asked us to wait; next live check in ' + waitText(seconds), {status: 429, retryAfter: seconds});
  }
  const until = new Date(now() + cooldownMs).toISOString();
  const claim = await bucket.put(backoffKey, JSON.stringify({until, pending: true}), writeCondition(gate));
  if (!claim) {
    const latest = await bucket.get(backoffKey);
    return skippedSync(current.state, 'sync in progress', (await latest.json()).until);
  }
  let incoming;
  try {
    const history = await fetchSource(historyURL, getHistory, apiKey, 25000);
    if (!Array.isArray(history) || history.some(row => !Number.isInteger(row?.hero_id) || row.account_id !== accountId)) {
      throw new SourceError('Deadlock API returned an unexpected player history');
    }
    incoming = history.map(record).filter(Boolean);
  } catch (error) {
    const delay = error.retryAfter ? error.retryAfter * 1000 : error.status === 429 ? cooldownMs : 0;
    await bucket.put(backoffKey, JSON.stringify({until: new Date(now() + delay).toISOString(), status: error.status}), writeCondition(claim));
    throw error;
  }
  for (let attempt = 0; attempt < 4; attempt++) {
    const {state, etag} = attempt ? await readArchive(bucket, recovered) : current;
    const matches = new Map(state.matches.map(row => [row.id, row]));
    for (const original of incoming) {
      const row = {...original}, previous = matches.get(row.id);
      if (previous) for (const field of Object.keys(row)) {
        if (row[field] === null || (field === 'result' && row.result === 'Unknown')) row[field] = previous[field];
      }
      matches.set(row.id, row);
    }
    const next = {checkedAt: new Date(now()).toISOString(), matches: [...matches.values()]};
    const saved = await bucket.put(key, JSON.stringify(next), {onlyIf: etag ? {etagMatches: etag} : {etagDoesNotMatch: '*'}});
    if (saved) {
      const stored = await readArchive(bucket, recovered);
      const ids = new Set(stored.state.matches.map(row => row.id));
      if (incoming.some(row => !ids.has(row.id))) throw Error('Readback incomplete');
      return {checkedAt: stored.state.checkedAt, imported: incoming.length, recorded: ids.size,
        mainHeroGames: stored.state.matches.filter(isMainHero).length};
    }
  }
  throw Error('Another sync is writing. Retry shortly.');
}
