import test from 'node:test';
import assert from 'node:assert/strict';
import {record, report, sync, readArchive, SourceError, retryAfterSeconds, waitText} from '../worker/tracking.mjs';
import {memoryBucket} from '../scripts/memory-bucket.mjs';

const row = (fields = {}) => ({account_id: 111324945, hero_id: 25, match_id: 1, start_time: 1000, player_match_outcome: 1,
  player_kills: 5, player_deaths: 2, player_assists: 7, match_duration_s: 1800, net_worth: 30000, last_hits: 150, denies: 10, ...fields});
const reply = (body, status = 200) => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), {status});

test('record maps outcomes, keeps every hero of the account and rejects other accounts', () => {
  assert.equal(record(row()).result, 'Win');
  assert.equal(record(row({player_match_outcome: 3})).result, 'Loss');
  assert.equal(record(row({player_match_outcome: 5})).result, 'Unscored');
  assert.equal(record(row({player_match_outcome: undefined, match_result: 1, player_team: 1})).result, 'Win');
  assert.equal(record(row({player_match_outcome: undefined})).result, 'Unknown');
  assert.equal(record(row({hero_id: 7})).hero, 7);
  assert.equal(record(row({account_id: 5})), null);
  assert.equal(record(row({net_worth: -1})).souls, null);
  assert.throws(() => record(row({match_id: 0})), /Match ID missing/);
});

test('report covers the main hero only, summarises other heroes and orders null start times first', () => {
  const state = {checkedAt: null, matches: [
    record(row({match_id: 1, start_time: 3000})), record(row({match_id: 2, start_time: undefined})),
    record(row({match_id: 3, start_time: 2000, player_match_outcome: 2})), record(row({match_id: 4, hero_id: 7}))]};
  const result = report(state, new Map([[7, 'Haze']]));
  assert.deepEqual(result.matches.map(m => m.id), [1, 3, 2]);
  assert.equal(result.total, 3);
  assert.equal(result.wins, 2);
  assert.equal(result.matches.at(-1).previousGames, 0);
  assert.equal(result.matches[0].previousGames, 2);
  assert.deepEqual(result.heroes.map(h => [h.name, h.games, h.isMain]), [['Hero 25', 3, true], ['Haze', 1, false]]);
});

test('older archives without a hero field are read as main-hero games', async () => {
  const bucket = memoryBucket();
  await bucket.put('warden/111324945/history-v1.json', JSON.stringify({checkedAt: null, matches: [{id: 9, result: 'Win'}]}));
  const {state} = await readArchive(bucket);
  assert.equal(state.matches[0].hero, 25);
});

test('sync merges by match ID and never replaces a known value with a missing one', async () => {
  const bucket = memoryBucket();
  let now = 0;
  await sync(bucket, reply([row()]), [], undefined, {now: () => now});
  now = 400000;
  const receipt = await sync(bucket, reply([row({net_worth: null, player_match_outcome: 0}), row({match_id: 2, hero_id: 7})]), [], undefined, {now: () => now});
  assert.equal(receipt.recorded, 2);
  assert.equal(receipt.mainHeroGames, 1);
  const {state} = await readArchive(bucket);
  const first = state.matches.find(m => m.id === 1);
  assert.equal(first.souls, 30000);
  assert.equal(first.result, 'Win');
});

test('sync cooldown is 6 minutes without an API key and 1 minute with one', async () => {
  for (const [apiKey, cooldown] of [[undefined, 360000], ['key', 60000]]) {
    const bucket = memoryBucket();
    let calls = 0, now = 0;
    const source = async () => { calls++; return new Response(JSON.stringify([row()])); };
    await sync(bucket, source, [], apiKey, {now: () => now});
    now = cooldown - 1000;
    const receipt = await sync(bucket, source, [], apiKey, {now: () => now});
    assert.equal(calls, 1);
    assert.equal(receipt.skipped, 'checked recently');
    assert.equal(receipt.nextSyncAt, new Date(cooldown).toISOString());
    now = cooldown + 1000;
    await sync(bucket, source, [], apiKey, {now: () => now});
    assert.equal(calls, 2);
  }
});

