// Real-time caller. The ingress clock runs independently of the response
// clock, even when a GPU stalls. No client-side retry, padding or dropped frames.
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {parseArgs} from 'node:util';
import {performance} from 'node:perf_hooks';
import {setTimeout as wait} from 'node:timers/promises';
import {Worker} from 'node:worker_threads';

const {values:a} = parseArgs({options:{
  url:{type:'string',default:'http://127.0.0.1:7450'}, out:{type:'string',default:'.work/run'},
  seconds:{type:'string'}, seed:{type:'string'},
  'expect-moves':{type:'string'},
  move:{type:'string',default:''}, drain:{type:'string',default:''}, veto:{type:'string',default:''}, control:{type:'string'},
  caller:{type:'string'}, readout:{type:'boolean'}, warm:{type:'boolean'}, fast:{type:'boolean'},
  echo:{type:'boolean'}, opus:{type:'boolean'}, archel:{type:'boolean'}, headroom:{type:'string',default:'160'},
  render:{type:'boolean'}, 'http-drain':{type:'boolean'}, 'max-gap':{type:'string'}
}});
a.seed??=a.archel?'25':'7';
if(a.readout && (a.seconds || a.caller))throw Error('Readout uses the entire local WAV followed by eight seconds of silence.');
a.caller??=a.readout?'.work/voice/archel.wav':'web/caller.wav';
const period = 3200/24, bytes=6400;
const sample = await readFile(a.caller);
const off = sample.indexOf(Buffer.from('data'))+8;
if(off<8 || sample.toString("ascii",0,4)!=="RIFF" || sample.readUInt16LE(20)!==1 || sample.readUInt32LE(24)!==24000 || sample.readUInt16LE(22)!==1 || sample.readUInt16LE(34)!==16)
  throw Error('need mono PCM16 24kHz WAV');
const voice=sample.subarray(off,off+sample.readUInt32LE(off-4));
if (!voice.length || voice.length%2 || voice.length!==sample.readUInt32LE(off-4)) throw Error('Invalid sample length');
const frames=a.readout ? Math.ceil(voice.length/bytes)+60 : Math.round(Number(a.seconds??60)*7.5);
const moves = s => new Set(s ? s.split(',').map(x=>Math.round(+x*7.5)) : []);
const move=moves(a.move), drain=moves(a.drain), veto=moves(a.veto);
if (!(frames>0 && frames<=4500)) throw Error('Call must be 1–4500 frames');
const commands=[...move,...drain,...veto];
const external=a['expect-moves']!==undefined;
const expected=external?Number(a['expect-moves']):move.size+drain.size;
if(external && (!Number.isSafeInteger(expected) || expected<0 || expected>=frames || commands.length || a.fast))
  throw Error('Use --expect-moves only to observe an externally driven paced run');
if (commands.some(n=>!Number.isInteger(n)||n<0||n>=frames) || new Set(commands).size!==commands.length ||
    drain.size>1 || veto.size>1 || (drain.size && !drain.has(Math.max(...commands))))
  throw Error('Use distinct in-range times, at most one veto, and at most one final drain');
if (a.fast && commands.length) throw Error('Only use --fast for single-worker control calls');
if (a.render && (a.fast || !Number.isInteger(+a.headroom) || +a.headroom>5000))
  throw Error('Use --render with a paced call and integer headroom in [0,5000] ms');
if (!(+a.headroom>=0) || (a['max-gap']!==undefined && !(+a['max-gap']>=0))) throw Error('Invalid playout bounds');
const sha = data => createHash('sha256').update(data).digest('hex');
const round = x => Math.round(x*1000)/1000;
const input = Buffer.alloc(frames*bytes), output=Buffer.alloc(frames*bytes);
if(a.readout)voice.copy(input);
else for(let i=0;i<input.length;i+=voice.length) voice.copy(input,i);
await mkdir(a.out,{recursive:true});
const api=async (path, method='GET')=>{
  const res = await fetch(a.url+path,{method,redirect:'error',signal:AbortSignal.timeout(path==='/warm'?240000:30000)});
  if(!res.ok) throw Error('HTTP '+res.status+' on '+path);
  return res.json();
};
if (a.warm) console.log('Warm',await api('/warm','POST'));
const before = await api('/v1/fleet');
if(commands.length && (before.calls.length || before.workers.some(n=>n.draining) || before.workers.length!==2))
  throw Error('Migration benchmark needs two idle workers in the pool');
