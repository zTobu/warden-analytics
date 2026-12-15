import test from 'node:test';
import assert from 'node:assert/strict';
import {getReview, needsRebuild, getInsights, enrichHistory} from '../worker/review.mjs';
import {memoryBucket} from '../scripts/memory-bucket.mjs';

const hours = value => value * 3600000;
const references = {fetchedAt: new Date().toISOString(), items: [], heroes: [{id: 25, name: 'Warden'}, {id: 7, name: 'Haze'}]};
function metadata(id, withMatrix = true) {
  const players = [{account_id: 111324945, hero_id: 25, player_slot: 1, team: 0, stats: [{time_stamp_s: 600, net_worth: 5000}], items: []},
    {account_id: 2, hero_id: 7, player_slot: 7, team: 1, stats: [], items: []}];
  return {match_info: {match_id: id, duration_s: 1200, winning_team: 0, players,
    ...(withMatrix ? {damage_matrix: {source_details: {stat_type: [], source_name: []}, damage_dealers: []}} : {})}};
}
// Answers /matches/<id>/metadata like the Deadlock API and counts the calls.
function source({withMatrix = true, failing = false, failStatus = 503} = {}) {
  const calls = [];
  const request = async url => {
    calls.push(url);
    if (failing) return new Response('down', {status: failStatus});
    return new Response(JSON.stringify(metadata(Number(url.match(/matches\/(\d+)\//)[1]), withMatrix)));
  };
  return {request, calls};
}
const timeline = {self: {soulsTimeline: []}};

test('reviews are rebuilt when saved before timelines existed, or incomplete past the retry window', () => {
  const now = Date.parse('2026-12-15T12:00:00Z');
  assert.equal(needsRebuild({...timeline, matrixAvailable: true, analysedAt: '2020-01-01T00:00:00Z'}, now), false);
  assert.equal(needsRebuild({matrixAvailable: true}, now), true);
  assert.equal(needsRebuild({...timeline, matrixAvailable: false, analysedAt: new Date(now - hours(1)).toISOString()}, now), false);
  assert.equal(needsRebuild({...timeline, matrixAvailable: false, analysedAt: new Date(now - hours(7)).toISOString()}, now), true);
});

test('a stale incomplete review is replaced once the damage matrix is published', async () => {
  const bucket = memoryBucket();
  const first = await getReview(bucket, 42, undefined, references, source({withMatrix: false}).request);
  assert.equal(first.matrixAvailable, false);
  const stored = JSON.parse(bucket.stored.get('warden/reviews-v3/42.json').value);
  stored.analysedAt = new Date(Date.now() - hours(7)).toISOString();
  await bucket.put('warden/reviews-v3/42.json', JSON.stringify(stored));
  const second = await getReview(bucket, 42, undefined, references, source().request);
  assert.equal(second.matrixAvailable, true);
  assert.equal(JSON.parse(bucket.stored.get('warden/summaries-v1/42.json').value).matrixAvailable, true);
});

test('the earlier review is kept when a rebuild fails', async () => {
  const bucket = memoryBucket();
  await bucket.put('warden/reviews-v3/42.json', JSON.stringify({id: 42, matrixAvailable: true}));
  const review = await getReview(bucket, 42, undefined, references, source({failing: true}).request);
  assert.equal(review.id, 42);
});

test('insights combine summaries, are cached, and rebuild when a summary changes', async () => {
  const bucket = memoryBucket();
  await getReview(bucket, 42, undefined, references, source().request);
  const first = await getInsights(bucket);
  assert.deepEqual([first.scored, first.wins, first.checkpoints.find(c => c.time === 600).all.average], [1, 1, 5000]);
  assert.equal((await getInsights(bucket)).builtAt, first.builtAt);
  const stored = JSON.parse(bucket.stored.get('warden/summaries-v1/42.json').value);
  await bucket.put('warden/summaries-v1/42.json', JSON.stringify({...stored, result: 'Loss'}));
  assert.equal((await getInsights(bucket)).losses, 1);
});

test('enrichment fetches missing reviews, then backfills reviews without summaries, within the limit', async () => {
  const bucket = memoryBucket();
  await bucket.put('warden/item-references-v3.json', JSON.stringify(references));
  const matches = [1, 2, 3, 4].map(id => ({id, hero: 25, start: id * 1000, result: 'Win'})).concat({id: 5, hero: 7, start: 9000, result: 'Win'});
  await bucket.put('warden/111324945/history-v1.json', JSON.stringify({checkedAt: null, matches}));
  await bucket.put('warden/reviews-v3/4.json', JSON.stringify({id: 4, matrixAvailable: true}));
  await bucket.put('warden/reviews-v3/3.json', JSON.stringify({id: 3, matrixAvailable: true}));
  await bucket.put('warden/summaries-v1/3.json', JSON.stringify({id: 3, result: 'Win', matrixAvailable: true}));
  const {request, calls} = source();
  assert.equal(await enrichHistory(bucket, undefined, [], 2, request), 2);
  assert.deepEqual(calls.map(url => Number(url.match(/matches\/(\d+)\//)[1])), [2, 1]);
  assert.equal(await enrichHistory(bucket, undefined, [], 2, request), 1);
  assert.equal(calls.at(-1).includes('/matches/4/'), true);
  assert.ok(bucket.stored.has('warden/summaries-v1/4.json'));
  assert.equal(await enrichHistory(bucket, undefined, [], 2, request), 0);
  assert.ok(!calls.some(url => url.includes('/matches/5/')));
});

test('background fetches skip the Steam fallback; reviews you open keep it', async () => {
  const bucket = memoryBucket();
  await bucket.put('warden/item-references-v3.json', JSON.stringify(references));
  await bucket.put('warden/111324945/history-v1.json', JSON.stringify({checkedAt: null, matches: [{id: 1, hero: 25, start: 1, result: 'Win'}]}));
  const opened = source();
  await getReview(bucket, 7, undefined, references, opened.request);
  assert.ok(!opened.calls[0].includes('disable_steam'));
  const background = source();
  await enrichHistory(bucket, undefined, [], 12, background.request);
  assert.deepEqual(background.calls.map(url => url.split('/v1')[1]), ['/matches/1/metadata?disable_steam=true']);
});

test('enrichment stops at the first rate limit instead of spending the queue', async () => {
  const bucket = memoryBucket();
  await bucket.put('warden/item-references-v3.json', JSON.stringify(references));
  const matches = [1, 2, 3, 4, 5, 6, 7].map(id => ({id, hero: 25, start: id, result: 'Win'}));
  await bucket.put('warden/111324945/history-v1.json', JSON.stringify({checkedAt: null, matches}));
  const {request, calls} = source({failing: true, failStatus: 429});
  assert.equal(await enrichHistory(bucket, undefined, [], 12, request), 0);
  assert.equal(calls.length, 3);
  assert.equal(await enrichHistory(bucket, undefined, [], 12, request), 0);
  assert.equal(calls.length, 3);
});

test('review backoff keeps the longest parallel wait, serves cached reviews and expires', async t => {
  const bucket = memoryBucket();
  const start = Date.now();
  let now = start;
  t.mock.method(Date, 'now', () => now);
  await bucket.put('warden/item-references-v3.json', JSON.stringify(references));
  const matches = [1, 2, 3, 4].map(id => ({id, hero: 25, start: id}));
  await bucket.put('warden/111324945/history-v1.json', JSON.stringify({matches}));
  const online = source();
  await getReview(bucket, 7, undefined, references, online.request);
  const waits = [30, 600, 60];
  const limited = async () => new Response('busy', {status: 429, headers: {'Retry-After': String(waits.shift())}});
  assert.equal(await enrichHistory(bucket, undefined, [], 12, limited), 0);
  assert.equal(waits.length, 0);
  now += 599000;
  assert.equal(await enrichHistory(bucket, undefined, [], 12, online.request), 0);
  assert.equal((await getReview(bucket, 7, undefined, references, online.request)).id, 7);
  await assert.rejects(getReview(bucket, 1, undefined, references, online.request),
    error => error.status === 429 && error.retryAfter === 1);
  assert.equal(online.calls.length, 1);
  now += 1000;
  assert.equal(await enrichHistory(bucket, undefined, [], 12, online.request), 4);
  assert.equal(online.calls.length, 5);
});

test('a manual review receiving Retry-After also pauses background requests', async () => {
  const bucket = memoryBucket();
  await bucket.put('warden/111324945/history-v1.json', JSON.stringify({matches: [{id: 1, hero: 25}]}));
  const limited = async () => new Response('busy', {status: 503, headers: {'Retry-After': '120'}});
  await assert.rejects(getReview(bucket, 1, undefined, references, limited), /retry in 2 min/);
  const online = source();
  assert.equal(await enrichHistory(bucket, undefined, [], 12, online.request), 0);
  assert.equal(online.calls.length, 0);
});
