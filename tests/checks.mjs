// Independent fixtures for the in-browser control comparison. The decoded
// output may hide small differences in a lossy link, so check the raw hashes too.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {SampleCheck} from '../web/checks.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const source=new Int16Array(6400).fill(-7);
const pcm=new Int16Array(6400).fill(160);
const raw=[hash('first'),hash('second')];
const tokens=[[1,'yes'],[2,'.']];
const control={model:'x',seed:'25',codec:'opus',reference:true,id:'control',frames:2,
  pcm_sha256:hash(pcm),input_sha256:hash(source),tokens_sha256:hash(JSON.stringify(tokens)),
  raw_frames_sha256:hash(raw.join(''))};
const hello={...control,id:'test'};
assert.equal(SampleCheck.create([control],control,source),null);
for(const change of [{seed:'7'},{codec:'pcm'},{reference:false},{model:'y'}])
  assert.equal(SampleCheck.create([control],{...hello,...change},source),null);
for(const change of ['none','raw','pcm','tokens','input']){
  const input=source.slice(),reply=pcm.slice();
  if(change==='input')input[0]++;
  if(change==='pcm')reply[4312]--;
  const check=SampleCheck.create([control],hello,input);
  await assert.rejects(check.compare(),/incomplete/);
  assert.throws(()=>check.record({seq:1},reply),/sequence/);
  for(const [seq,[token,text]] of tokens.entries()){
    const meta={seq,token,text,raw_sha256:raw[seq]};
    if(seq===1 && change==='raw')meta.raw_sha256=hash('bad packet');
    if(seq===0 && change==='tokens')meta.token++;
    check.record(meta,reply.subarray(seq*3200,(seq+1)*3200));
  }
  const comparison=await check.compare();
  assert.equal(comparison.matched,change==='none');
  for(const field of ['input','pcm','tokens','raw'])assert.equal(comparison[field],field!==change);
}
console.log('Identical samples accepted, each controlled difference identified');