let drained, vetoAction, hold, clearHold;
async function restoreDestination(){
  if(!hold)return;
  const name=vetoAction.destination;
  try{await hold;} finally{await api('/v1/workers/'+name+'/uncordon','POST');hold=null;}
}
const actions=[];
const began = new Date().toISOString();
const socket = new WebSocket(a.url.replace(/^http/,'ws')+'/v1/call?seed='+encodeURIComponent(a.seed)+
  (a.archel?'&voice=1':'')+(a.opus?'&codec=opus':''));
socket.binaryType='arraybuffer';
const sent=[], log=[], turns=[];
let greeting, t0, closed=false, received=0, complete, fail, issued=0, ended=false, device, rendered;
const done = new Promise((ok,bad)=>{complete=ok;fail=bad});
const time = ()=>performance.now()-t0;
const wall = performance.now();
function send(i,captured) {
  const packet = Buffer.alloc(9+bytes);
  packet.writeBigUInt64LE(BigInt(i));
  if (drain.has(i)) {
    drained = log.at(-1)?.node ?? greeting.node;
    const action = {command:'drain', node:drained, frame:i, ms:round(time()), via:a['http-drain']?'http':'socket'};
    actions.push(action);
    if (a['http-drain']) {
      api('/v1/workers/'+drained+'/drain','POST').then(fleet=>{
        action.ack_ms=round(time());
        if (!fleet.workers.find(n=>n.name===drained)?.draining) throw Error('drain not accepted');
      }).catch(fail);
    } else packet[8]=1;
  } else if(veto.has(i)){
    vetoAction={command:'veto',frame:i,ms:round(time()),via:'socket'};
    actions.push(vetoAction);
    packet[8]=2;
  } else if (move.has(i)) {
    actions.push({command:'move',frame:i,ms:round(time()),via:'socket'});
    packet[8]=2;
  }
  const block=input.subarray(i*bytes,(i+1)*bytes);
  if(captured && !captured.equals(block)) throw Error('Worklet capture differs from source');
  (captured||block).copy(packet,9);
  sent[i]=time();
  issued=i+1;
  socket.send(packet);
}
function hangup(){
  const end=Buffer.alloc(9);
  end.writeBigUInt64LE(BigInt(frames)); end[8]=3; socket.send(end);
}
function render(){
  device=new Worker(new URL('./render-clock.mjs',import.meta.url),{
    workerData:{source:new Int16Array(input.buffer,input.byteOffset,input.length/2),headroom:+a.headroom}
  });
  device.on('error',fail);
  device.on('exit',code=>{if(!closed && !rendered)fail(Error('Renderer closed early '+code));});
  device.on('message',message=>{
    if(closed)return;
    try{
      if(message.type==='ready')device.postMessage({type:'start'});
      if(message.type==='input'){
        if(!issued)t0=performance.now();
        send(issued,Buffer.from(message.data.buffer));
      }
      if(message.type==='done'){
        if(received!==frames)throw Error('Renderer finished before responses');
        rendered=message.result;
        hangup();
      }
    } catch(e){ fail(e); }
  });
}
async function pace() {
  for(let i=0; i<frames && !closed; ++i) {
    if(a.fast) {
      while(!closed && issued-received>=2) await wait(2);
    } else {
      const delay=i*period-time();
      if (delay>0) await wait(delay);
    }
    if (!closed) send(i);
  }
}
function db(pcm) {
  let energy=0;
  for (let i=0;i<pcm.length;i+=2) energy+=(pcm.readInt16LE(i)/32768)**2;
  return round(10*Math.log10(Math.max(1e-12,energy/(pcm.length/2))));
}
socket.onmessage = e=>{
  try {
    const now=performance.now();
    const b = Buffer.from(e.data);
    if (b[0]===123 && b[1]===34) {
      const message=JSON.parse(b.toString());
      if (message.event==='error') throw Error(message.error);
      if (message.event==='ended' && received===frames) { ended=true; complete(); return; }
      if (message.event!=='ready' || greeting) throw Error('bad greeting');
      greeting=message;
      console.log('Ready after',round(now-wall),'ms',greeting);
      if((greeting.codec||'pcm')!==(a.opus?'opus':'pcm'))throw Error('transport mismatch');
      if(!!greeting.reference!==!!a.archel)throw Error('speaker reference mismatch');
      process.send?.({type:'ready',id:greeting.id,node:greeting.node});
      if (!a.echo && !greeting.uuid.startsWith('GPU-')) throw Error('No NVIDIA GPU. Use --echo for local tests.');
      t0=performance.now();
      if(a.render)render();else pace().catch(fail);
      return;
    }
    const len=b.readUInt32LE(0), meta=JSON.parse(b.subarray(4,4+len)), pcm=b.subarray(4+len);
    const i=received++;
    if (meta.seq!==i || pcm.length!==bytes || !Number.isFinite(sent[i])) throw Error('invalid reply '+i);
    if(vetoAction && !vetoAction.aborted && i>=vetoAction.frame){
      if(!hold && ['preparing','ready','copying','replaying','matched'].includes(meta.move.phase)){
        const target=before.workers.find(n=>n.name!==meta.node).name;
        vetoAction.destination=target;
        hold=api('/v1/workers/'+target+'/drain','POST').then(fleet=>{
          if(!fleet.workers.find(n=>n.name===target)?.draining ||
             !fleet.calls.some(c=>c.id===greeting.id && c.staging===target))
            throw Error('Destination veto arrived outside the reservation');
          vetoAction.ack_ms=round(time());
        });
        hold.catch(fail);
      }
      if(meta.move.phase==='aborted'){
        if(!hold || meta.move.error!=='destination was drained before commit' || meta.move.cut)
          throw Error('Unexpected abort while testing a drained target');
        vetoAction.aborted={seq:i,reason:meta.move.error,replayed:meta.move.replayed,epoch:meta.epoch};
        clearHold=restoreDestination();
        clearHold.catch(fail);
      }
      if(meta.move.cut===i && i>0)throw Error('Destination promoted during a drain veto');
    }
    if(a.opus && !/^[a-f0-9]{64}$/.test(meta.raw_sha256))throw Error('missing pre-encode hash');
    pcm.copy(output,i*bytes);
    const prev=log.at(-1);
    if (meta.epoch === (prev?.epoch ?? 0) &&
        (meta.uuid !== (prev || greeting).uuid || meta.node !== (prev || greeting).node)) throw Error('owner changed within epoch');
    if (meta.epoch !== (prev?.epoch ?? 0)) {
      if (meta.epoch!==(prev?.epoch??0)+1 || meta.move.cut!==i || meta.uuid===prev?.uuid ||
          meta.move.from!==prev?.uuid || meta.move.to!==meta.uuid ||
          meta.move.snapshot+meta.move.replayed!==i || meta.move.replayed<1) throw Error('bad ownership transition');
      turns.push({seq:i,at:round(i*period),...meta.move});
    }
    if (prev?.move.phase!==meta.move.phase) console.log('\nframe',i,meta.node,meta.move.phase,meta.move.error);
    if(meta.move.phase==='committed' && turns.at(-1)?.seq===meta.move.cut) Object.assign(turns.at(-1),meta.move);
    if (meta.text) process.stdout.write(meta.text);
    log.push({...meta,sent:round(sent[i]),arrival:round(now-t0),rtt:round(now-t0-sent[i]),
      rms_db:db(pcm),sha256:sha(pcm)});
    if(device){
      const samples=new Int16Array(bytes/2);
      new Uint8Array(samples.buffer).set(pcm);
      device.postMessage({type:'reply',samples},[samples.buffer]);
    }else if(received===frames)hangup();
  } catch(err){ fail(err); }
};
socket.onerror = e=>fail(Error('socket: '+e.message));
socket.onclose = e=>{closed=true; if(!ended) fail(Error('closed early '+e.code+' at '+received));};
const timeout=setTimeout(()=>fail(Error('dialogue timed out')),250000+frames*period);
let hangup_error;
try { await done; } catch(e) {
  // Preserve a full trace for diagnosing a failed hangup, but fail the test.
  if (log.length!==frames) throw e;
  hangup_error=e.message;
  console.error('Missing hangup receipt',e.message);
  process.exitCode=1;
} finally {
  closed=true; clearTimeout(timeout); socket.close(); await device?.terminate();
  if(clearHold)await clearHold;
  else if(hold)await restoreDestination();
  if (drained && !before.workers.find(n=>n.name===drained)?.draining)
    await api('/v1/workers/'+drained+'/uncordon','POST');
}
function quantile(arr,p){
  const sorted=[...arr].sort((x,y)=>x-y);
  return round(sorted[Math.ceil(p*sorted.length)-1]);
}
function distribution(arr){
  if(!arr.length)return null;
  return {p50:quantile(arr,.5),p95:quantile(arr,.95),p99:quantile(arr,.99),max:quantile(arr,1)};
}
// Ideal sample-clock receiver. Start headroom ms after the first reply, never
// discard, count silence inserted only when the previous packet ran out.
function underflow(headroom){
  let cursor=log[0].arrival+headroom, gap=0, events=0, worst=0;
  const gaps=[];
  for(const f of log) {
    const deficit=Math.max(0,f.arrival-cursor);
    if(deficit>0.001) { ++events; gaps.push({seq:f.seq,ms:round(deficit)}); gap+=deficit; worst=Math.max(deficit,worst); }
    cursor=Math.max(cursor,f.arrival)+period;
  }
  return {headroom_ms:headroom,gap_ms:round(gap),events,worst_ms:round(worst),gaps};
}
const playout=[...new Set([0,30,60,100,160,200,+a.headroom])].map(underflow);
for(const cut of turns){
  const i=cut.seq;
  cut.interval_ms=round(log[i].arrival-log[i-1].arrival);
  cut.rms_db=[log[i-1].rms_db,log[i].rms_db];
  cut.max_interval_during_move_ms=round(Math.max(...log.slice(cut.snapshot,i+1).map(f=>f.arrival-log[f.seq-1].arrival)));
}
const q=log.map(x=>[x.token,x.text]);
const report = {began,actions,ended,hangup_error,mode:a.fast?'throughput':'paced',greeting,frames,seconds:round(frames*period/1000),
  raw_frames_sha256:sha(log.map(f=>f.raw_sha256||f.sha256).join('')),
  input_sha256:sha(input),pcm_sha256:sha(output),tokens_sha256:sha(JSON.stringify(q)),text:q.map(x=>x[1]).join('').trim(),
  rtt_ms:distribution(log.map(f=>f.rtt)),compute_ms:distribution(log.map(f=>f.compute_ms)),
  interarrival_ms:distribution(log.slice(1).map((f,i)=>f.arrival-log[i].arrival)),
  send_lateness_ms:distribution(log.map((f,i)=>f.sent-i*period)),playout,rendered,turns};
