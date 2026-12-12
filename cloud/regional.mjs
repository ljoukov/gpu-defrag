// A CPU client using the same localhost bridge in the workers' region. The
// private job never receives a user's microphone. Only metrics enter the logs.
import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {once} from 'node:events';

if(!process.env.CLOUD_RUN_JOB || !process.env.DF_REGIONAL_ROUTER) throw Error('Expected a private Cloud Run job');
const seconds=Number(process.env.DF_SECONDS||'60');
if(![60,600].includes(seconds)) throw Error('Expected one or ten minutes');
await import('../web/console.mjs');
const log=o=>console.log(JSON.stringify({event:'probe',execution:process.env.CLOUD_RUN_EXECUTION,...o}));
const read=async(name,file)=>JSON.parse(await readFile('/tmp/'+name+'/'+file+'.json','utf8'));
async function trace(name) {
  const frames=await read(name,'frames');
  for(let start=0;start<frames.length;start+=500) {
    const times=frames.slice(start,start+500).map(f=>[f.sent,f.arrival,f.compute_ms,Math.round(1000*f.worker_ms)/1000,f.epoch]);
    log({name,phase:'timing',start,times});
  }
}
async function run(name,extra) {
  log({name,phase:'starting',seconds});
  const processHandle=spawn(process.execPath,['scripts/bench.mjs','--seconds',String(seconds),
    '--out','/tmp/'+name,...extra],{stdio:['ignore','ignore','pipe']});
  let error='';
  processHandle.stderr.on('data',buf=>{error=(error+buf).slice(-2000)});
  const [code]=await once(processHandle,'close');
  const report=await read(name,'report').catch(()=>null);
  if(report){
    const {text,...metrics}=report;
    log({name,phase:'report',metrics});
    await trace(name);
  }
  if(code!==0||!report) throw Error('Benchmark '+name+' failed, code '+code+' '+error);
}
try {
  if(process.env.DF_PACK==='1'){
    const {pack,reports}=await import('../scripts/pack.mjs');
    const {verify}=await import('../scripts/verify-pack.mjs');
    await pack({out:'/tmp'});
    const summary=await reports('/tmp');
    verify(summary);
    log({phase:'packed',summary});
    for(const name of Object.keys(summary))if(name!=='pool')await trace(name);
    log({phase:'complete'});
    await new Promise(ok=>process.stdout.write('',ok));
    process.exit(0);
  }
  await run('control',[]);
  // Leave time for a fully cold destination after the ten-minute baseline.
  const moves=seconds===60?'13,24':'13,90,135,180,225,270,315,360,405,450,495,530';
  await run('migrated',['--control','/tmp/control','--move',moves,'--http-drain','--drain',seconds===60?'36':'565']);
  log({phase:'complete',seconds});
  await new Promise(ok=>process.stdout.write('',ok));
  process.exit(0);
} catch(e) {
  console.error(e.message);
  process.exit(1);
}
