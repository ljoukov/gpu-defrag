// Operator control for an independent terminal. Admission closes on POST.
// Wait for existing owners, reservations and retiring leases to leave the node.
import {parseArgs} from 'node:util';
import {setTimeout as wait} from 'node:timers/promises';
import {performance} from 'node:perf_hooks';

const {values,positionals}=parseArgs({allowPositionals:true, options:{
  url:{type:'string',default:'http://127.0.0.1:7450'},
  timeout:{type:'string',default:'210'},uncordon:{type:'boolean'},status:{type:'boolean'}
}});
const [node]=positionals;
if((!values.status && !/^[ab]$/.test(node)) || positionals.length>1 ||
   !Number.isFinite(+values.timeout) || +values.timeout<0)
  throw Error('node scripts/drain.mjs a|b [--timeout seconds] [--uncordon] | --status');
const start=performance.now();
async function api(operation){
  const url=values.url+(operation?'/v1/workers/'+node+'/'+operation:'/v1/fleet');
  const response=await fetch(url,{method:operation?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(30000)});
  if(!response.ok)throw Error('HTTP '+response.status);
  return await response.json();
}
let state=await api(values.status?'':values.uncordon?'uncordon':'drain');
if(values.status)console.log(JSON.stringify(state,null,2));
else {
  let last;
  for(;;) {
    const machine=state.workers.find(w=>w.name===node);
    if(!machine || machine.draining===!!values.uncordon)throw Error('Router no longer confirms the requested admission policy');
    const elapsed=(performance.now()-start)/1000;
    const jobs=state.calls.filter(c=>[c.node,c.staging,c.retiring].includes(node));
    const current=JSON.stringify(jobs.map(c=>[c.id.slice(0,10),c.node,c.phase,c.epoch,c.staging,c.retiring]));
    if(last!==current) {
      console.log(elapsed.toFixed(2)+'s',node.toUpperCase(),machine.draining?'draining':'available',
        machine.used+'/'+machine.slots,'allocated',current);
      last=current;
    }
    if(values.uncordon)break;
    if(!machine.used && !jobs.length){
      console.log('No router leases remain on GPU '+node.toUpperCase()+'. Admission stays closed.');
      break;
    }
    if(elapsed>=Number(values.timeout)){
      throw Error('Timed out with '+machine.used+' leases. The GPU stays draining. Check spare capacity.');
    }
    await wait(250);
    state=await api();
  }
}
