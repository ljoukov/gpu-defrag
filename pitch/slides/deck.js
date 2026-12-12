(() => {
  'use strict';
  Defrag.bind();
  const $=s=>document.querySelector(s);
  const slides=[...document.querySelectorAll('main section')];
  const overview=$('#overview');
  const num=n=>String(n).padStart(2,'0');
  const fromURL=()=>Math.max(0,Math.min(slides.length-1,Number.parseInt(location.hash.slice(1),10)-1||0));
  let index=-1;
  function go(i){
    if(i<0||i>=slides.length||i===index)return;
    // Deep links can open any slide while the static cover is still visible.
    slides.forEach((slide,n)=>{if(slide.hidden!==(n!==i))slide.hidden=n!==i});
    index=i;
    const page=slides[i],name=page.dataset.title;
    document.body.toggleAttribute('data-appendix',page.hasAttribute('data-appendix'));
    document.body.style.backgroundColor=page.dataset.bg;
    if(location.hash!==('#'+(i+1)))history.replaceState(null,'','#'+(i+1));
    document.title=name+' — GPU Defrag';
    $('#section').textContent=name;
    $('#counter').textContent=num(i+1)+' / '+num(slides.length);
    $('#announce').textContent='Slide '+(i+1)+' of '+slides.length+'. '+name;
    for(const group of [$('#dots'),$('#overview ol')]){
      [...group.querySelectorAll('button')].forEach((el,n)=>el.setAttribute('aria-current',i===n?'page':'false'));
    }
    $('#prev').disabled=i===0;
    $('#forward').classList.toggle('end',i===slides.length-1);
    $('#forward').title=i===slides.length-1?'Return to start':'Next slide (→)';
    $('#forward').setAttribute('aria-label',i===slides.length-1?'Return to start':'Next slide');
    $('main').scrollTop=0;
  }
  slides.forEach((page,i)=>{
    const button=document.createElement('button');
    button.toggleAttribute('data-appendix',page.hasAttribute('data-appendix'));
    button.title=(i+1)+'. '+page.dataset.title;
    button.setAttribute('aria-label',button.title);
    button.onclick=()=>go(i);
    $('#dots').append(button);
    const entry=document.createElement('li');
    if(page.hasAttribute('data-appendix') && !slides[i-1]?.hasAttribute('data-appendix')){
      const heading=document.createElement('h3');
      heading.textContent='Protocol verification';
      entry.append(heading);
    }
    const jump=document.createElement('button');
    jump.innerHTML=`<small>${num(i+1)}</small>${page.dataset.title}`;
    jump.onclick=()=>{overview.close();go(i);};
    entry.append(jump);
    $('#overview ol').append(entry);
  });
  const forward=()=>go(index+1);
  const back=()=>go(index-1);
  const toggle=()=>overview.open?overview.close():overview.showModal();
  const full=async()=>{
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    }catch{ $('#expand').hidden=true; }
  };
  if(!document.fullscreenEnabled)$('#expand').hidden=true;
  $('#show').onclick=toggle;
  $('#expand').onclick=full;
  $('#overview button').onclick=toggle;
  overview.onclick=e=>{if(e.target===overview)overview.close()};
  $('#forward').onclick=()=>go((index+1)%slides.length);
  $('#prev').onclick=back;
  addEventListener('hashchange',()=>go(fromURL()));
  addEventListener('keydown',e=>{
    if(e.metaKey||e.altKey||e.ctrlKey)return;
    const key=e.key.toLowerCase();
    if(key==='o'){toggle();return}
    if(overview.open||e.target.matches('input[type=range]'))return;
    if(key===' '&&e.target.closest('button,a'))return;
    const action={arrowright:forward,arrowleft:back,arrowdown:forward,arrowup:back,
      pagedown:forward,pageup:back,' ':e.shiftKey?back:forward,
      home:()=>go(0),end:()=>go(slides.length-1),f:full}[key];
    if(action){e.preventDefault();action()}
  });
  let touch;
  $('main').addEventListener('touchstart',e=>{
    touch=e.touches.length===1&&!e.target.closest('input,button,a,.world')?e.touches[0]:null;
  },{passive:true});
  $('main').addEventListener('touchend',e=>{
    if(!touch)return;
    const dx=e.changedTouches[0].clientX-touch.clientX,dy=e.changedTouches[0].clientY-touch.clientY;
    if(Math.abs(dx)>50&&Math.abs(dx)>2*Math.abs(dy))dx<0?forward():back();
    touch=null;
  },{passive:true});
  go(fromURL());
})();

