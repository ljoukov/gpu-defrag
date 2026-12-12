// Drive caller and reply clocks independently, as during a slow handoff.
import assert from 'node:assert/strict';
import {Subtitles} from '../web/subtitles.mjs';

const tags={};
globalThis.document={getElementById:id=>tags[id]??={
  classList:{toggle(key,on){this[key]=on},contains(key){return !!this[key]}}
}};
const sample=new Subtitles('sample',{});
sample.ready();
sample.reply({seq:18,text:'Hi'});
sample.reply({seq:19,text:'.'});
sample.tick(7.2,2.39);
assert.match(tags.heard.textContent,/Hey Haru!.*and why\?$/);
assert.equal(tags.said.textContent,'Listening…');
sample.tick(7.5,2.4);
assert.equal(tags.said.textContent,'Hi');
sample.tick(7.6,2.54);
assert.equal(tags.said.textContent,'Hi.');
sample.reply({seq:60,text:' Good'});
sample.reply({seq:61,text:' question.'});
sample.tick(20,8.2);
assert.equal(tags.said.textContent,'Good question.');
assert.match(tags.heard.textContent,/^Oh, cool!.*got there\?$/);
sample.close();

let audio;
globalThis.location={host:'127.0.0.1:7450'};
globalThis.WebSocket=class {
  readyState=1;
  bufferedAmount=0;
  send(buf){audio=buf}
  close(){this.onclose()}
};
const mic=new Subtitles('mic',{captions:true});
mic.ready();
const pcm=new Int16Array(3200);
mic.incoming(pcm,4,false);
assert.match(tags.heard.textContent,/No mic signal/);
assert.equal(audio,pcm);
const partial=(text,final=false)=>mic.socket.onmessage({data:JSON.stringify({text,final})});
partial('I care');
partial('I can hear you',true);
partial('Keep going');
assert.equal(tags.heard.textContent,'I can hear you. Keep going');
mic.close();
const next=new Subtitles('sample',{});
partial('Late transcript from previous call',true);
assert.equal(tags.heard.textContent,'Waiting for the caller…');
next.close();
console.log('Caller cues, playout-synced replies, microphone partials and call isolation passed');
