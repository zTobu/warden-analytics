// Development adapter for the deployed Fetch handler. R2 writes stay in memory.
import { createServer } from 'node:http';
import worker from '../dist/server/index.js';
const stored = new Map();
const bucket = {
  async get(key) {
    const object=stored.get(key);
    return object ? {etag:object.etag, json:async()=>JSON.parse(object.value)} : null;
  },
  async put(key,value,options={}) {
    const existing=stored.get(key), condition=options.onlyIf;
    if(condition?.etagDoesNotMatch==='*'&&existing)return null;
    if(condition?.etagMatches&&condition.etagMatches!==existing?.etag)return null;
    const object={value,etag:crypto.randomUUID()};stored.set(key,object);return {etag:object.etag};
  }
};
const portIndex=process.argv.indexOf('--port');
const port=Number(portIndex>=0?process.argv[portIndex+1]:process.env.PORT||3000);
createServer(async(req,res)=>{
  try{
    const origin='http://'+(req.headers.host||'localhost');
    const request=new Request(new URL(req.url,origin),{method:req.method,headers:req.headers});
    const response=await worker.fetch(request,{BUCKET:bucket},{waitUntil:promise=>promise.catch(console.error)});
    res.writeHead(response.status,Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  }catch(error){console.error(error);res.writeHead(500);res.end('Development server error');}
}).listen(port,'0.0.0.0',()=>console.log('Warden development server listening on port '+port));
