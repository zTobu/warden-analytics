export default {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    try {
      if (path === '/api/matches/sync' && request.method === 'POST') {
        const origin = request.headers.get('Origin');
        if (origin && new URL(origin).origin !== new URL(request.url).origin) return new Response('Forbidden',{status:403});
        const receipt = await sync(env.BUCKET,fetch,recovered,env.DEADLOCK_API_KEY);
        console.log('Warden history verified', JSON.stringify(receipt));
        ctx.waitUntil(enrichHistory(env.BUCKET,env.DEADLOCK_API_KEY,recovered).catch(error=>console.error('Warden enrichment:',error.message)));
        return Response.json(receipt);
      }
      if (path === '/api/counter-guide' && request.method === 'GET') {
        return Response.json(threatGuide,{headers:{'Cache-Control':'no-cache'}});
      }
      const reviewRoute = path.match(/^\/api\/matches\/(\d+)\/review$/);
      if (reviewRoute && request.method === 'GET') {
        const id = Number(reviewRoute[1]);
        const {state} = await readArchive(env.BUCKET,recovered);
        if (!state.matches.some(row=>row.id===id)) return Response.json({error:'Match absent from your Warden log'},{status:404});
        const review = await getReview(env.BUCKET,id,env.DEADLOCK_API_KEY);
        return Response.json(review,{headers:{'Cache-Control':'no-store'}});
      }
      if (path === '/api/matches' && request.method === 'GET') {
        const {state} = await readArchive(env.BUCKET,recovered);
        return Response.json(report(state), {headers:{'Cache-Control':'no-store'}});
      }
      if (!['GET','HEAD'].includes(request.method)) return new Response('Method not allowed',{status:405});
      const asset = assets[path === '/' ? '/index.html' : path];
      if (!Array.isArray(asset)) return new Response('Not found',{status:404});
      const body = Uint8Array.from(atob(asset[1]), c => c.charCodeAt(0));
      return new Response(request.method === 'HEAD' ? null : body,{headers:{'Content-Type':asset[0],'Cache-Control':'no-cache'}});
    } catch (error) {
      console.error('Warden tracker:', error.message);
      return Response.json({error:'Match service unavailable. Please retry later.'},{status:503});
    }
  }
};
