// Independent offline check of a saved run. No Google account or GPU needed.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const hash = data => createHash('sha256').update(data).digest('hex');
const samples = 3200, bytes = 2*samples;
export function verify(dir) {
  const read = name => JSON.parse(readFileSync(resolve(dir,name+'.json')));
  const {greeting,frames,headroom_ms,gap_ms}=read('example');
  const ref=read('control'), actual=read('migrated');
  assert.deepEqual(greeting,actual.greeting);
  assert(ref.ended && actual.ended);
  assert.equal(ref.turns.length,0);
  assert.notEqual(ref.greeting.id,greeting.id);
  assert.equal(actual.comparison.control_id,ref.greeting.id);
  for(const k of ['model','seed','sample_rate','samples','reference','codec']) assert.equal(ref.greeting[k],greeting[k]);
  if('mismatched_raw' in actual.comparison) assert.equal(actual.comparison.mismatched_raw,0);
  for(const k of ['input_sha256','pcm_sha256','tokens_sha256','frames']) assert.equal(actual[k],ref[k]);
  assert.equal(actual.mode,'paced');
  assert.equal(ref.mode,'paced');
  assert.equal(frames.length,actual.frames);
  assert.equal(greeting.samples,samples);
  assert.equal(greeting.sample_rate,24000);
  assert.equal(actual.comparison.mismatched_pcm,0);
  assert.equal(actual.comparison.mismatched_tokens,0);
  const decode = side => execFileSync('ffmpeg',[
    '-v','error','-i',resolve(dir,'example.flac'),'-f','s16le','-filter:a','pan=mono|c0=c'+side,'-'
  ],{maxBuffer:32000000});
  const input = decode(0), output = decode(1);
  assert.equal(input.length,bytes*frames.length);
  assert.equal(output.length,input.length);
  assert.equal(hash(input),actual.input_sha256);
  assert.equal(hash(output),actual.pcm_sha256);
  const tokens=frames.map(f=>[f.token,f.text]);
  assert.equal(hash(JSON.stringify(tokens)),actual.tokens_sha256);
  assert.equal(tokens.map(x=>x[1]).join('').trim(),actual.text);
  assert.equal(headroom_ms,160);
  let cursor=frames[0].arrival+headroom_ms, underflow=0, previous={...greeting,epoch:0,arrival:0};
  let changes=0;
  for (const [i,f] of frames.entries()){
    assert.equal(f.seq,i);
    assert.match(f.uuid,/^GPU-[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/);
    assert.equal(f.sha256,hash(output.subarray(i*bytes,(i+1)*bytes)));
    assert(f.sent>=0 && f.arrival>=f.sent && f.arrival>=previous.arrival);
    assert(Math.abs(f.arrival-f.sent-f.rtt)<.003);
    if (f.epoch===previous.epoch){
      assert.equal(f.uuid,previous.uuid);
      assert.equal(f.node,previous.node);
    } else {
      assert.equal(f.epoch,previous.epoch+1);
      assert.notEqual(f.uuid,previous.uuid);
      assert.notEqual(f.node,previous.node);
      const cut=actual.turns[changes++];
      assert.equal(cut.cut,i);
      assert.equal(cut.from,previous.uuid);
      assert.equal(cut.to,f.uuid);
      assert.equal(cut.snapshot+cut.replayed,i);
      assert(cut.replayed>0 && cut.bytes>0 && cut.retired && !cut.error);
      assert.match(cut.sha256,/^[\da-f]{64}$/);
      for (const key of ['cut','snapshot','replayed','bytes','sha256','from','to']) assert.equal(f.move[key],cut[key]);
      assert(frames.slice(i+1).some(x=>x.move.cut===i && x.move.retired));
    }
    const deficit=Math.max(f.arrival-cursor,0);
    if(deficit>.001) underflow+=deficit;
    cursor=Math.max(f.arrival,cursor)+samples/24;
    previous=f;
  }
  assert(changes>0);
  assert.equal(changes,actual.turns.length);
  assert.equal(changes,actual.actions.length);
  assert.equal(Math.round(underflow*1000)/1000,gap_ms);
  assert.equal(gap_ms,actual.playout.find(x=>x.headroom_ms===headroom_ms).gap_ms);
  console.log('Verified '+frames.length+' PCM frames, token stream, '+changes+' handoffs, '+gap_ms+' ms underrun at 160 ms headroom');
}
if (resolve(process.argv[1])===fileURLToPath(import.meta.url)) verify(process.argv[2]||'evidence');