test('only one concurrent sync calls history, including after a cooldown expires', async () => {
  const bucket = memoryBucket();
  let calls = 0;
  for (const now of [0, 360000]) {
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    const source = async () => {
      calls++;
      await pending;
      return Response.json([row()]);
    };
    const run = () => sync(bucket, source, [], undefined, {now: () => now});
    const concurrent = [run(), run(), run()];
    await new Promise(setImmediate);
    const whileFetching = run();
    finish();
    const results = await Promise.all([...concurrent, whileFetching]);
    assert.equal(results.filter(result => !result.skipped).length, 1);
    assert.equal(results.filter(result => result.skipped === 'sync in progress').length, 3);
    assert.equal((await run()).skipped, 'checked recently');
  }
  assert.equal(calls, 2);
});

test('a Retry-After from the API is shown and respected by later syncs', async () => {
  const bucket = memoryBucket();
  let calls = 0, now = 0, limited = true;
  const source = async () => {
    calls++;
    return limited ? new Response('slow down', {status: 429, headers: {'Retry-After': '120'}}) : new Response(JSON.stringify([row()]));
  };
  await assert.rejects(sync(bucket, source, [], undefined, {now: () => now}),
    error => error.status === 429 && error.retryAfter === 120 && /HTTP 429 \(rate limited; retry in 2 min\)/.test(error.message));
  now = 30000;
  await assert.rejects(sync(bucket, source, [], undefined, {now: () => now}), /next live check in 2 min/);
  assert.equal(calls, 1);
  now = 121000;
  limited = false;
  const receipt = await sync(bucket, source, [], undefined, {now: () => now});
  assert.equal(calls, 2);
  assert.equal(receipt.recorded, 1);
});

test('Retry-After accepts seconds or an HTTP date, ignores nonsense and caps long waits', () => {
  const now = Date.parse('2026-12-15T12:00:00Z');
  assert.equal(retryAfterSeconds('30', now), 30);
  assert.equal(retryAfterSeconds('Tue, 15 Dec 2026 12:01:00 GMT', now), 60);
  assert.equal(retryAfterSeconds('soon', now), null);
  assert.equal(retryAfterSeconds('0', now), null);
  assert.equal(retryAfterSeconds(null, now), null);
  assert.equal(retryAfterSeconds('999999', now), 21600);
  assert.deepEqual([waitText(45), waitText(120), waitText(21600)], ['45 s', '2 min', '6 h']);
});

test('a 429 without Retry-After uses the sync cooldown and leaves history untouched', async () => {
  const bucket = memoryBucket();
  const run = (now, source) => sync(bucket, source, [], undefined, {now: () => now});
  await assert.rejects(run(0, reply('slow down', 429)), error => error instanceof SourceError && /HTTP 429 \(rate limited; retry later\)/.test(error.message));
  await assert.rejects(run(359999, reply([row()])), error => error.status === 429 && error.retryAfter === 1);
  assert.equal((await readArchive(bucket)).state.checkedAt, null);
  assert.equal((await run(360000, reply([row()]))).recorded, 1);
});

test('source failures become SourceErrors with a readable reason and leave the archive untouched', async () => {
  const bucket = memoryBucket();
  await assert.rejects(sync(bucket, reply('This is a protected account', 403)), /protected account/);
  await assert.rejects(sync(bucket, async () => { throw new TypeError('fetch failed'); }), /unreachable \(network error\)/);
  await assert.rejects(sync(bucket, reply([{account_id: 1, hero_id: 25}])), /unexpected player history/);
  assert.deepEqual([...bucket.stored.keys()], ['warden/111324945/sync-backoff-v1.json']);
  assert.deepEqual((await readArchive(bucket)).state, {checkedAt: null, matches: []});
});
