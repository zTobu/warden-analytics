// Cross-match patterns. Each review is reduced once to a small summary; the patterns combine summaries.
// Pure functions: no storage or network.

export const checkpointTimes = [300, 600, 900, 1200];

// 95% Wilson score interval for a win rate, in percent. Honest about small samples.
export function wilson(wins, games, z = 1.96) {
  if (!games) return null;
  const p = wins / games, z2 = z * z;
  const centre = (p + z2 / (2 * games)) / (1 + z2 / games);
  const margin = z * Math.sqrt(p * (1 - p) / games + z2 / (4 * games * games)) / (1 + z2 / games);
  const round = value => Math.round(value * 1000) / 10;
  return {low: round(Math.max(0, centre - margin)), high: round(Math.min(1, centre + margin))};
}

const average = values => values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null;
const median = values => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
};

// Net worth at a game time, interpolated between the samples either side of it, so the result
// does not depend on how often the source samples stats. Null if the match ended first or the
// timeline does not cover that time.
export function soulsAt(timeline, time, duration) {
  if (!Array.isArray(timeline) || (Number.isFinite(duration) && duration < time)) return null;
  let before = null, after = null;
  for (const [at, souls] of timeline) {
    if (!Number.isFinite(at) || !Number.isFinite(souls)) continue;
    if (at <= time && (!before || at > before[0])) before = [at, souls];
    if (at >= time && (!after || at < after[0])) after = [at, souls];
  }
  if (!before || !after) return null;
  if (before[0] === after[0]) return before[1];
  return Math.round(before[1] + (after[1] - before[1]) * (time - before[0]) / (after[0] - before[0]));
}

// The few facts the patterns need from one review (about 1 KB instead of the full review).
export function summarizeReview(review) {
  const self = review.self, opponents = (review.players || []).filter(player => player.team !== self.team);
  const lane = opponents.filter(player => player.lane);
  const souls = Object.fromEntries(checkpointTimes.map(time => [time, soulsAt(self.soulsTimeline, time, review.duration)]));
  const laneSouls = lane.map(player => soulsAt(player.soulsTimeline, 600, review.duration)).filter(Number.isFinite);
  const firstBuys = new Map();
  for (const item of review.ownPurchases || []) {
    if (Number.isFinite(item.time) && (!firstBuys.has(item.name) || item.time < firstBuys.get(item.name))) firstBuys.set(item.name, item.time);
  }
  return {
    id: review.id, result: review.result, duration: review.duration,
    analysedAt: review.analysedAt, matrixAvailable: review.matrixAvailable,
    enemies: [...new Set(opponents.map(player => player.hero))],
    laneOpponents: [...new Set(lane.map(player => player.hero))],
    souls,
    laneSoulsDiff10: Number.isFinite(souls[600]) && laneSouls.length ? souls[600] - average(laneSouls) : null,
    items: [...firstBuys],
    killers: (review.deaths || []).map(death => death.killer),
    damage: Number.isFinite(review.totalDamage) && review.totalDamage > 0
      ? {total: review.totalDamage, bullet: review.bullet || 0, ability: review.ability || 0} : null
  };
}

function tally() {
  const groups = new Map();
  return {
    add(name, won) {
      const entry = groups.get(name) || {name, games: 0, wins: 0, losses: 0};
      entry.games++;
      if (won) entry.wins++; else entry.losses++;
      groups.set(name, entry);
    },
    rows() {
      return [...groups.values()].map(entry => ({...entry,
        winRate: Math.round(1000 * entry.wins / entry.games) / 10, interval: wilson(entry.wins, entry.games)}))
        .sort((a, b) => b.games - a.games || b.wins - a.wins || a.name.localeCompare(b.name));
    }
  };
}

function split(rows, pick) {
  const values = list => list.map(pick).filter(Number.isFinite);
  const all = values(rows), wins = values(rows.filter(row => row.result === 'Win')), losses = values(rows.filter(row => row.result === 'Loss'));
  return {all: {average: average(all), n: all.length}, wins: {average: average(wins), n: wins.length},
    losses: {average: average(losses), n: losses.length}};
}

export function aggregate(summaries) {
  const scored = summaries.filter(summary => summary?.result === 'Win' || summary?.result === 'Loss');
  const enemies = tally(), lane = tally(), items = tally(), itemTimes = new Map(), killers = new Map();
  let bullet = 0, ability = 0, total = 0, damageGames = 0, deaths = 0;

  for (const summary of scored) {
    const won = summary.result === 'Win';
    for (const hero of summary.enemies || []) enemies.add(hero, won);
    for (const hero of summary.laneOpponents || []) lane.add(hero, won);
    for (const [name, time] of summary.items || []) {
      items.add(name, won);
      if (!itemTimes.has(name)) itemTimes.set(name, []);
      itemTimes.get(name).push(time);
    }
    for (const killer of summary.killers || []) {
      deaths++;
      killers.set(killer, (killers.get(killer) || 0) + 1);
    }
    if (summary.damage) {
      damageGames++;
      total += summary.damage.total;
      bullet += summary.damage.bullet;
      ability += summary.damage.ability;
    }
  }

  const share = value => total ? Math.round(1000 * value / total) / 10 : null;
  return {
    reviewed: summaries.length, scored: scored.length,
    wins: scored.filter(summary => summary.result === 'Win').length,
    losses: scored.filter(summary => summary.result === 'Loss').length,
    enemies: enemies.rows(), laneOpponents: lane.rows(),
    items: items.rows().map(row => ({...row, medianTime: median(itemTimes.get(row.name))})),
    checkpoints: checkpointTimes.map(time => ({time, ...split(scored, summary => summary.souls?.[time])})),
    laneSoulsAt10: split(scored, summary => summary.laneSoulsDiff10),
    killers: [...killers].map(([hero, count]) => ({hero, deaths: count})).sort((a, b) => b.deaths - a.deaths),
    deaths,
    damageTaken: {games: damageGames, total, bulletShare: share(bullet), abilityShare: share(ability),
      otherShare: total ? Math.round(10 * (100 - share(bullet) - share(ability))) / 10 : null},
    method: 'Built from reviewed matches only, so it covers fewer games than the match log until every review is fetched. Win-rate ranges are 95% Wilson intervals: a wide range means too few games to conclude anything. Souls at a checkpoint are interpolated between recorded samples. Item rows count the first purchase per match and show correlation, not cause.'
  };
}
