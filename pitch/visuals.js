(() => {
'use strict';
const count=(n,fn)=>Array.from({length:n},(_,i)=>fn(i)).join('');
const svg=(view,label,body,cl='')=>`<svg viewBox="${view}" class="${cl}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${label}">${body}</svg>`;
const palette=['#2445ff','#7751ff','#ed39b6','#ff5133','#ff9f12'];
const sources={
  eviction:['Preemption at Alibaba · OSDI 2026','https://www.usenix.org/system/files/osdi26-li-suyi.pdf#page=11'],
  alibaba:['Alibaba · OSDI 2026','https://www.usenix.org/conference/osdi26/presentation/li-suyi'],
  paper:['SpotGPU · Figure 9','https://www.usenix.org/system/files/osdi26-li-suyi.pdf#page=7'],
  market:['MarketsandMarkets · GPU as a Service','https://www.marketsandmarkets.com/Market-Reports/gpu-as-a-service-market-153834402.html'],
  llumnix:['Llumnix · OSDI 2024','https://www.usenix.org/system/files/osdi24-sun-biao.pdf#page=6'],
  september:['Dynamo 1.5 · Release notes','https://docs.nvidia.com/dynamo/reference/releases/v1-5-0'],
  snapshot:['NVIDIA Snapshot · Technical blog','https://developer.nvidia.com/blog/start-and-restore-gpu-workloads-in-seconds-with-nvidia-snapshot/'],
  november:['NVIDIA Dynamo · Technical blog','https://developer.nvidia.com/blog/reducing-rollout-bottlenecks-in-reinforcement-learning-with-nvidia-dynamo/'],
  migration:['Dynamo migration · Architecture','https://docs.nvidia.com/dynamo/knowledge-base/concepts/fault-tolerance/request-migration-architecture'],
  trace:['Browser measurements · JSON','/evidence/browser-3d.json'],
};
let instance=0;
const ref=(key,caption)=>`<a class="ref" href="${sources[key][1]}" target="_blank" rel="noopener">${caption||sources[key][0]}<span aria-hidden="true">↗</span></a>`;
function hero(){
  const id='chip'+(++instance);
  function gradient(name,colors,other='x2="1" y2=".8"'){
    return `<linearGradient id="${id+name}" ${other}>${colors.map((color,i)=>`<stop offset="${100*i/(colors.length-1)}%" stop-color="${color}"/>`).join('')}</linearGradient>`;
  }
  const defs=`<defs>
    ${gradient('shell',['#fefeff','#dce6ff','#fff','#ebeeff'])}
    ${gradient('edge',['#a2b8f8','#dbeaff','#fbfdff','#c0ccff','#a8b8ed','#e5eeff','#9ab0ff'],'x1="0" x2="1" y1="0" y2="0"')}
    ${gradient('pins',['#b05012','#ffb324','#fff9ae','#ffca42','#e58c13'])}
    ${gradient('tracks',['#b3c4ff','#bbc5fb','#dfdeff','#c0bfff'])}
    ${gradient('A',['#508eff','#1437fa','#1c36ff','#422aff','#51acff'])}
    ${gradient('Aside',['#4675fe','#202df6','#0915b5','#5a3dfd','#1413ca'],'x1="0" y1="0" x2="1" y2="0"')}
    ${gradient('Alid',['#89e7ff','#347cff','#183eff','#3322ff','#618dff'])}
    ${gradient('B',['#ffce55','#ff6c22','#ff4826','#fe2d5c','#ff926c'])}
    ${gradient('Bside',['#ff8b07','#f33c20','#c70c36','#ff5672','#e51846'],'x1="0" y1="0" x2="1" y2="0"')}
    ${gradient('Blid',['#fff076','#ff952a','#ff4a22','#ff2458','#ff8eb1'])}
    ${gradient('beam',palette,'x1="0" y1="0" x2="1" y2="0"')}
    <filter id="${id}blur" x="-50%" width="210%" y="-120%" height="340%"><feGaussianBlur stdDeviation="17"/></filter>
    </defs>`;
  const fill=s=>'url(#'+id+s+')';
  function layer(w,y,h,r,top,side,stroke='#fff'){
    const u=w/2;
    // A rounded diamond bounded by four tangent segments, with a vertical extrusion.
    const front=`M${-u},0 Q${-u},${r*.5} ${-u+r},${r}
      L${-r},${u*.5} Q0,${u*.5+r*.5} ${r},${u*.5} L${u-r},${r} Q${u},${r*.5} ${u},0`;
    const bottom=`V${h} Q${u},${h+r*.5} ${u-r},${h+r} L${r},${u*.5+h} Q0,${u*.5+r*.5+h} ${-r},${u*.5+h} L${-u+r},${h+r} Q${-u},${h+r*.5} ${-u},${h} Z`;
    return `<g transform="translate(0 ${y})"><path d="${front+bottom}" fill="${side}"/><path d="${front} Q${u},${-r*.5} ${u-r},${-r} L${r},${-u*.5} Q0,${-u*.5-r*.5} ${-r},${-u*.5} L${-u+r},${-r} Q${-u},${-r*.5} ${-u},0 Z" fill="${top}" stroke="${stroke}" stroke-width="2"/></g>`;
  }
  function chip(key,x,y){
    const cool=key==='A', color=cool?'#1539ff':'#ff4425';
    const pins=count(2,j=>`<g transform="scale(${j===0?1:-1} 1)">${count(19,i=>{
      const x=16+i*9.1;
      return `<path d="M${x} ${164-x/2}v18l7 3" fill="none" stroke="${fill('pins')}" stroke-width="5.6" stroke-linejoin="round"/>`;
    })}</g>`);
    const traces=count(4,r=>`<g transform="rotate(${90*r})">
      ${count(9,i=>`<path d="M${(i-4)*21} -90v-18l${(i-4)*3} -10v-10" stroke="#8b9ad8" stroke-width="1.7" fill="none"/><circle cx="${(i-4)*24}" cy="-128" r="3.3" fill="${fill('pins')}"/>`)}
      <rect x="-131" y="-131" width="18" height="18" rx="4" fill="#d3dbfb" stroke="#fff" stroke-width="3"/>
      <circle cx="-122" cy="-122" r="5" fill="#99abe8"/>
    </g>`);
    return `<g transform="translate(${x} ${y})">
      <path d="M-196 109 0 7 196 109 0 218Z" fill="${color}" opacity=".32" filter="${fill('blur')}"/>
      ${pins}
      ${layer(392,57,21,10,'#8e9fda',fill('edge'),'#747fc0')}
      ${layer(410,48,14,14,fill('shell'),fill('edge'))}
      ${layer(408,40,7,12,'#ced9ff','#737ec3')}
      ${layer(420,19,21,14,fill('shell'),fill('edge'))}
      <g transform="matrix(.718 .359 -.718 .359 0 18)">${traces}</g>
      ${layer(305,8,15,9,fill('shell'),fill(key+'side'))}
      ${layer(288,0,8,10,fill(key),fill(key+'side'))}
      <g class="lid lid-${key}">
        <path d="M-127 -10 0 -74 127 -10 0 54Z" opacity=".76" filter="${fill('blur')}" fill="${color}"/>
        ${layer(269,-29,19,10,fill(key),fill(key+'side'),'#ffffff88')}
        ${layer(269,-35,6,10,fill(key+'lid'),fill(key+'side'),'#ffffffbc')}
        <g transform="matrix(.707 .3535 -.707 .3535 0 -35)">
          <rect x="-86" y="-86" width="172" height="172" rx="12" fill="none" stroke="white" opacity=".52" stroke-width="1.8"/>
          <path d="M-82 58V-72Q-82 -82 -71 -82H67Z" fill="white" opacity=".11"/>
          ${count(7,i=>`<rect x="${-57+17*i}" y="${-[16,31,48,24,41,30,15][i]}" width="11" height="${2*[16,31,48,24,41,30,15][i]}" rx="5.5" fill="white"/>`)}
        </g>
      </g>
      <g transform="matrix(1 .5 0 1 -137 54)" fill="#1d2c6d"><text font-size="15" font-weight="700" letter-spacing="2" y="23">GPU ${key}</text></g>
      <g transform="matrix(1 -.5 0 1 90 129)">${count(5,i=>`<rect x="${i*12}" y="0" width="7" height="13" rx="2" fill="${i===0?'#0fc693':'#6677be'}"/>`)}</g>
    </g>`;
  }
  const circuit=count(2,n=>{
    const [x,y]=n?[737,416]:[263,539];
    return `<g transform="translate(${x} ${y}) scale(${n?-1:1} 1)">
    ${count(2,j=>`<g transform="scale(1 ${j?-1:1})">
    ${count(6,i=>`<path d="M-35 ${i*18-48}l${-255+i*9} ${128-i*4.5}h-150" fill="none" stroke="${fill('tracks')}" stroke-width="1.75"/><circle cx="${-290+i*9}" cy="${80+i*13.5}" r="3.4" fill="#99aaf3"/>`)}
    </g>`)}
    </g>`;
  });
  const arc='M263 367 C318 116 550 32 737 245';
  const bars=count(51,i=>{
    const t=i/50,s=1-t,x=263*s**3+3*318*t*s*s+3*550*t*t*s+737*t**3,
      y=367*s**3+3*116*t*s*s+3*32*t*t*s+245*t**3;
    const h=(12+108*Math.pow(Math.sin(Math.PI*t),.6)*(.12+.88*Math.pow(Math.sin(i*.62+.2),2))*(.63+.37*Math.sin(i*.35+1.48)));
    return `<g transform="translate(${x.toFixed(2)} ${y.toFixed(2)})"><rect class="soundbar" x="-3.2" y="${-h/2}" width="6.4" height="${h}" rx="3.2" style="animation-delay:-${(i*.155).toFixed(2)}s"/></g>`;
  });
  // Small packets run along an audio envelope between the two modules.
  const packets=count(22,i=>{
    const t=i/22,s=1-t,x=263*s**3+3*318*t*s*s+3*550*t*t*s+737*t**3,
      y=367*s**3+3*116*t*s*s+3*32*t*t*s+245*t**3;
    const size=3+(i*7%6), offset=(i%2?1:-1)*(57+i*13%57);
    return `<rect class="particle" x="${x+Math.sin(i*9)*30}" y="${y+offset}" width="${size}" height="${size}" rx="1.5" fill="${palette[Math.floor(t*5)]}" opacity=".68" style="animation-delay:-${i*.65}s"/>`;
  });
  return svg('0 0 1000 701','One stream of audio passing from a blue GPU to an orange GPU',`${defs}
    ${circuit}
    ${chip('B',737,319)}${chip('A',263,442)}
    <path d="${arc}" fill="none" stroke="${fill('beam')}" stroke-width="37" opacity=".18" filter="${fill('blur')}"/>
    <path d="${arc}" fill="none" stroke="${fill('beam')}" stroke-width="2" opacity=".8"/>
    <g fill="${fill('beam')}"><mask id="${id}mask"><g fill="white">${bars}</g></mask>
    <rect x="245" y="18" width="510" height="390" mask="url(#${id}mask)"/></g>
    ${packets}
    <circle r="5.5" fill="white" stroke="#2037ff" stroke-width="2.6" class="traveller"><animateMotion dur="3.25s" repeatCount="indefinite" path="${arc}"/></circle>`,'hero-art');
}

function schedule(running=true){
  const cols=['#2347ff','#8a3bfa','#ff532e'];
  const rows=['A','B','C'].map((g,i)=>{
    const [a,b]=[[0,12],[9,22],[19,30]][i];
    const style=(l,r)=>`left:${l/30*100}%;width:${(r-l)/30*100}%`;
    return `<div class="machine" style="--machine:${cols[i]}"><div class="node-title">GPU ${g}</div><div class="track">
    <div class="available" style="${style(a,b)}">${b-a} min free</div>
    <div class="job" style="${style(i*10,i*10+10)};--j:${i}">10 min</div></div></div>`;
  }).join('');
  return `<div class="planner ${running?'stitched':''}">
    <div class="planner-top"><strong>30-minute session</strong><button type="button" class="join" aria-pressed="${running}">${running?'Show gaps':'Move the job'} <span aria-hidden="true">⇄</span></button></div>
    <div class="schedule">${rows}
      <div class="jumps" aria-hidden="true"><span></span><span></span></div>
      <div class="ruler"><span>0</span><span>10</span><span>20</span><span>30 min</span></div>
    </div>
    <div class="outcome" aria-live="polite"><span class="before">The longest opening is 13 minutes.</span><span class="after">Two handoffs cover all 30 minutes.</span></div>
  </div>`;
}
function proof(){
  return `<div class="trace">
    <div class="trace-caption"><span>Reply time per frame</span><span>60 seconds · 450 frames</span></div>
    <div class="plot"><div class="measure"></div>
      ${[134,268,386].map(n=>`<div class="cut" style="left:${n/450*100}%"><span>${(n/7.5).toFixed(1)}s</span></div>`).join('')}
    </div>
    <div class="ownership">${[134,134,118,64].map((n,i)=>`<b style="flex:${n}">${i%2?'GPU B':'GPU A'}</b>`).join('')}</div>
    <div class="axis"><span>0s</span><span>60s</span></div>
  </div>`;
}
async function renderTrace(){
  const plots=[...document.querySelectorAll('.measure')];
  if(!plots.length)return;
  try{
    const data=await fetch('/evidence/browser-3d.json').then(r=>r.json());
    const top=250;
    const heights=data.frames.map(f=>f.arrival_ms-f.sent_ms);
    const ymax=Math.ceil(Math.max(top,...heights)/50)*50;
    for(const plot of plots){
      plot.innerHTML=svg(`0 0 1350 ${ymax}`,'Measured round trip per frame. Blue on GPU A and orange on B.',
        data.frames.map((f,i)=>`<rect x="${i*3}" y="${ymax-heights[i]}" width="2.6" height="${heights[i]}" fill="${f.node==='a'?'#2844ff':'#ff5835'}"/>`).join(''))
        .replace('<svg ','<svg preserveAspectRatio="none" ')+`<span class="mean" style="bottom:${100*data.round_trip_p95_ms/ymax}%">p95 · ${data.round_trip_p95_ms.toFixed(1)} ms</span>`;
    }
  }catch{
    for(const plot of plots)plot.closest('.trace').querySelector('.trace-caption span').textContent='GPU serving each frame';
  }
}
function math(fleet,open,recovery,price,fee){
  const gpus=fleet*open/100*recovery/100;
  const hours=gpus*8760,volume=hours*price;
  return {gpus,hours,volume,fees:volume*fee/100};
}
function bind(){
  document.querySelectorAll('[data-art]').forEach(node=>{
    node.innerHTML=({hero,schedule,proof,openings:()=>schedule(false)})[node.dataset.art]();
  });
  document.querySelectorAll('[data-ref]').forEach(el=>{el.innerHTML=ref(el.dataset.ref,el.textContent.trim());});
  document.querySelectorAll('.planner').forEach(elem=>{
    const b=elem.querySelector('button');
    b.onclick=()=>{
      const r=elem.classList.toggle('stitched');
      b.setAttribute('aria-pressed',r);
      b.firstChild.nodeValue=r?'Show gaps ':'Move the job ';
    };
  });
  renderTrace();
}
window.Defrag={bind,ref,sources,math,hero};
})();
