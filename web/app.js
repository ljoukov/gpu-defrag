import {SampleCheck} from './checks.mjs';
import {Subtitles} from './subtitles.mjs';

const $ = id => document.getElementById(id);
const text = (id, s) => $(id).textContent=s;
const icon = (id,name) => $(id).querySelector('use').setAttribute('href','#i-'+name);
const label = (id,s) => $(id).querySelector('span').textContent=s;
const display = (id,show) => $(id).hidden=!show;
const fmt = ms => (ms<10?ms.toFixed(1):Math.round(ms))+' ms';
const clock = s => [Math.floor(s/60),Math.floor(s)%60].map(x=>String(x).padStart(2,'0')).join(':')+'.'+Math.floor(s*10)%10;
const gpu = name => 'GPU '+name.toUpperCase();
const params = new URLSearchParams(location.search);
if([...$('buffer').options].some(o=>o.value===params.get('buffer'))) $('buffer').value=params.get('buffer');
const decoder = new TextDecoder();
const tell = (s,issue=false) => { $('tip').classList.toggle('problem',issue); text('message',s); };
const percentile = arr => [...arr].sort((x,y)=>x-y)[Math.ceil(arr.length*.95)-1];
const request = async (path,method='GET') => {
  const res=await fetch(path, {method});
  if(!res.ok) throw Error('The service returned HTTP '+res.status+'. Check the console and your gcloud login.');
  return res.json();
};
const config = await request('/config');
if(config.privateReplay) $('replay').lastChild.textContent='Replay Archel call';
const reference=()=>config.archel && $('voice').value==='archel';
display('speaker',config.archel);
display('voiceHelp',config.archel);
display('readout',config.readout);
const speakerLabel=value=>text('bot',config.local?'Echo':value?'Haru · Archel':'Haru');
speakerLabel(reference());
$('voice').onchange=()=>speakerLabel(reference());
const kind=config.local?'CPU echo':'NVIDIA L4';
text('region',config.local?'Local test':config.replayOnly?'Offline replay':config.region);
if(config.local) {
  text('model','Delayed echo');text('bot','Echo');text('format','CPU');
}
if(config.replayOnly) {
  display('source',false);
}
const other = n => n==='a'?'b':'a';
let mode='mic', run, warmed=false, warming=false, lastClock='00:00.0';
const draining=new Set();
let inventory=[];
let canCompress=false, canReference=false;
let lastMetrics;
$('export').onclick=()=>{
  if(!lastMetrics)return;
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([JSON.stringify(lastMetrics,null,2)],{type:'application/json'}));
  link.download='defrag-'+lastMetrics.id.slice(0,10)+'.json';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),5000);
};
function entry(event,detail='') {
  const row=document.createElement('div'); row.className='event';
  for(const [tag,value] of [['time',lastClock],['span',event],['strong',detail]]) {
    const cell=document.createElement(tag); cell.textContent=value; row.append(cell);
  }
  if($('history').querySelector('p')) $('history').replaceChildren();
  $('history').prepend(row);
}
function node(n, cls, status, uuid='') {
  const el=$(n);
  el.className='node '+cls;
  el.querySelector('.badge').textContent=status;
  el.querySelector('.device').textContent=uuid ? (config.local?'CPU ':'L4 · ')+uuid.replace(/^(GPU-|test-)/,'').slice(0,8) : kind;
  el.title=uuid;
}
function idleNodes() {
  for(const id of ['a','b']) {
    const slot=inventory.find(w=>w.name===id);
    if(draining.has(id)) node(id,'drained','Drained');
    else if(slot?.used) node(id,'busy',slot.used+'/'+slot.slots+' in use');
    else node(id,warming?'busy':'',warming?'Warming':warmed || config.local?'Available':'On demand');
  }
}
function buttons() {
  const live=!!run, replay=run?.replay, busy=live && !run.started, active=run?.active;
  document.body.toggleAttribute('data-running',live && !busy);
  document.body.toggleAttribute('data-busy',busy || warming);
  display('source', !live && !config.replayOnly);
  display('inputStatus',live);
  text('inputStatus',replay?'Recorded test':mode==='sample'?'Sample caller':mode==='readout'?'Archel readout':'Live microphone');
  $('voice').disabled=live;
  $('buffer').disabled=live;
  display('bufferPicker', !config.replayOnly && !replay);
  display('speaker',config.archel && !replay);
  display('mute',live && !busy && !replay && mode==='mic');
  display('replay',config.example && !config.local && !config.replayOnly && !live);
  display('export',!live && !!lastMetrics);
  $('start').classList.toggle('end',live);
  $('start').disabled=warming || run?.finishing===true;
  label('start',live?(busy?'Cancel':replay?'Stop replay':'End call'):config.replayOnly?'Play recording':'Start call');
  icon('start',live?'hang':config.replayOnly?'play':'start');
  const canDrain=active && !replay && !run.moving && !draining.has(active) && !draining.has(other(active));
  display('drain',!!active&&!replay);
  display('enableAudio',!!live&&run.gain?.gain.value===0);
  $('drain').disabled=!canDrain;
  for(const id of ['a','b']){
    const key='move'+id.toUpperCase();
    $(key).disabled=!canDrain || active!==id || !!run?.finishing;
    const route=id.toUpperCase()+' → '+other(id).toUpperCase();
    label(key,(active===id && run?.moving && !replay?'Moving ':'Migrate ')+route);
    $(key).title=draining.has(other(id))?'Return the other GPU to the pool to use it.':'Move this call to '+gpu(other(id));
  }
  label('drain',replay?'Recorded drain':run?.waiting?'Waiting for capacity':run?.moving?'Migrating…':active?'Drain '+gpu(active):'Drain active GPU');
  const reset=draining.size>0 && !run?.moving && !replay;
  const warm=!config.local && !config.replayOnly && !warmed && !live && !reset;
  display('reset',reset);display('warm',warm);
  $('warm').disabled=warming;
  text('warm',warming?'Warming both GPUs…':'Warm both GPUs');
  display('gpuHint',!reset && !warm);
  text('gpuHint',replay?'Playback only':live && run.moving?(run.phase==='retiring'?'Releasing old session':'Original worker still serving'):
       live?'One continuous connection':config.replayOnly?'Playback only':warmed?'Warm-up complete':'Available during a call');
}
async function fleet() {
  if(config.replayOnly) return;
  const data=await request('/v1/fleet');
  if(run?.replay)return;
  canCompress=!!(config.opus && data.opus);
  canReference=!!data.reference;
  inventory=data.workers;
  draining.clear();
  data.workers.filter(w=>w.draining).forEach(w=>draining.add(w.name));
  if(!run) {
    idleNodes();
    const used=inventory.reduce((n,w)=>n+w.used,0);
    const slots=inventory.reduce((n,w)=>n+w.slots,0);
    text('lease',used?used+'/'+slots+' slots in use':'2 workers');
  } else if(run.started) {
    const s=run,route=data.calls.find(c=>c.id===s.hello.id);
    if(route && route.node===s.active && !route.staging && !route.retiring){
      const peer=other(s.active),slot=inventory.find(w=>w.name===peer);
      if(route.drain_pending && !s.waiting){
        s.waiting=true;
        s.moving=false;
        text('transfer','Waiting for a slot');
        tell('The drain is queued. The current worker keeps answering until a destination is ready.');
        entry('Drain queued on '+gpu(s.active));
      }else if(!route.drain_pending && s.waiting){
        s.waiting=false;
        text('transfer','');
      }
      if(slot?.used)node(peer,'busy',slot.used+'/'+slot.slots+' in use',s.ids[peer]);
    }
  }
  buttons();
}
async function followDrain(s) {
  if(s!==run || s.finishing || s.replay)return;
  try{await fleet();}catch{ /* Primary audio is independent of operator polling. */ }
  if(s===run && (s.waiting || s.moving || draining.has(s.active)))
    s.follow=setTimeout(()=>followDrain(s),1500);
}
function setMode(value) {
  mode=value;
  for(const id of ['mic','sample','readout']) $(id).setAttribute('aria-pressed',id===mode?'true':'false');
  text('caller',mode==='mic'?'You':mode==='readout'?'Readout':'Caller');
  tell(mode==='mic'?'Use headphones to keep the microphone clear. A cold GPU takes time to start.':
      mode==='readout'?'This sends the full Archel recording as caller audio to the private GPU service, followed by eight seconds for a reply.':
      'A one-minute synthetic caller sends four questions. Move the call while the reply is playing.');
}
$('mic').onclick=()=>setMode('mic');
$('sample').onclick=()=>setMode('sample');
$('readout').onclick=()=>setMode('readout');
if(params.has('sample')&&!config.replayOnly)setMode('sample');
$('enableAudio').onclick=()=>{if(run){run.gain.gain.value=.86;run.context.resume();buttons()}};
for(const id of ['a','b'])$('move'+id.toUpperCase()).onclick=()=>{
  const s=run;
  if(!s || s.active!==id || s.replay || s.moving || s.finishing || draining.size)return;
  s.moveFrom=id;
  s.moving=true;
  text('transfer','Requesting '+gpu(other(id)));
  entry('Move requested',gpu(id)+' → '+gpu(other(id)));
  tell('The original GPU keeps answering until the other GPU catches up.');
  buttons();
};
$('help').onclick=()=>$('guide').showModal();
$('dismiss').onclick=()=>$('guide').close();
$('warm').onclick=async()=>{
  if(!run && !warming) {
    warming=true;buttons();idleNodes();
    tell('Starting both L4 workers. They are billed while running and scale down after idle time.');
    try {
      const nodes=await request('/warm','POST');
      warmed=true;
      // The platform may scale idle instances down. Readiness is transient.
      setTimeout(()=>{warmed=false;if(!run)idleNodes();buttons();},5*60000);
      entry('Both workers responded',fmt(Math.max(...nodes.map(x=>x.ms))));
      tell('Both GPUs are ready. Start a call, then drain the active worker.');
    } catch(e){tell(e.message,true);}
    finally {warming=false;idleNodes();buttons();}
  }
};
$('reset').onclick=async()=>{
  try {
    for(const name of draining) await request('/v1/workers/'+name+'/uncordon','POST');
    await fleet();
    if(run?.active) node(other(run.active),'','Available',run.ids[other(run.active)]);
    entry('Drained workers returned to the pool');
    tell(run?'Drain the current GPU to move the call again.':'Both workers can receive new calls.');
  }catch(e){tell(e.message,true);}
};
$('drain').onclick=async()=>{
  const s=run;
  if(!s?.active || s.replay || s.moving) return;
  s.moving=true;buttons();
  try {
    const source=s.active;
    await request('/v1/workers/'+source+'/drain','POST');
    if(run!==s) return;
    draining.add(source);
    entry('Drain requested on '+gpu(source));
    tell('Keep talking. Your current GPU serves the call until the other one catches up.');
    buttons();
    clearTimeout(s.follow);
    s.follow=setTimeout(()=>followDrain(s),1500);
  } catch(e) {
    if(s!==run)return;
    s.moving=false;buttons();tell(e.message,true);
  }
};
$('mute').onclick=()=>{
  if(!run?.worklet) return;
  run.muted=!run.muted;
  run.worklet.port.postMessage({type:'mute',value:run.muted});
  for (const track of run.stream?.getAudioTracks()||[]) track.enabled=!run.muted;
  $('mute').lastChild.textContent=run.muted?'Unmute':'Mute';
  icon('mute',run.muted?'mute':'mic');
};