(() => {
  const $=id=>document.getElementById(id);
  const movie=$('movie'),play=$('play'),scrub=$('scrub'),theatre=$('theatre');
  if(!movie)return;
  const start=+scrub.min,end=+scrub.max;
  let first=75,ready=116,cut=134,frames,position=start,raf=0,previous=-1;
  const phases=[...movie.querySelectorAll('.markers button')];
  const strip=$('frameStrip');
  const cells=Array.from({length:9},()=>strip.appendChild(document.createElement('span')));
  const workerAt=n=>frames?.[n]?.node?.toUpperCase()||(n<cut?'A':'B');
  const scenes=[
    ['Serving','Standby','A handles the call.','Watch the numbered audio frames. The app sends and receives sound through one connection. Only the router knows which GPU replies.'],
    ['Serving','Receiving state','Copy while A speaks.','After frame 74, the router copies 117.6 MB of session state to B. It logs new inputs and keeps sending A’s replies.'],
    ['Serving','Catching up','B replays the overlap.','B processes frames 75–133 faster than real time. The router checks all 59 answers while the caller still hears A.'],
    ['Released','Serving','B takes over at frame 134.','Both GPUs agree on frame 134. The router sends B’s reply once. The app keeps the same call ID and connection, with no gap in the frame numbers.']
  ];
  function paint(){
    const n=Math.floor(position);
    if(n===previous)return;
    previous=n;
    const phase=n<first?0:n<ready?1:n<cut?2:3;
    const status=frames?.[n]?.phase;
    const [left,right,title,description]=scenes[phase];
    $('leftWorker').textContent=n===cut?'Releasing':left;
    $('rightWorker').textContent=({preparing:'Preparing',ready:'Ready',matched:'Matched'})[status]||right;
    $('publisher').textContent='Publishing '+workerAt(n)+' · Frame '+n;
    // Show the actual source of each published frame across the cut, including
    // when scrubbing backwards. A replayed frame never appears a second time.
    cells.forEach((el,i)=>{
      const frame=n-cells.length+1+i;
      el.dataset.gpu=workerAt(frame);
      el.textContent=frame;
    });
    scrub.setAttribute('aria-valuetext','Frame '+n+' on GPU '+workerAt(n));
    $('position').value=(n/7.5).toFixed(1).padStart(4,'0')+' s';
    $('sceneTitle').textContent=title;
    $('sceneText').textContent=description;
    scrub.value=n;
    theatre.dataset.phase=phase;
    phases.forEach((el,i)=>el.setAttribute('aria-pressed',i===phase));
  }
  function playback(on){
    theatre.classList.toggle('playing',on);
    play.querySelector('span').textContent=on?'Pause':position>=end?'Replay handoff':position>start?'Resume':'Play handoff';
    play.querySelector('path').setAttribute('d',on?'M6 4H10V20H6ZM14 4H18V20H14Z':'M7 4 20 12 7 20Z');
  }
  function pause(){
    if(raf)cancelAnimationFrame(raf);
    raf=0;playback(false);
  }
  function seek(n){
    position=n;pause();paint();
  }
  function toggle(){
    if(raf){pause();return}
    if(position>=end)position=start;
    const from=position,at=performance.now();
    function run(t){
      position=Math.min(end,from+Math.max(0,t-at)*.0075);
      paint();
      if(position<end)raf=requestAnimationFrame(run);
      else pause();
    }
    playback(true);
    raf=requestAnimationFrame(run);
  }
  play.onclick=toggle;
  scrub.oninput=()=>seek(+scrub.value);
  phases.forEach(el=>{el.onclick=()=>seek(+el.dataset.frame)});
  document.addEventListener('keydown',e=>{
    if(e.key.toLowerCase()==='p'&&!movie.hidden&&!$('overview').open&&!e.metaKey&&!e.ctrlKey&&!e.altKey){e.preventDefault();toggle()}
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()});
  new MutationObserver(()=>{if(movie.hidden)seek(start)}).observe(movie,{attributes:true,attributeFilter:['hidden']});
  $('overview').addEventListener('toggle',()=>{if($('overview').open)pause()});
  fetch('/evidence/browser-3d.json').then(r=>r.json()).then(trace=>{
    frames=trace.frames;
    const move=trace.moves[0];
    first=move.snapshot;cut=move.cut;
    ready=frames.find(f=>f.phase==='replaying').seq;
    [start,first,ready,cut].forEach((n,i)=>phases[i].dataset.frame=n);
    $('appCall').textContent='Call '+trace.id.slice(0,6);
    previous=-1;paint();
  }).catch(()=>{ /* The recorded first handoff is embedded for offline playback. */ });
  paint();
  let corrected=false;
  $('correct').onclick=()=>{
    corrected=!corrected;
    $('trial').textContent=corrected?'B catches up, then trial':'Both answer zero';
    $('bCounter').textContent=$('revealed').textContent=corrected?'7':'6';
    $('revealed').classList.toggle('fixed',corrected);
    $('consequence').textContent=corrected?'B replays the missing input before the trial. Now both counters read 7.':'If we skipped the frame check, the next answer would change from 7 to 6.';
    $('correct').firstChild.nodeValue=corrected?'Show unsafe case ':'Replay the missing frame ';
  };
})();

