// Drive the unmodified browser AudioWorklet code on an independent real-time
// clock. This exercises the sample buffer and playout decisions without a
// microphone, a browser process or a physical sound device.
import {parentPort,workerData} from 'node:worker_threads';
import {readFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';

let Duplex;
class Device {
  port={postMessage:(message,transfer)=>{
    if(message.type==='input') parentPort.postMessage(message,transfer);
    else if(message.type==='stats' && message.done) done=true;
  }};
}
runInNewContext(readFileSync(new URL('../web/audio.js',import.meta.url),'utf8'),{
  AudioWorkletProcessor:Device,
  registerProcessor:(name,implementation)=>{assert.equal(name,'duplex');Duplex=implementation;}
});
const worklet=new Duplex();
const submit=data=>worklet.port.onmessage({data});
const quantum=128, period=quantum/24;
const bus=new Float32Array(quantum);
const output=[[bus]];
const lateness=[], gaps=[];
let started=0, first=0, done=false, received=0;

function render() {
  const scheduled=started+(worklet.rendered+quantum)/24;
  const offset=performance.now()-scheduled;
  if(offset<0){setTimeout(render,Math.max(1,-offset));return;}
  lateness.push(offset);
  const before=worklet.gaps;
  worklet.process([],output);
  if(worklet.gaps>before){
    const last=gaps.at(-1);
    if(last?.received===received)last.samples+=worklet.gaps-before;
    else gaps.push({received,at:worklet.played,samples:worklet.gaps-before});
  }
  if(!done) {
    setTimeout(render,Math.max(0,period-offset-.35));
    return;
  }
  assert.equal(worklet.played,workerData.source.length);
  assert.equal(worklet.sent,worklet.played);
  assert.equal(worklet.play.length,0);
  assert.equal(worklet.played,received*3200);
  assert.equal(gaps.reduce((n,g)=>n+g.samples,0),worklet.gaps);
  lateness.sort((a,b)=>a-b);
  const round=n=>Math.round(n*1000)/1000;
  parentPort.postMessage({type:'done',result:{
    engine:'Node worker running web/audio.js',rate:24000,quantum,
    headroom_ms:workerData.headroom,consumed_samples:worklet.played,rendered_samples:worklet.rendered,
    missing_samples:worklet.gaps,playout_gap_ms:round(worklet.gaps/24),gaps,
    first_reply_ms:round(first-started),elapsed_ms:round(performance.now()-started),
    render_lateness_ms:{p99:round(lateness[Math.ceil(.99*lateness.length)-1]),max:round(lateness.at(-1))}
  }});
  parentPort.close();
}
parentPort.on('message',message=>{
  if(message.type==='start'){
    assert.equal(started,0);
    submit({type:'start',source:workerData.source,headroom:workerData.headroom*24});
    started=performance.now();
    // The first render quantum is available after 128 captured samples.
    setTimeout(render,period);
  }else if(message.type==='reply'){
    if(!first) first=performance.now();
    received++;
    submit(message);
  }else throw Error('Unexpected render command');
});
parentPort.postMessage({type:'ready'});
