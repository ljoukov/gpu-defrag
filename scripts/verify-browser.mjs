// Validate "Save metrics" output from a complete live sample call.
// No audio, tokens, speaker embeddings or transcripts are needed here.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const m=JSON.parse(readFileSync(process.argv[2]||'evidence/browser.json','utf8'));
assert.equal(m.interrupted,false);
assert.equal(m.input,'sample');
assert.equal(m.sent,450);
assert.equal(m.received,m.sent);
assert.equal(m.frames.length,m.received);
assert.equal(m.consumed_samples,3200*m.received);
assert.equal(m.missing_samples/24,m.playout_gap_ms);
assert.equal(m.gaps.reduce((n,x)=>n+x.samples,0),m.missing_samples);
assert(m.rendered_samples>=m.consumed_samples+m.missing_samples+m.headroom_ms*24);
if('first_playback_ms' in m){
  assert(m.drained_audio);
  assert(m.first_playback_ms>=3200/24+m.headroom_ms);
  const excess=m.rendered_samples-m.consumed_samples-m.missing_samples-Math.round(m.first_playback_ms*24);
  assert(excess>=0 && excess<128);
  for(const gap of m.gaps)assert(gap.seq>=0 && gap.seq<m.received);
}
if(m.comparison){
  assert.notEqual(m.comparison.control_id,m.id);
  assert.equal(m.comparison.frames,m.received);
  for(const key of ['input','pcm','raw','tokens','matched'])assert.equal(m.comparison[key],true);
}
let epoch=0,prev=m.frames[0];
for(const [i,f] of m.frames.entries()){
  assert.equal(f.seq,i);
  assert.match(f.uuid,/^GPU-[0-9a-f-]+$/);
  assert(f.compute_ms>0 && f.sent_ms>=prev.sent_ms && f.arrival_ms>=f.sent_ms && f.arrival_ms>=prev.arrival_ms);
  assert(f.ingress_ms>=prev.ingress_ms && f.egress_ms>=f.ingress_ms);
  if(f.epoch!==epoch){
    const move=m.moves[epoch++];
    assert.equal(i,move.cut);
    assert.equal(move.cut,move.snapshot+move.replayed);
    assert(move.replayed>0 && move.retired && !move.error);
    assert.notEqual(f.uuid,prev.uuid);
    assert.notEqual(f.node,prev.node);
    assert.equal(f.uuid,move.to);
    assert.equal(prev.uuid,move.from);
  }else{
    assert.equal(f.uuid,prev.uuid);
    assert.equal(f.node,prev.node);
  }
  assert.equal(f.epoch,epoch);
  prev=f;
}
assert(epoch && epoch===m.moves.length);
const p95=a=>a.sort((x,y)=>x-y)[Math.ceil(.95*a.length)-1];
assert(Math.abs(m.round_trip_p95_ms-p95(m.frames.map(x=>x.arrival_ms-x.sent_ms)))<.01);
assert.equal(m.step_p95_ms,p95(m.frames.map(x=>x.compute_ms)));
console.log('Chrome sample',m.id.slice(0,10),m.received,'ordered replies,',epoch,'handoffs,',m.consumed_samples,
  'samples consumed,',m.missing_samples,'missing,',m.playout_gap_ms,'ms gap');
