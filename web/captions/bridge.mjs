import {access} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {WebSocketServer,WebSocket} from 'ws';
import {createInterface} from 'node:readline';

// Decoding lives outside the GPU connection. A slow or lost captions
// connection can never apply backpressure to the live voice stream.
const model=new URL('../../.work/captions/sherpa-onnx-streaming-zipformer-en-20M-2023-02-17/',import.meta.url);
export const available=await Promise.all([
    new URL('encoder-epoch-99-avg-1.int8.onnx',model),
    new URL('decoder-epoch-99-avg-1.int8.onnx',model),
    new URL('joiner-epoch-99-avg-1.int8.onnx',model),
    new URL('tokens.txt',model),
    new URL('./node_modules/sherpa-onnx-node/package.json', import.meta.url),
    new URL('./node_modules/sherpa-onnx-'+(process.platform==='win32'?'win':process.platform)+'-'+process.arch+'/sherpa-onnx.node',import.meta.url)
  ].map(f=>access(f))).then(()=>true,()=>false);
const server=new WebSocketServer({noServer:true,perMessageDeflate:false,maxPayload:6400});
export function attach(req,socket,head){
  if(!available||server.clients.size>=4)return socket.destroy();
  server.handleUpgrade(req,socket,head,ws=>{
    const child=spawn(process.execPath,[fileURLToPath(new URL('./recognize.mjs',import.meta.url))],{
      stdio:['pipe','pipe','ignore']
    });
    const close=()=>ws.close(1011,'Captions unavailable');
    const lines=createInterface({input:child.stdout,crlfDelay:Infinity});
    lines.on('line',line=>{if(ws.readyState===WebSocket.OPEN)ws.send(line)});
    child.once('error',close);
    child.once('exit',close);
    child.stdin.on('error',close);
    const expires=setTimeout(()=>ws.terminate(),630_000);
    ws.on('message',(bytes,binary)=>{
      if(!binary||bytes.length!==6400||child.stdin.writableLength>240000)return ws.close(1008);
      child.stdin.write(bytes);
    });
    ws.on('error',()=>ws.terminate());
    ws.once('close',()=>{
      clearTimeout(expires);
      lines.close();
      child.stdin.end();
      child.kill();
    });
  });
}
