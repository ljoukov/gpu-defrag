// Only the link between localhost and the regional CPU router is compressed.
// Both the AudioWorklet and the private GPU protocol continue to use raw PCM.
import OpusScript from 'opusscript';
import {WebSocketServer,WebSocket} from 'ws';

const local=new WebSocketServer({noServer:true,perMessageDeflate:false,maxPayload:6409,clientTracking:false});
const audioBytes=6400, packetBytes=40, block=240, blockBytes=2*block;

export class VoiceCodec {
  constructor(){
    this.opus=new OpusScript(24000,1,OpusScript.Application.RESTRICTED_LOWDELAY);
    this.opus.setBitrate(32000);
    this.opus.encoderCTL(4006,0); // OPUS_SET_VBR(0)
    this.input=Buffer.alloc(0);
    this.output=Buffer.alloc(2*160);
  }
  release(){ this.opus?.delete();this.opus=null; }
  encode(frame){
    if(frame.length===9 && frame[8]===3)return frame;
    if(frame.length!==9+audioBytes)throw Error('invalid input frame');
    const samples=Buffer.concat([this.input,frame.subarray(9)]);
    const packets=[frame.subarray(0,9)];
    let offset=0;
    for(;offset+blockBytes<=samples.length;offset+=blockBytes) {
      const p=this.opus.encode(samples.subarray(offset,offset+blockBytes),block);
      if(p.length!==packetBytes)throw Error('wrong Opus size');
      packets.push(p);
    }
    this.input=samples.subarray(offset);
    return Buffer.concat(packets);
  }
  decode(frame){
    if(frame[0]===123 && frame[1]===34) return frame;
    const start=4+frame.readUInt32LE(0);
    if(frame.length-start!==packetBytes*Math.ceil((audioBytes-this.output.length)/blockBytes))
      throw Error('wrong reply length');
    const pcm=[this.output];
    for(let i=start;i<frame.length;i+=packetBytes){
      const x=this.opus.decode(frame.subarray(i,i+packetBytes));
      if(x.length!==blockBytes)throw Error('wrong Opus frame duration');
      pcm.push(x);
    }
    const samples=Buffer.concat(pcm);
    this.output=samples.subarray(audioBytes);
    return Buffer.concat([frame.subarray(0,start),samples.subarray(0,audioBytes)]);
  }
}

export function upgrade(req,socket,head,router,headers,reference=null){
  local.handleUpgrade(req,socket,head,browser=>{
    const codec=req.url.endsWith('&codec=opus')?new VoiceCodec():null;
    const peer=new WebSocket(router.replace(/^http/,'ws')+req.url,{
      headers,perMessageDeflate:false,followRedirects:false,handshakeTimeout:30000,maxPayload:16384
    });
    let closed=false;
    function end(error=false){
      if(closed)return;
      closed=true;
      codec?.release();
      for(const channel of [peer,browser]) {
        if(channel.readyState===WebSocket.CONNECTING) channel.terminate();
        else if(channel.readyState===WebSocket.OPEN) channel.close(error?1011:1000);
      }
    }
    function forward(from,to,convert){
      from.on('error',()=>end(true));
      from.on('close',()=>end());
      from.on('message',(msg,binary)=>{
        if(closed)return;
        try{
          if(!binary || to.readyState!==WebSocket.OPEN || to.bufferedAmount>512*1024)throw Error('stream unavailable');
          to.send(convert(msg),{binary:true,compress:false});
        }catch{end(true);}
      });
    }
    if(reference)peer.once('open',()=>peer.send(reference,{binary:true,compress:false}));
    forward(browser,peer,msg=>codec?codec.encode(msg):msg);
    forward(peer,browser,msg=>codec?codec.decode(msg):msg);
  });
}
