// Only instantiated for the fixed synthetic sample. No live microphone,
// readout, identity token or voice profile enters this verifier.
const encoder=new TextEncoder();
async function hash(data){
  const bytes=typeof data==='string'?encoder.encode(data):data;
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  return [...digest].map(x=>x.toString(16).padStart(2,'0')).join('');
}
export class SampleCheck {
  static create(index,hello,source){
    const match=index?.find(ref=>ref.model===hello.model && ref.seed===hello.seed &&
      ref.codec===hello.codec && ref.reference===hello.reference && ref.id!==hello.id &&
      ref.frames*3200===source.length);
    return match?new SampleCheck(match,source):null;
  }
  constructor(ref,source){
    this.ref=ref;
    this.source=source;
    this.reply=new Int16Array(source.length);
    this.tokens=[];
    this.raw=[];
  }
  record(meta,pcm){
    if(meta.seq!==this.tokens.length || pcm.length!==3200)throw Error('Inconsistent sample sequence');
    this.reply.set(pcm,meta.seq*3200);
    this.tokens.push([meta.token,meta.text]);
    if(this.ref.codec==='opus')this.raw.push(meta.raw_sha256);
  }
  async compare(){
    const ref=this.ref;
    if(this.tokens.length!==ref.frames)throw Error('Sample incomplete');
    const [input,pcm,tokens,raw]=await Promise.all([
      hash(this.source),hash(this.reply),hash(JSON.stringify(this.tokens)),
      ref.codec==='opus'?hash(this.raw.join('')):null
    ]);
    const results={input:input===ref.input_sha256,pcm:pcm===ref.pcm_sha256,
      raw:ref.codec==='opus'?raw===ref.raw_frames_sha256:pcm===ref.pcm_sha256,
      tokens:tokens===ref.tokens_sha256};
    return {control_id:ref.id,frames:this.tokens.length,...results,matched:Object.values(results).every(Boolean)};
  }
}
