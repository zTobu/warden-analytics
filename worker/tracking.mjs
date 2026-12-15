const account = 111324945;
const hero = 25;
const historyURL = 'https://api.deadlock-api.com/v1/players/111324945/match-history';
const key = 'warden/111324945/history-v1.json';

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

export function record(row) {
  if (row.account_id !== account || row.hero_id !== hero) return null;
  if (!Number.isSafeInteger(row.match_id) || row.match_id < 1) throw Error('Match ID missing');
  return {
    id: row.match_id, start: nonnegative(row.start_time), result: result(row),
    kills: nonnegative(row.player_kills), deaths: nonnegative(row.player_deaths),
    assists: nonnegative(row.player_assists), seconds: nonnegative(row.match_duration_s),
    souls: nonnegative(row.net_worth), lastHits: nonnegative(row.last_hits), denies: nonnegative(row.denies)
  };
}

function rate(value, seconds) {
  return value !== null && seconds > 0 ? Math.round(value * 600 / seconds) / 10 : null;
}

export function analyse(row, previous) {
  const withEconomy = previous.filter(game => game.souls !== null && game.seconds > 0);
  const baseline = rate(withEconomy.reduce((sum, game) => sum + game.souls, 0),
    withEconomy.reduce((sum, game) => sum + game.seconds, 0));
  const soulsPerMinute = rate(row.souls, row.seconds);
  return {...row, soulsPerMinute, lastHitsPerMinute: rate(row.lastHits, row.seconds),
    kdaRatio: [row.kills,row.deaths,row.assists].every(Number.isFinite)
      ? Math.round(100 * (row.kills + row.assists) / Math.max(1, row.deaths)) / 100 : null,
    previousGames: withEconomy.length, priorSoulsPerMinute: baseline,
    economyDifference: baseline !== null && soulsPerMinute !== null ? Math.round(10 * (soulsPerMinute - baseline)) / 10 : null};
}

export async function readArchive(bucket, recovered = []) {
  const object = await bucket.get(key);
  const state = object ? await object.json() : {matches: recovered.map(record).filter(Boolean), checkedAt: null};
  return {state, etag: object?.etag};
}

export function report(state) {
  const previous = [];
  const matches = [...state.matches].sort((a,b) => a.start-b.start || a.id-b.id).map(row => {
    const analysis = analyse(row, previous);
    previous.push(row);
    if (previous.length > 10) previous.shift();
    return analysis;
  }).reverse();
  const wins = matches.filter(row => row.result === 'Win').length;
  const losses = matches.filter(row => row.result === 'Loss').length;
  return {checkedAt: state.checkedAt, total: matches.length, wins, losses,
    winRate: wins+losses ? Math.round(1000*wins/(wins+losses))/10 : null, matches};
}

export async function sync(bucket, getHistory=fetch, recovered=[], apiKey) {
  const headers = {Accept:"application/json", "User-Agent":"WardenAnalytics/1.0 (personal match tracker)"};
  if (apiKey) headers["X-API-Key"] = apiKey;
  const response = await getHistory(historyURL, {headers, signal:AbortSignal.timeout(25000)});
  if (!response.ok) {
    const body = (await response.text()).slice(0,12000);
    const code = body.match(/(?:error code|error)[ :]+(10[0-9]{2})/i)?.[1];
    const reason = /protected account|protected user/i.test(body) ? 'protected account' :
      /forbidden.*domain|domain forbidden|not allowed.*host/i.test(body) ? 'domain restriction' :
      /just a moment|cf-chl|challenge-platform/i.test(body) ? 'browser challenge' :
      code ? 'provider error '+code : (body.length < 240 ? body.replace(/<[^>]+>/g,' ').slice(0,160) : 'provider denied request');
    throw Error('Deadlock API returned HTTP '+response.status+' ('+reason+')');
  }
  const history = await response.json();
  if (!Array.isArray(history) || history.some(row => !Number.isInteger(row?.hero_id) || row.account_id !== account)) {
    throw Error('Unexpected player history response');
  }
  const incoming = history.map(record).filter(Boolean);
  for (let attempt=0; attempt<4; attempt++) {
    const {state, etag} = await readArchive(bucket,recovered);
    const matches = new Map(state.matches.map(row => [row.id, row]));
    for (const row of incoming) {
      const previous = matches.get(row.id);
      if (previous) for (const field of Object.keys(row)) {
        if (row[field] === null || (field === 'result' && row.result === 'Unknown')) row[field] = previous[field];
      }
      matches.set(row.id, row);
    }
    const next = {checkedAt:new Date().toISOString(), matches:[...matches.values()]};
    const saved = await bucket.put(key, JSON.stringify(next), {onlyIf: etag ? {etagMatches:etag} : {etagDoesNotMatch:'*'}});
    if (saved) {
      const stored = await readArchive(bucket,recovered);
      const ids = new Set(stored.state.matches.map(row => row.id));
      if (incoming.some(row => !ids.has(row.id))) throw Error('Readback incomplete');
      return {checkedAt:stored.state.checkedAt, imported:incoming.length, recorded:ids.size};
    }
  }
  throw Error('Another sync is writing. Retry shortly.');
}
