// Export *only* a benchmark using the public synthetic fixture. No user calls.
import {readFileSync, mkdirSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {verify} from './verify-example.mjs';

const [base,run,out='evidence']=process.argv.slice(2);
if (!base||!run) throw Error('node scripts/export-example.mjs control-dir run-dir [output-dir]');
const read=(folder,file)=>JSON.parse(readFileSync(folder+'/'+file+'.json'));
const control=read(base,'report'), r=read(run,'report'), frames=read(run,'frames');
const privateDir=fileURLToPath(new URL('../.work/voice/replay',import.meta.url));
if(r.greeting.reference || control.greeting.reference)
  assert.equal(resolve(out),privateDir,'Custom voices stay in the private, ignored replay directory');
assert.notEqual(r.greeting.codec,'opus','Export uses the lossless PCM benchmark');
const wav=readFileSync(new URL('../web/caller.wav',import.meta.url));
const start=wav.indexOf('data')+8;
const pcm=wav.subarray(start,start+wav.readUInt32LE(start-4));
assert(pcm.equals(readFileSync(run+'/caller.pcm')),'Only the one-minute fixture may be exported');
for (const file of ['caller.pcm','response.pcm'])
  assert(readFileSync(run+'/'+file).equals(readFileSync(base+'/'+file)),file+' differs from control');
const ref=read(base,'frames');
for(const [i,f] of frames.entries()){
  for(const k of ['seq','sha256','token','text']) assert.equal(f[k],ref[i][k]);
  assert.equal(ref[i].epoch,0);
  assert.equal(ref[i].uuid,control.greeting.uuid);
}
mkdirSync(out,{recursive:true});
const example={greeting:r.greeting,frames,headroom_ms:160,gap_ms:r.playout.find(x=>x.headroom_ms===160).gap_ms,
  summary:'All '+r.frames+' frames and tokens matched the uninterrupted call.'};
for(const [file,data] of [['control',control],['migrated',r],['example',example]]) {
  writeFileSync(out+'/'+file+'.json',JSON.stringify(data,null,file==='example'?0:2)+'\n');
}
const inputs=['caller.pcm','response.pcm'].flatMap(f=>['-f','s16le','-ac','1','-ar','24000','-i',run+'/'+f]);
execFileSync('ffmpeg',['-y','-v','error',...inputs,'-filter_complex','[0:a][1:a]join=inputs=2:channel_layout=stereo:map=0.0-FL|1.0-FR[a]',
  '-map','[a]','-c:a','flac','-compression_level','8',out+'/example.flac']);
verify(out);
