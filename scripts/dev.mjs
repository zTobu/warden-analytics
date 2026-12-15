// Development adapter for the deployed Fetch handler. R2 writes stay in memory.
import { createServer } from 'node:http';
import worker from '../dist/server/index.js';
import { memoryBucket } from './memory-bucket.mjs';
const bucket = memoryBucket();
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
