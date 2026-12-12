import * as T from 'three';
import {RoundedBoxGeometry} from '/RoundedBoxGeometry.js';

// A single movable WebGL stage. All meshes, trajectories and lighting are
// generated locally. The globe uses the same Earth atlas as the live console.
const hosts=[...document.querySelectorAll('[data-world]')];
const reduced=matchMedia('(prefers-reduced-motion:reduce)').matches;
const V=(x,y,z)=>new T.Vector3(x,y,z);
const rad=Math.PI/180;
const colors=[0x5324ff,0xff325f,0xffb400,0x04caac];
const canvas=document.createElement('canvas');
canvas.className='world';
canvas.setAttribute('aria-hidden','true');
const space=new T.Scene();
const cam=new T.OrthographicCamera(-4,4,3,-3,.1,60);
cam.position.z=14;
const engine=new T.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'low-power'});
engine.setClearColor(0,0);
engine.setPixelRatio(Math.min(2,devicePixelRatio));
const mat=(c,m=.15,r=.36)=>new T.MeshStandardMaterial({color:c,roughness:r,metalness:m});
const flat=c=>new T.MeshBasicMaterial({color:c});
const group=parent=>{const g=new T.Group();parent.add(g);return g};
function mesh(parent,geom,material,x=0,y=0,z=0){
  const o=new T.Mesh(geom,material);o.position.set(x,y,z);parent.add(o);return o;
}
const base=group(space),orb=group(base),axis=group(orb),network=group(axis);
space.add(new T.HemisphereLight(0xfffaff,0xaaa4ea,1.95));
for(const [x,y,z,c,k] of [[-4,7,4,0xfffbf0,2.22],[4,3,-4,0x96e8ff,3.8],[1,-4,2,0xffc4eb,1.3]]){
  const l=new T.DirectionalLight(c,k);l.position.set(x,y,z);space.add(l);
}
function glowTexture(){
  const node=document.createElement('canvas');node.width=node.height=256;
  const c=node.getContext('2d'),g=c.createRadialGradient(128,128,0,128,128,128);
  for(const [p,a] of [[0,1],[.36,.78],[.57,.53],[.72,.2],[.93,.02],[1,0]])g.addColorStop(p,'rgba(255,255,255,'+a+')');
  c.fillStyle=g;c.fillRect(0,0,256,256);return new T.CanvasTexture(node);
}
const glow=glowTexture();
function light(parent,c,scale,opacity,x,y,z){
  const s=new T.Sprite(new T.SpriteMaterial({map:glow,color:c,opacity,transparent:true,depthWrite:false}));
  s.position.set(x,y,z);s.scale.set(scale,scale,1);parent.add(s);return s;
}
light(orb,0x6034ff,3,.43,.11,-.13,-1.14);
light(orb,0x3bbfff,2.8,.5,-.1,.12,-1.13);
const atlas=new T.TextureLoader().load('/web/day.jpg');
atlas.wrapS=T.RepeatWrapping;
const globeMaterial=new T.ShaderMaterial({
  uniforms:{atlas:{value:atlas}},
  vertexShader:`varying vec2 tex; varying vec3 norm;
   void main(){tex=uv; norm=normalize(normalMatrix*normal);
     gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
  fragmentShader:`uniform sampler2D atlas; varying vec2 tex; varying vec3 norm;
    float shore(vec2 uv){vec3 rgb=texture2D(atlas,uv).rgb;
      return smoothstep(-.065,.012,rgb.g-rgb.b+.12*(rgb.r-rgb.b));}
    void main(){
      vec3 n=normalize(norm);
      vec3 src=texture2D(atlas,tex).rgb;
      float land=shore(tex);
      float altitude=dot(src,vec3(.45,.42,.13));
      float s=clamp(.46-.47*n.x+.61*n.y,0.,1.);
      vec3 sea=mix(vec3(.17,.058,.65),vec3(.23,.19,1.0),smoothstep(.0,.5,s));
      sea=mix(sea,vec3(.04,.72,1.),smoothstep(.43,1.,s));
      vec3 earth=mix(vec3(.61,.58,.98),vec3(.98,1.,.99),smoothstep(.0,.7,s));
      earth+=.18*(altitude-.28);
      vec2 f=vec2(tex.x*255.,tex.y*126.);
      float d=length(fract(f)-.5);
      earth-=vec3(.16,.12,.0)*(1.-smoothstep(.145,.23,d));
      vec3 color=mix(sea,earth,land);
      vec2 q=tex*vec2(24.,12.);
      vec2 grid=abs(fract(q-.5)-.5)/max(fwidth(q),vec2(.0002));
      color+=vec3(.16,.22,.27)*(1.-min(1.,min(grid.x,grid.y)))*(1.-.88*land);
      float edge=pow(1.-max(.0,n.z),2.7);
      color=mix(color,vec3(.65,.88,1.),edge*.82);
      color+=vec3(.35,.25,.27)*pow(1.-max(0.,n.z),11.);
      gl_FragColor=vec4(color,1.);
    }`
});
const earth=mesh(axis,new T.SphereGeometry(1,160,100),globeMaterial);
function city(lat,lon){
  return V(Math.cos(lat*rad)*Math.sin(lon*rad),Math.sin(lat*rad),Math.cos(lat*rad)*Math.cos(lon*rad));
}
// SphereGeometry has the Greenwich meridian on +X. Rotate the texture only.
earth.rotation.y=-Math.PI/2;
const places=[[50.45,4.12],[40.7,-74],[37.77,-122.4],[1.35,103.8],[35.67,139.69],[19.07,72.8],[-23.55,-46.63],[-33.87,151.2],[6.52,3.4],[-33.92,18.42],[59.33,18.06],[25.2,55.27],[19.4,-99.1],[51.51,-.13],[43.65,-79.38]].map(p=>city(...p));
const bead=new T.SphereGeometry(1,16,10);
function hub(parent,p,i,size){
  const anchor=group(parent);
  anchor.position.copy(p).multiplyScalar(1.008);
  anchor.quaternion.setFromUnitVectors(V(0,0,1),p);
  mesh(anchor,new T.CircleGeometry(size*1.6,28),flat(0xffffff));
  mesh(anchor,bead,flat(i%3===1?0xff345f:i%3===2?0x5821ff:0xff9400),0,0,.007).scale.setScalar(size);
  mesh(anchor,new T.RingGeometry(size*2.2,size*2.42,36),flat(0xffffff),0,0,.003);
  return anchor;
}
places.forEach((p,i)=>hub(network,p,i,.017));
const belgium=hub(axis,places[0],1,.03);
const routes=[];
function route(a,b,height,c){
  const pts=[];
  for(let i=0;i<=56;++i){
    const t=i/56;
    pts.push(places[a].clone().lerp(places[b],t).normalize().multiplyScalar(1.008+Math.sin(t*Math.PI)*height));
  }
  const path=new T.CatmullRomCurve3(pts);
  mesh(network,new T.TubeGeometry(path,66,.0038,5),new T.MeshBasicMaterial({color:c,transparent:true,opacity:.84}));
  const ball=mesh(network,bead,flat(0xffffff));ball.scale.setScalar(.0125);
  routes.push({path,ball});
}
for(const [i,[a,b,h]] of [[0,1,.28],[0,3,.38],[0,8,.21],[0,10,.16],[0,11,.22],[1,6,.29],[1,2,.19],[3,4,.23],[5,3,.19],[5,9,.28],[6,8,.23],[1,14,.12],[12,6,.24],[0,2,.36],[9,3,.27],[11,5,.19],[4,7,.29]].entries()){
  route(a,b,h,[0xff3b69,0xffbc13,0x39f0d6,0xffffff][i%4]);
}
const iron=mat(0x1a1c43,.35),dark=mat(0x070925,.2),silver=mat(0xc6d5ec,.44),ceramic=mat(0xf3f6ff,.24),contacts=mat(0xffa715,.32),board=mat(0x174b53,.2);
function plate(id){
  const cn=document.createElement('canvas');cn.width=1024;cn.height=448;
  const c=cn.getContext('2d');
  const gradient=c.createLinearGradient(10,0,900,440);
  for(const [i,s] of (id?['#ff9721','#ff4435','#ff1762','#df0d6a']:['#3761ff','#4f27f5','#6a23fa','#9b43ff']).entries())gradient.addColorStop(i/3,s);
  c.fillStyle=gradient;c.fillRect(0,0,1024,448);
  c.strokeStyle='#ffffff40';c.lineWidth=2;
  for(let i=0;i<20;i++){c.beginPath();c.moveTo(610+i*27,-8);c.lineTo(920+i*27,464);c.stroke()}
  c.fillStyle='#fff';
  c.font='bold 51px Helvetica,Arial';c.fillText('NVIDIA   L4',62,96);
  c.font='bold 173px Helvetica,Arial';c.fillText('GPU '+(id?'B':'A'),50,299);
  c.font='34px monospace';c.fillText('24 GB    /    PCIe',65,389);
  const tex=new T.CanvasTexture(cn);tex.colorSpace=T.SRGBColorSpace;tex.anisotropy=4;return tex;
}
const boxGeo=new T.BoxGeometry();
function gpu(id){
  const frame=group(space),g=group(frame);
  const accent=mat(colors[id],.21);
  const batches=new Map();
  function box(x,y,z,w,h,d,m,r=0){
    if(r)return mesh(g,new RoundedBoxGeometry(w,h,d,2,r),m,x,y,z);
    if(!batches.has(m))batches.set(m,[]);
    batches.get(m).push(new T.Matrix4().makeScale(w,h,d).setPosition(x,y,z));
  }
  box(0,0,-.133,2.58,.96,.055,board,.026);
  box(0,0,-.026,2.55,.951,.2,iron,.055);
  box(0,0,.055,2.5,.93,.1,silver,.04);
  box(0,0,.11,2.42,.89,.08,dark,.035);
  for(let i=0;i<88;i++){
    const x=-1.179+i*.027;
    box(x,0,.148,.013,.867,.097,silver);
    box(x,-.481,-.042,.011,.014,.1,iron);
  }
  for(const k of [-1,1]){
    box(0,k*.447,.175,2.535,.062,.109,ceramic,.019);
    box(k*1.172,0,.19,.084,.9,.088,ceramic,.014);
    box(k*1.17,0,.235,.029,.558,.01,accent);
    box(0,k*.455,-.04,2.55,.025,.046,silver);
  }
  box(-.016,0,.182,1.736,.916,.165,ceramic,.05);
  box(-.016,0,.267,1.61,.782,.046,accent,.023);
  mesh(g,new T.PlaneGeometry(1.555,.72),new T.MeshBasicMaterial({map:plate(id)}),-.016,0,.291);
  box(.05,-.534,-.125,1.956,.133,.052,board);
  for(let i=0;i<75;i++)if(i!==13 && i!==14)box(-.91+i*.0256,-.54,-.096,.021,.105,.017,contacts);
  box(-1.29,0,.01,.045,1.23,.486,silver,.017);
  box(-1.345,.61,.01,.15,.043,.49,ceramic,.015);
  box(-1.284,-.657,.05,.05,.17,.18,silver);
  for(let i=0;i<14;i++)box(-1.315,-.493+i*.075,.025,.013,.041,.34,iron);
  for(const x of [-1.17,-.843,.816,1.17])for(const y of [-.373,.373]){
    const screw=mesh(g,new T.CylinderGeometry(.022,.022,.016,12),iron,x,y,Math.abs(x)>1?.24:.263);
    screw.rotation.x=Math.PI/2;
    box(x,y,screw.position.z+.01,.031,.008,.003,silver);
  }
  for(const [m,ms] of batches){
    const cluster=new T.InstancedMesh(boxGeo,m,ms.length);
    ms.forEach((matrix,i)=>cluster.setMatrixAt(i,matrix));g.add(cluster);
  }
  const shadow=light(frame,0x240b79,3.68,.45,.05,-.23,-.54);
  shadow.scale.y=1.95;
  return {frame,g,shadow};
}
const cards=[gpu(0),gpu(1)];

// Front faces are drawn locally so the labels stay crisp on the projector.
// Reuse the same physical GPU models as the cover and the call result.
function makeStack(){
  const root=group(space), panels=[], links=[];
  const specs=[
    ['Voice app',4.42,2.02,0xffffff,'#36166f'],
    ['C++ runtime',5.13,.93,0x5725ec,'#ffffff'],
    ['Haru adapter',5.13,-.16,0xe71c57,'#ffffff'],
  ];
  for(const [i,[label,width,at,bg,fg]] of specs.entries()){
    const panel=group(root);
    panel.position.y=at;
    const shell=mat(i?bg:0xeef6ff,.27,.3);
    mesh(panel,new RoundedBoxGeometry(width,.83,.31,3,.125),shell);
    const cn=document.createElement('canvas');
    cn.width=Math.round(256*(width-.16));cn.height=174;
    const c=cn.getContext('2d');
    c.fillStyle=new T.Color(bg).getStyle();c.fillRect(0,0,cn.width,cn.height);
    c.fillStyle=fg;c.strokeStyle=fg;c.lineWidth=11;c.lineCap='round';
    c.font='bold 104px Helvetica, Arial';c.fillText(label,217,124);
    if(i===0){
      [30,63,101,51,26].forEach((v,n)=>{
        c.beginPath();c.moveTo(52+27*n,87-v/2);c.lineTo(52+27*n,87+v/2);c.stroke();
      });
    }else if(i===1){
      c.strokeRect(59,44,88,88);c.fillRect(85,70,36,36);
      for(const a of [0,1,2]){
        for(const b of [0,1]){
          c.fillRect(77+a*22,22+b*110,10,22);c.fillRect(37+b*110,61+a*22,22,10);
        }
      }
    }else{
      for(let k=0;k<3;k++){
        c.beginPath();c.moveTo(46,40+k*34);c.lineTo(106,72+k*34);c.lineTo(166,40+k*34);c.stroke();
      }
    }
    c.fillStyle=i?'#fff':'#5423ed';
    for(let j=0;j<3;j++){c.globalAlpha=.28+.34*j;c.fillRect(cn.width-115+25*j,58,12,58)}
    const texture=new T.CanvasTexture(cn);
    texture.colorSpace=T.SRGBColorSpace;texture.anisotropy=4;
    mesh(panel,new T.PlaneGeometry(width-.16,.68),new T.MeshBasicMaterial({map:texture}),0,0,.157);
    panels.push(panel);
  }
  for(const sign of [-1,1]){
    const path=new T.CatmullRomCurve3([V(sign*1.3,1.97,-.15),V(sign*1.3,1.02,-.15),
      V(sign*1.3,0,-.15),V(sign*1.43,-.69,-.13),V(sign*1.92,-1.04,.04),V(sign*1.92,-1.48,.12)]);
    mesh(root,new T.TubeGeometry(path,45,.036,8),flat(0x916ceb));
    const ball=mesh(root,bead,flat(0x00bc9a));ball.scale.setScalar(.083);
    links.push({path,ball,sign});
  }
  return {root,panels,links};
}
let stack;
const signal=group(space);
const curve=new T.CubicBezierCurve3(V(-1.8,-.48,3.1),V(-.8,1.3,3.24),V(.82,-1.3,3.24),V(1.8,.52,3.1));
const cable=mesh(signal,new T.TubeGeometry(curve,92,.019,6),flat(0x913bfa));
const shards=Array.from({length:42},(_,i)=>{
  const part=mesh(signal,new RoundedBoxGeometry(.052,.09,.064,1,.015),flat(i<15?0x502bf9:i<27?0xdc238b:0xff5838));
  part.position.copy(curve.getPointAt(i/41));
  return part;
});
const flow=mesh(signal,bead,flat(0xffc409));flow.scale.setScalar(.1);
let host,mode,w=0,h=0,last=-100,heading=-.13,tilt=.34,origin=0,offset=0,dx=0,dy=0,x=0,y=0,visible=true,held=false;
const resize=new ResizeObserver(sync);
const watch=new IntersectionObserver(([r])=>{visible=r.isIntersecting});
function sync(){
  if(!host)return;
  w=host.clientWidth;h=host.clientHeight;
  if(!w||!h)return;
  engine.setSize(w,h,false);
  const wide=mode==='pipeline';
  const half=wide?4.95:mode==='stack'?3.94:mode==='site'?3.8:mode==='market'?3.19:3.82;
  cam.left=-half;cam.right=half;cam.top=half*h/w;cam.bottom=-cam.top;cam.updateProjectionMatrix();
}
function activate(){
  const next=hosts.find(n=>!n.closest('[hidden]'));
  if(next===host)return;
  if(host){host.classList.remove('webgl');resize.unobserve(host);watch.unobserve(host)}
  host=next;visible=true;
  if(!host)return;
  mode=host.dataset.world;
  host.append(canvas);
  origin=performance.now();offset=0;dx=dy=0;held=false;
  resize.observe(host);watch.observe(host);
  base.visible=['cover','market','site'].includes(mode);
  network.visible=mode==='market'||mode==='cover';
  belgium.visible=mode==='site';
  const wide=mode==='pipeline',layered=mode==='stack';
  if(layered&&!stack)stack=makeStack();
  if(stack)stack.root.visible=layered;
  signal.visible=wide;
  orb.scale.setScalar(mode==='market'?2.1:mode==='site'?2.48:2.06);
  orb.position.set(0,mode==='site'?-1.36:0,0);
  for(const [i,{frame}] of cards.entries()){
    const k=i?1:-1;
    frame.visible=mode==='cover'||wide||mode==='site'||layered;
    if(layered){
      frame.scale.setScalar(1.06);
      frame.position.set(k*1.92,-1.72,.21);
      continue;
    }
    frame.scale.setScalar(wide?1.14:mode==='site'?.78:.96);
    frame.position.set(k*(wide?3.18:mode==='site'?2.29:2.11),wide?k*.57:mode==='site'?.32:k*.96,3.25);
  }
  sync();draw(origin,true);
}
canvas.onpointerdown=e=>{held=true;canvas.setPointerCapture(e.pointerId)};
canvas.onpointermove=e=>{
  const r=canvas.getBoundingClientRect();
  dx=(e.clientX-r.left)/r.width-.5;dy=(e.clientY-r.top)/r.height-.5;
  if(held)offset+=e.movementX*4/r.width;
};
canvas.onpointerup=canvas.onpointercancel=()=>{held=false};
canvas.onpointerleave=()=>{dx=dy=0};
canvas.addEventListener('webglcontextlost',()=>host?.classList.remove('webgl'));
function draw(now,immediate=false){
  if(!immediate)requestAnimationFrame(t=>draw(t));
  if(!host||!w||!h||!visible||document.hidden||(!immediate&&now-last<(reduced?100:32)))return;
  last=now;
  const t=reduced?2.75:(now-origin)/1000;
  const wide=mode==='pipeline',market=mode==='market',site=mode==='site';
  x+=(dx-x)*.1;y+=(dy-y)*.1;
  heading=(site?-.08:market?-.2-t*.105:-.1+Math.sin(.32*t)*.35)+offset+x*.38;
  tilt=site?.48:.38+y*.2;
  axis.rotation.set(tilt,heading,0,'XYZ');
  if(mode==='stack'){
    const angle=.14*Math.sin(t*.63)+.42*x+Math.sin(offset)*.33;
    stack.root.rotation.y=angle;
    stack.panels.forEach((p,i)=>{
      p.rotation.x=-.25+.08*Math.cos(t*.84+i)+y*.22;
      p.position.z=.18*Math.sin(t*.92+i);
    });
    for(const {path,ball,sign} of stack.links){
      const pos=t*.45%1;
      path.getPointAt(sign<0?pos:1-pos,ball.position);
    }
  }
  for(const [i,{path,ball}] of routes.entries())path.getPointAt((i*.132+t*(.17+i*.004))%1,ball.position);
  for(const [i,{g,shadow}] of cards.entries()){
    const dir=i?1:-1;
    g.rotation.set(-.43+y*.27+.12*Math.cos(t*.84+i),dir*.39+x*.5+.12*Math.sin(.53*t+i),dir*(wide||mode==='stack'?.1:.21)+.038*Math.sin(t*.64),'ZYX');
    g.position.y=.084*Math.sin(t*1.17+i*2);
    shadow.position.y=g.position.y-.19;
    shadow.material.rotation=g.rotation.z;
  }
  if(wide){
    curve.getPointAt((t*.38)%1,flow.position);
    shards.forEach((o,i)=>{o.scale.y=1+Math.abs(Math.sin(i*.5+t*4))*3.3*(.55+.5*Math.cos(.34*i-t*3))});
  }
  engine.render(space,cam);
  if(!engine.getContext().isContextLost())host.classList.add('webgl');
}
new MutationObserver(activate).observe(document.querySelector('main'),{subtree:true,attributes:true,attributeFilter:['hidden']});
activate();requestAnimationFrame(t=>draw(t));
