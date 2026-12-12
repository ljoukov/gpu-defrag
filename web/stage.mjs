import * as T from './three.module.min.js';

// Orthographic, real 3D accelerator assemblies over an Earth-centered map.
// The two cards are a local topology inset. Only the site pin is geographic.
const canvas=document.querySelector('#planet');
const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'low-power'});
renderer.setClearColor(0,0);
const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,6000);
camera.position.z=3000;
const PI=Math.PI;
const atlas=new T.TextureLoader();
const day=atlas.load('/day.jpg'), night=atlas.load('/night.jpg');
for(const texture of [day,night])texture.wrapS=T.RepeatWrapping;
const earth=new T.Mesh(new T.PlaneGeometry(2.45,2.45),new T.ShaderMaterial({
  transparent:true,depthWrite:false,
  uniforms:{day:{value:day},night:{value:night},heading:{value:.078},pitch:{value:.304}},
  vertexShader:`varying vec2 p;
  void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
  fragmentShader:`
  uniform sampler2D day,night;
  uniform float heading,pitch;
  varying vec2 p;
  void main(){
    float r=length(p);
    if(r>1.0){
      float t=r-1.;
      float a=.73*exp(-t*96.)+.34*exp(-t*22.);
      gl_FragColor=vec4(vec3(.10,.48,1.)+vec3(.32,.36,.24)*exp(-t*280.),a);
      return;
    }
    vec3 n=vec3(p,sqrt(max(0.,1.-r*r)));
    float s=sin(pitch),c=cos(pitch);
    vec3 world=vec3(n.x,n.y*c+n.z*s,n.z*c-n.y*s);
    vec2 ll=vec2(atan(world.x,world.z)+heading,asin(clamp(world.y,-1.,1.)));
    vec2 uv=ll/vec2(6.2831853,3.14159265)+.5;
    vec3 surf=texture2D(day,uv).rgb;
    vec3 lamps=texture2D(night,uv).rgb;
    float land=smoothstep(-.035,.055,surf.g-surf.b);
    float topo=dot(surf,vec3(.4,.5,.1));
    float rim=1.-n.z;
    vec3 color=mix(vec3(.016,.065,.142),vec3(.047,.161,.261),land);
    color+=topo*vec3(.093,.154,.22);
    color+=pow(max(0.,lamps.r-.06),1.08)*vec3(1.28,.92,.49);
    color+=vec3(.084,.33,.78)*pow(rim,2.2)+vec3(.56,.79,.97)*pow(rim,8.);
    float l=0.97-.28*abs(n.x);
    vec2 q=ll*5.72958;
    vec2 grid=abs(fract(q-.5)-.5)/max(fwidth(q),vec2(.0001));
    color+=vec3(.087,.17,.245)*(1.-min(1.,min(grid.x,grid.y)))*n.z*.57;
    gl_FragColor=vec4(color*l,1.);
  }`
}));
earth.renderOrder=-2;
scene.add(earth);
scene.add(new T.HemisphereLight(0xcbe1ff,0x516584,1.65));
for(const [x,y,z,intensity,color] of [[1,3,4,2.45,0xf2f6ff],[-4,1,1,2,0x7bc8ff],[-1,-2,2,.8,0x86dafa]]){
  const l=new T.DirectionalLight(color,intensity);l.position.set(x,y,z);scene.add(l);
}

function panel(){
  const c=document.createElement('canvas');c.width=1024;c.height=412;
  const g=c.getContext('2d');
  const coat=g.createLinearGradient(50,0,400,480);
  for(const [t,col] of [[0,'#fcf8ee'],[.33,'#a2a7a8'],[.58,'#737d83'],[.67,'#8e969b'],[1,'#586367']])coat.addColorStop(t,col);
  g.fillStyle=coat;g.fillRect(0,0,1024,412);
  for(let y=0;y<412;y++){
    g.fillStyle=y%3===0?'#ffffff0e':'#00000008';g.fillRect(0,y,1024,1);
  }
  g.fillStyle='#141b20';g.fillRect(30,36,960,340);
  g.strokeStyle='#2a3338';g.lineWidth=3;
  for(let x=-400;x<1024;x+=15){g.beginPath();g.moveTo(Math.max(31,x),Math.max(37,37-x+31));g.lineTo(Math.min(989,x+338),Math.min(375,37+989-x));g.stroke()}
  g.fillStyle='#0a1014';g.fillRect(240,110,532,190);
  g.textBaseline='middle';g.fillStyle='#e3eef4';g.font='bold 85px Arial';
  g.fillText('NVIDIA',283,209);g.font='bold 98px Arial';g.fillStyle='#bdff75';g.fillText('L4',610,211);
  g.fillStyle='#ade452';g.fillRect(245,145,8,113);
  g.fillStyle='#d1d9de';g.font='20px monospace';g.fillText('24 GB    /    PCIe',55,346);
  const texture=new T.CanvasTexture(c);texture.colorSpace=T.SRGBColorSpace;texture.anisotropy=4;return texture;
}
const face=panel();
const steel=new T.MeshStandardMaterial({color:0x9cabba,metalness:.56,roughness:.42});
const black=new T.MeshStandardMaterial({color:0x141b22,metalness:.37,roughness:.47});
const pcb=new T.MeshStandardMaterial({color:0x102b27,metalness:.4,roughness:.38});
const gold=new T.MeshStandardMaterial({color:0xf9ad42,metalness:.42,roughness:.26});
const fins=new T.MeshStandardMaterial({color:0x53606b,metalness:.46,roughness:.36});
const plate=new T.MeshBasicMaterial({map:face});
const cube=new T.BoxGeometry(1,1,1);
function card(dir){
  const group=new T.Group(),batch=new Map();
  const led=new T.MeshBasicMaterial({color:0x69dbfc});
  function box(x,y,z,w,h,d,m){
    const matrix=new T.Matrix4().makeScale(w,h,d).setPosition(x,y,z);
    if(!batch.has(m))batch.set(m,[]);
    batch.get(m).push(matrix);
  }
  box(0,0,-.046,1,.365,.022,pcb);
  box(0,0,.006,.974,.355,.09,black);
  box(0,0,.06,.955,.35,.019,steel);
  box(0,0,.072,.938,.34,.016,black);
  for(let i=0;i<70;i++){
    const x=-.451+i*.013;
    box(x,0,.093,.006,.323,.037,fins);
    box(x,-.178,.015,.005,.006,.07,steel);
  }
  for(const side of [-1,1]){
    box(0,side*.169,.103,.947,.016,.029,steel);
    box(0,side*.18,-.014,.964,.008,.014,fins);
    box(side*.439,0,.112,.022,.339,.032,steel);
    box(side*.443,0,.131,.009,.279,.003,led);
  }
  box(-.008,0,.12,.672,.326,.039,steel);
  const label=new T.Mesh(new T.PlaneGeometry(.664,.308),plate);
  label.position.set(-.008,0,.1401);group.add(label);
  box(.005,-.17,.12,.637,.009,.018,led);
  box(-.488,0,.032,.016,.472,.191,steel);
  box(-.51,.224,.032,.06,.019,.191,steel);
  box(-.487,-.245,.02,.014,.074,.066,steel);
  for(let i=0;i<13;i++)box(-.497,.176-i*.029,.031,.004,.015,.14,black);
  box(.026,-.202,-.043,.723,.048,.017,pcb);
  for(let i=0;i<69;i++)if(i!==12 && i!==13)box(-.321+i*.0103,-.208,-.033,.0079,.032,.006,gold);
  for(let j=0;j<4;j++)for(let i=0;i<6;i++)box(.493,j*.073-.106+i*.006,-.004,.02,.003,.064,fins);
  for(const x of [-.409,-.32,.305,.406])for(const y of [-.132,.132]){
    const screw=new T.Mesh(new T.CylinderGeometry(.009,.009,.008,10),fins);
    screw.rotation.x=PI/2;screw.position.set(x,y,.142);group.add(screw);
    box(x,y,.147,.01,.002,.002,black);
  }
  for(const [material,matrices] of batch){
    const mesh=new T.InstancedMesh(cube,material,matrices.length);
    matrices.forEach((m,i)=>mesh.setMatrixAt(i,m));group.add(mesh);
  }
  scene.add(group);
  return {group,dir,led};
}
const cards=[card(-1),card(1)];
const arcCanvas=document.querySelector('#routes'),ctx=arcCanvas.getContext('2d');
const owner=document.querySelector('#stack');
const points=Array.from({length:410},(_,i)=>[Math.sin(i*1928.56)*.5+.5,Math.abs(Math.sin(i*453.31)),i%5===0?1.1:.54]);
let w,h,radius,scale,center,px=0,py=0,dx=0,dy=0,small;
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
function size(){
  const rect=canvas.getBoundingClientRect();
  w=rect.width;h=rect.height;small=w<660;
  const ratio=Math.min(devicePixelRatio,1.6);
  renderer.setPixelRatio(ratio);renderer.setSize(w,h,false);
  arcCanvas.width=w*ratio;arcCanvas.height=h*ratio;
  ctx.setTransform(ratio,0,0,ratio,0,0);
  camera.left=-w/2;camera.right=w/2;camera.top=h/2;camera.bottom=-h/2;camera.updateProjectionMatrix();
  radius=Math.min(w*(small?.49:.331),h*1.13);
  center=h*.185+radius;
  earth.scale.setScalar(radius);earth.position.y=h/2-center;
  scale=Math.min(w*(small?.349:.224),h*.78);
  for(const {dir,group} of cards){
    group.scale.setScalar(scale);
    group.position.set(w*(small?.297:.289)*dir,h*.112,540);
  }
}
new ResizeObserver(size).observe(canvas);size();
owner.addEventListener('pointermove',e=>{
  const rect=owner.getBoundingClientRect();
  dx=(e.clientX-rect.left)/rect.width-.5;dy=(e.clientY-rect.top)/rect.height-.5;
});
owner.addEventListener('pointerleave',()=>{dx=0;dy=0});
function dot(x,y,r,c){ctx.beginPath();ctx.arc(x,y,r,0,2*PI);ctx.fillStyle=c;ctx.fill()}
function glow(x,y,r,c){
  const grad=ctx.createRadialGradient(x,y,0,x,y,r);grad.addColorStop(0,c);grad.addColorStop(1,'transparent');
  ctx.fillStyle=grad;ctx.fillRect(x-r,y-r,2*r,2*r);
}
const nodes=[document.querySelector('#a'),document.querySelector('#b')];
const pin=document.querySelector('#pin');
let last=-100;
function draw(t){
  requestAnimationFrame(draw);
  if(document.hidden || t-last<32 || !w || !h)return;
  last=t;
  t=reduced?0:t/1000;
  px+=(dx-px)*.055;py+=(dy-py)*.055;
  const yaw=px*.13+Math.sin(t*.185)*.021;
  const pitch=.304+py*.098;
  earth.material.uniforms.heading.value=.078+yaw;
  earth.material.uniforms.pitch.value=pitch;
  const lat=50.45*PI/180;
  const bx=w*.5-radius*Math.cos(lat)*Math.sin(yaw);
  const by=center-radius*(Math.sin(lat)*Math.cos(pitch)-Math.cos(lat)*Math.cos(yaw)*Math.sin(pitch));
  pin.style.transform='translate('+bx+'px,'+by+'px)';
  ctx.clearRect(0,0,w,h);
  for(const [x,y,r] of points)if(Math.hypot((x-.5)*w,y*h-center)>radius+2)
    dot(x*w,y*h,r,'rgba(162,208,248,'+(.41+.24*Math.sin(t*.95+53*x))+')');
  const connected=document.body.hasAttribute('data-running');
  const active=connected?nodes.findIndex(n=>n.classList.contains('active')):-1;
  const streaming=connected && performance.now()-Number(owner.dataset.packet||-10000)<600;
  const moving=streaming && owner.classList.contains('moving') && owner.dataset.transferring==='true';
  for(const [i,{dir,group,led}] of cards.entries()){
    const serving=i===active,hot=serving||moving,clr=serving?'#aafa77':moving?'#81efff':'#80baf3';
    group.rotation.set(-.42+py*.22+.042*Math.cos(t*.62+i),dir*.38+px*.26,dir*.155+Math.sin(t*.6)*.019,'ZYX');
    const x=w/2+group.position.x, y=h*.382+Math.sin(t*.91+i)*4;
    group.position.y=h/2-y;
    led.color.set(hot?clr:'#566682');
    if(!streaming || !hot)continue;
    const end=x-dir*scale*.45;
    const curve=u=>[bx+(end-bx)*u,by+(y-by)*u-Math.sin(u*PI)*h*.151];
    for(const [lw,alpha] of [[7,.065],[1.1,hot?.86:.52]]){
      ctx.beginPath();
      for(let j=0;j<=51;j++)ctx.lineTo(...curve(j/51));
      ctx.lineWidth=lw;ctx.globalAlpha=alpha;ctx.strokeStyle=clr;ctx.stroke();
    }
    ctx.globalAlpha=1;
    const count=moving?10:5;
    for(let k=0;k<count;k++){
      let u=(t*(moving?.77:.35)+k/count)%1;
      if(serving)u=1-u;
      const [a,b]=curve(u);
      glow(a,b,hot?10:6,clr+'88');dot(a,b,hot?2.25:1.45,'#edfffc');
    }
    const shadow=ctx.createRadialGradient(x,y,0,x,y,scale*.71);
    shadow.addColorStop(0,clr+(hot?'55':'28'));shadow.addColorStop(1,'transparent');
    ctx.fillStyle=shadow;ctx.fillRect(x-scale,y-scale,2*scale,2*scale);
  }
  glow(bx,by,streaming?27:14,'#8af5ff85');
  for(let k=0;streaming && k<2;k++){
    const wave=(t*.65+k*.5)%1;
    ctx.strokeStyle='rgba(164,230,255,'+(1-wave)*.84+')';ctx.lineWidth=1.25;
    ctx.beginPath();ctx.arc(bx,by,7+wave*19,0,2*PI);ctx.stroke();
  }
  dot(bx,by,5,'#d8fbff');dot(bx,by,3,'#50dcff');
  renderer.render(scene,camera);
  owner.dataset.rendered='true';
}
requestAnimationFrame(draw);
