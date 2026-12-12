// Localhost-only bridge. The browser never receives a Cloud Run credential.
// Authenticate each upgrade here. Raw PCM tunnels directly. Opus uses an in-memory codec pair.
import http from 'node:http';
import https from 'node:https';
import {readFile, stat} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {extname} from 'node:path';

const exec = promisify(execFile);
const port = Number(process.env.CONSOLE_PORT || 7450);
const local = process.argv.includes('--local');
const replayOnly = process.argv.includes('--replay');
const regional = Boolean(process.env.CLOUD_RUN_JOB && process.env.DF_REGIONAL_ROUTER);
const configFile = new URL('../.work/console.json', import.meta.url);
const config = local ? {router: 'http://127.0.0.1:' + (process.env.ROUTER_PORT || 8100), region:'local'}
  : regional ? {router:process.env.DF_REGIONAL_ROUTER, region:'in-region probe',workers:{}}
  : replayOnly ? {region: 'recording'} : JSON.parse(await readFile(configFile, 'utf8'));
const origin = 'http://127.0.0.1:' + port;
const cloud = /^https:\/\/[a-z0-9.-]+\.run\.app$/;
if (!local && !replayOnly && !(regional ? [config.router] : [config.router, config.workers.a, config.workers.b]).every(url => cloud.test(url))) {
  throw Error('Expected private run.app origins');
}