if(a.control) {
  const baseline=JSON.parse(await readFile(a.control+'/report.json','utf8'));
  const ref=JSON.parse(await readFile(a.control+'/frames.json','utf8'));
  const same=(baseline.greeting.codec||'pcm')===(greeting.codec||'pcm') && baseline.input_sha256===report.input_sha256 && baseline.greeting.model===greeting.model &&
    baseline.greeting.seed===greeting.seed && !!baseline.greeting.reference===!!greeting.reference &&
    baseline.ended && !baseline.turns.length && baseline.frames===frames;
  if(!same) throw Error('control has different input, model, seed or duration, or includes a migration');
  report.comparison = {control_pcm_sha256:baseline.pcm_sha256,control_tokens_sha256:baseline.tokens_sha256,
    mismatched_raw:log.filter((x,i)=>(x.raw_sha256||x.sha256)!==(ref[i].raw_sha256||ref[i].sha256)).length,
    mismatched_pcm:log.filter((x,i)=>x.sha256!==ref[i].sha256).length,
    mismatched_tokens:log.filter((x,i)=>x.token!==ref[i].token||x.text!==ref[i].text).length,
    control_id:baseline.greeting.id,
    first_pcm_difference:log.findIndex((x,i)=>x.sha256!==ref[i].sha256)};
}
for(const [name,data] of [['report.json',JSON.stringify(report,null,2)+'\n'],['frames.json',JSON.stringify(log)],
    ['response.pcm',output],['caller.pcm',input]]) await writeFile(a.out+'/'+name,data);
console.log('\n',JSON.stringify(report,null,2));
const receiver=playout.find(x=>x.headroom_ms===+a.headroom);
if (turns.length!==expected || (veto.size && !vetoAction?.aborted) ||
    turns.some(t=>!t.retired) || report.comparison?.mismatched_pcm ||
    report.comparison?.mismatched_tokens || report.comparison?.mismatched_raw || (a.render && !rendered) ||
    (rendered?.playout_gap_ms??receiver.gap_ms)>+a['max-gap']) process.exitCode=1;
