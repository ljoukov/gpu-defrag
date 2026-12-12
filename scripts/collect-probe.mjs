// Reconstruct traces from this specific Cloud Run execution. Timing packets
// have no speech or text. Reject missing, duplicated, mixed or truncated logs.
import assert from 'node:assert/strict';
import {basename,resolve} from 'node:path';
import {readFileSync,writeFileSync} from 'node:fs';
const saved=process.argv[2]==='--saved';
const out=resolve(process.argv[saved?3:2]);
const read=path=>JSON.parse(readFileSync(out+'/'+path+'.json','utf8'));
const events=saved?[]:read('log');
if(!saved){
  assert(events.length && events.every(x=>x.execution===basename(out)));
  assert.equal(events.filter(x=>x.phase==='complete').length,1,'incomplete job logs');
  const packed=events.filter(x=>x.phase==='packed');
  if(packed.length){
    assert.equal(packed.length,1);
    const result=packed[0].summary;
    const timing={};
    for(const name of Object.keys(result)){
      if(name==='pool')continue;
      const times=timing[name]=[];
      const blocks=events.filter(e=>e.phase==='timing' && e.name===name).sort((a,b)=>a.start-b.start);
      for(const b of blocks) {
        assert.equal(b.start,times.length);
        times.push(...b.times);
      }
      assert.equal(times.length,result[name].frames);
    }
    result.timing=timing;
    const {verify}=await import('./verify-pack.mjs');
    verify(result);
    writeFileSync(out+'/packed.json',JSON.stringify(result)+'\n');
    process.exit(0);
  }
}
const reports={};
for(const name of ['control','migrated']) {
  const items=events.filter(x=>x.name===name);
  const summary=items.filter(x=>x.phase==='report');
  if(!saved)assert.equal(summary.length,1,'expected one report');
  const report=reports[name]=saved?read(name):summary[0].metrics;
  const timing=saved?read(name+'.timing'):[];
  const blocks=items.filter(x=>x.phase==='timing').sort((a,b)=>a.start-b.start);
  for(const block of blocks) {
    assert.equal(block.start,timing.length);
    timing.push(...block.times);
  }
  assert.equal(timing.length,report.frames);
  assert(report.ended && report.mode==='paced' && report.greeting.uuid.startsWith('GPU-'));
  assert.equal(report.frames,report.seconds*7.5);
  assert.equal(report.actions.length,report.turns.length);
  let cursor=timing[0][1]+160,gap=0,epoch=0,prev=0;
  let owner=report.greeting.uuid;
  for(const [i,[sent,arrival,step,worker,lease]] of timing.entries()) {
    assert(sent>=0 && step>=0 && worker>=step-.01 && arrival>=sent && arrival>=prev);
    if(lease!==epoch) {
      const cut=report.turns[epoch++];
      assert.equal(cut.cut,i);
      assert.equal(cut.from,owner);
      assert.match(cut.to,/^GPU-/);
      owner=cut.to;
      assert.equal(cut.snapshot+cut.replayed,i);
      assert(cut.replayed>0 && cut.retired && !cut.error && cut.from!==cut.to);
      assert(cut.bytes>0 && cut.bytes<=512*1024*1024);
      assert.match(cut.sha256,/^[0-9a-f]{64}$/);
    }
    assert.equal(lease,epoch);
    prev=arrival;
    const deficit=arrival-cursor;
    if(deficit>.001)gap+=deficit;
    cursor=Math.max(cursor,arrival)+3200/24;
  }
  assert.equal(epoch,report.turns.length);
  assert.equal(Math.round(gap*1000)/1000,report.playout.find(x=>x.headroom_ms===160).gap_ms);
  const times=timing.map(([a,b])=>b-a).sort((a,b)=>a-b);
  for(const [key,q] of Object.entries({p50:.5,p95:.95,p99:.99,max:1}))
    assert(Math.abs(report.rtt_ms[key]-times[Math.ceil(q*times.length)-1])<.003);
  if(!saved){
    writeFileSync(out+'/'+name+'.json',JSON.stringify(report,null,2)+'\n');
    writeFileSync(out+'/'+name+'.timing.json',JSON.stringify(timing)+'\n');
  }
  console.log(name,report.frames,'frames,',epoch,'moves,',report.rtt_ms.p95,'ms p95 RTT,',gap.toFixed(2),'ms gaps with a 160 ms buffer');
}
const {control,migrated}=reports;
assert.equal(control.turns.length,0);
assert(migrated.turns.length>0);
assert.equal(migrated.comparison.control_id,control.greeting.id);
for(const key of ['pcm_sha256','input_sha256','tokens_sha256','raw_frames_sha256','frames'])assert.equal(control[key],migrated[key]);
for(const key of ['model','codec','seed','reference'])assert.equal(control.greeting[key],migrated.greeting[key]);
if('mismatched_raw' in migrated.comparison)assert.equal(migrated.comparison.mismatched_raw,0);
assert.equal(migrated.comparison.mismatched_pcm,0);
assert.equal(migrated.comparison.mismatched_tokens,0);
console.log('Confirmed identical PCM and tokens across the control and migrated runs');