async function credential() {
  if(regional) {
    const response=await fetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience='+
      encodeURIComponent(config.router)+'&format=full',{headers:{'Metadata-Flavor':'Google'},redirect:'error',signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw Error('No router identity');
    return response.text();
  }
  const {stdout}=await exec('gcloud', ['auth', 'print-identity-token', '--quiet', '--account=' + config.account],{timeout:20000});
  return stdout;
}
const opus=!regional && !replayOnly && await stat(new URL('./node_modules/opusscript',import.meta.url)).then(()=>true,()=>false);
const asr=opus ? await import('./captions/bridge.mjs').catch(()=>null) : null;
const exists=path=>stat(new URL(path,import.meta.url)).then(s=>s.isFile(),()=>false);
const archel=opus && !local && await exists('../.work/voice/archel.dfv');
const readout=archel && await exists('../.work/voice/archel.wav');
const privateReplay=archel && await exists('../.work/voice/replay/example.flac') &&
  await exists('../.work/voice/replay/example.json');
let cached;
async function auth() {
  if (local) return {};
  if (!cached || cached.until < Date.now()) {
    const token = credential().then(stdout => {
        const value = stdout.trim();
        // Only the configured Google identity produces tokens here. The expiry is a cache hint.
        const payload = JSON.parse(Buffer.from(value.split('.')[1], 'base64url'));
        if (cached?.token === token && Number.isFinite(payload.exp))
          cached.until = Math.min(cached.until, (payload.exp - 60) * 1000);
        return {authorization: 'Bearer ' + value};
      });
    cached = {until: Date.now() + 25 * 60 * 1000, token};
    token.catch(() => { if (cached?.token === token) cached = undefined; });
  }
  return cached.token;
}
function allowed(req) {
  const own = req.headers.host === '127.0.0.1:' + port || req.headers.host === 'localhost:' + port;
  const from = req.headers.origin;
  if (own && req.method === 'GET' && req.headers['sec-fetch-mode'] === 'navigate' &&
      req.headers['sec-fetch-dest'] === 'document' && ['/', '/index.html','/example.mp4'].includes(req.url.split('?')[0]) &&
      !req.headers.upgrade) return true;
  return own && (!from || from === 'http://' + req.headers.host) &&
    (!req.headers['sec-fetch-site'] || ['same-origin','none'].includes(req.headers['sec-fetch-site']));
}
const allowedFiles = new Set(['index.html', 'app.js', 'audio.js', 'checks.mjs', 'subtitles.mjs', 'style.css', 'caller.wav', 'mark.svg',
  'stage.mjs', 'night.jpg','day.jpg','three.module.min.js','three.core.min.js',
  'type.woff2', 'mono.woff2', 'example.json', 'example.flac', 'example.mp4']);
const mime = {'.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.mjs':'text/javascript; charset=utf-8', '.jpg':'image/jpeg',
  '.css':'text/css; charset=utf-8', '.wav':'audio/wav', '.flac':'audio/flac', '.mp4':'video/mp4',
  '.json':'application/json', '.svg':'image/svg+xml', '.woff2':'font/woff2'};
function file(name) {
  if(name.startsWith('three.'))return new URL('./node_modules/three/build/'+name,import.meta.url);
  const replay=privateReplay?'../.work/voice/replay/':'../evidence/';
  return new URL((name.startsWith('example.') ? replay : './')+name, import.meta.url);
}
async function request(req, res) {
  const send = (code, data, type = 'application/json', extra={}) => {
    res.writeHead(code, {'Content-Type':type, 'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':"default-src 'self'; connect-src 'self' ws://127.0.0.1:"+port+" ws://localhost:"+port+"; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
      'Cross-Origin-Resource-Policy':'same-origin', 'Referrer-Policy':'no-referrer',...extra});
    res.end(data);
  };
  if (!allowed(req)) return send(403,'{}');
  const {method, url} = req;
  if (method === 'GET' && url === '/config') {
    const example = await stat(file('example.json')).then(()=>true, ()=>false);
    const checks=[];
    if(!local && !regional && !replayOnly){
      for(const dir of archel?['evidence','.work/voice/replay']:['evidence']){
        const path=new URL('../'+dir+'/checks.json',import.meta.url);
        if(await exists(path))checks.push(...JSON.parse(await readFile(path,'utf8')));
      }
    }
    return send(200, JSON.stringify({local, region:config.region, replayOnly, example, opus, archel, readout, privateReplay,checks,captions:!!asr?.available}));
  }
  if (method==='GET' && readout && url==='/readout.wav')
    return send(200,await readFile(new URL('../.work/voice/archel.wav',import.meta.url)),mime['.wav']);
  const name = url.split('?')[0] === '/' ? 'index.html' : url.slice(1);
  if (method === 'GET' && allowedFiles.has(name)) {
    const bytes = await readFile(file(name)).catch(()=>null);
    if(bytes && name==='example.mp4'){
      const headers={'Accept-Ranges':'bytes','Content-Length':bytes.length};
      if(!req.headers.range)return send(200,bytes,mime['.mp4'],headers);
      const match=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
      const start=Number(match?.[1]), end=Math.min(Number(match?.[2]||bytes.length-1),bytes.length-1);
      if(!match || start>end)return send(416,'','text/plain',{'Content-Range':'bytes */'+bytes.length});
      return send(206,bytes.subarray(start,end+1),mime['.mp4'],{...headers,
        'Content-Length':end-start+1,'Content-Range':'bytes '+start+'-'+end+'/'+bytes.length});
    }
    return bytes ? send(200, bytes, mime[extname(name)]) : send(404,'{}');
  }
  if (!replayOnly && ((method === 'GET' && url === '/v1/fleet') ||
      (method === 'POST' && /^\/v1\/workers\/[ab]\/(drain|uncordon)$/.test(url)))) {
    const remote = await fetch(config.router+url, {method,headers:await auth(),redirect:'error',signal:AbortSignal.timeout(25000)});
    return send(remote.status, await remote.text());
  }
  if (!local && !regional && !replayOnly && method === 'POST' && url === '/warm') {
    const headers = await auth();
    const data = await Promise.all(Object.entries(config.workers).map(async ([node, base])=>{
      const t = Date.now();
      const response = await fetch(base+'/internal/ready', {headers, redirect:'error', signal:AbortSignal.timeout(228000)});
      if (!response.ok) throw Error('GPU '+node+' returned '+response.status);
      return {node, ms:Date.now()-t, ...await response.json()};
    }));
    return send(200, JSON.stringify(data));
  }
  send(404,'{}');
}
const server = http.createServer((req,res) => request(req,res).catch(e=>{
  console.error('Proxy error:',e.code || e.name);
  if (!res.headersSent) res.writeHead(502, {'content-type':'application/json'});
  res.end('{"error":"Private service unavailable. Check the console and gcloud login."}');
}));
server.on('upgrade', async (req, socket, head) => {
  const bad = (code = 403) => socket.end('HTTP/1.1 '+code+' Rejected\r\nConnection: close\r\n\r\n');
  socket.on('error',()=>socket.destroy());
  if (req.url==='/captions' && asr?.available && allowed(req) && req.headers['sec-websocket-key'])
    return asr.attach(req,socket,head);
  if (replayOnly || !allowed(req) || !/^\/v1\/call(\?seed=\d{1,20}(&voice=1)?(&codec=opus)?)?$/.test(req.url) ||
      !req.headers['sec-websocket-key']) return bad();
  try {
    const withVoice=req.url.includes('&voice=1');
    if(withVoice || req.url.endsWith('&codec=opus')){
      if(!opus || (withVoice && !archel))return bad(400);
      const ref=withVoice?await readFile(new URL('../.work/voice/archel.dfv',import.meta.url)):null;
      const {upgrade}=await import('./opus.mjs');
      return upgrade(req,socket,head,config.router,await auth(),ref);
    }
    const client = local ? http : https;
    const remote = client.request(config.router + req.url, {headers: {
      ...await auth(), connection:'Upgrade', upgrade:'websocket',
      'sec-websocket-version':'13', 'sec-websocket-key':req.headers['sec-websocket-key']
    }});
    remote.once('error', () => bad(502));
    remote.once('response', response => { response.resume(); bad(response.statusCode); });
    remote.on('upgrade', (response, upstream, rest) => {
      upstream.on('error',()=>socket.destroy());
      socket.on('close',()=>upstream.destroy());
      upstream.on('close',()=>socket.end());
      if (socket.destroyed) return upstream.destroy();
      socket.setNoDelay(true);
      upstream.setNoDelay(true);
      socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ' +
        response.headers['sec-websocket-accept']+'\r\n\r\n');
      if (rest.length) socket.write(rest);
      if (head.length) upstream.write(head);
      upstream.pipe(socket).pipe(upstream);
    });
    remote.end();
  } catch { bad(502); }
});
server.listen(port, '127.0.0.1', () => console.log('Voice console '+origin+' • '+config.region));
