#!/usr/bin/env node
// Two local presentation apps. No cloud credentials or live worker access needed.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname} from 'node:path';

const files = [
  'pitch/brand.svg','pitch/index.html','pitch/theme.css','pitch/story.css',
  'pitch/visuals.js','pitch/world.mjs','pitch/world.css','web/day.jpg','proof/Migration.lean','docs/live-migration.md','pitch/story.js','pitch/slides/index.html','pitch/slides/deck.css',
  'pitch/slides/deck.js','web/type.woff2','web/mono.woff2','evidence/browser-3d.json',
];
const routes = new Map(files.map(s=>['/'+s.replace(/^pitch\//,''), new URL('../'+s,import.meta.url)]));
for (const name of ['three.module.min.js','three.core.min.js']){
  routes.set('/'+name,new URL('../web/node_modules/three/build/'+name,import.meta.url));
}
routes.set('/RoundedBoxGeometry.js',new URL('../web/node_modules/three/examples/jsm/geometries/RoundedBoxGeometry.js',import.meta.url));
routes.set('/',routes.get('/index.html'));
routes.set('/slides/',routes.get('/slides/index.html'));
routes.set('/favicon.ico',routes.get('/brand.svg'));
const mime={'.lean':'text/plain; charset=utf-8','.md':'text/plain; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.jpg':'image/jpeg','.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.woff2':'font/woff2','.json':'application/json'};
const port = Number(process.env.PITCH_PORT || 7451);
const server=createServer(async (req,res)=>{
  if(!['GET','HEAD'].includes(req.method))return res.writeHead(405).end();
  const path=req.url.split('?')[0];
  if(path==='/slides')return res.writeHead(302,{Location:'/slides/'}).end();
  const file=routes.get(path);
  if(!file)return res.writeHead(404).end('Page not found');
  try{
    const data=await readFile(file);
    res.writeHead(200,{'Content-Type':mime[extname(file.pathname)],'Content-Length':data.length,
        'X-Content-Type-Options':'nosniff','Cache-Control':'no-cache','Referrer-Policy':'no-referrer'});
    res.end(req.method==='HEAD'?undefined:data);
  }catch{res.writeHead(404).end('File unavailable');}
});
server.listen(port,'127.0.0.1',()=>{
  console.log(`Explainer    http://127.0.0.1:${port}/\nSlides       http://127.0.0.1:${port}/slides/`);
});
