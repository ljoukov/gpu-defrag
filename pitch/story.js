Defrag.bind();
const $=id=>document.getElementById(id);
const hops=[
  ['Serving','Loading weights','The scheduler reserves GPU B and starts it if needed. GPU A keeps answering the caller.'],
  ['Serving','Restoring','After a frame, A captures the live session. The router copies it to B and keeps a short history of fresh inputs and answers.'],
  ['Serving','Verifying','B runs the missed frames faster than real time. The router checks each replay against A, then compares both answers on the next live frame.'],
  ['Released','Serving','Both GPUs reached the same frame and gave the same answer. The router publishes B’s answer once and releases A. If the test fails, A keeps serving.']
];
const phases=[...document.querySelectorAll('.steps button')];
function step(n){
  $('route').dataset.phase=n;
  phases.forEach((el,i)=>el.setAttribute('aria-pressed',n===i));
  ['fromText','toText','detail'].forEach((id,i)=>$(id).textContent=hops[n][i]);
  $('step').firstChild.nodeValue=n===3?'Restart ':'Next step ';
}
phases.forEach((el,i)=>el.onclick=()=>step(i));
$('step').onclick=()=>step((Number($('route').dataset.phase)+1)%4);
let caught=false;
function counter(){
  const n=Number($('count').value);
  $('matches').value=n;
  $('valueA').textContent=n+2;
  $('valueB').textContent=n+1+Number(caught);
  $('verdict').textContent=caught?'Same frame and answer. Switch allowed.':'One frame behind. Switch blocked.';
  $('catch').textContent=caught?'Reset':'Catch up';
  $('catch').closest('.counter').classList.toggle('same',caught);
}
$('count').oninput=()=>{caught=false;counter()};
$('catch').onclick=()=>{caught=!caught;counter()};
const fields=[
  ['fleet','GPUs in the fleet',1000,100000,1000,10000,x=>x.toLocaleString('en-US')],
  ['unallocated','Unallocated time',0,80,1,30,x=>x+'%'],
  ['recovered','Share of that time sold',0,100,1,50,x=>x+'%'],
  ['price','Rental price per GPU-hour',.25,8,.25,1.5,x=>'$'+x.toFixed(2)],
  ['fee','Platform fee',0,30,1,10,x=>x+'%']
];
const units=n=>n>=1e9?(n/1e9).toFixed(2)+'B':n>=1e6?(n/1e6).toFixed(2)+'M':n>=1e3?(n/1e3).toFixed(1)+'K':n.toFixed(0);
$('ranges').innerHTML=fields.map(([id,title,min,max,step,value])=>`<div class="control"><label for="${id}">${title}</label><output id="${id}Text" for="${id}"></output></div><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${value}">`).join('');
function recalc(){
  const values=fields.map(([id,,,,,format])=>{
    const value=Number($(id).value);
    $(id+'Text').value=format(value);
    return value;
  });
  const {hours,volume,fees}=Defrag.math(...values);
  $('annual').value='$'+units(fees);
  $('basis').textContent=units(hours)+' GPU-hours sold · $'+units(volume)+' rental volume';
}
$('calc').oninput=recalc;
$('calc').onreset=()=>queueMicrotask(recalc);
recalc();
