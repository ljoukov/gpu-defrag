// Sample speech is the fixed Kokoro script. The cue boundaries follow the
// actual pauses in caller.wav. The model's speech is never scripted.
const cues=[
  [.43,2.48,"Hey Haru! I've got a question for you."],
  [2.92,5.09,"If you could take a train anywhere in the world,"],
  [5.41,6.34,"where would you go,"],[6.52,7.09,"and why?"],
  [17.02,17.79,"Oh, cool!"],[18.05,19.67,"And what would you do when you got there?"],
  [31.04,33.11,"You know, I travel mostly for the food."],[33.45,34.80,"What's your favourite dish?"],
  [45.04,46.05,"That sounds good."],[46.34,48.08,"Could you talk me through how to make it?"]
];
const words=[];
for(const [a,b,line] of cues){
  const list=line.split(' ');
  list.forEach((word,i)=>words.push({t:a+i*(b-a)/list.length,word}));
}
const el=id=>document.getElementById(id);
function caption(id,value,placeholder=false){
  const tag=el(id);
  let line=value.trim().replace(/\s+/g,' ');
  if(!line)return;
  if(line.length>172)line='…'+line.slice(-165).replace(/^\S*\s/,'');
  if(line===tag.textContent && placeholder===tag.classList.contains('quiet'))return;
  tag.textContent=line;
  tag.classList.toggle('quiet',placeholder);
  tag.scrollTop=tag.scrollHeight;
}
export class Subtitles{
  constructor(mode,config){
    this.mode=mode;
    this.local=config.local;
    this.queue=[];
    this.history='';
    this.speech='';
    this.index=0;
    this.lastInput=-2;
    this.lastReply=-2;
    this.signal=false;
    el('subtitles').hidden=false;
    el('subUser').textContent=mode==='sample'?'Caller':mode==='mic'?'You':'Readout';
    el('subBot').textContent=this.local?'Echo':'Haru';
    caption('heard',mode==='mic'?'Waiting for microphone…':'Waiting for the caller…',true);
    caption('said','Connecting…',true);
    if(mode==='sample')return;
    if(!config.captions){caption('heard','Local speech recognition unavailable',true);return;}
    try{
      const socket=this.socket=new WebSocket('ws://'+location.host+'/captions');
      socket.onmessage=e=>{
        if(this.closed)return;
        const item=JSON.parse(e.data);
        const segment=item.text.trim();
        if(segment){
          this.spoken=true;
          caption('heard',this.history+segment);
          if(item.final)this.history=(this.history+segment+'. ').slice(-220);
        }
      };
      socket.onclose=()=>{
        if(!this.closed)caption('heard','Local speech recognition disconnected',true);
      };
    }catch{caption('heard','Local speech recognition unavailable',true)}
  }
  ready(){
    if(this.socket)caption('heard',this.mode==='mic'?'Speak into your microphone…':'Listening to the readout…',true);
    caption('said','Listening…',true);
  }
  incoming(pcm,seconds,muted){
    if(this.mode==='sample')return;
    if(this.socket?.readyState===1 && this.socket.bufferedAmount<128000)this.socket.send(pcm);
    let energy=0;
    for(const v of pcm)energy+=v*v;
    if(!muted&&Math.sqrt(energy/pcm.length)>50)this.signal=true;
    if(!this.spoken && this.socket?.readyState===1){
      caption('heard',muted?'Microphone muted':this.signal?'Listening…':seconds>3&&this.mode==='mic'?'No mic signal yet. Check the selected input.':'Listening…',true);
    }
  }
  reply(f){
    if(f.text)this.queue.push([f.seq/7.5,f.text]);
  }
  tick(input,output){
    if(this.mode==='sample'){
      while(this.index<words.length && words[this.index].t<=input){
        const {word,t}=words[this.index++];
        if(t-this.lastInput>3)this.history='';
        this.history+=word+' ';
        this.lastInput=t;
        caption('heard',this.history);
      }
    }
    while(this.queue.length && this.queue[0][0]<=output){
      const [time,text]=this.queue.shift();
      if(time-this.lastReply>3.2&&text.trim())this.speech='';
      this.speech=(this.speech+text).slice(-320);
      if(text.trim())this.lastReply=time;
      caption('said',this.speech);
    }
    if(this.local && this.history)caption('said',this.history);
  }
  close(){
    this.closed=true;
    this.socket?.close();
    if(el('said').classList.contains('quiet'))caption('said','No spoken response',true);
    if(el('heard').classList.contains('quiet'))caption('heard','No caller transcript',true);
  }
}