// Show only measured PCM envelopes and actual epoch changes.
const canvas=$('signal'), ctx=canvas.getContext('2d');
let width=0,height=0;
function resize(){
  const r=canvas.getBoundingClientRect(), d=Math.min(2,window.devicePixelRatio);
  width=r.width;height=r.height;canvas.width=width*d;canvas.height=height*d;
  ctx.setTransform(d,0,0,d,0,0);
}
new ResizeObserver(resize).observe(canvas);resize();
function peaks(samples){
  const p=[];
  for(let i=0;i<samples.length;i+=200){
    let amp=0;
    for(let j=i;j<i+200;j++) amp=Math.max(amp,Math.abs(samples[j]||0));
    p.push(Math.min(1,Math.pow(amp/28000,.60)));
  }
  return p;
}
function draw(ms){
  requestAnimationFrame(draw);
  if(!width || document.hidden)return;
  ctx.clearRect(0,0,width,height);
  ctx.strokeStyle='#bddfca12';ctx.lineWidth=1;ctx.beginPath();
  for(let x=0;x<width;x+=width/24){ctx.moveTo(x,19);ctx.lineTo(x,height)}
  for(let y=19;y<height;y+=22){ctx.moveTo(0,y);ctx.lineTo(width,y)}
  ctx.stroke();
  if(!run?.started) {
    for(const [ratio,color] of [[.4,'#80c7f5'],[.8,'#c0fb68']]){
      ctx.fillStyle=color+'70';
      ctx.fillRect(0,height*ratio,width,1);
    }
    return;
  }
  const s=run, span=12, end=s.playTime, start=end-span;
  const unit=width/span;
  for(const [track,y,color] of [[s.caller, height*.34,'#80c7f5'],[s.model,height*.76,'#c0fb68']]){
    ctx.fillStyle=color;
    for(let x=0;x<width;x+=2.6){
      const shift=track===s.model && !s.replay ? end-s.played/24000 : 0;
      const idx=Math.floor((start+x/unit-shift)*120);
      const h=idx<0?0:Math.max(track[idx]||0,track[idx+1]||0)*height*.18;
      ctx.fillRect(x,y-Math.max(h,.5),1.8,Math.max(h*2,1));
    }
  }
  for(const event of s.cuts){
    const x=(event.t-start+(s.replay?0:end-s.played/24000))*unit;
    ctx.fillStyle='#f9d595';ctx.fillRect(x,21,1,height-21);
    ctx.font='11px Plex,monospace';ctx.fillText(event.node.toUpperCase(),x+6,32);
  }
}
requestAnimationFrame(draw);

