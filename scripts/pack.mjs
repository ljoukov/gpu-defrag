// Run three distinct, independently paced calls against a two-by-two pool.
// A single HTTP command must empty A while B is already serving a third voice.
import {fork} from 'node:child_process';
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {setTimeout as pause} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

const bench=fileURLToPath(new URL('./bench.mjs',import.meta.url));
const labels=['x','y','z'];
export async function pack({out,url='http://127.0.0.1:7450',echo=false}){
  const api=async(operation='')=>{
    const path=operation?'/v1/workers/a/'+operation:'/v1/fleet';
    const reply=await fetch(url+path,{method:operation?'POST':'GET',signal:AbortSignal.timeout(15000),redirect:'error'});
    if(!reply.ok) throw Error('HTTP '+reply.status+' on '+path);
    return reply.json();
  };
  const idle=async()=>{
    const s=await api();
    assert.deepEqual(s.workers.map(w=>[w.name,w.slots,w.used,w.draining]),
      [['a',2,0,false],['b',2,0,false]],'Need two idle workers with two slots each');
    assert.equal(s.calls.length,0);
  };
  await idle();
  await mkdir(out,{recursive:true});
  // Rotate the fixture at silence before different questions. In addition
  // to distinct seeds, cross-wiring inputs now breaks the comparison.
  const plans={x:[7,echo?6:90,0],y:[23,echo?6:90,16],z:[42,echo?2.8:28,30]};
  const wav=await readFile(new URL('../web/caller.wav',import.meta.url));
  const startData=wav.indexOf('data')+8;
  assert(startData>=8 && wav.length-startData===60*24000*2);
  for(const name of labels){
    const split=startData+plans[name][2]*24000*2;
    await writeFile(out+'/'+name+'.wav',Buffer.concat([wav.subarray(0,startData),
      wav.subarray(split),wav.subarray(startData,split)]));
  }
  const children=new Set();
  const start=(name,solo)=>{
    const [seed,seconds]=plans[name];
    const dir=out+'/'+(solo?'solo-':'')+name;
    const args=['--url',url,'--out',dir,'--seconds',String(seconds),'--seed',String(seed),
      '--caller',out+'/'+name+'.wav'];
    if(echo)args.push('--echo');
    if(solo && echo)args.push('--fast');
    if(!solo)args.push('--expect-moves',name==='z'?'0':'1','--control',out+'/solo-'+name);
    const child=fork(bench,args,{stdio:['ignore','ignore','pipe','ipc']});
    children.add(child);
    let error='';
    child.stderr.on('data',buf=>{error=(error+buf).slice(-1500)});
    const done=new Promise((ok,bad)=>{
      child.on('error',bad);
      child.once('exit',code=>{
        children.delete(child);
        if(code===0)ok();
        else bad(Error('Caller '+name+' exited '+code+' '+error));
      });
    });
    // A process can fail before the rest have started. Retain the error and
    // propagate it through the caller's readiness check or final join.
    done.catch(()=>{});
    const ready=Promise.race([
      new Promise(ok=>child.once('message',ok)),
      done.then(()=>{throw Error(name+' closed without becoming ready')})
    ]);
    ready.catch(()=>{});
    return {ready,done};
  };
  const states=[];
  const trace=(label,state)=>{
    const {workers,calls}=state;
    const sample={label,ms:Math.round(performance.now()-t0),workers,calls};
    states.push(sample);
    console.log('Pool',label,sample.ms,calls.map(c=>[c.id.slice(0,6),c.node,c.epoch,c.next,c.phase]));
    return state;
  };
  const until=async(label,seconds,test)=>{
    const end=performance.now()+seconds*1000;
    while(performance.now()<end){
      const state=await api();
      assert(state.workers.every(w=>w.used<=w.slots),'more jobs than slots');
      if(test(state))return trace(label,state);
      await pause(echo?25:150);
    }
    throw Error('Timed out observing '+label);
  };
  let requested=false,t0;
  try {
    for(const name of labels){
      console.log('Measuring solo call',name);
      await start(name,true).done;
    }
    await idle();
    const ids={},jobs=[];
    t0=performance.now();
    for(const name of labels){
      const job=start(name,false);
      jobs.push(job.done);
      const hello=await job.ready;
      assert.equal(hello.type,'ready');
      assert.equal(hello.node,name==='z'?'b':'a');
      ids[name]=hello.id;
    }
    const before=await until('occupied',echo?2:15,s=>s.calls.length===3 &&
      s.calls.every(c=>Object.values(ids).includes(c.id) && c.next>=(echo?3:35)));
    assert.deepEqual(before.workers.map(w=>w.used),[2,1]);
    requested=true;
    const accepted=trace('drain',await api('drain'));
    assert(accepted.workers[0].draining && accepted.calls.filter(c=>c.drain_pending).length===2);
    await until('one waiting',echo?2:23,({workers,calls})=>workers[0].used===1 &&
      workers[1].used===2 && calls.length===3 && calls.some(c=>c.id===ids.z && c.node==='b') &&
      calls.some(c=>c.epoch===1 && c.node==='b') && calls.some(c=>c.drain_pending && !c.staging));
    await until('consolidated',echo?5:56,({workers,calls})=>workers[0].used===0 &&
      workers[0].draining && workers[1].used===2 && calls.length===2 &&
      calls.every(c=>c.node==='b' && c.epoch===1 && !c.retiring));
    await Promise.all(jobs);
    const empty=await until('empty',4,s=>!s.calls.length && s.workers.every(w=>!w.used));
    assert(empty.workers[0].draining);
    trace('returned',await api('uncordon'));
    requested=false;
    await idle();
    const result={echo,ids,states};
    await writeFile(out+'/pool.json',JSON.stringify(result,null,2)+'\n');
    return result;
  } finally {
    for(const proc of children)proc.kill();
    if(requested)await api('uncordon');
  }
}

export async function reports(out){
  const read=async path=>JSON.parse(await readFile(out+'/'+path+'.json','utf8'));
  const result={pool:await read('pool')};
  for(const name of labels)for(const prefix of ['solo-','']){
    const key=prefix+name;
    const {text,...metrics}=await read(key+'/report');
    result[key]=metrics;
  }
  return result;
}
if(resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const {values}=parseArgs({options:{url:{type:'string'},echo:{type:'boolean'},out:{type:'string',default:'.work/pack'}}});
  await pack(values);
  const result=await reports(values.out);
  const {verify}=await import('./verify-pack.mjs');
  verify(result);
  await writeFile(values.out+'/summary.json',JSON.stringify(result,null,2)+'\n');
}
