export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    try {
      if (path === '/api/matches/sync' && request.method === 'POST') {
        const origin = request.headers.get('Origin');
        if (origin && new URL(origin).origin !== new URL(request.url).origin) return new Response('Forbidden',{status:403});
        const receipt = await sync(env.BUCKET,fetch,recovered,env.DEADLOCK_API_KEY);
        console.log('Warden history verified', JSON.stringify(receipt));
        return Response.json(receipt);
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
