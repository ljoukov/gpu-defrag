// All timing-critical operations are driven by the device render clock. No
// setInterval packetization, independent per-packet resampling or cross-fades.
class Duplex extends AudioWorkletProcessor {
  constructor() {
    super();
    this.live = false;
    this.capture = new Int16Array(3200);
    this.written = this.sent = this.gaps = this.played = this.rendered = 0;
    this.play = [];
    this.offset = 0;
    this.prime = -1;
    this.port.onmessage = e => {
      const m = e.data;
      if (m.type === 'start') {
        this.source = m.source;
        this.limit = m.source ? m.source.length : 4500*3200;
        this.headroom = m.headroom;
        this.live = true;
      } else if (m.type === 'mute') this.muted = m.value;
      else if (m.type === 'reply') {
        this.play.push(m.samples);
        if (this.prime < 0) this.prime = this.headroom;
      } else if (m.type === 'stop') this.live = false;
    };
  }
  process(inputs, outputs) {
    if (!this.live) return true;
    const mic=inputs[0]?.[0], dest=outputs[0][0];
    for(let i=0;i<dest.length;i++) {
      let mix=0;
      if(this.sent < this.limit) {
        const input=this.source ? this.source[this.sent] :
          (this.muted ? 0 : Math.max(-32768, Math.min(32767,Math.round((mic?.[i]||0)*32768))));
        if(this.source) mix=input/32768;
        this.capture[this.written++]=input;
        this.sent++;
        if(this.written===3200) {
          this.port.postMessage({type:'input',data:this.capture},[this.capture.buffer]);
          this.capture=new Int16Array(3200);
          this.written=0;
        }
      }
      if (this.prime>0) this.prime--;
      else if(this.prime===0 && this.played<this.limit) {
        if(this.play.length) {
          mix+=this.play[0][this.offset++]/32768;
          this.played++;
          if(this.offset===3200) { this.offset=0; this.play.shift(); }
        } else this.gaps++;
      }
      dest[i]=Math.max(-1,Math.min(1,mix));
    }
    this.rendered+=dest.length;
    if(this.rendered%2048===0 || this.played===this.limit) {
      this.port.postMessage({type:'stats',played:this.played,missing:this.gaps,
        rendered:this.rendered,done:this.played===this.limit});
    }
    if(this.played===this.limit) this.live=false;
    return true;
  }
}
registerProcessor('duplex', Duplex);