function update(s, data, millis, samples, stats) {
  if(s!==run) return;
  const m=data.move, id=data.node, second=other(id);
  $('stack').dataset.packet=performance.now();
  $('stack').dataset.transferring=String(['copying','replaying','matched'].includes(m.phase));
  s.subtitles.reply(data);
  if(!s.replay&&samples&&!s.stalled){
    let energy=0;
    for(const x of samples)energy+=x*x;
    if(Math.sqrt(energy/samples.length)>200)s.spokeAt=data.seq;
    text('state',data.seq-s.spokeAt<4?'Speaking':'Listening');
  }
  s.ids[id]=data.uuid;
  if(samples) s.model.push(...peaks(samples));
  s.times.push(millis);s.compute.push(data.compute_ms);
  text('compute',percentile(s.compute).toFixed(1));text('rtt',Math.round(percentile(s.times)));
  if(m.bytes) text('size',(m.bytes/1e6).toFixed(1));
  if(stats) text('gap',stats);
  if(s.active!==id) {
    s.waiting=false;
    s.cuts.push({t:data.seq/7.5,node:id});
    entry('Audio switched to '+gpu(id)+' at frame '+data.seq, m.replayed+' matched');
    s.active=id; s.moving=!m.retired;
    text('lease','Epoch '+data.epoch);
    $('stack').className='stack';
    node(id,'active','Serving',data.uuid);
    node(second,m.retired?(draining.has(second)?'drained':''):'busy',m.retired?'Released':'Releasing',s.ids[second]);
    text('transfer','Session moved to '+id.toUpperCase());
    if(!s.replay) tell('The call moved to '+gpu(id)+'. Your audio connection stayed open.');
    buttons();
  }
  if(m.phase===s.phase)return;
  s.phase=m.phase;
  if(['preparing','ready','capturing','copying','replaying','matched'].includes(m.phase)){
    if(s.waiting)tell('Capacity is available. The replacement is catching up.');
    s.waiting=false;
    s.moving=true;
    $('stack').className='stack moving'+(id==='b'?' reverse':'');
    const p=({preparing:'Starting worker',ready:'Ready to copy',capturing:'Saving state',copying:'Copying state',replaying:'Catching up',matched:'Verifying'})[m.phase];
    if(m.to)s.ids[second]=m.to;
    node(second,'busy',m.phase==='preparing'?'Starting':'Loading',s.ids[second]);
    text('transfer',p);
    if(m.phase==='preparing') entry('Preparing '+gpu(second));
    if(m.phase==='copying') entry('Captured live model state',(m.bytes/1e6).toFixed(1)+' MB');
    if(m.phase==='replaying') entry('Restored state on '+gpu(second),fmt(m.restore_ms));
  } else if(m.phase==='committed'){
    entry(m.retired?'Old session released':'Release unconfirmed',fmt(m.total_ms));
    s.moving=false;
    node(second,draining.has(second)?'drained':'',m.retired?(draining.has(second)?'Released':'Available'):'Unconfirmed',s.ids[second]);
    if(!s.replay) fleet().catch(()=>{});
  } else if(m.phase==='aborted'){
    s.moving=false;
    entry('Handoff aborted',m.error);
    tell('The original GPU is still serving. '+m.error,true);
    $('stack').className='stack';
    text('transfer','Move cancelled');
    node(second,'','On demand',s.ids[second]);
  }
  buttons();
}
function begin(s, hello){
  const id=hello.node;
  s.active=id;s.ids[id]=hello.uuid;
  s.hello=hello;
  speakerLabel(hello.reference);
  s.subtitles.ready();
  text('sampleRate','24 kHz · '+(hello.codec==='opus'?'Opus':'PCM')+' · Full duplex');
  s.started=true; s.phase='idle';
  text('state',s.replay?'Recorded call':'Connected');
  text('lease','Epoch 0');
  text('gapLabel',s.replay?'Est. playout gap':'Playout gap');
  text('session',hello.id.slice(0,10));
  text('transfer','');
  node(id,'active','Serving',hello.uuid);
  const peer=other(id);
  node(peer,draining.has(peer)&&!s.replay?'drained':'',draining.has(peer)&&!s.replay?'Drained':'On demand');
  const slot=inventory.find(w=>w.name===peer);
  if(!s.replay && slot?.used)node(peer,'busy',slot.used+'/'+slot.slots+' in use');
  entry((s.replay?'Recorded call':'Connected')+' on '+gpu(id),hello.device);
  tell(s.replay?'Recorded audio and measurements. No GPU is running for this replay.':
    'Keep talking as you move the call from '+gpu(id)+' to '+gpu(other(id))+'.');
  buttons();
}
function finish(s, reason, error=false){
  if(s!==run)return;
  if(!s.replay && s.hello && s.received){
    // No audio, transcription, input hashes, model tokens or credentials.
    lastMetrics={
      id:s.hello.id, model:s.hello.model, device:s.hello.device,
      codec:s.hello.codec||'pcm', reference:!!s.hello.reference, input:mode, region:config.region,
      setup_ms:s.hello.setup_ms, headroom_ms:s.headroom, interrupted:error && !s.gotEnd,
      first_playback_ms:s.firstPlay, drained_audio:s.played===s.count*3200,
      comparison:s.comparison,
      received:s.received, sent:s.count, consumed_samples:s.played, missing_samples:s.missing,
      rendered_samples:s.rendered, playout_gap_ms:s.missing/24,
      round_trip_p95_ms:percentile(s.times), step_p95_ms:percentile(s.compute),
      moves:s.moves, gaps:s.gaps, frames:s.trace
    };
  }
  s.subtitles?.close();
  run=null;
  speakerLabel(reference());
  text('caller',mode==='mic'?'You':mode==='readout'?'Readout':'Caller');
  clearTimeout(s.deadline);
  clearTimeout(s.follow);
  if(s.ws && s.ws.readyState<=1) s.ws.close();
  for(const track of s.stream?.getTracks()||[]) track.stop();
  s.worklet?.disconnect();
  s.context.close().catch(()=>{});
  text('state',error?'Call stopped':s.replay?'Replay ended':'Call ended');
  $('stack').className='stack';
  text('transfer','');
  text('lease','2 workers');
  entry(reason,error?'Error':s.cuts.length+' moves');
  tell(reason,error);
  idleNodes();buttons();
  if(!s.replay)fleet().catch(()=>{});
}
async function endReceived(s){
  s.gotEnd=true;
  clearTimeout(s.deadline);
  let summary='Call ended. '+s.received+' frames received. ';
  let problem=false;
  if(s.check && s.played===s.check.reply.length && s.count===s.received){
    try {
      s.comparison=await s.check.compare();
      problem=!s.comparison.matched;
      summary=problem?'Sample differs from the uninterrupted run. ':
        'All '+s.received+' audio frames and tokens matched the uninterrupted run. ';
    }catch{
      summary+='Couldn’t verify the sample. ';
      problem=true;
    }
  }
  if(run!==s)return;
  finish(s,summary+(s.missing/24).toFixed(1)+' ms of playout gaps.',problem);
}
function hangup(s){
  if(run!==s || s.finishing)return;
  if(!s.started || s.replay){
    finish(s,s.started?'Replay stopped.':'Connection cancelled.');return;
  }
  s.finishing=true;
  s.worklet.port.postMessage({type:'stop'}); buttons();
  const end=new ArrayBuffer(9);
  const v=new DataView(end);
  v.setBigUint64(0,BigInt(s.count),true);v.setUint8(8,3);
  if(s.ws.readyState===1) s.ws.send(end);
  s.deadline=setTimeout(()=>finish(s,'Call ended without a release acknowledgment.',true),8000);
}
function markTime(s,seconds){
  s.playTime=seconds;
  lastClock=clock(seconds);
  text('time',lastClock);
}
async function replay(s) {
  const [info,bytes]=await Promise.all([request('/example.json'),fetch('/example.flac').then(r=>r.arrayBuffer())]);
  const audio=await s.context.decodeAudioData(bytes);
  if(run!==s)return;
  const player=s.context.createBufferSource();
  player.buffer=audio;
  player.connect(s.gain);
  s.caller=peaks(Int16Array.from(audio.getChannelData(0),v=>v*32768));
  s.model=peaks(Int16Array.from(audio.getChannelData(1),v=>v*32768));
  begin(s,info.greeting);
  text('caller','Caller');
  const t=s.context.currentTime;
  player.start();
  let i=0;
  function tick(){
    if(run!==s)return;
    const time=s.context.currentTime-t;
    markTime(s,time);
    while(i<info.frames.length && i/7.5<=time){
      const f=info.frames[i++];
      update(s,f,f.rtt,null,String(info.gap_ms));
    }
    s.subtitles.tick(time,time);
    requestAnimationFrame(tick);
  }
  tick();
  player.onended=()=>{
    if(s!==run)return;
    // Hidden or heavily throttled tabs may finish between animation ticks.
    while(i<info.frames.length){
      const f=info.frames[i++];
      markTime(s,f.seq/7.5);
      update(s,f,f.rtt,null,String(info.gap_ms));
    }
    markTime(s,audio.duration);
    s.subtitles.tick(audio.duration,audio.duration);
    finish(s,'Replay complete. '+info.summary);
  };
}
async function live(s) {
  let source;
  await s.context.audioWorklet.addModule('/audio.js');
  if(run!==s)return;
  if(mode==='mic') {
    const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
    if(run!==s){stream.getTracks().forEach(t=>t.stop());return;}
    s.stream=stream;
  } else {
    const wav=await (await fetch(mode==='readout'?'/readout.wav':'/caller.wav')).arrayBuffer();
    const header=new TextDecoder('latin1').decode(new Uint8Array(wav,0,128));
    const data=header.indexOf('data');
    if(data<0) throw Error('Caller fixture unavailable');
    source=new Int16Array(wav,data+8,new DataView(wav).getUint32(data+4,true)/2);
    if(mode==='readout'){
      const padded=new Int16Array((Math.ceil(source.length/3200)+60)*3200);
      padded.set(source);
      source=padded;
    }
    if(run!==s)return;
  }
  await fleet();
  if(run!==s)return;
  if(draining.size===2) throw Error('Return a drained GPU to the pool before calling.');
  const compressed=canCompress && !params.has('pcm');
  const withVoice=reference();
  if(withVoice && !canReference) throw Error('The current router does not support a speaker reference. Select Default.');
  const socket=s.ws=new WebSocket('ws://'+location.host+'/v1/call?seed='+(withVoice?'25':'7')+
    (withVoice?'&voice=1':'')+(compressed?'&codec=opus':''));
  socket.binaryType='arraybuffer';
  text('state','Starting worker');
  tell('Opening one secure stream to the router. A cold GPU needs time to load Haru.');
  const worklet=s.worklet=new AudioWorkletNode(s.context,'duplex',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});
  worklet.connect(s.gain);
  if(s.stream) {
    s.mic=s.context.createMediaStreamSource(s.stream);
    s.mic.connect(worklet);
  }
  worklet.port.onmessage=({data:m})=>{
    if(s!==run || s.finishing)return;
    if(m.type==='input'){
      if(socket.readyState!==1 || s.count-s.received>=60) {
        finish(s,'The connection has fallen eight seconds behind.',true);return;
      }
      if(!s.stalled && s.count-s.received>=5){
        s.stalled=true;
        text('state','Waiting for audio');
        entry('Network delay',s.count-s.received+' frames outstanding');
      }
      const b=new ArrayBuffer(6409);
      new DataView(b).setBigUint64(0,BigInt(s.count),true);
      // A one-shot move flag rides the next ordered input, leaving admissions open.
      if(s.moveFrom){
        if(s.active===s.moveFrom)new DataView(b).setUint8(8,2);
        s.moveFrom=null;
      }
      new Uint8Array(b,9).set(new Uint8Array(m.data.buffer));
      s.caller.push(...peaks(m.data));
      s.sent[s.count++]=performance.now();
      socket.send(b);
      s.subtitles.incoming(m.data,s.count/7.5,s.muted);
    } else if(m.type==='stats') {
      // Stats arrive every 2048 samples, less than one 3200-sample
      // packet. A starvation can only have waited for this frame.
      if(m.missing>s.missing)s.gaps.push({rendered:m.rendered,samples:m.missing-s.missing,
        received:s.received,seq:Math.floor(m.played/3200)});
      if(m.played && s.firstPlay===undefined)s.firstPlay=(m.rendered-m.played-m.missing)/24;
      s.rendered=m.rendered;
      s.missing=m.missing;
      s.played=m.played;
      markTime(s,m.rendered/24000);
      s.subtitles.tick(m.rendered/24000,m.played/24000);
      if(m.played>0)text('gap',(m.missing/24).toFixed(1));
      if(m.done)hangup(s);
    }
  };
  socket.onmessage=({data})=>{
    if(s!==run)return;
    try {
      const v=new DataView(data);
      if(v.getUint8(0)===123 && v.getUint8(1)===34) {
        const msg=JSON.parse(decoder.decode(data));
        if(msg.event==='error')throw Error(msg.error);
        if(msg.event==='ended'){
          if(s.received!==s.count)throw Error('Connection closed with missing audio frames.');
          endReceived(s);
          return;
        }
        if(msg.event!=='ready' || msg.samples!==3200 || msg.sample_rate!==24000)throw Error('Unsupported call format');
        if(!config.local && !msg.uuid.startsWith('GPU-'))throw Error('GPU identity missing');
        if(!!msg.reference!==withVoice || (msg.codec||'pcm')!==(compressed?'opus':'pcm'))
          throw Error('Unexpected voice or transport selected');
        if(mode==='sample')s.check=SampleCheck.create(config.checks,msg,source);
        begin(s,msg);
        if(s.check)entry('Comparing with uninterrupted sample',s.check.ref.id.slice(0,10));
        worklet.port.postMessage({type:'start',source,headroom:s.headroom*24});
        return;
      }
      const n=v.getUint32(0,true);
      const meta=JSON.parse(decoder.decode(new Uint8Array(data,4,n)));
      if(meta.seq!==s.received || data.byteLength!==n+4+6400)throw Error('Missing or duplicate audio frame');
      const samples=new Int16Array(data.slice(4+n));
      const now=performance.now();
      const millis=now-s.sent[s.received++];
      if(s.stalled && s.count-s.received<=1){
        s.stalled=false;
        text('state','Connected');
        entry('Network recovered');
      }
      if(meta.move.phase==='committed' && s.moves.at(-1)?.cut!==meta.move.cut) {
        const {sha256,...timing}=meta.move;
        s.moves.push(timing);
      }
      const {seq,node,epoch,uuid,compute_ms,worker_ms,ingress_ms,egress_ms}=meta;
      s.trace.push({seq,node,epoch,uuid,compute_ms,worker_ms,ingress_ms,egress_ms,
        sent_ms:s.sent[seq]-s.sent[0], arrival_ms:now-s.sent[0],phase:meta.move.phase});
      worklet.port.postMessage({type:'reply',samples});
      s.check?.record(meta,samples);
      update(s,meta,millis,samples);
    }catch(e){finish(s,e.message,true);}
  };
  socket.onerror=()=>finish(s,'Couldn’t connect to the router. Check your gcloud login and the local console.',true);
  socket.onclose=()=>{if(!s.gotEnd)finish(s,'The streaming connection closed unexpectedly.',true)};
}
async function start(isReplay) {
  if(run)return;
  const s={replay:isReplay,headroom:Number($('buffer').value),started:false,played:0,missing:0,playTime:0,ids:{},cuts:[],sent:[],received:0,
    count:0,caller:[],model:[],times:[],compute:[],muted:false,moves:[],gaps:[],trace:[],rendered:0};
  try {
    s.context=new AudioContext({sampleRate:24000,latencyHint:'interactive'});
    run=s; lastMetrics=null;
    s.subtitles=new Subtitles(isReplay?'sample':mode,config);
    s.gain=s.context.createGain();
    s.gain.gain.value=params.has('silent') ? 0 : .86;
    s.gain.connect(s.context.destination);
    buttons();
    $('history').replaceChildren();
    text('session','');text('state',isReplay?'Opening replay':'Connecting');
    text('caller',isReplay || mode==='sample'?'Caller':mode==='readout'?'Readout':'You');
    icon('mute','mic');$('mute').lastChild.textContent='Mute';
    markTime(s,0);
    for(const key of ['compute','rtt','gap','size'])text(key,'—');
    await s.context.resume();
    if(run!==s)return;
    if(isReplay)await replay(s);
    else await live(s);
  } catch(e) {
    const reason=e.name==='NotAllowedError'?'Microphone access was denied. Try the sample caller instead.':e.message;
    if(run===s)finish(s,reason,true);else if(!run)tell(reason,true);
  }
}
$('start').onclick=()=>run?hangup(run):start(config.replayOnly);
$('replay').onclick=()=>start(true);
window.addEventListener('pagehide',()=>{if(run) finish(run,'Call closed.');});
idleNodes();buttons();
if(!config.replayOnly) fleet().catch(e=>tell(e.message,true));
else tell('Replay uses a recording. The live microphone is disabled.');
