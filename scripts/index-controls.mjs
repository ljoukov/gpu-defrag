// Verify uninterrupted sample calls before giving their digests to the local
// console. Inputs are directories produced by scripts/bench.mjs.
import {createHash} from 'node:crypto';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {SampleCheck} from '../web/checks.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const root=fileURLToPath(new URL('..',import.meta.url));
const wav=readFileSync(resolve(root,'web/caller.wav'));
const start=wav.indexOf('data')+8;
const fixture=wav.subarray(start,start+wav.readUInt32LE(start-4));
const samples=b=>new Int16Array(b.buffer,b.byteOffset,b.length/2);
const index=[];
const dirs=process.argv.slice(2);
assert(dirs.length,'Pass one or both control run directories for a single voice');
for(const dir of dirs){
  const load=f=>readFileSync(resolve(dir,f));
  const report=JSON.parse(load('report.json')), frames=JSON.parse(load('frames.json'));
  const hello=report.greeting;
  assert(report.mode==='paced' && report.ended && !report.turns.length && !report.actions.length);
  assert(hello.uuid.startsWith('GPU-') && report.frames===450 && frames.length===report.frames);
  assert(fixture.equals(load('caller.pcm')) && sha(fixture)===report.input_sha256);
  assert(['pcm','opus'].includes(hello.codec) && hello.seed===(hello.reference?'25':'7'));
  assert(index.every(r=>r.reference===hello.reference && r.codec!==hello.codec));
  const output=load('response.pcm');
  assert.equal(output.length,fixture.length);
  const {id,model,seed,codec,reference}=hello;
  const {input_sha256,pcm_sha256,tokens_sha256,raw_frames_sha256}=report;
  const ref={id,model,seed,codec,reference,frames:frames.length,input_sha256,pcm_sha256,tokens_sha256,raw_frames_sha256};
  const check=SampleCheck.create([ref],{...hello,id:'independent'},samples(fixture));
  assert(check);
  for(const [i,f] of frames.entries()){
    const packet=output.subarray(i*6400,(i+1)*6400);
    assert.equal(f.sha256,sha(packet));
    assert(f.uuid===hello.uuid && f.epoch===0 && f.seq===i);
    if(codec==='opus')assert.match(f.raw_sha256,/^[a-f0-9]{64}$/);
    check.record(f,samples(packet));
  }
  assert((await check.compare()).matched,'Control digests disagree');
  index.push(ref);
}
const dir=resolve(root,index[0].reference?'.work/voice/replay':'evidence');
mkdirSync(dir,{recursive:true,mode:0o700});
writeFileSync(resolve(dir,'checks.json'),JSON.stringify(index,null,2)+'\n',{mode:index[0].reference?0o600:0o644});
console.log('Verified',index.map(x=>x.codec).join(' and '),'controls for the',index[0].reference?'local reference':'default','voice');