// Sizes follow the pinned Haru-4B Q8_0 tensor layout in src/haru.cpp.
// Each frame adds a KV row. Only the serialized header varies otherwise.
(() => {
  const $=id=>document.getElementById(id);
  const buttons=[...document.querySelectorAll('.snapshots button')];
  const modelBytes=6623102720, prefill=897, bytesPerRow=65536;
  const recurrent=50331648+2359296, codec=1230104;
  let moves=[{snapshot:75,bytes:117628801},{snapshot:205,bytes:126148735},{snapshot:320,bytes:133685607}];
  let index=0;
  function choose(i){
    index=i;
    const {snapshot,bytes}=moves[i];
    const rows=prefill+snapshot, kv=rows*bytesPerRow;
    const header=bytes-kv-recurrent-codec;
    $('checkpointSize').textContent=(bytes/1e6).toFixed(1)+' MB';
    $('checkpointAt').textContent='After frame '+(snapshot-1);
    $('modelShare').textContent=(100*bytes/modelBytes).toFixed(2)+'%';
    $('kvSize').textContent=(kv/1e6).toFixed(2)+' MB';
    $('kvRows').textContent=rows.toLocaleString('en-US');
    $('generationSize').textContent=(header/1e3).toFixed(3)+' kB';
    const ring=$('stateRing');
    for(const [key,total] of [['a',kv],['b',kv+recurrent],['c',bytes-header]]){
      ring.style.setProperty('--'+key,100*total/bytes+'%');
    }
    buttons.forEach((button,n)=>button.setAttribute('aria-pressed',n===i));
  }
  buttons.forEach((button,i)=>button.onclick=()=>choose(i));
  choose(0);
  fetch('/evidence/browser-3d.json').then(r=>r.json()).then(trace=>{
    // A different trace may have another prompt length or tensor layout.
    if(trace.id!=='ee0616f2ff18a8a9263d4cda3ff6b9e1')return;
    moves=trace.moves;
    choose(index);
  }).catch(()=>{ /* Use the embedded measurements. */ });
})();

// A paused source at the first browser handoff. Both cursors name the next input.
(() => {
  const $=id=>document.getElementById(id);
  const slider=$('cursor'),cut=+slider.max,snapshot=+slider.min;
  function historyLine(id,next){
    $(id).replaceChildren(...Array.from({length:5},(_,i)=>{
      const cell=document.createElement('span');
      const n=next-5+i;
      cell.textContent=n<snapshot?'–':String(n);
      return cell;
    }));
  }
  historyLine('lineA',cut);
  function replay(){
    const next=+slider.value,lag=cut-next;
    historyLine('lineB',next);
    $('nextB').textContent=next;
    $('cursorB').textContent='B = stateAt '+next;
    $('cursorEqual').textContent=lag?lag+' behind':'Aligned';
    $('cursorEqual').toggleAttribute('data-ready',!lag);
    $('replayed').textContent=(next-snapshot)+' of '+(cut-snapshot)+' inputs';
    $('eligibility').textContent=lag?'B can’t take over yet.':'Both can try frame '+cut+'.';
    $('advanceB').textContent=lag?'Replay frame '+next:'Go back one frame';
  }
  slider.oninput=replay;
  $('advanceB').onclick=()=>{
    slider.value=+slider.value===cut?cut-1:+slider.value+1;
    replay();
  };
  replay();

  function choices(id,fn){
    const buttons=[...$(id).querySelectorAll('button')];
    function select(button){
      buttons.forEach(b=>b.setAttribute('aria-pressed',String(button===b)));
      fn(button.dataset);
    }
    buttons.forEach(b=>b.onclick=()=>select(b));
    select(buttons.find(b=>b.getAttribute('aria-pressed')==='true'));
  }
  // Defrag.Stale.stale_counterexample asks for the count after the trial.
  choices('proofCount',({n})=>{
    $('answerA').textContent=(+n+2).toLocaleString('en-US');
    $('answerB').textContent=(+n+1).toLocaleString('en-US');
  });

  const verdicts={
    pass:'B is on time, the bytes match and the scheduler still grants B the slot. The router sends B’s reply once and retires A.',
    late:'B misses the 15 ms window after A replies. The router sends A’s reply and checks B’s late answer as replay. Four misses end the attempt.',
    differ:'The replies differ by even one byte. The router publishes A’s reply and abandons this move.',
    veto:'The replies match, but the scheduler has withdrawn B’s slot. A stays in charge and the router sends A’s reply.'
  };
  choices('trialCase',({result})=>{
    $('cutFrame').textContent='134 · '+(result==='pass'?'B':'A');
    $('cutFrame').toggleAttribute('data-switch',result==='pass');
    $('verdict').textContent=verdicts[result];
  });
  // Consecutive differences of column 1 in evidence/regional-600/migrated.timing.json,
  // zero-based frames 2368–2380, in milliseconds rounded to a tenth.
  [135,137.8,127.8,133.2,134.4,132.3,348.7,40.9,41.2,102.8,133.1,132.8,137.6].forEach((ms,i)=>{
    const bar=document.createElement('span');
    bar.style.height=(ms/4)+'%';
    bar.title='Frame '+(2368+i)+' · '+ms+' ms';
    if(i===6)bar.innerHTML='<b>'+ms+' ms</b>';
    $('arrivalPlot').append(bar);
  });
})();
