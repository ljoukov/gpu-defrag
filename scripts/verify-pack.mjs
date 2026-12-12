import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export function verify(result){
  const {echo,ids,states}=result.pool;
  assert.deepEqual(states.map(s=>s.label),['occupied','drain','one waiting','consolidated','empty','returned']);
  const [open,drain,waiting,packed,empty,returned]=states;
  const labels=['x','y','z'];
  assert.equal(new Set(Object.values(ids)).size,3);
  assert.equal(new Set(labels.map(k=>result[k].greeting.seed)).size,3);
  for(const key of ['input_sha256','pcm_sha256'])
    assert.equal(new Set(labels.map(k=>result[k][key])).size,3);
  for(const [i,s] of states.entries()){
    assert(s.ms>=0 && (!i || s.ms>=states[i-1].ms));
    assert.equal(new Set(s.calls.map(c=>c.id)).size,s.calls.length);
    assert(s.calls.every(c=>Object.values(ids).includes(c.id)));
    for(const w of s.workers){
      const count=s.calls.filter(c=>[c.node,c.staging,c.retiring].includes(w.name)).length;
      assert.equal(w.used,count);
      assert.equal(w.slots,2);
      assert(count<=w.slots);
      assert.equal(w.draining,w.name==='a' && i>0 && i<states.length-1);
    }
    assert.deepEqual(s.workers.map(w=>w.name),['a','b']);
  }
  assert.deepEqual(open.workers.map(w=>w.used),[2,1]);
  assert.deepEqual(drain.workers.map(w=>w.used),[2,1]);
  assert.deepEqual(waiting.workers.map(w=>w.used),[1,2]);
  assert.deepEqual(packed.workers.map(w=>w.used),[0,2]);
  assert.equal(empty.calls.length+returned.calls.length,0);
  const which=(s,name)=>s.calls.find(c=>c.id===ids[name]);
  assert.equal(which(waiting,'z').node,'b');
  assert(!which(packed,'z'));
  assert.equal(waiting.calls.filter(c=>c.drain_pending && !c.staging).length,1);
  const source=result.x.greeting.uuid,target=result.z.greeting.uuid;
  assert.notEqual(source,target);
  if(!echo)for(const id of [source,target])assert.match(id,/^GPU-[a-f0-9-]{36}$/);
  for(const name of labels){
    const solo=result['solo-'+name], live=result[name], local=name==='z';
    assert.equal(live.greeting.id,ids[name]);
    assert.notEqual(solo.greeting.id,ids[name]);
    assert.equal(live.comparison.control_id,solo.greeting.id);
    assert.equal(live.greeting.uuid,local?target:source);
    assert.equal(live.greeting.node,local?'b':'a');
    assert.equal(which(open,name).node,live.greeting.node);
    assert.equal(which(drain,name).drain_pending,!local);
    assert(solo.ended && live.ended && solo.turns.length===0);
    assert.equal(live.mode,'paced');
    if(!echo)assert.equal(solo.mode,'paced');
    assert.equal(live.frames,Math.round(live.seconds*7.5));
    for(const key of ['input_sha256','pcm_sha256','tokens_sha256','raw_frames_sha256','frames'])
      assert.equal(live[key],solo[key]);
    for(const key of ['seed','model','codec','reference'])assert.equal(live.greeting[key],solo.greeting[key]);
    for(const key of ['mismatched_raw','mismatched_pcm','mismatched_tokens'])assert.equal(live.comparison[key],0);
    assert.equal(live.turns.length,local?0:1);
    if(result.timing)for(const key of [name,'solo-'+name]){
      const trace=result.timing[key],r=result[key],cut=r.turns[0]?.cut;
      assert.equal(trace.length,r.frames);
      let cursor=trace[0][1]+160, gap=0, previous=0;
      for(const [i,[sent,arrival,step,worker,epoch]] of trace.entries()){
        assert(arrival>=previous && sent>=0 && arrival>=sent && step>0 && worker+.01>=step);
        assert.equal(epoch,Number(cut!==undefined && i>=cut));
        const missing=arrival-cursor;
        if(missing>.001)gap+=missing;
        cursor=Math.max(cursor,arrival)+3200/24;
        previous=arrival;
      }
      const sorted=trace.map(([s,a])=>a-s).sort((a,b)=>a-b);
      assert(Math.abs(sorted[Math.ceil(.95*trace.length)-1]-r.rtt_ms.p95)<.003);
      assert(Math.abs(r.playout.find(p=>p.headroom_ms===160).gap_ms-gap)<.002);
    }
    if(!local){
      const m=live.turns[0];
      assert(m.bytes>0 && m.retired && !m.error && m.phase==='committed');
      assert(m.from===source && m.to===target && m.cut===m.snapshot+m.replayed && m.replayed>0);
      assert.equal(which(packed,name).node,'b');
      assert.equal(which(packed,name).epoch,1);
      assert(m.cut>=which(drain,name).next && m.cut<which(packed,name).next);
      assert.equal(which(waiting,name).epoch,m.cut<which(waiting,name).next?1:0);
    }
    console.log(name,live.frames,'frames, identical output,',live.turns.length,'moves,',
      live.rtt_ms.p95,'ms p95,',live.playout.find(p=>p.headroom_ms===160).gap_ms,'ms estimated gap');
  }
  console.log('One drain, three conversations, both remaining calls on B, no outstanding leases.');
}
if(resolve(process.argv[1])===fileURLToPath(import.meta.url))
  verify(JSON.parse(readFileSync(process.argv[2]||'evidence/packed.json','utf8')));
