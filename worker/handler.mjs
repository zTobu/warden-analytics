import {SourceError, sync, readArchive, report, isMainHero} from './tracking.mjs';
import {threatGuide, getReview, enrichHistory, heroNames, getInsights} from './review.mjs';

// `assets` and `recovered` are defined ahead of this file by scripts/build.py.
const decodedAssets = new Map();
function asset(path) {
  if (!decodedAssets.has(path)) {
    const entry = assets[path];
    decodedAssets.set(path, Array.isArray(entry) ? [entry[0], Uint8Array.from(atob(entry[1]), c => c.charCodeAt(0))] : null);
  }
  return decodedAssets.get(path);
}

async function runSync(env, ctx) {
  const receipt = await sync(env.BUCKET, fetch, recovered, env.DEADLOCK_API_KEY);
  console.log('Warden history verified', JSON.stringify(receipt));
  if (!receipt.skipped) {
    ctx.waitUntil(enrichHistory(env.BUCKET, env.DEADLOCK_API_KEY, recovered)
      .catch(error => console.error('Warden enrichment:', error.message)));
  }
  return receipt;
}

export default {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    try {
      if (path === '/api/matches/sync' && request.method === 'POST') {
        const origin = request.headers.get('Origin');
        if (origin && new URL(origin).origin !== new URL(request.url).origin) return new Response('Forbidden', {status: 403});
        return Response.json(await runSync(env, ctx));
      }
      if (path === '/api/counter-guide' && request.method === 'GET') {
        return Response.json(threatGuide, {headers: {'Cache-Control': 'no-cache'}});
      }
      if (path === '/api/insights' && request.method === 'GET') {
        return Response.json(await getInsights(env.BUCKET), {headers: {'Cache-Control': 'no-store'}});
      }
      const reviewRoute = path.match(/^\/api\/matches\/(\d+)\/review$/);
      if (reviewRoute && request.method === 'GET') {
        const id = Number(reviewRoute[1]);
        const {state} = await readArchive(env.BUCKET, recovered);
        if (!state.matches.some(row => row.id === id && isMainHero(row))) return Response.json({error: 'Match absent from your Warden log'}, {status: 404});
        const review = await getReview(env.BUCKET, id, env.DEADLOCK_API_KEY);
        return Response.json(review, {headers: {'Cache-Control': 'no-store'}});
      }
      if (path === '/api/matches' && request.method === 'GET') {
        const {state} = await readArchive(env.BUCKET, recovered);
        return Response.json(report(state, await heroNames(env.BUCKET)), {headers: {'Cache-Control': 'no-store'}});
      }
      if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed', {status: 405});
      const file = asset(path === '/' ? '/index.html' : path);
      if (!file) return new Response('Not found', {status: 404});
      return new Response(request.method === 'HEAD' ? null : file[1], {headers: {'Content-Type': file[0], 'Cache-Control': 'no-cache'}});
    } catch (error) {
      console.error('Warden tracker:', error.message);
      // Source failures name the upstream reason (rate limit, protected account...), which is safe to show.
      if (error instanceof SourceError) return Response.json({error: error.message}, {status: 502});
      return Response.json({error: 'Match service unavailable. Please retry later.'}, {status: 503});
    }
  },
  // Runs if the host has a cron trigger configured; harmless otherwise.
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runSync(env, ctx).catch(error => console.error('Scheduled Warden sync:', error.message)));
  }
};
