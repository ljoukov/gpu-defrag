// One short-lived process per input stream, isolated from the voice bridge.
// stdin is uncompressed mono PCM16 at 24 kHz. No recording or transcript file.
import sherpa from 'sherpa-onnx-node';
import {fileURLToPath} from 'node:url';
const base=fileURLToPath(new URL('../../.work/captions/sherpa-onnx-streaming-zipformer-en-20M-2023-02-17/',import.meta.url));
const model=k=>base+k+'-epoch-99-avg-1.int8.onnx';
const asr=new sherpa.OnlineRecognizer({
  featConfig:{sampleRate:16000,featureDim:80},
  modelConfig:{transducer:{encoder:model('encoder'),decoder:model('decoder'),joiner:model('joiner')},
    tokens:base+'tokens.txt',numThreads:2,provider:'cpu',debug:0},
  decodingMethod:'modified_beam_search',maxActivePaths:4,enableEndpoint:1,
  rule1MinTrailingSilence:2.4,rule2MinTrailingSilence:.85,rule3MinUtteranceLength:16
});
const stream=asr.createStream();
let prev='',fragment=Buffer.alloc(0);
function send(text,final=false){
  process.stdout.write(JSON.stringify({text,final})+'\n');
}
function decode(){
  while(asr.isReady(stream)){
    asr.decode(stream);
    const value=asr.getResult(stream).text.trim();
    const words=value.slice(0,1).toUpperCase()+value.slice(1).toLowerCase().replace(/\bi\b/g,'I');
    const final=asr.isEndpoint(stream);
    if(words && (words!==prev||final))send(words,final);
    prev=words;
    if(final){asr.reset(stream);prev=''}
  }
}
function accept(samples){
  stream.acceptWaveform({samples,sampleRate:24000});
  decode();
}
process.stdin.on('data',buf=>{
  const b=fragment.length?Buffer.concat([fragment,buf]):buf;
  const n=b.length>>1;
  const samples=new Float32Array(n);
  for(let i=0;i<n;i++)samples[i]=b.readInt16LE(i*2)/32768;
  fragment=b.subarray(n*2);
  accept(samples);
});
process.stdin.on('end',()=>{
  accept(new Float32Array(24000));
  stream.inputFinished();
  decode();
  if(prev)send(prev,true);
});
