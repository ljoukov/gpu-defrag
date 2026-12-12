// Exercise the browser's actual AudioWorkletProcessor one render quantum at a
// time. All times here are audio sample positions, independent of host timing.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

let Processor;
class Stub {
  port={postMessage: message=>this.emit(message)};
}
runInNewContext(readFileSync(new URL('../web/audio.js',import.meta.url),'utf8'), {
  AudioWorkletProcessor:Stub,
  registerProcessor:(name,implementation)=>{
    assert.equal(name,'duplex');
    Processor=implementation;
  }
});
const size=3200, quantum=128;
function session(delay,prime=2400) {
  let sent=0, end, play=[], pending=[], stats;
  const capture=new Int16Array(12*size);
  const audio=new Processor();
  const send=m=>audio.port.onmessage({data:m});
  audio.emit=m=>{
    if(m.type==='input') {
      const i=sent++;
      assert.deepEqual(Array.from(m.data),Array.from(capture.subarray(i*size,i*size+size)));
      const samples=new Int16Array(size).fill((i+1)*1024);
      pending.push({at:(i+1)*size+(i===4?delay:0),samples});
    } else if(m.type==='stats') {
      if(stats)assert(m.played>=stats.played && m.missing>=stats.missing);
      stats=m;
      if(m.done)end=m;
    } else throw Error('unexpected worklet event');
  };
  send({type:'start',source:capture,headroom:prime});
  for(let t=0; t<20*size && !end; t+=quantum) {
    while(pending.length && pending[0].at<=t) send({type:'reply',samples:pending.shift().samples});
    const bus=new Float32Array(quantum);
    audio.process([],[[bus]]);
    play.push(...bus);
  }
  assert(end);
  const expectedGap=Math.max(0,delay-prime);
  assert.equal(sent,12);
  assert.equal(end.played,capture.length);
  assert.equal(end.missing,expectedGap);
  const real=play.filter(x=>x!==0);
  assert.equal(real.length,capture.length);
  for(let i=0;i<real.length;i++) assert.equal(real[i],(1+Math.floor(i/size))/32);
  assert.equal(play.findIndex(x=>x!==0),size+prime);
  if(expectedGap)assert.equal(play.slice(size+prime).indexOf(0),4*size);
}
session(0);
session(2048);  // 85.3 ms is absorbed by the existing buffer
session(3072);  // 128 ms misses 672 samples at 24 kHz
session(3584,3840);
session(3840,3840);
session(4608,3840);
const mic=new Processor();
let frames=0;
mic.emit=m=>{
  if(m.type!=='input')return;
  const values=m.data;
  if(!frames){
    assert.equal(values[0],32767);
    assert.equal(values[1],-32768);
    assert.equal(values[2],8192);
  } else assert(values.every(x=>x===0));
  frames++;
};
mic.port.onmessage({data:{type:'start',headroom:3840}});
for(let t=0;t<2*size;t+=quantum) {
  if(t===size)mic.port.onmessage({data:{type:'mute',value:true}});
  const input=new Float32Array(quantum).fill(.25);
  input[0]=1; input[1]=-1;
  mic.process([[input]],[[new Float32Array(quantum)]]);
}
assert.equal(frames,2);
console.log('Playout verified with 100 and 160 ms headroom, including clipping and mic mute');
