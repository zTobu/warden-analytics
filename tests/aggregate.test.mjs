import test from 'node:test';
import assert from 'node:assert/strict';
import {aggregate, summarizeReview, wilson, soulsAt} from '../worker/aggregate.mjs';
import {createReviewDetails} from '../worker/review-details.mjs';

const summary = (result, fields = {}) => ({result, enemies: ['Haze', 'Bebop'], laneOpponents: ['Haze'],
  souls: {300: 2000, 600: 5000, 900: null, 1200: null}, laneSoulsDiff10: 500, items: [], killers: [],
  damage: {total: 1000, bullet: 600, ability: 300}, ...fields});

test('wilson interval is wide for small samples and narrows with more games', () => {
  const small = wilson(3, 3), large = wilson(60, 100);
  assert.ok(small.low < 50 && small.high === 100);
  assert.ok(large.high - large.low < 20);
  assert.equal(wilson(0, 0), null);
});

test('soulsAt interpolates between samples whatever the sampling interval', () => {
  const timeline = [[0, 0], [540, 4000], [720, 6000], [1500, 20000]];
  assert.equal(soulsAt(timeline, 540, 1500), 4000);
  assert.equal(soulsAt(timeline, 600, 1500), 4667);
  assert.equal(soulsAt(timeline, 1200, 1100), null);
  assert.equal(soulsAt([[0, 0], [300, 2000]], 600), null);
  assert.equal(soulsAt(undefined, 600), null);
});

test('aggregate counts matchups, lane opponents, items, killers, damage and souls splits', () => {
  const result = aggregate([
    summary('Win', {items: [['Extra Health', 200]], killers: ['Haze']}),
    summary('Loss', {laneOpponents: ['Vindicta'], souls: {600: 4000}, laneSoulsDiff10: -2000,
      items: [['Extra Health', 400]], killers: ['Haze', 'Bebop'], damage: null}),
    summary('Unknown'), null
  ]);
  assert.deepEqual([result.reviewed, result.scored, result.wins, result.losses], [4, 2, 1, 1]);
  assert.deepEqual(result.enemies.map(e => [e.name, e.games, e.wins]), [['Bebop', 2, 1], ['Haze', 2, 1]]);
  assert.deepEqual(result.laneOpponents.map(e => [e.name, e.wins, e.losses]), [['Haze', 1, 0], ['Vindicta', 0, 1]]);
  assert.deepEqual(result.items, [{name: 'Extra Health', games: 2, wins: 1, losses: 1, winRate: 50, interval: wilson(1, 2), medianTime: 300}]);
  assert.deepEqual(result.killers, [{hero: 'Haze', deaths: 2}, {hero: 'Bebop', deaths: 1}]);
  const ten = result.checkpoints.find(c => c.time === 600);
  assert.deepEqual([ten.wins.average, ten.losses.average, ten.all.n], [5000, 4000, 2]);
  assert.equal(result.checkpoints.find(c => c.time === 900).all.n, 0);
  assert.deepEqual([result.laneSoulsAt10.wins.average, result.laneSoulsAt10.losses.average], [500, -2000]);
  assert.deepEqual([result.damageTaken.games, result.damageTaken.bulletShare, result.damageTaken.otherShare], [1, 60, 10]);
});

test('summaries read the fields that real reviews produce', () => {
  const references = {fetchedAt: '2026-12-15T00:00:00Z', items: [{id: 9, type: 'upgrade', name: 'Extra Health', className: 'upgrade_hp', cost: 500}],
    heroes: [{id: 25, name: 'Warden'}, {id: 7, name: 'Haze'}, {id: 8, name: 'Bebop'}, {id: 6, name: 'Partner'}]};
  const player = (account, hero, slot, team, lane, souls) => ({account_id: account, hero_id: hero, player_slot: slot, team, assigned_lane: lane,
    stats: [{time_stamp_s: 0, net_worth: 0}, {time_stamp_s: 540, net_worth: souls * 0.9}, {time_stamp_s: 720, net_worth: souls * 1.2}],
    items: [], death_details: []});
  const players = [player(111324945, 25, 1, 0, 1, 5000), player(4, 6, 2, 0, 1, 9000), player(2, 7, 7, 1, 1, 4500), player(3, 8, 8, 1, 4, 4000)];
  players[0].death_details = [{game_time_s: 400, killer_player_slot: 7}];
  players[0].items = [{item_id: 9, game_time_s: 90, sold_time_s: 0}, {item_id: 9, game_time_s: 700, sold_time_s: 0}];
  const review = createReviewDetails({match_info: {match_id: 1, duration_s: 1500, winning_team: 0, players}}, references);
  const result = summarizeReview(JSON.parse(JSON.stringify(review)));
  assert.deepEqual(result.enemies.sort(), ['Bebop', 'Haze']);
  assert.deepEqual(result.laneOpponents, ['Haze']);
  assert.equal(result.souls[600], 5000);
  assert.equal(result.laneSoulsDiff10, 500);
  assert.deepEqual(result.items, [['Extra Health', 90]]);
  assert.deepEqual(result.killers, ['Haze']);
  assert.equal(result.damage, null);
  assert.equal(result.matrixAvailable, false);
  assert.ok(JSON.stringify(result).length < 1000);
});
