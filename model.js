import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {mergeGeometries,mergeVertices} from 'three/addons/utils/BufferGeometryUtils.js';
import {Line2} from 'three/addons/lines/Line2.js';
import {LineGeometry} from 'three/addons/lines/LineGeometry.js';
import {LineMaterial} from 'three/addons/lines/LineMaterial.js';
import {Sky,Lens,skyAt,sunlight,GAIN} from './look.js';
import {textures,leafy,conifer,bush,grassField} from './wild.js';

const $=i=>document.getElementById(i), W=900, D=800, BASE=1880;
const small=matchMedia('(max-width:820px),(pointer:coarse)').matches;
const calm=matchMedia('(prefers-reduced-motion:reduce)').matches;
const V=(x,y,z)=>new THREE.Vector3(x,y,z);

// ---------- loading
async function getJSON(url,total,on){
  const r=await fetch(url); if(!r.ok)throw Error(url+' '+r.status);
  const rd=r.body.getReader(),parts=[];let n=0;
  for(;;){const {done,value}=await rd.read();if(done)break;parts.push(value);n+=value.length;on(Math.min(1,n/total))}
  return JSON.parse(await new Blob(parts).text());
}
const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const tex=u=>new THREE.TextureLoader().loadAsync(u).then(t=>{t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=8;return t});
const tile=(u,srgb)=>new THREE.TextureLoader().loadAsync(u).then(t=>{if(srgb)t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=small?4:16;return t});
// real photo surfaces share one layered texture: green grass, dry grass, dirt, pebbles, cliff, boulder, bark, pine bark
const pic=u=>new Promise((ok,no)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=()=>no(new Error('Could not load '+u));i.src=u});
const photos=async(suf,srgb)=>{const L=await Promise.all(['grass_ground','withered_grass','gravelly_sand','ganges_river_pebbles','rock_face_03','rock_boulder_dry','sakura_bark','pine_bark'].map(n=>pic('p-'+n+suf+'.webp'))),n=small?512:1024,c=document.createElement('canvas');c.width=c.height=n;const x=c.getContext('2d',{willReadFrequently:true}),d=new Uint8Array(n*n*4*L.length);
  L.forEach((im,k)=>{x.setTransform(1,0,0,-1,0,n);x.drawImage(im,0,0,n,n);d.set(x.getImageData(0,0,n,n).data,k*n*n*4)});const t=new THREE.DataArrayTexture(d,n,n,L.length);t.format=THREE.RGBAFormat;if(srgb)t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.minFilter=THREE.LinearMipmapLinearFilter;t.magFilter=THREE.LinearFilter;t.generateMipmaps=true;t.anisotropy=small?2:6;t.needsUpdate=true;return t};
const PHG=`uniform sampler2DArray phC,phN;const vec3 phM[8]=vec3[8](vec3(0.1585,0.1192,0.0493),vec3(0.4247,0.3040,0.2015),vec3(0.2913,0.1616,0.0761),vec3(0.2311,0.1943,0.1544),vec3(0.2315,0.1447,0.0832),vec3(0.3964,0.3361,0.2703),vec3(0.2026,0.1426,0.0995),vec3(0.1381,0.0886,0.0536));
  vec3 ph(vec2 u,int l){return texture(phC,vec3(u,float(l))).rgb/phM[l];}vec3 pn(vec2 u,int l){return texture(phN,vec3(u,float(l))).rgb;}
  // same, but safe to skip where a surface isn't needed
  vec3 phg(vec2 u,int l,vec2 x,vec2 y){return textureGrad(phC,vec3(u,float(l)),x,y).rgb/phM[l];}vec3 png(vec2 u,int l,vec2 x,vec2 y){return textureGrad(phN,vec3(u,float(l)),x,y).rgb;}
  vec3 LYc(vec2 q,float g,float d,vec2 x,vec2 y){vec3 c=vec3(0.);float a=(1.-d)*(1.-g),b=(1.-d)*g;if(a>.02)c+=phg(q,1,x,y)*a;if(b>.02)c+=phg(q,0,x,y)*b;if(d>.02)c+=phg(q,2,x,y)*d;return c/(a*step(.0200001,a)+b*step(.0200001,b)+d*step(.0200001,d));}
  vec3 LYn(vec2 q,float g,float d,vec2 x,vec2 y){return png(q,d>.5?2:g>.5?0:1,x,y);}`;
const [data,groundTex,aroundTex,midTex,mwTex,logC,logN,phC,phN,leafImg]=await Promise.all([getJSON('scene.json',3423247,v=>$('bar').value=v*.9),tex('ground.jpg'),tex('around.jpg'),tex('mid.jpg'),new THREE.TextureLoader().loadAsync('milkyway.jpg').catch(()=>null),tile('logs.jpg',1),tile('logs_n.jpg'),photos('',1),photos('-n'),pic('leaves.webp')])
  .catch(e=>{$('msg').textContent='The model data did not load. Reload the page to try again.';throw e});

// East and north in metres from the south-west corner -> scene x, z
const dem=new Uint16Array(bytes(data.dem).buffer), far=new Uint16Array(bytes(data.around).buffer);
// Smooth the creek line, then cut its channel so the water sits in a bed
const smooth=c=>{for(let k=0;k<4;k++)c=c.map((p,i)=>{const a=c[Math.max(0,i-1)],b=c[Math.min(c.length-1,i+1)];return[(a[0]+2*p[0]+b[0])/4,(a[1]+2*p[1]+b[1])/4,p[2]]});return c};
// The upper channel drops about 7 m to the main creek here. Ledge heights are shaped by hand inside that measured drop.
const fallPath=[[318.6,524.55,1857.75],[317.4,524.85,1857.6],[316.3,525.6,1857.35],[315.5,526.6,1857.1],[315,527.45,1857.05],[314.75,528.4,1854.6],[314.3,529.45,1854.5],[314,530.4,1852.7],[313.6,531.5,1852.65],[313.2,532.45,1852.6],[313,533.4,1851],[312.7,535,1850.9],[312.3,536.8,1850.5],[312,538.8,1850.25]];
const creekPath=smooth(data.creek),streams=[{c:creekPath,w:1.9,k:1.9,o:0},...data.upper.map((c,i)=>({c:i===1?[...smooth(c.filter(p=>p[0]>319)),...fallPath]:smooth(c),w:1.5,k:1.4,o:.9}))]; // main creek, then the upper channels
const wetDist=new Float32Array(W*D).fill(99),roadDist=new Float32Array(W*D).fill(99),trackDist=new Float32Array(W*D).fill(99),rawDem=dem.slice();
for(const [set,into] of[[data.roads,roadDist],[data.tracks,trackDist]])for(const r of set)for(let i=0;i<r.length-1;i++){const [ax,ay]=r[i],[bx,by]=r[i+1],lx=bx-ax,ly=by-ay,l2=lx*lx+ly*ly,cx=Math.floor(ax),cy=Math.floor(D-ay);
  for(let j=cy-7;j<=cy+7;j++)for(let q=cx-7;q<=cx+7;q++){if(j<0||q<0||j>=D||q>=W)continue;const px=q+.5-ax,py=D-.5-j-ay,t=Math.max(0,Math.min(1,(px*lx+py*ly)/l2)),d=Math.hypot(px-lx*t,py-ly*t),o=j*W+q;if(d<into[o])into[o]=d}}
const roadAt=(e,n)=>{const o=Math.max(0,Math.min(D-1,D-1-Math.floor(n)))*W+Math.max(0,Math.min(W-1,Math.floor(e)));return Math.min(roadDist[o],trackDist[o]+.7)};
// Where a cabin road crosses a creek the water runs through a culvert: the road bed is kept (and raised a little to cover the pipe)
const culverts=[];
for(const [r,S,rad] of[[data.roads[1],streams[0],.48],[data.roads[0],streams[2],.3]]){let best=[99];r.forEach((p,i)=>S.c.forEach((c,k)=>{const d=Math.hypot(p[0]-c[0],p[1]-c[1]);if(d<best[0])best=[d,i,k]}));
  const [,i,k]=best,c=S.c[k],a=S.c[Math.max(0,k-3)],b=S.c[Math.min(S.c.length-1,k+3)],l=Math.hypot(b[0]-a[0],b[1]-a[1]),p=r[i],g=r[Math.max(0,i-1)],h=r[Math.min(r.length-1,i+1)],rl=Math.hypot(h[0]-g[0],h[1]-g[1]);
  const z=rawDem[Math.floor(D-p[1])*W+Math.floor(p[0])]/250+1800;culverts.push({e:p[0],n:p[1],lev:c[2],rad,main:rad>.4,ux:(b[0]-a[0])/l,uy:(b[1]-a[1])/l,rx:(h[0]-g[0])/rl,ry:(h[1]-g[1])/rl,top:Math.max(z,c[2]+rad*2-.12+.28)})}
{ const lev=new Float32Array(W*D);
  const kk=new Float32Array(W*D);for(const S of streams)S.c.forEach(([e,n,l],i)=>{const b=S.c[Math.min(i+1,S.c.length-1)];for(let t=0;t<1;t+=.34){const x=e+(b[0]-e)*t,y=n+(b[1]-n)*t,cx=Math.floor(x),cy=Math.floor(D-y);
    const r=S.o?10:6;for(let j=cy-r;j<=cy+r;j++)for(let q=cx-r;q<=cx+r;q++){if(j<0||q<0||j>=D||q>=W)continue;const d=Math.hypot(q+.5-x,D-.5-j-y)+S.o,o=j*W+q;if(d<wetDist[o]){wetDist[o]=d;lev[o]=l-b[2]>1?l:l+(b[2]-l)*t;kk[o]=S.k}}}});
  for(let o=0;o<W*D;o++){const d=wetDist[o];if(d>5.5)continue;const z=dem[o]/250+1800,up=kk[o]<1.5,bed=lev[o]-(up?.38:.4),u=Math.max(0,Math.min(1,(d-(up?1.55:.35))/kk[o])),k=u*u*(3-2*u);dem[o]=Math.round((Math.min(z,bed+(Math.max(z,lev[o]+.25)-bed)*k)-1800)*250)}}
for(const c of culverts)for(let j=-12;j<=12;j++)for(let q=-12;q<=12;q++){const X=Math.floor(c.e)+q,Y=Math.floor(D-c.n)+j,o=Y*W+X,dx=X+.5-c.e,dy=D-.5-Y-c.n,t=Math.abs(dx*c.rx+dy*c.ry),s=roadDist[o];if(t>10||s>3.4)continue;
  const f=Math.max(0,Math.min(1,(t-3)/6)),raw=rawDem[o]/250+1800,want=c.top+(raw-c.top)*f*f*(3-2*f),side=Math.max(0,Math.min(1,(s-2.1)/1.2)),now=dem[o]/250+1800;dem[o]=Math.round((Math.max(now,want+(now-want)*side)-1800)*250)}
const isUpper=new Uint8Array(W*D);for(const S of streams)if(S.o)for(const [e,n] of S.c)for(let j=-10;j<=10;j++)for(let q=-10;q<=10;q++){const a=Math.floor(e)+q,b=D-1-Math.floor(n)+j;if(a>=0&&b>=0&&a<W&&b<D)isUpper[b*W+a]=1}
const nearCreek=(e,n)=>wetDist[(D-1-Math.floor(n))*W+Math.floor(e)];
const SX=e=>e-W/2, SZ=n=>D/2-n;
const at=(i,j)=>dem[Math.max(0,Math.min(D-1,j))*W+Math.max(0,Math.min(W-1,i))]/250+1800-BASE;
function height(e,n){const x=e-.5,y=D-.5-n,i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j;
  return (at(i,j)*(1-u)+at(i+1,j)*u)*(1-v)+(at(i,j+1)*(1-u)+at(i+1,j+1)*u)*v}
const yAt=(e,n)=>e>1&&n>1&&e<W-1&&n<D-1?height(e,n):anyHeight(SX(e),SZ(n));
const spot=(e,n,up=0)=>V(SX(e),yAt(e,n)+up,SZ(n));

// ---------- hill shadows: for each spot, is the sun above the skyline in its direction?
const FN=500,FS=8,FX=-1550-W/2,FZ=-(4677670-4676070)-D/2;
function anyHeight(x,z){ // metres above BASE anywhere in the 4 km area, scene coordinates
  const e=x+W/2,n=D/2-z;if(e>1&&n>1&&e<W-1&&n<D-1)return at(Math.floor(e),Math.floor(D-n));
  const u=(x-FX)/FS-.5,v=(z-FZ)/FS-.5,i=Math.floor(u),j=Math.floor(v);if(i<0||j<0||i>=FN-1||j>=FN-1)return -1e3;const a=u-i,b=v-j,o=j*FN+i;
  return((far[o]*(1-a)+far[o+1]*a)*(1-b)+(far[o+FN]*(1-a)+far[o+FN+1]*a)*b)/250+1800-BASE}
function mask(x0,z0,w,h,s){const d=new Uint8Array(w*h),t=new THREE.DataTexture(d,w,h,THREE.RedFormat);t.minFilter=t.magFilter=THREE.LinearFilter;t.unpackAlignment=1;
  return{t,box:new THREE.Vector4(x0,z0,w*s,h*s),fill(dir){const hl=Math.hypot(dir.x,dir.z),dx=dir.x/hl,dz=dir.z/hl,tan=dir.y/hl;
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){const x=x0+(i+.5)*s,z=z0+(j+.5)*s,y=anyHeight(x,z)+.6;let hor=-1;for(let r=s*1.5;r<2600&&y+r*tan<170;r*=1.09,r+=s*.4){const k=(anyHeight(x+dx*r,z+dz*r)-y)/r;if(k>hor){hor=k;if(hor>tan+.05)break}}
      const u=Math.max(0,Math.min(1,(tan-hor+.012)/.036));d[j*w+i]=255*u*u*(3-2*u)}t.needsUpdate=true}}}
const nearMask=mask(-W/2,-D/2,small?150:225,small?134:200,small?6:4),farMask=mask(FX,FZ,200,200,20);
const hill={nearMap:{value:nearMask.t},farMap:{value:farMask.t},nearBox:{value:nearMask.box},farBox:{value:farMask.box}};
const CH=THREE.ShaderChunk;
CH.lights_fragment_begin=CH.lights_fragment_begin.replace('getDirectionalLightInfo( directionalLight, directLight );',`getDirectionalLightInfo( directionalLight, directLight );
#ifdef HILL
  directLight.color*=hillLit();
#endif`).replace(/getShadow\( (directionalShadowMap.*?vDirectionalShadowCoord\[ i \]) \) : 1\.0/,'mix( 1.0, getShadow( $1 ), shadowFade( vDirectionalShadowCoord[ i ] ) ) : 1.0');
CH.shadowmap_pars_fragment+=`
float shadowFade(vec4 c){vec2 p=abs(c.xy/c.w-.5)*2.;return 1.-smoothstep(.72,.98,max(p.x,p.y));}
#ifdef HILL
varying vec2 vHill;uniform sampler2D nearMap,farMap;uniform vec4 nearBox,farBox;
float hillLit(){vec2 a=(vHill-nearBox.xy)/nearBox.zw,b=(vHill-farBox.xy)/farBox.zw;vec2 e=min(a,1.-a);float k=smoothstep(0.,.03,min(e.x,e.y));return mix(texture2D(farMap,b).r,texture2D(nearMap,a).r,k);}
#endif
`;
let hillId=0;
function shadeByHills(mt){if(mt.userData.hill||!(mt.isMeshLambertMaterial||mt.isMeshStandardMaterial))return;mt.userData.hill=true;const prev=mt.onBeforeCompile,id='hill'+hillId++;mt.defines={...mt.defines,HILL:''};mt.customProgramCacheKey=()=>id;
  mt.onBeforeCompile=(s,r)=>{prev.call(mt,s,r);Object.assign(s.uniforms,hill);s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nvarying vec2 vHill;').replace('#include <project_vertex>',`#include <project_vertex>
  { vec4 hp=vec4(transformed,1.);
  #ifdef USE_INSTANCING
    hp=instanceMatrix*hp;
  #endif
    vHill=(modelMatrix*hp).xz; }`)}}

// ---------- renderer, light, sky
const renderer=new THREE.WebGLRenderer({canvas:$('c'),antialias:false,powerPreference:'high-performance'});
renderer.setPixelRatio(Math.min(devicePixelRatio,small?1.5:2));
renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
renderer.toneMapping=THREE.AgXToneMapping;
const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(50,1,.4,6000);
scene.fog=new THREE.Fog(0xb9cbd6,7e-5,1);
const sun=new THREE.DirectionalLight(0xffffff,3),hemi=new THREE.HemisphereLight(0xbfd6ee,0x8a7a5c,1.3);
sun.castShadow=true;sun.shadow.mapSize.setScalar(small?2048:4096);sun.shadow.bias=-.0006;sun.shadow.normalBias=.25;sun.shadow.intensity=.85;
scene.add(sun,sun.target,hemi);
const heavens=new Sky(renderer,small),lens=new Lens(renderer,small),skyMat=heavens.mat,sunDir=V(0,1,0);
// ---------- night: cataloged stars and the mapped Milky Way, turned to where they really stand
const heaven=new THREE.Group(),starU={px:{value:1}};heaven.matrixAutoUpdate=false;heaven.visible=false;scene.add(heaven);
{ if(mwTex){mwTex.wrapS=THREE.RepeatWrapping;mwTex.generateMipmaps=false;mwTex.minFilter=THREE.LinearFilter}
  const dome=new THREE.Mesh(new THREE.SphereGeometry(5000,48,32),new THREE.ShaderMaterial({side:THREE.BackSide,depthWrite:false,fog:false,uniforms:{mw:{value:mwTex}},
    vertexShader:'varying vec3 q,w;void main(){q=position;w=mat3(modelMatrix)*position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:`varying vec3 q,w;uniform sampler2D mw;
    float h(vec3 p){p=fract(p*.3183+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
    float n(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z);}
    void main(){vec3 e=normalize(q);float up=max(normalize(w).y,0.),air=1.-exp(-up*7.);
     float g=texture2D(mw,vec2(atan(e.y,e.x)/6.2831853,asin(clamp(e.z,-1.,1.))/3.1415927+.5)).r;
     float f=n(e*14.)*.45+n(e*31.)*.3+n(e*70.)*.25,s=pow(n(e*420.),9.)*1.6+pow(n(e*760.),7.);
     float b=g*mix(.55,1.45,smoothstep(.25,.75,f))*(1.+s*.9);
     vec3 c=mix(vec3(.055,.075,.115),vec3(.017,.026,.055),pow(up,.45)); // faint airglow toward the horizon
     c+=mix(vec3(.50,.58,.80),vec3(1.,.86,.70),smoothstep(.4,1.,g))*b*.8*air;
     gl_FragColor=vec4(c+(h(vec3(gl_FragCoord.xy,1.))-.5)/255.,1.);}`}));
  dome.frustumCulled=false;dome.renderOrder=-2;heaven.add(dome);
  const a=new Uint16Array(bytes(data.stars).buffer),N=a.length/4,pos=new Float32Array(N*3),col=new Float32Array(N*3),mag=new Float32Array(N),C=new THREE.Color();
  for(let i=0;i<N;i++){const r=a[i*4]/65535*Math.PI*2,d=a[i*4+1]/65535*Math.PI-Math.PI/2,bv=a[i*4+3]/1000-.5;pos.set([Math.cos(d)*Math.cos(r)*4900,Math.cos(d)*Math.sin(r)*4900,Math.sin(d)*4900],i*3);mag[i]=a[i*4+2]/1000-2;
    const k=Math.max(0,Math.min(1,(bv+.2)/1.8));C.setRGB(.72+.28*Math.min(1,k*2),.82+.13*Math.min(1,k*2)-.3*Math.max(0,k-.4),1-.62*Math.max(0,k-.15));col.set([C.r,C.g,C.b],i*3)}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(pos,3));g.setAttribute('tint',new THREE.BufferAttribute(col,3));g.setAttribute('mag',new THREE.BufferAttribute(mag,1));
  const stars=new THREE.Points(g,new THREE.ShaderMaterial({transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,fog:false,uniforms:starU,
    vertexShader:`attribute vec3 tint;attribute float mag;varying vec3 c;uniform float px;void main(){float up=max(normalize(mat3(modelMatrix)*position).y,0.),f=pow(2.512,(3.2-mag)*.62);
      gl_PointSize=clamp(1.5+sqrt(f)*1.25,1.7,8.5)*px;c=tint*clamp(.42+f*.42,0.,1.25)*(1.-exp(-up*9.));gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:'varying vec3 c;void main(){float r=length(gl_PointCoord-.5)*2.;gl_FragColor=vec4(c*(smoothstep(.62,.1,r)+.28*smoothstep(1.,.2,r)),1.);}'}));
  stars.frustumCulled=false;stars.renderOrder=-1;heaven.add(stars)}
const sky=new THREE.Mesh(new THREE.SphereGeometry(5000,32,20),skyMat);sky.frustumCulled=false;scene.add(sky);

// ---------- terrain
const NOISE=`float h2(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
 float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y);}`;
const maskU={value:null},G={snow:{value:0},dry:{value:0},straw:{value:new THREE.Color(1,.9,.6)},wash:{value:new THREE.Color(1,1,1)}};
// photo at 1 m a pixel for the ring around the detailed ground: metres from the south-west corner
const MID=[-600,-1000,1700,1500];
function ground(map,detail,ring){
  const m=new THREE.MeshLambertMaterial({map});
  m.onBeforeCompile=s=>{Object.assign(s.uniforms,G,{phC:{value:phC},phN:{value:phN},gMask:maskU});
    s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 wp,wn;attribute vec4 bank;varying vec4 bk;').replace('#include <begin_vertex>','#include <begin_vertex>\nwp=position;wn=normal;bk=bank;');
    if(ring)s.uniforms.midMap={value:midTex};
    s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\nvarying vec3 wp,wn;varying vec4 bk;uniform float snow,dry;uniform vec3 straw,wash;'+(ring?'uniform sampler2D midMap;':'')+'uniform sampler2D gMask;vec2 gBump;float gWet;'+PHG+NOISE)
    .replace('#include <map_fragment>',`#include <map_fragment>
     ${ring?`{vec2 q=vec2((wp.x+${(W/2-MID[0]).toFixed(1)})/${(MID[2]-MID[0]).toFixed(1)},(${(D/2-MID[1]).toFixed(1)}-wp.z)/${(MID[3]-MID[1]).toFixed(1)}),e=min(q,1.-q);diffuseColor.rgb=mix(diffuseColor.rgb,texture2D(midMap,q).rgb,smoothstep(0.,.09,min(e.x,e.y)));}`:''}
     float dist=length(vViewPosition),near=1.-smoothstep(12.,150.,dist);
     float g=vn(wp.xz*1.7)*.4+vn(wp.xz*6.)*.35+vn(wp.xz*21.)*.25;
     vec3 up=normalize(wn);float mixK=smoothstep(.35,.65,vn(wp.xz*.31)*.6+vn(wp.xz*1.1)*.4);
     vec2 q1=wp.xz/2.2,q2=mat2(.8,.6,-.6,.8)*wp.xz/2.9+.37;
     float pl=dot(diffuseColor.rgb,vec3(.3,.6,.1)),pg=smoothstep(.02,.13,(diffuseColor.g-diffuseColor.r)/(pl+.02)+(g-.5)*.08)*(1.-dry),pd=smoothstep(.30,.50,pl+(g-.5)*.22)*.85;
     vec2 gx=dFdx(wp.xz),gy=dFdy(wp.xz);const mat2 r2=mat2(.8,.6,-.6,.8);
     vec3 sm=vec3(.19,.13,.07),sc=vec3(1.),sn=vec3(.5);
     if(near>.01){vec3 c1=vec3(1.),c2=vec3(1.);if(mixK<.99)c1=LYc(q1,pg,pd,gx/2.2,gy/2.2);if(mixK>.01)c2=LYc(q2,pg,pd,r2*gx/2.9,r2*gy/2.9);sc=pow(mix(c1,c2,mixK),vec3(1.12));
       if(near>.15){vec3 sn1=vec3(.5),sn2=vec3(.5);if(mixK<.99)sn1=LYn(q1,pg,pd,gx/2.2,gy/2.2);if(mixK>.01){sn2=LYn(q2,pg,pd,r2*gx/2.9,r2*gy/2.9);sn2.xy=(sn2.xy-.5)*r2+.5;}sn=mix(sn1,sn2,mixK);}}
     vec3 big=texture(phC,vec3(wp.xz/19.,1.),3.5).rgb/phM[1];
     float dk=1.-smoothstep(0.,.16,dot(diffuseColor.rgb,vec3(.3,.6,.1)));diffuseColor.rgb+=vec3(.05,.05,.026)*dk*(.7+.6*g);
     float lum=dot(diffuseColor.rgb,vec3(.3,.6,.1)),veg=smoothstep(.0,.12,(diffuseColor.g-diffuseColor.r)/(lum+.02));
     diffuseColor.rgb=mix(diffuseColor.rgb,(lum*.8+.09)*straw,min(1.,dry*(.6+.6*veg)))*wash;
     diffuseColor.rgb*=mix(vec3(1.),big,.45*(1.-smoothstep(60.,420.,dist)));
     diffuseColor.rgb=mix(diffuseColor.rgb*(1.+(g-.5)*${detail}*near),mix(diffuseColor.rgb,sm,.24)*sc,near*.9);
     { float far1=1.-smoothstep(220.,1500.,dist),n1=vn(wp.xz*1.15+vn(wp.xz*.4)*2.),n2=vn(wp.xz*2.9+7.),n3=vn(wp.xz*.33);
       float tus=smoothstep(.50,.72,n1*.62+n2*.38+(n3-.5)*.22);diffuseColor.rgb*=1.+far1*(1.-near*.65)*(.20-.52*tus*(.6+.8*veg));
       diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.80,.98,.72),tus*far1*.5*(1.-snow)); }
     { vec2 m=(vec2(wp.x,-wp.z)+vec2(${W/2},${D/2}))/vec2(${W}.,${D}.);if(min(min(m.x,m.y),min(1.-m.x,1.-m.y))>0.)diffuseColor.rgb*=1.-.40*texture2D(gMask,vec2(m.x,1.-m.y)).r*(1.-smoothstep(10.,26.,dist))*(1.-snow); }
     float cav=mix(.5,sn.b,near);vec2 bump=(sn.xy-.5)*2.*near;
     float steep=smoothstep(.80,.62,up.y)*(1.-bk.x);
     vec2 gq=wp.xz/2.1;vec3 gc=vec3(.30,.27,.225),gn=vec3(.5),dc=vec3(1.),dn=vec3(.5);
     if(bk.y>.01||bk.z>.55){gc*=phg(gq,3,gx/2.1,gy/2.1);gn=png(gq,3,gx/2.1,gy/2.1);}
     if(bk.z>.55||bk.w>.6){dc=phg(gq*.87,2,gx*.414,gy*.414);dn=png(gq*.87,2,gx*.414,gy*.414);}
     float bankK=smoothstep(.25,.75,bk.y+(g-.5)*.5);diffuseColor.rgb=mix(diffuseColor.rgb,gc*.9,bankK*.9);
     float w=vn(wp.xz*.12)*1.6, y=wp.y+w;
     float bed=vn(vec2(y*2.1,wp.x*.05))*.6+vn(vec2(y*6.5,(wp.x+wp.z)*.12))*.4;
     vec3 tw=pow(abs(up),vec3(4.));tw/=tw.x+tw.y+tw.z;vec3 rt=vec3(1.),wx=dFdx(wp)/3.7,wy=dFdy(wp)/3.7;if(steep>.01){rt=phg(wp.zy/3.7,4,wx.zy,wy.zy)*tw.x+phg(wp.xz/3.7,4,wx.xz,wy.xz)*tw.y+phg(wp.xy/3.7,4,wx.xy,wy.xy)*tw.z;rt=mix(rt,phg(vec2(wp.x+wp.z,wp.y)/13.,4,vec2(wx.x+wx.z,wx.y)*.285,vec2(wy.x+wy.z,wy.y)*.285),.4);rt*=rt;}
     vec3 rock=mix(vec3(.16,.125,.09),vec3(.47,.39,.28),smoothstep(.25,.7,bed));
     diffuseColor.rgb=mix(diffuseColor.rgb,rock*mix(vec3(.75+.5*g),rt,.75),steep*.78);
     float rd=(1.-bk.z)*6.,onRoad=smoothstep(2.05,1.35,rd+(g-.5)*.9);
     float patchy=smoothstep(.36,.62,vn(wp.xz*.21)*.55+vn(wp.xz*.8)*.45),rut=1.-smoothstep(.2,.62,abs(rd-.85));
     float grv=clamp(patchy*.8+.2-rut*.35,0.,1.);vec3 roadC=mix(vec3(.265,.215,.160)*dc,mix(vec3(.265,.225,.175)*dc,gc*.95,.62),grv)*(1.-rut*.14)*(.9+.2*g);roadC=mix(roadC,diffuseColor.rgb,(1.-smoothstep(.1,.45,rd))*.35);
     diffuseColor.rgb=mix(diffuseColor.rgb,roadC,onRoad*.94);
     float gk=max(bankK*.9,onRoad*grv)*near;bump=mix(bump,(dn.xy-.5)*2.,onRoad*near);cav=mix(cav,dn.b,onRoad*near);bump=mix(bump,(gn.xy-.5)*2.,gk*.8);cav=mix(cav,gn.b,gk*.8);
     float td=bk.w*6.,onTrack=smoothstep(1.6,.95,td+(g-.5)*.8)*(1.-onRoad),worn=1.-smoothstep(.22,.6,abs(td-.75));
     diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.30,.25,.185)*dc*(.85+.35*g),onTrack*(.42+.45*worn));
     diffuseColor.rgb*=mix(1.,.45+1.1*cav,.85*near);
     float cover=smoothstep(.50,.74,up.y+(g-.5)*.25-max(up.z,0.)*.22),sk=snow*cover*.97;
     float drift=vn(wp.xz*.55)*.6+vn(wp.xz*2.3)*.25+vn(wp.xz*9.)*.15;
     diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.83,.865,.90)*(.90+.14*drift),sk);bump*=1.-sk*.93;gBump=bump*1.15;gWet=0.;`)
    .replace('#include <normal_fragment_maps>',`{vec3 wN=normalize(normalize(wn)+vec3(gBump.x,0.,gBump.y));normal=normalize((viewMatrix*vec4(wN,0.)).xyz);}`);
  };
  return m;
}
{
  const nx=W,nz=D,pos=new Float32Array(nx*nz*3),nor=new Float32Array(nx*nz*3),uv=new Float32Array(nx*nz*2),bank=new Float32Array(nx*nz*4),idx=[];
  const cl=v=>Math.max(0,Math.min(1,v)),quad=(i,j,s)=>{const a=j*nx+i,c=a+nx*s;idx.push(a,c,a+s,a+s,c,c+s)};
  for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){const q=j*nx+i,w=wetDist[q],u=isUpper[q];
    pos.set([i+.5-W/2,at(i,j),j+.5-D/2],q*3);uv.set([(i+.5)/W,1-(j+.5)/D],q*2);const rd=roadDist[q],off=cl((rd-1.8)/.8);bank.set([Math.max(cl((6-rd)/3),u?cl((11-w)/3):0),off*(u?cl((2.7-w)/.9):cl((2.3-w)/1)),cl(1-rd/6),cl(trackDist[q]/6)],q*4);
    const n=V(at(i-1,j)-at(i+1,j),2,at(i,j-1)-at(i,j+1)).normalize();nor.set([n.x,n.y,n.z],q*3)}
  if(small){const bx=Math.ceil((nx-1)/2),bz=Math.ceil((nz-1)/2),fine=(a,b)=>{if(a<0||b<0||a>=bx||b>=bz)return true;if(a*2+2>nx-1||b*2+2>nz-1)return true;const o=(b*2+1)*nx+a*2+1;return wetDist[o]<8||roadDist[o]<5||trackDist[o]<3.5};
    for(let b=0;b<bz;b++)for(let a=0;a<bx;a++){const i=a*2,j=b*2;if(!fine(a,b)){quad(i,j,2);continue}
      for(let y=0;y<2;y++)for(let x=0;x<2;x++)if(i+x<nx-1&&j+y<nz-1)quad(i+x,j+y,1);
      const mid=(o,p,q)=>pos[o*3+1]=(pos[p*3+1]+pos[q*3+1])/2,o=j*nx+i; // close the seam with a coarser neighbour
      if(!fine(a-1,b))mid(o+nx,o,o+2*nx);if(!fine(a+1,b))mid(o+nx+2,o+2,o+2*nx+2);if(!fine(a,b-1))mid(o+1,o,o+2);if(!fine(a,b+1))mid(o+2*nx+1,o+2*nx,o+2*nx+2)}}
  else for(let j=0;j<nz-1;j++)for(let i=0;i<nx-1;i++)quad(i,j,1);
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(pos,3));g.setAttribute('normal',new THREE.BufferAttribute(nor,3));g.setAttribute('uv',new THREE.BufferAttribute(uv,2));g.setAttribute('bank',new THREE.BufferAttribute(bank,4));g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx),1));
  var land=new THREE.Mesh(g,ground(groundTex,'.75'));land.receiveShadow=true;scene.add(land);
}
{ // the surrounding 4 km, cut away under the detailed area
  const N=500,S=8,x0=-1550-W/2,z0=-(4677670-4676070)-D/2,pos=new Float32Array(N*N*3),uv=new Float32Array(N*N*2),idx=[];
  const X=i=>x0+(i+.5)*S,Z=j=>z0+(j+.5)*S,inside=(i,j)=>Math.abs(X(i))<W/2-2&&Math.abs(Z(j))<D/2-2;
  for(let j=0;j<N;j++)for(let i=0;i<N;i++){const q=j*N+i,edge=Math.abs(X(i))<W/2+6&&Math.abs(Z(j))<D/2+6;pos.set([X(i),far[q]/250+1800-BASE-(edge?1.2:0),Z(j)],q*3);uv.set([(i+.5)/N,1-(j+.5)/N],q*2)}
  for(let j=0;j<N-1;j++)for(let i=0;i<N-1;i++){if(inside(i,j)&&inside(i+1,j)&&inside(i,j+1)&&inside(i+1,j+1))continue;const a=j*N+i;idx.push(a,a+N,a+1,a+1,a+N,a+N+1)}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(pos,3));g.setAttribute('uv',new THREE.BufferAttribute(uv,2));g.setIndex(idx);g.computeVertexNormals();
  var around=new THREE.Mesh(g,ground(aroundTex,'.75',true));scene.add(around);
}

// ---------- small canvas textures
function paint(w,h,f,rx=1,ry=1){const c=document.createElement('canvas');c.width=w;c.height=h;f(c.getContext('2d'),w,h);const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(rx,ry);t.anisotropy=8;return t}
let seed=7;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
const leafTex=(n,len,wid,twig)=>paint(256,256,(c)=>{c.clearRect(0,0,256,256);
  if(twig){c.strokeStyle='#8b8272';c.lineWidth=3;for(let i=0;i<9;i++){c.beginPath();c.moveTo(128,250);c.quadraticCurveTo(128+(i-4)*14,170,128+(i-4)*27,50+rnd()*60);c.stroke()}}
  for(let i=0;i<n;i++){const a=rnd()*6.283,r=Math.sqrt(rnd())*112,x=128+Math.cos(a)*r,y=128+Math.sin(a)*r,l=150+rnd()*105|0;
  c.save();c.translate(x,y);c.rotate(twig?-1.57+(x-128)/150+(rnd()-.5)*.7:rnd()*6.283);c.fillStyle=`rgb(${l},${l},${l*.94|0})`;c.beginPath();c.ellipse(0,0,len*(.7+rnd()*.6),wid,0,0,6.283);c.fill();c.restore()}});
const twigTex=(tone,n)=>paint(256,256,c=>{c.clearRect(0,0,256,256);c.lineCap='round';
  const limb=(x,y,a,l,w)=>{const X=x+Math.cos(a)*l,Y=y+Math.sin(a)*l,v=tone+rnd()*60|0;c.strokeStyle=`rgb(${v},${v*.95|0},${v*.92|0})`;c.lineWidth=w;c.beginPath();c.moveTo(x,y);c.lineTo(X,Y);c.stroke();if(w>1.15)for(let i=0;i<3;i++)limb(x+(X-x)*(.45+rnd()*.55),y+(Y-y)*(.45+rnd()*.55),a+(rnd()-.5)*1.5,l*(.6+rnd()*.25),w*.74)};
  for(let i=0;i<n;i++)limb(128+(i-n/2)*16,250,-1.57+(i-(n-1)/2)*.28,72+rnd()*20,3.6)});
const planks=(base,rows,vary)=>paint(512,512,(c,w,h)=>{const s=h/rows;for(let i=0;i<rows;i++){const d=(rnd()-.5)*vary;c.fillStyle=`rgb(${base.map(v=>v+d|0)})`;c.fillRect(0,i*s,w,s);
  for(let k=0;k<26;k++){c.fillStyle=`rgba(70,40,15,${rnd()*.13})`;c.fillRect(rnd()*w,i*s+rnd()*s,60+rnd()*240,1+rnd()*2)}
  for(let k=0;k<3;k++){c.fillStyle='rgba(60,32,12,.45)';c.beginPath();c.ellipse(rnd()*w,i*s+s*.5,4,2.5,0,0,7);c.fill()}
  const g=c.createLinearGradient(0,i*s,0,(i+1)*s);g.addColorStop(0,'rgba(255,240,200,.18)');g.addColorStop(.7,'rgba(0,0,0,0)');g.addColorStop(1,'rgba(20,10,0,.75)');c.fillStyle=g;c.fillRect(0,i*s,w,s)}});
const metal=(rgb)=>paint(256,64,(c,w,h)=>{c.fillStyle=rgb;c.fillRect(0,0,w,h);for(let i=0;i<8;i++){c.fillStyle='rgba(0,0,0,.33)';c.fillRect(i*32,0,3,h);c.fillStyle='rgba(255,255,255,.28)';c.fillRect(i*32+3,0,3,h)}});
const mat=(o)=>new THREE.MeshStandardMaterial({roughness:.85,...o});
const boardC=paint(1024,256,(c,w,h)=>{const s=128*.68;c.drawImage(logC.image,0,128*3+20,1024,s,0,0,w,h);c.fillStyle='rgba(0,0,0,.35)';c.fillRect(0,0,w,3);c.fillRect(0,h-4,w,4)});
const ribN=paint(256,8,(c,w,h)=>{const d=c.createImageData(w,h),H=x=>{x=((x%128)+128)%128;const a=Math.abs(x-64);return a<9?1:a<20?1-(a-9)/11:(Math.abs(((x+128)%128)-(x<64?28:100))<5?.16:0)};for(let y=0;y<h;y++)for(let x=0;x<w;x++){const n=(H(x-2)-H(x+2))*1.15,l=Math.hypot(n,1),o=(y*w+x)*4;d.data.set([n/l*127+128,128,1/l*127+128,255],o)}c.putImageData(d,0,0)});ribN.colorSpace=THREE.NoColorSpace;
// photographed bark, scaled by the tint already on the trunk
const barky=(m,l,ru,rv,prev)=>{m.defines={...m.defines,USE_UV:'',BARK:l};m.customProgramCacheKey=()=>'bark'+l+ru+rv+(prev?1:0);m.onBeforeCompile=s=>{prev?.(s);s.uniforms.phC={value:phC};s.uniforms.phN={value:phN};s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\n'+PHG).replace('#include <color_fragment>',`#include <color_fragment>
   {vec2 q=vUv*vec2(${ru.toFixed(2)},${rv.toFixed(2)});vec3 b=ph(q,BARK),k=pn(q,BARK);diffuseColor.rgb*=pow(b,vec3(1.25))*(.45+1.1*k.b);}`)};return m};
const logMat=(col,o={})=>{const m=mat({map:logC,normalMap:logN,color:col,roughness:.72,...o});m.userData.uv=[3.3,2.2];m.normalScale.set(.9,.9);
  m.onBeforeCompile=s=>{s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nvarying float vBase;').replace('#include <begin_vertex>','#include <begin_vertex>\nvBase=(modelMatrix*vec4(position,1.)).y-modelMatrix[3].y;');s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\nvarying float vBase;'+NOISE).replace('#include <map_fragment>',`#include <map_fragment>
   {vec2 q=vMapUv*vec2(3.3,2.2);float st=vn(q*vec2(1.3,.7))*.6+vn(q*vec2(6.,2.))*.4;diffuseColor.rgb*=mix(vec3(.62,.58,.55),vec3(1.),smoothstep(-.1,.75,vBase+st*.35));diffuseColor.rgb*=.86+.26*st;}`)};return m};
// uv in metres, so grain and ribs keep their size on every piece
function metreUv(g,[a,b],long){g=g.index?g.toNonIndexed():g;const p=g.attributes.position,uv=new Float32Array(p.count*2);g.computeVertexNormals();const n=g.attributes.normal;g.computeBoundingBox();const s=g.boundingBox.getSize(V()),L=long?(s.x>=s.y&&s.x>=s.z?0:s.y>=s.z?1:2):-1;
  for(let i=0;i<p.count;i++){const P=[p.getX(i),p.getY(i),p.getZ(i)],N=[Math.abs(n.getX(i)),Math.abs(n.getY(i)),Math.abs(n.getZ(i))],k=N[0]>N[1]&&N[0]>N[2]?0:N[1]>N[2]?1:2;let [u,v]=k===0?[2,1]:k===1?[0,2]:[0,1];if(v===L)[u,v]=[v,u];uv[i*2]=P[u]/a+(long?s.x*3.7:0);uv[i*2+1]=P[v]/b}
  g.setAttribute('uv',new THREE.BufferAttribute(uv,2));return g}
const flow={value:0},ice={value:0};
function rockShape(detail,k){ // a weathered boulder: smooth sides, a few broken faces, flatter than tall
  let g=new THREE.IcosahedronGeometry(1,detail);g.deleteAttribute('uv');g.deleteAttribute('normal');g=mergeVertices(g,1e-3);const p=g.attributes.position;
  const cuts=[...Array(7)].map((_,i)=>{const a=k*1.7+i*2.4,y=Math.sin(i*1.9+k)*.8,r=Math.sqrt(1-y*y);return[Math.cos(a)*r,y,Math.sin(a)*r,.70+.2*Math.abs(Math.sin(i*3.1+k*2))]});
  for(let i=0;i<p.count;i++){let x=p.getX(i),y=p.getY(i),z=p.getZ(i),r=1+.13*Math.sin(x*2.3+k)*Math.cos(z*2.1-k)+.07*Math.sin(y*5.1+x*3.7+k*2)+.035*Math.sin(x*9.+z*7.3+k)*Math.cos(y*8.);
    for(const [a,b,c,d] of cuts){const t=x*a+y*b+z*c;if(t*r>d)r=d/t+(r-d/t)*.22}p.setXYZ(i,x*r,y*r*.68,z*r)}
  g.computeVertexNormals();return g}
const stone=mt=>{mt.onBeforeCompile=s=>{Object.assign(s.uniforms,{ice,phC:{value:phC},phN:{value:phN}});s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 rP,rN;').replace('#include <project_vertex>',`#include <project_vertex>
  { vec4 rp=vec4(transformed,1.);vec3 rn=objectNormal;
  #ifdef USE_INSTANCING
    rp=instanceMatrix*rp;rn=mat3(instanceMatrix)*rn;
  #endif
    rP=(modelMatrix*rp).xyz;rN=normalize(mat3(modelMatrix)*rn); }`);
  s.fragmentShader=s.fragmentShader.replace('#include <common>',`#include <common>
  varying vec3 rP,rN;uniform float ice;${PHG}${NOISE}
  vec3 tph(vec3 p,vec3 w,int l){return ph(p.zy,l)*w.x+ph(p.xz,l)*w.y+ph(p.xy,l)*w.z;}vec3 tpn(vec3 p,vec3 w,int l){return pn(p.zy,l)*w.x+pn(p.xz,l)*w.y+pn(p.xy,l)*w.z;}
  float tri(vec3 p,vec3 w){return vn(p.zy)*w.x+vn(p.xz+17.)*w.y+vn(p.xy+41.)*w.z;}`).replace('#include <color_fragment>',`#include <color_fragment>
  vec3 rw=pow(abs(normalize(rN)),vec3(3.));rw/=rw.x+rw.y+rw.z;float a1=tri(rP*2.3,rw),a2=tri(rP*7.,rw),a3=tri(rP*23.,rw),a4=tri(rP*61.,rw),rh=a1*.35+a2*.3+a3*.22+a4*.13;vec3 rq=rP*1.1,rs=pow(tph(rq,rw,5),vec3(1.35)),rk=tpn(rq,rw,5);
  float band=vn(vec2(rP.y*9.+a1*2.,rP.x*.4));
  diffuseColor.rgb*=.62+.55*rh+.28*band;diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.55,.5,.46),smoothstep(.56,.40,a2*.6+a3*.4)*.6);
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.33,.36,.20),smoothstep(.60,.74,a1*.55+a3*.45)*smoothstep(.1,.7,rN.y)*.55);`)
  .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
  { vec3 dx=dFdx(-vViewPosition),dy=dFdy(-vViewPosition);float k=.05*(1.-smoothstep(6.,45.,length(vViewPosition)));vec3 r1=cross(dy,normal),r2=cross(normal,dx);float det=dot(dx,r1);
    normal=normalize(abs(det)*normal-k*sign(det)*(dFdx(rh)*r1+dFdy(rh)*r2)); }
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.86,.89,.94),ice*smoothstep(.35,.6,normalize(rN).y));`)};return mt};

// ---------- buildings, sized from the lidar roof points
const capM=mat({color:0x465040,metalness:.25,roughness:.45}),built=new THREE.Group(),drifts=[];scene.add(built);
const snowMat=new THREE.MeshStandardMaterial({color:0xe9eff6,roughness:.95});
function box(g,w,h,d,x,y,z,m,ry=0,rx=0){let q=new THREE.BoxGeometry(w,h,d);if(m.userData.uv)q=metreUv(q,m.userData.uv,m.userData.long);const b=new THREE.Mesh(q,m);b.position.set(x,y,z);b.rotation.set(rx,ry,0);b.castShadow=b.receiveShadow=true;g.add(b);return b}
// profile = roof cross-section [north offset, height above floor]; walls and roof are extruded along the ridge
function house(L,prof,over,wall,gable,roof,overEave=.3){
  const g=new THREE.Group(),n=prof.length,first=prof[0],last=prof[n-1];
  const shp=new THREE.Shape();shp.moveTo(first[0],-1.2);prof.forEach(p=>shp.lineTo(p[0],p[1]-.06));shp.lineTo(last[0],-1.2);
  const ends=gable.userData.uv?metreUv(new THREE.ShapeGeometry(shp),gable.userData.uv):new THREE.ShapeGeometry(shp);
  for(const s of[-1,1]){const m=new THREE.Mesh(ends,gable);m.material.side=THREE.DoubleSide;m.rotation.y=Math.PI/2;m.position.x=s*(L/2-.035);m.castShadow=m.receiveShadow=true;g.add(m)}
  // half-round log siding: every course is its own curved strip, so logs shade and line up like real ones
  const top=x=>{for(let i=1;i<n;i++)if(x<=prof[i][0])return prof[i-1][1]+(prof[i][1]-prof[i-1][1])*(x-prof[i-1][0])/(prof[i][0]-prof[i-1][0]);return last[1]},H=.27,pk=Math.max(...prof.map(p=>p[1])),pos=[],nor=[],uv=[],K=7;
  const course=(o,ux,uz,len,y,h,k)=>{const nx=uz,nz=-ux,row=(k*5+(ux?1:3))%8,off=k*.377+(ux?0:.5);for(let s=0;s<K;s++){const q=[0,1].map(d=>{const a=(s+d)/K,t=(a*2-1)*1.18;return[a*h,.07*(Math.cos(t)-Math.cos(1.18))/(1-Math.cos(1.18)),Math.sin(t)*.82,Math.cos(t*.75),(row+.02+.96*a)/8]}),v=(e,c)=>{const b=e*len/2;pos.push(o[0]+ux*b+nx*c[1],y+c[0],o[1]+uz*b+nz*c[1]);nor.push(nx*c[3],c[2]*.8,nz*c[3]);uv.push((e*len/2)/3.3+off,c[4])};for(const [e,c] of[[-1,q[0]],[1,q[1]],[1,q[0]],[-1,q[0]],[-1,q[1]],[1,q[1]]])v(e,c)}};
  for(let y=-1.2,k=0;y<pk-.05;y+=H,k++){for(const [p,s] of[[first,-1],[last,1]]){const h=Math.min(H,p[1]-y);if(h>.05)course([0,-p[0]],s*1,0,L+.1,y,h,k)}
    // gable courses stop where the roof line crosses them
    let lo=first[0],hi=last[0],ym=y+H*.98;if(ym>top(lo)){while(lo<0&&top(lo)<ym)lo+=.02;while(hi>0&&top(hi)<ym)hi-=.02}if(hi-lo>.1)for(const s of[-1,1])course([s*L/2,-(lo+hi)/2],0,s,hi-lo+.1,y,Math.min(H,pk-y-.04),k+3)}
  {const q=new THREE.BufferGeometry();q.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));q.setAttribute('normal',new THREE.Float32BufferAttribute(nor,3));q.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));wall.side=THREE.DoubleSide;for(const p of[first,last])box(g,L-.1,p[1]+1.1,.06,0,(p[1]-1.3)/2,-p[0]+(p===first?-.07:.07),wall);const b=new THREE.Mesh(q,wall);b.receiveShadow=true;g.add(b)}
  for(let i=0;i<n-1;i++){let [a,b]=[prof[i].slice(),prof[i+1].slice()];const ext=(p,q)=>{const l=Math.hypot(p[0]-q[0],p[1]-q[1]);return[p[0]+(p[0]-q[0])/l*overEave,p[1]+(p[1]-q[1])/l*overEave]};
    if(i===0)a=ext(a,b);if(i===n-2)b=ext(b,a);
    const l=Math.hypot(b[0]-a[0],b[1]-a[1]);box(g,L+over*2,.07,l+.03,0,(a[1]+b[1])/2,-(a[0]+b[0])/2,roof,0,Math.atan2(b[1]-a[1],b[0]-a[0]));
    const t=Math.atan2(b[1]-a[1],b[0]-a[0]);drifts.push(box(g,L+over*2-.05,.07,l-.02,0,(a[1]+b[1])/2+.065*Math.cos(t),-(a[0]+b[0])/2-.065*Math.sin(t)*-1,snowMat,0,t))}
  for(const s of[-1,1])for(let i=0;i<n-1;i++){const a=prof[i],b=prof[i+1],l=Math.hypot(b[0]-a[0],b[1]-a[1]),t=Math.atan2(b[1]-a[1],b[0]-a[0]);box(g,.035,.17,l+(i===0||i===n-2?overEave:0)+.02,s*(L/2+over+.005),(a[1]+b[1])/2-.05-(i===0||i===n-2?overEave/2*Math.abs(Math.sin(t)):0),-(a[0]+b[0])/2-(i===0?-1:i===n-2?1:0)*overEave/2*Math.cos(t),capM,0,t)}
  {let k=0;prof.forEach((p,i)=>{if(p[1]>prof[k][1])k=i});for(const s of[-1,1]){const q=prof[k+s]||prof[k],t=Math.atan2(prof[k][1]-q[1],Math.abs(prof[k][0]-q[0]));box(g,L+over*2+.03,.025,.2,0,prof[k][1]+.062-.1*Math.sin(t),-prof[k][0]-s*.095,capM,0,-s*t)}}
  return g}
const olive=mat({color:0x59634d,normalMap:ribN,metalness:.25,roughness:.42}),oliveCabin=olive;olive.userData.uv=[.46,1];
const grime=(m,k)=>{m.onBeforeCompile=s=>{s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 gP;').replace('#include <project_vertex>','#include <project_vertex>\ngP=(modelMatrix*vec4(transformed,1.)).xyz;');s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\nvarying vec3 gP;'+NOISE).replace('#include <map_fragment>',`#include <map_fragment>
   {vec2 a=vec2(gP.x+gP.z,gP.y);float n=vn(a*vec2(1.7,.9))*.45+vn(a*vec2(9.,1.6))*.33+vn(a*vec2(31.,27.))*.22;diffuseColor.rgb*=mix(vec3(1.),mix(vec3(.70,.65,.56),vec3(1.04),smoothstep(.18,.62,n)),${k.toFixed(2)});}`)};return m};
const white=grime(mat({color:0xd9d8d2,roughness:.45}),.32),dark=mat({color:0x0b0e13,roughness:.07,metalness:0,envMapIntensity:1.6}),conc=grime(mat({color:0x9a968b}),1),wood=mat({color:0xa0714a,map:boardC,roughness:.8}),black=mat({color:0x2a2a2a});
wood.userData.uv=[2.4,.16];wood.userData.long=true;const DEG=Math.PI/180,pane=dark.clone(),lamps=new THREE.Group();lamps.visible=false;
{ // shed and garage: 10.2 x 8.0 m footprint of the roof, ridge 4.7 m, eaves 2.5 m
  const wall=logMat(0xe0b489),gab=wall;
  const g=house(9.4,[[-3.6,2.55],[0,4.72],[3.6,2.55]],.4,wall,gab,olive,.4);
  const y0=1885.93-BASE;g.position.set(SX(393.5),y0,SZ(420.93));g.rotation.y=-10*DEG;built.add(g);
  box(g,9.6,1.5,7.5,0,-.55,0,conc);
  // solar: three columns of four on the south slope, toward the east end
  const pitch=Math.atan2(2.17,3.6);
  for(let c=0;c<3;c++)for(let r=0;r<4;r++){const s=.75+r*.62,y=4.72-s*Math.sin(pitch)+.13,z=s*Math.cos(pitch)+.05;
    const X=-.1+c*1.62;box(g,1.24,.05,.55,X,y,z,mat({color:0xc9ccd0,metalness:.5,roughness:.4}),0,pitch);box(g,1.17,.06,.48,X,y+.006,z,dark,0,pitch)}
  // west end, facing the cabin (from the family): a big white garage door, with a walk-in door to its left. Sizes are standard ones
  { const X=-4.7,gz=0,gw=3.66,gh=2.62,y1=.12,steel=grime(mat({color:0xd6d3ca,roughness:.5}),.35),trim=grime(mat({color:0xdcd9d0,roughness:.6}),.35),knob=mat({color:0x8d8a84,metalness:.9,roughness:.3}),rub=mat({color:0x1b1b1b});
    for(let r=0;r<4;r++){const h=gh/4,y=y1+h*(r+.5);box(g,.10,h-.012,gw,X-.06,y,gz,steel);for(let c=0;c<4;c++){const z=gz-gw/2+gw/4*(c+.5);box(g,.02,h*.62,gw/4*.80,X-.113,y,z,steel);box(g,.02,h*.44,gw/4*.68,X-.125,y,z,steel)}}
    box(g,.09,.04,gw,X-.065,y1+.01,gz,rub);box(g,.05,.03,.16,X-.14,y1+.42,gz,knob);
    for(const s of[-1,1])box(g,.17,gh+.14,.13,X-.06,y1+gh/2+.05,gz+s*(gw/2+.065),trim);box(g,.18,.15,gw+.30,X-.06,y1+gh+.075,gz,trim);
    const dz=-2.82,dw=.71,dh=2.06;box(g,.12,dh,dw,X-.05,y1+dh/2,dz,trim);for(const [y,h] of[[.46,.62],[1.02,.30],[1.62,.62]])for(const s of[-1,1])box(g,.02,h,.225,X-.115,y1+y,dz+s*.152,steel);
    for(const s of[-1,1])box(g,.17,dh+.1,.10,X-.06,y1+dh/2+.05,dz+s*(dw/2+.05),trim);box(g,.18,.11,dw+.22,X-.06,y1+dh+.055,dz,trim);
    const k=new THREE.Mesh(new THREE.SphereGeometry(.034,14,10),knob);k.position.set(X-.17,y1+.95,dz+.285);g.add(k);box(g,.05,.06,.06,X-.13,y1+.95,dz+.285,knob);box(g,.45,.7,.92,X-.32,y1-.39,dz,conc)}
  // deck and railing on the north side
  box(g,9.4,.14,2.3,0,.5,-4.85,wood);drifts.push(box(g,9.3,.16,2.1,0,.64,-4.85,snowMat));for(const x of[-4.6,-2.3,0,2.3,4.6]){box(g,.1,1.9,.1,x,.35,-5.95,wood)}
  box(g,9.4,.08,.1,0,1.3,-5.95,wood);box(g,9.4,.06,.06,0,.9,-5.95,wood);for(const x of[-4.65,4.65]){box(g,.1,.08,2.2,x,1.3,-4.9,wood);box(g,.06,.06,2.2,x,.9,-4.9,wood)}
  box(g,.95,2.05,.06,.4,1.55,-3.76,wood);for(const x of[-2.6,2.9]){box(g,1.3,1.1,.05,x,1.8,-3.75,white);box(g,1.1,.9,.06,x,1.8,-3.77,dark)}
  for(const [x,h] of[[4.3,7.55],[-2.9,7.2]]){const p=new THREE.Mesh(new THREE.CylinderGeometry(.035,.045,h,8),black);p.position.set(x,h/2,-.35);p.castShadow=true;g.add(p)}
}
{ // cabin: gambrel roof, 9.3 x 4.5 m, ridge 3.6 m
  const wall=logMat(0xddaf84),gab=wall;
  const g=house(9,[[-2.1,2.2],[-1.55,3.05],[0,3.6],[1.55,3.05],[2.1,2.2]],.15,wall,gab,oliveCabin,.12);
  g.position.set(SX(376.68),1885.11-BASE,SZ(428.04));g.rotation.y=-8*DEG;built.add(g);
  const S=2.19;box(g,1.05,2,.07,-.1,1.05,S,mat({color:0xb8323f,roughness:.6}));for(const x of[-.68,.48])box(g,.07,2.1,.08,x,1.05,S,mat({color:0xe0b679}));
  for(const x of[-2.3,1.9]){box(g,1.2,1.05,.07,x,1.45,S,black);box(g,1.02,.88,.09,x,1.45,S,white);for(const k of[-.24,.24])box(g,.4,.7,.11,x+k,1.45,S,pane)}
  for(const x of[-2.2,1.9]){const l=new THREE.PointLight(0xffa85a,9,15,1.8);l.position.set(x,1.35,S+.9);lamps.add(l)}g.add(lamps);
  box(g,.05,.62,.5,4.58,2.65,0,white);box(g,.06,.48,.36,4.59,2.65,0,pane);
  const lite=grime(mat({color:0xb9bfb6,roughness:.4}),.5);for(const x of[-1.0,2.0]){box(g,.62,.08,1.05,x,2.64,1.9,lite,0,Math.atan2(.85,.55))}
  const pine=mat({color:0xcf9a66,map:boardC});pine.userData.uv=[2.4,.16];pine.userData.long=true;[[-4.9,.3],[-4.3,1.0],[-3.7,.6],[-2.2,.5],[-1.4,.9]].forEach(([x,z],i)=>{for(let k=0;k<3;k++)box(g,2.6,.07,.16,x+k*.1,.06+k*.07,2.9+z,pine,.25*(i%3-1))});
}
{ // woodpile, scorched log and flagstones west of the cabin, from the December photo; exact spot is a guess
  const bark=barky(mat({map:paint(256,128,(c,w,h)=>{c.fillStyle='#8d8272';c.fillRect(0,0,w,h);for(let i=0;i<150;i++){c.fillStyle=`rgba(${rnd()<.5?'40,32,24':'190,180,160'},${rnd()*.4})`;c.fillRect(rnd()*w,rnd()*h,1.5+rnd()*3,14+rnd()*60)}})}),7,1,1),
    cut=mat({map:paint(64,64,(c,w)=>{c.fillStyle='#d9b574';c.fillRect(0,0,w,w);c.strokeStyle='rgba(120,78,34,.5)';for(let r=4;r<32;r+=5){c.beginPath();c.arc(32,32,r,0,7);c.stroke()}})});
  const pale=mat({color:0xc9b48c}),grey=mat({map:paint(256,512,(c,w,h)=>{c.fillStyle='#a9a7a4';c.fillRect(0,0,w,h);for(let i=0;i<220;i++){c.fillStyle=`rgba(${rnd()<.6?'70,64,60':'215,212,208'},${rnd()*.4})`;c.fillRect(rnd()*w,rnd()*h,1+rnd()*2,30+rnd()*150)}
      const g=c.createRadialGradient(150,410,20,150,410,95);g.addColorStop(0,'#0b0a09');g.addColorStop(.8,'#14110f');g.addColorStop(1,'rgba(20,17,15,0)');c.fillStyle=g;c.fillRect(0,0,w,h)})});
  const put=(geo,m,p,rot)=>{const o=new THREE.Mesh(geo,m);o.position.copy(p);o.rotation.set(...rot);o.castShadow=o.receiveShadow=true;built.add(o)};
  const kinds=[.075,.1,.13,.17].map(r=>new THREE.CylinderGeometry(r*.9,r,1,10));
  for(let k=0;k<120;k++){const u=(rnd()+rnd()-1)*2.9,v=(rnd()+rnd()-1)*1.5,top=1.15*Math.max(0,1-(u/3)**2-(v/1.6)**2),y=.1+rnd()*top,l=.7+rnd()*1.5,o=new THREE.Mesh(kinds[k%4],[k%5?bark:pale,cut,cut]);
    o.scale.y=l;o.position.copy(spot(363.5+u,436.3+v,y));o.rotation.set(Math.PI/2+(rnd()-.5)*.45,0,Math.PI/2+(rnd()-.5)*(k%3?.8:2.6),'YXZ');o.castShadow=o.receiveShadow=true;built.add(o)}
  put(new THREE.BoxGeometry(.2,2.6,.06),wood,spot(363.8,436.6,1.35),[.2,.3,.75]);
  { const g=new THREE.CylinderGeometry(.27,.36,6.2,20,8);const a=spot(360.4,435.4,.3),b=spot(358.6,429.4,.27),o=new THREE.Mesh(g,[grey,cut,grey]);o.position.copy(a).add(b).multiplyScalar(.5);o.quaternion.setFromUnitVectors(V(0,1,0),b.clone().sub(a).normalize());o.castShadow=o.receiveShadow=true;built.add(o)}
  const tone=[0xb5a57c,0xa8936c,0xa87258,0xc2b797,0x8f8a76];
  for(let k=0;k<46;k++){const n=5+k%3,s=new THREE.Shape();for(let i=0;i<n;i++){const t=(i+rnd()*.5)/n*6.283,r=.16+rnd()*.3;i?s.lineTo(Math.cos(t)*r*1.2,Math.sin(t)*r):s.moveTo(Math.cos(t)*r*1.2,Math.sin(t)*r)}
    const g=new THREE.ExtrudeGeometry(s,{depth:.07+rnd()*.07,bevelEnabled:false});put(g,mat({color:tone[k%5],flatShading:true}),spot(357+(rnd()-.5)*2.6,431.8+(rnd()-.5)*5.4,.03),[-Math.PI/2+(rnd()-.5)*.25,(rnd()-.5)*.2,rnd()*6])}
}
{ const e=402.1,n=420.8; // one 1,000 gallon propane tank, length and position from the aerial photo
  const t=new THREE.Mesh(new THREE.CapsuleGeometry(.52,3.86,10,24),white);t.rotation.set(Math.PI/2,0,5*DEG);t.position.copy(spot(e,n,.86));t.castShadow=t.receiveShadow=true;built.add(t);
  const lid=new THREE.Mesh(new THREE.CylinderGeometry(.2,.2,.22,16),white);lid.position.copy(spot(e,n,1.44));lid.castShadow=true;built.add(lid);
  for(const k of[-1.25,1.25])box(built,.85,.5,.18,SX(e)+k*.09,height(e,n)+.16,SZ(n)+k,conc)}

// ---------- trees and brush, one per lidar crown
const plants=new THREE.Group();scene.add(plants);
function crown(cards,sz,yLo,yHi,dome,cone){const cells=dome; // cards facing outward in lumpy clusters, shaded with crown-shaped normals
  const gs=[],lumps=[...Array(7)].map((_,i)=>{const a=i*2.39996,y=(i+.5)/7;return V(Math.cos(a)*(.62-.42*y),yLo+(yHi-yLo)*(.16+.72*y),Math.sin(a)*(.62-.42*y))});
  for(let i=0;i<cards;i++){const q=new THREE.PlaneGeometry(sz,sz),a=i*2.39996;let c;
    if(cone){const y=(i+.5)/cards,r=(1-y)*.62;c=V(Math.cos(a)*r,yLo+(yHi-yLo)*y,Math.sin(a)*r);q.scale(1.15-y*.85,.5,1)}
    else if(dome)c=V(Math.cos(a)*.26,.42+.12*(i%2),Math.sin(a)*.26);
    else{const l=lumps[i%7],u=rnd()*6.283,v=rnd()*2-1,r=.3*Math.sqrt(1-v*v);c=V(l.x+Math.cos(u)*r,l.y+v*.1,l.z+Math.sin(u)*r)}
    q.rotateX(cone?-.55:(rnd()-.5)*(dome?.35:1.3));q.rotateY(dome||cone?-a+Math.PI/2+(rnd()-.5)*1.1:rnd()*6.283);
    const p=q.attributes.position,n=q.attributes.normal,col=new Float32Array(12),off=new Float32Array(12);
    for(let k=0;k<4;k++){off.set([p.getX(k),p.getY(k),p.getZ(k)],k*3);const v=V(p.getX(k)+c.x,(p.getY(k)*.5+c.y-(yLo+yHi)/2)*1.6,p.getZ(k)+c.z).normalize();v.y=v.y*.7+.5;v.normalize();n.setXYZ(k,v.x,v.y,v.z);
      const s=.5+.62*Math.max(0,Math.min(1,(c.y+p.getY(k)*.4-yLo)/(yHi-yLo)));col.set([s,s,s],k*3);p.setXYZ(k,c.x,c.y,c.z)}
    if(cells){const uv=q.attributes.uv;for(let k=0;k<4;k++)uv.setXY(k,(uv.getX(k)+i%2)*.5,(uv.getY(k)+((i>>1)%2))*.5)}q.setAttribute('color',new THREE.BufferAttribute(col,3));q.setAttribute('off',new THREE.BufferAttribute(off,3));gs.push(q)}
  return mergeGeometries(gs)}
// keep each leaf card in proportion however tall or thin the plant is
const squareCards=s=>{s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nattribute vec3 off;').replace('#include <begin_vertex>','#include <begin_vertex>\nfloat rx=length(instanceMatrix[0].xyz),ry=length(instanceMatrix[1].xyz);transformed+=off*vec3(1.,min(1.25,pow(rx/ry,.8)),1.);if(distance(instanceMatrix[3].xyz,lodC)<lodR)transformed=vec3(0.,-9.,0.);').replace('#include <common>','#include <common>\nuniform vec3 lodC;uniform float lodR;')};
// close-up cards: offsets are in metres, so divide the plant's own scale back out
const metreCards=s=>{s.uniforms.wind=wind;s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nattribute vec3 off;uniform float wind;').replace('#include <begin_vertex>','#include <begin_vertex>\nfloat rx=length(instanceMatrix[0].xyz),ry=length(instanceMatrix[1].xyz),sz=.60*pow(max(rx,.5),.55);transformed+=off*sz/vec3(rx,ry,rx);float sw=sin(wind*1.9+instanceMatrix[3].x+position.y*6.)*.5+sin(wind*4.3+position.x*9.+instanceMatrix[3].z)*.3;transformed.xz+=sw*.03*(position.y+off.y*.2)/rx;')};
const frost={value:0},rows=[],lodC={value:V(0,1e5,0)},wind={value:0};
function sow(list,geo,cast,tint,close){
  const lodR={value:0},build=(geo,n,shape,LEAF)=>{const m=new THREE.MeshLambertMaterial({map:LEAF,alphaTest:.45,side:THREE.DoubleSide,vertexColors:true,alphaToCoverage:true});m.defines={LEAFY:''};
  m.onBeforeCompile=s=>{s.uniforms.lodC=lodC;s.uniforms.lodR=lodR;shape(s);s.uniforms.frost=frost;s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\nuniform float frost;').replace('#include <color_fragment>','#include <color_fragment>\ndiffuseColor.rgb=mix(diffuseColor.rgb,vec3(.82,.87,.93),frost*smoothstep(.72,1.08,vLift));').replace('#include <common>','#include <common>\nvarying float vLift;').replace('#include <normal_fragment_begin>','vec3 normal=normalize(vNormal);vec3 nonPerturbedNormal=normal;');
    s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nvarying float vLift;').replace('#include <begin_vertex>','#include <begin_vertex>\nvLift=color.r;')};
  const mesh=new THREE.InstancedMesh(geo,m,n);
  const d=new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking,map:LEAF,alphaTest:.4,side:THREE.DoubleSide});d.customProgramCacheKey=()=>'plant'+(shape===squareCards?1:shape===metreCards?2:3);d.onBeforeCompile=s=>{s.uniforms.lodC=lodC;s.uniforms.lodR=lodR;shape(s)};mesh.customDepthMaterial=d;
  mesh.castShadow=cast;mesh.receiveShadow=true;mesh.frustumCulled=false;plants.add(mesh);return{mesh,set(t){m.map=d.map=t;m.needsUpdate=d.needsUpdate=true}}};
  const M=new THREE.Matrix4(),q=new THREE.Quaternion(),up=V(0,1,0),P=list.map(([e,no])=>spot(e,no,-.05)),place=(i)=>{const [,,h,r]=list[i];q.setFromAxisAngle(up,i*1.7);return M.compose(P[i],q,V(r,h,r))};
  const far=build(geo,list.length,squareCards,LEAF);list.forEach((_,i)=>far.mesh.setMatrixAt(i,place(i)));
  const o={mesh:far.mesh,list,tint,set(t,n){far.set(t);near.forEach(k=>k.leaf.set(n||t));}};
  // the nearest plants swap to a full model; the shader hides their distant stand-ins
  const near=(close?.kinds||[]).map(k=>{const leaf=build(k.leaves,close.cap,close.solid?solidCards:metreCards,LEAF);let wd=null;if(k.wood){wd=new THREE.InstancedMesh(k.wood,close.bark,close.cap);const wdD=new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking});wdD.onBeforeCompile=woodR;wd.customDepthMaterial=wdD;wd.castShadow=wd.receiveShadow=true;wd.frustumCulled=false;plants.add(wd)}return{leaf,wd}});
  if(close)o.near=(c,season)=>{const R2=close.R*close.R,L=[];for(let i=0;i<P.length;i++){const p=P[i],x=p.x-c.x,z=p.z-c.z,y=p.y-c.y,d=x*x+y*y+z*z;if(d<R2)L.push([d,i])}
    let r=close.R;const cap=close.cap*near.length*.85;if(L.length>cap){L.sort((a,b)=>a[0]-b[0]);L.length=cap|0;r=Math.sqrt(L[L.length-1][0])+1e-3}lodR.value=r;const n=near.map(()=>0);
    for(const [,i] of L){let k=i%near.length;for(let t=0;t<near.length&&n[k]>=close.cap;t++)k=(k+1)%near.length;if(n[k]>=close.cap)continue;const {leaf,wd}=near[k],j=n[k]++;place(i);leaf.mesh.setMatrixAt(j,M);leaf.mesh.setColorAt(j,tint(season,list[i],i));if(wd){wd.setMatrixAt(j,M);wd.setColorAt(j,DUN)}}
    near.forEach(({leaf,wd},k)=>{leaf.mesh.count=n[k];leaf.mesh.position.y=far.mesh.position.y;leaf.mesh.instanceMatrix.needsUpdate=true;if(leaf.mesh.instanceColor)leaf.mesh.instanceColor.needsUpdate=true;if(wd){wd.count=n[k];wd.instanceMatrix.needsUpdate=true;if(wd.instanceColor)wd.instanceColor.needsUpdate=true}})};
  rows.push(o);return o}
const woodR=s=>{s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nattribute vec3 off;').replace('#include <begin_vertex>','#include <begin_vertex>\nfloat rx=length(instanceMatrix[0].xyz),ry=length(instanceMatrix[1].xyz);transformed+=off*(1.2+ry)/vec3(rx,ry,rx);')};
const solidCards=s=>{s.uniforms.wind=wind;s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nattribute vec3 off;uniform float wind;').replace('#include <begin_vertex>','#include <begin_vertex>\ntransformed.xz+=(sin(wind*2.3+instanceMatrix[3].x*.7)*.6+sin(wind*5.1+instanceMatrix[3].z))*.012*position.y;')};
const WHITE=new THREE.Color(.72,.70,.65),DUN=new THREE.Color(.25,.22,.18);
const atGate=(e,n)=>data.gates.some(([a,b])=>Math.hypot(e-(a[0]+b[0])/2,n-(a[1]+b[1])/2)<5.5);
const dry=p=>!(p[2]<2.5&&atGate(p[0],p[1]))&&roadAt(p[0],p[1])>(p[2]>1.8?1.9:2.2)&&(nearCreek(p[0],p[1])>(p[2]>1.8?2.6+Math.min(2,p[3]):1.7)||nearCreek(p[0],p[1])===undefined);
const read=(b64,keep)=>{const raw=bytes(b64),dv=new DataView(raw.buffer);return Array.from({length:Math.floor(raw.length/9*keep)},(_,i)=>{const o=i*9;return[dv.getUint16(o,true)/70,dv.getUint16(o+2,true)/70,raw[o+4]/7,raw[o+5]/40,raw[o+6]/255,raw[o+7]/255,raw[o+8]/255]}).filter(dry).filter(p=>!data.gates.some(([a,b])=>Math.hypot(p[0]-(a[0]+b[0])/2,p[1]-(a[1]+b[1])/2)<6)&&(p[2]>3||roadAt(p[0],p[1])>2)).map(p=>{const d=roadAt(p[0],p[1]);if(d<7&&p[3]>d-1.1)p[3]=Math.max(p[3]*.55,Math.min(p[3],d-1.1));if(d<7&&data.gates.some(([a,b])=>Math.hypot(p[0]-(a[0]+b[0])/2,p[1]-(a[1]+b[1])/2)<11))p[3]=Math.min(p[3],Math.max(.7,(d-2.3)*.8));return p})};
const TX=textures(small,leafImg),LEAF=TX.far,SAGE=TX.sage,TWIG=twigTex(175,3),OLDGRASS=0&&paint(128,128,c=>{c.clearRect(0,0,128,128);for(let i=0;i<46;i++){const v=150+rnd()*100|0,x=64+(rnd()-.5)*60;c.strokeStyle=`rgb(${v},${v},${v*.9|0})`;c.lineWidth=1.6+rnd()*1.6;c.beginPath();c.moveTo(x,128);c.quadraticCurveTo(x+(rnd()-.5)*20,70,x+(rnd()-.5)*70,10+rnd()*60);c.stroke()}});
const RGB=(r,g,b)=>new THREE.Color(r,g,b),pick=(i,n)=>((i*7919)%997)/997*n;
const TREE={spring:[RGB(.46,.40,.36),RGB(.50,.43,.36),RGB(.42,.42,.27)],summer:[RGB(.15,.23,.07),RGB(.19,.27,.09),RGB(.23,.29,.11)],fall:[RGB(.62,.40,.06),RGB(.70,.50,.10),RGB(.55,.24,.05),RGB(.48,.13,.05),RGB(.38,.36,.10)],'late fall':[RGB(.47,.43,.41),RGB(.53,.49,.46),RGB(.50,.41,.33)],winter:[RGB(.47,.43,.41),RGB(.53,.49,.46)]};
const LOW={spring:[RGB(.60,.62,.48),RGB(.36,.27,.25)],summer:[RGB(.62,.66,.50),RGB(.27,.36,.14)],fall:[RGB(.62,.59,.44),RGB(.50,.30,.10)],'late fall':[RGB(.46,.44,.33),RGB(.42,.26,.23)],winter:[RGB(.33,.33,.27),RGB(.30,.24,.22)]};
const TUFT={spring:[RGB(.42,.36,.20),RGB(.27,.33,.12)],summer:[RGB(.36,.36,.17),RGB(.45,.40,.22)],fall:[RGB(.55,.42,.20),RGB(.48,.36,.17)],'late fall':[RGB(.62,.46,.20),RGB(.50,.38,.21)],winter:[RGB(.52,.42,.26),RGB(.46,.38,.25)]};
const col=RGB(1,1,1),vary=i=>.82+pick(i*3+1,.36);
// a few trees stay green, as in the November photo; the darkest crowns in the aerial photo are used, which is a guess
const allTrees=read(data.trees,1),lumOf=p=>p[4]+p[5]+p[6],tall=allTrees.filter(p=>p[2]>3).map(lumOf).sort((a,b)=>a-b),cut=tall[Math.floor(tall.length*.14)];
const isPine=(p,i)=>p[2]>3&&lumOf(p)<cut&&pick(i*5+2,1)<.55,pines=allTrees.filter(isPine).map((p,i)=>[p[0],p[1],p[2],p[2]*(.22+pick(i,.16))+.3,...p.slice(4)]);
// birch: most trees between the cabin and the road, as the family describes it
const roadLine=[[205,400],[205,490],[235,540],[280,570],[345,585],[440,600],[560,610],[640,612],[720,585]];
const isBirch=(p,i)=>{const [e,n]=p;if(e<206||e>720||n<(e<330?385:438)||pick(i*11+5,1)>.88)return false;
  for(let k=2;k<roadLine.length;k++){const [a,b]=[roadLine[k-1],roadLine[k]];if(e<=b[0])return n<a[1]+(b[1]-a[1])*Math.max(0,(e-a[0])/(b[0]-a[0]))}return n<490};
const BIRCH={spring:[RGB(.52,.44,.36),RGB(.42,.42,.27)],summer:[RGB(.22,.31,.09),RGB(.26,.34,.12)],fall:[RGB(.74,.56,.09),RGB(.80,.62,.14),RGB(.62,.55,.13)],'late fall':[RGB(.50,.44,.40),RGB(.54,.46,.38)],winter:[RGB(.50,.45,.42),RGB(.54,.49,.45)]};
const PINE=leafTex(900,7,1.6,false),barkM=barky(mat({color:0xffffff}),6,1,3,woodR),q4=small?.45:1;
const pineRow=sow(pines,crown(small?26:48,1.0,.08,1,false,true),true,(s,p,i)=>col.copy(i%2?RGB(.10,.17,.09):RGB(.13,.17,.08)).multiplyScalar(vary(i)),{R:90,cap:small?14:40,solid:true,kinds:[1,2].map(k=>({leaves:conifer(300*q4|0,k)}))});
const leafTrees=allTrees.filter((p,i)=>!isPine(p,i));leafTrees.forEach((p,i)=>p[7]=isBirch(p,i));
const treeRow=sow(leafTrees,crown(small?24:64,.95,.2,.97,false),true,(s,p,i)=>{const t=(p[7]?BIRCH:TREE)[s];return col.copy(t[Math.floor(pick(i,t.length))]).multiplyScalar(vary(i))},{R:small?45:80,cap:small?22:75,bark:barkM,kinds:[1,2,3].map(k=>leafy(980*q4|0,k))});
const lowRow=sow(read(data.shrubs,small?.5:1),crown(small?4:6,1.25,0,1,true),true,(s,p,i)=>{const green=p[5]>p[4]*1.0&&p[2]>.8;return col.copy(LOW[s][green?1:0]).multiplyScalar(vary(i))},{R:small?24:42,cap:small?260:900,solid:true,kinds:[1,2].map(k=>({leaves:bush(small?14:26,k)}))});
// filler too small for lidar: grass and low sage around the cabin, kept off bare dirt and the drive
const px=(()=>{const c=document.createElement('canvas');c.width=W;c.height=D;const x=c.getContext('2d',{willReadFrequently:true});x.drawImage(groundTex.image,0,0,W,D);const d=x.getImageData(0,0,W,D).data;return(e,n)=>{const o=((D-1-Math.floor(n))*W+Math.floor(e))*4;return[d[o]/255,d[o+1]/255,d[o+2]/255]}})();
const grass=[],lowSage=[];
for(let k=0,N=small?26000:80000;k<N;k++){const a=rnd()*6.283,r=5+Math.pow(rnd(),.75)*165,e=400+Math.cos(a)*r,n=405+Math.sin(a)*r;if(e<3||n<3||e>W-3||n>D-3)continue;
  if((e>355&&e<367.5&&n>428.5&&n<438.5)||(e>386&&e<405&&n>414&&n<428)||(e>370&&e<383&&n>422&&n<432))continue;if(nearCreek(e,n)<2.6||roadAt(e,n)<2.3||atGate(e,n))continue;const c=px(e,n),l=(c[0]+c[1]+c[2])/3;if(l>.60-rnd()*.12)continue;
  if(rnd()<.24)lowSage.push([e,n,.3+rnd()*.45,.3+rnd()*.4,...c]);else grass.push([e,n,.18+rnd()*.3,.22+rnd()*.25,...c])}
// brush past the edge of the lidar model, set on the dark spots in the photo so the hillside doesn't stop at a line
const beyond=[];{const c=document.createElement('canvas'),w=c.width=MID[2]-MID[0],h=c.height=MID[3]-MID[1],x=c.getContext('2d',{willReadFrequently:true});x.drawImage(midTex.image,0,0,w,h);const d=x.getImageData(0,0,w,h).data;
  for(let k=0,N=small?26000:64000;k<N;k++){const e=-330+rnd()*1560,n=-420+rnd()*1540;if(e>-1&&n>-1&&e<W+1&&n<D+1)continue;const o=((h-1-Math.floor(n-MID[1]))*w+Math.floor(e-MID[0]))*4,r=d[o]/255,g=d[o+1]/255,b=d[o+2]/255,l=(r+g+b)/3;if(l>.36+rnd()*.05)continue;const s=.7+rnd()*.9+(l<.24?1.2*rnd():0);beyond.push([e,n,s,s*(.7+rnd()*.35),r,g,b])}}
const beyondRow=sow(beyond,crown(small?4:6,1.25,0,1,true),!small,(s,p,i)=>col.copy(LOW[s][p[4]+p[5]+p[6]<.75?1:0]).multiplyScalar(vary(i)));
const sageRow=sow(lowSage,crown(5,1.25,0,1,true),true,(s,p,i)=>col.copy(LOW[s][0]).multiplyScalar(vary(i)),{R:small?20:36,cap:small?200:700,solid:true,kinds:[3,4].map(k=>({leaves:bush(small?12:22,k)}))});
const tuftRow=sow(grass,crown(3,1.5,0,1,true),false,(s,p,i)=>col.copy(TUFT[s][i%2]).multiplyScalar(vary(i)));
{ const M=new THREE.Matrix4(),q=new THREE.Quaternion(),up=V(0,1,0);
  const stems=(list,per,m,thick)=>{const g=new THREE.CylinderGeometry(.35,1,1,7,3,true);g.translate(0,.5,0);const mesh=new THREE.InstancedMesh(g,m,list.length*per);let k=0;
    list.forEach(([e,n,h,r],i)=>{for(let s=0;s<per;s++){const a=i*1.7+s*2.1,lean=per>1?.09+.05*((i+s)%3):0,t=(.03+h*thick)*(1-.18*s),d=per>1?.16+h*.012:0;
      q.setFromUnitVectors(up,V(Math.cos(a)*lean,1,Math.sin(a)*lean).normalize());M.compose(spot(e,n,-.2).add(V(Math.cos(a)*d,0,Math.sin(a)*d)),q,V(t,h*(.86-.07*s),t));mesh.setMatrixAt(k++,M)}});
    mesh.castShadow=true;mesh.frustumCulled=false;plants.add(mesh)};
  const land2=new Float32Array(W*D),mk=new Uint8Array(W*D*4);
  { const veto=(e,n)=>(e>355&&e<367.5&&n>428.5&&n<438.5)||(e>385&&e<399.6&&n>416&&n<426)||(e>371.6&&e<381.8&&n>425&&n<431.2)||(e>401&&e<403.4&&n>418&&n<423.6);
    for(let j=0;j<D;j++)for(let i=0;i<W;i++){const o=j*W+i,e=i+.5,n=D-.5-j,[r,g,b]=px(e,n),l=(r+g+b)/3,gr=Math.max(0,Math.min(1,(g-r)*9+.35)),bare=Math.max(0,Math.min(1,(.66-l)/.2)),k=Math.min(1,Math.max(0,(Math.min(roadDist[o]-1.9,trackDist[o]-.9))/.8))*Math.min(1,Math.max(0,(wetDist[o]-1.9)/.6));land2[o]=at(i,j);
      mk[o*4]=veto(e,n)?0:255*bare*(.6+.4*gr)*k;mk[o*4+1]=255*Math.min(1,.25+.75*gr*(wetDist[o]<12?1.2:.8));mk[o*4+2]=255*gr;mk[o*4+3]=255}}
  const hT=new THREE.DataTexture(land2,W,D,THREE.RedFormat,THREE.FloatType);hT.needsUpdate=true;const mT=new THREE.DataTexture(mk,W,D);mT.minFilter=mT.magFilter=THREE.LinearFilter;mT.needsUpdate=true;maskU.value=mT;
  var gU={gH:{value:hT},gM:{value:mT},gC:{value:groundTex},gEye:{value:V()},gA:{value:RGB(.1,.15,.04)},gB:{value:RGB(.4,.34,.17)},gLand:{value:new THREE.Vector2(W,D)},gTall:{value:1},gBlue:{value:1},wind},blades=new THREE.Group();
  blades.add(grassField({n:small?12000:72000,size:small?18:30,blades:small?6:9,height:.25,wide:.0036,inner:0,seed:5,U:gU}));if(!small)blades.add(grassField({n:62000,size:110,blades:5,height:.28,wide:.0095,inner:11,seed:9,U:gU}));plants.add(blades);
  const bark=paint(128,512,(c,w,h)=>{c.fillStyle='#cfc9ba';c.fillRect(0,0,w,h);for(let i=0;i<90;i++){c.fillStyle=`rgba(52,44,38,${.25+rnd()*.6})`;c.fillRect(rnd()*w,rnd()*h,8+rnd()*34,1.5+rnd()*4)}for(let i=0;i<9;i++){c.fillStyle='#3a322c';c.beginPath();c.ellipse(rnd()*w,rnd()*h,9,6,0,0,7);c.fill()}});
  stems(leafTrees.filter(p=>!p[7]),1,barky(mat({color:0x9a8f7c}),6,1.5,5),.012);
  stems(leafTrees.filter(p=>p[7]),3,barky(mat({map:bark}),6,1,4),.008);}

// ---------- creek and boundaries
{ const pos=[],uv=[],dep=[],idx=[],c=creekPath,K=8;for(const S of streams){const c=S.c,w=S.w,o=pos.length/3;let run=0;c.forEach(([e,n,l],i)=>{const a=c[Math.max(0,i-1)],b=c[Math.min(c.length-1,i+1)],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy)||1;if(i)run+=Math.hypot(e-c[i-1][0],n-c[i-1][1]);
    for(let k=0;k<=K;k++){const s=(k/K*2-1)*w,E=e-dy/len*s,N=n+dx/len*s,y=l-BASE-.08;pos.push(SX(E),y,SZ(N));uv.push(s,run);dep.push(y-height(E,N),Math.abs(s)/w);
      if(i&&k){const q=o+i*(K+1)+k;idx.push(q-K-2,q-K-1,q-1,q-1,q-K-1,q)}}})}
  var mainWater=(creekPath.length-1)*K*6;
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setAttribute('dep',new THREE.Float32BufferAttribute(dep,2));g.setIndex(idx);g.setAttribute('normal',new THREE.Float32BufferAttribute(pos.map((_,k)=>k%3===1?1:0),3));
  const m=new THREE.MeshStandardMaterial({color:0x3f6468,roughness:.06,metalness:0,envMapIntensity:.8,side:THREE.DoubleSide,transparent:true,depthWrite:false});m.defines={USE_UV:''};
  m.onBeforeCompile=s=>{Object.assign(s.uniforms,{flow,ice,phC:{value:phC},phN:{value:phN}});s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nattribute vec2 dep;varying vec2 vDep;varying vec3 vW;').replace('#include <begin_vertex>','#include <begin_vertex>\nvDep=dep;vW=(modelMatrix*vec4(position,1.)).xyz;');s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\nvarying vec2 vDep;varying vec3 vW;uniform float flow,ice;'+PHG+NOISE+`
   float rif(vec2 p){return smoothstep(.50,.78,vn(vec2(p.x*.7+3.,p.y*.23))*.7+vn(vec2(p.x*2.1,p.y*.8))*.3);}
   float wave(vec2 p){vec2 d=vec2(vn(p*vec2(1.3,.7)+vec2(0.,-flow*.35)),vn(p*vec2(1.1,.6)+vec2(9.,-flow*.3)))-.5;p+=d*.9;float r=rif(p);
     return (vn(vec2(p.x*1.6,p.y*.8-flow*.9))*.42+vn(vec2(p.x*3.7+p.y*.9,p.y*1.7-flow*1.7))*.30)*(.55+.45*r)+(vn(vec2(p.x*8.-p.y*2.6,p.y*4.6-flow*3.4))*.18+vn(vec2(p.x*17.+p.y*5.,p.y*11.-flow*6.))*.10)*(.25+1.1*r);}`)
   .replace('#include <color_fragment>',`#include <color_fragment>
   float far=smoothstep(4.,38.,length(vViewPosition));float wv=wave(vUv),edge=1.-clamp(vDep.x/.27,0.,1.);
   diffuseColor.a=smoothstep(.0,.09,vDep.x+(wv-.5)*.05)*(1.-smoothstep(.8,1.,vDep.y));
   vec2 rfr=vec2(wave(vUv+vec2(.07,0.))-wv,wave(vUv+vec2(0.,.07))-wv)*.34;vec2 bq=vW.xz/1.7+rfr;
   vec3 bedC=vec3(.44,.375,.28)*pow(ph(bq,3),vec3(1.1))*(.35+1.1*pn(bq,3).b);float dp=max(vDep.x,0.);
   float ca=1.-abs(vn(vUv*vec2(5.,3.5)+rfr*7.+vec2(0.,-flow*.8))*2.-1.);bedC*=.72+.75*pow(ca,5.)*exp(-dp*3.);
   vec3 deep=diffuseColor.rgb*.55;diffuseColor.rgb=mix(deep,bedC*exp(-dp*vec3(2.6,1.5,2.0)),exp(-dp*1.7));
   float rf=rif(vUv),foam=smoothstep(.60,.80,wv+.22*rf)*rf;foam*=smoothstep(.35,.65,vn(vUv*vec2(26.,16.)-vec2(0.,flow*7.)));
   diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.66,.70,.69),foam*.6);
   diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.80,.86,.92),ice*smoothstep(.25,.6,edge+vn(vUv*1.3)*.4-.2));`)
   .replace('#include <lights_fragment_end>',`{ vec3 vd=normalize(vViewPosition),rd=(vec4(reflect(-vd,normal),0.)*viewMatrix).xyz;float az=atan(rd.x,rd.z),top=.42+.30*vn(vec2(az*3.1+vW.x*.05,vW.z*.05))+.16*vn(vec2(az*13.,rd.y*9.)),op=smoothstep(top-.12,top+.10,rd.y);radiance*=mix(vec3(.13,.17,.08),vec3(1.1),op);}
   #include <lights_fragment_end>`)
   .replace('#include <normal_fragment_begin>',`vec3 nW=normalize(vec3(wave(vUv+vec2(.06,0.))-wave(vUv-vec2(.06,0.)),.62+far*1.1,wave(vUv+vec2(0.,.06))-wave(vUv-vec2(0.,.06))));
   vec3 normal=normalize((viewMatrix*vec4(nW,0.)).xyz);vec3 nonPerturbedNormal=normal;`)};
  var creek=new THREE.Mesh(g,m);creek.receiveShadow=true;scene.add(creek);
  // rocks in and beside the water
  const rg=rockShape(small?1:3,3);
  const N=small?1800:5200,rm=new THREE.InstancedMesh(rg,stone(mat({color:0xffffff})),N),M=new THREE.Matrix4(),q=new THREE.Quaternion(),tone=[[.42,.38,.31],[.50,.45,.36],[.36,.34,.31],[.45,.33,.27]];
  for(let k=0;k<N;k++){const p=c[Math.floor(rnd()*(c.length-1))],a=rnd()*6.283,d=rnd()<.22?rnd()*.9:.8+rnd()*1.2,e=p[0]+Math.cos(a)*d,n=p[1]+Math.sin(a)*d,s=(.08+Math.pow(rnd(),3)*.34)*(roadAt(e,n)<2.8?0:1);
    q.setFromEuler(new THREE.Euler(rnd()*.5,rnd()*6.283,rnd()*.5));M.compose(spot(e,n,s*.2),q,V(s*(1+rnd()*.5),s,s));rm.setMatrixAt(k,M);const t=tone[k%4],v=.75+rnd()*.5;rm.setColorAt(k,new THREE.Color(t[0]*v,t[1]*v,t[2]*v))}
  rm.castShadow=rm.receiveShadow=true;rm.frustumCulled=false;var rocks=rm;scene.add(rocks)}
{ // corrugated steel culverts with loose rock around each end
  const steel=mat({color:0x9a9d9c,metalness:.45,roughness:.5,side:THREE.DoubleSide}),dark=new THREE.MeshBasicMaterial({color:0x070807}),rg=rocks.geometry,N=90,rm=new THREE.InstancedMesh(rg,stone(mat({color:0xffffff})),N),M=new THREE.Matrix4(),q=new THREE.Quaternion();let k=0;
  for(const c of culverts){const cos=Math.abs(c.ux*c.ry-c.uy*c.rx),half=Math.min(5.2,3.85/Math.max(.6,cos)),pr=[];for(let i=0;i<=half*2/.05;i++)pr.push(new THREE.Vector2(c.rad+(i%3===0?.018:i%3===1?.005:-.008),i*.05-half));
    const ax=V(c.ux,0,-c.uy),y=c.lev-BASE+c.rad-.3*c.rad/.48,g=new THREE.Group(),pipe=new THREE.Mesh(new THREE.LatheGeometry(pr,28),steel);pipe.castShadow=pipe.receiveShadow=true;g.add(pipe);
    for(const s of[-1,1]){const d=new THREE.Mesh(new THREE.CircleGeometry(c.rad*.985,28),dark);d.position.y=s*(half-.22);d.rotation.x=-s*Math.PI/2;g.add(d)}
    g.quaternion.setFromUnitVectors(V(0,1,0),ax);g.position.set(SX(c.e),y,SZ(c.n));built.add(g);
    for(const s of[-1,1])for(let i=0;i<(c.main?30:15);i++){const a=(rnd()*1.16-.08)*Math.PI,d=c.rad*1.12+.16+rnd()*(c.main?.8:.45),lat=Math.cos(a)*d,h=Math.max(-c.rad*.7,Math.sin(a)*d),z=(c.main?.1:.07)+Math.pow(rnd(),2)*(c.main?.15:.1),b=s*(half-.5-rnd()*.7);
      const e=c.e+c.ux*b-c.uy*lat,n=c.n+c.uy*b+c.ux*lat;q.setFromEuler(new THREE.Euler(rnd(),rnd()*6,rnd()));M.compose(V(SX(e),Math.min(y+h,Math.max(height(e,n)+.1,y-c.rad*.5)),SZ(n)),q,V(z*1.3,z,z));rm.setMatrixAt(k,M);const v=.7+rnd()*.4;rm.setColorAt(k++,new THREE.Color(.44*v,.40*v,.34*v))}}
  rm.count=k;rm.castShadow=rm.receiveShadow=true;rm.frustumCulled=false;built.add(rm)}
{ // four-strand barbed wire: steel T-posts with a wooden post every fifth
  const steelM=mat({color:0x4d5a48}),wood=mat({color:0x8a7a66}),tg=new THREE.BoxGeometry(.045,1.45,.045),wg=new THREE.CylinderGeometry(.065,.075,1.6,7),tp=[],wp=[],wire=[],barb=[];
  for(const f of data.fences){let last=null;f.forEach(([e,n],i)=>{if(nearCreek(e,n)<1.8)return;const p=spot(e,n);(i%5===0||i===f.length-1?wp:tp).push(p);
      if(last)for(const h of[.32,.6,.88,1.18]){wire.push(last.x,last.y+h,last.z,p.x,p.y+h,p.z);const L=last.distanceTo(p),k=Math.floor(L/.3);for(let b=1;b<k;b++){const t=b/k,x=last.x+(p.x-last.x)*t,y=last.y+h+(p.y-last.y)*t,z=last.z+(p.z-last.z)*t,a=rnd()*6.28,c=Math.cos(a)*.022,d=Math.sin(a)*.022;barb.push(x-c,y-d,z-c,x+c,y+d,z+c)}}
      last=p})}
  const M=new THREE.Matrix4();for(const [g,mt,l,h] of[[tg,steelM,tp,.62],[wg,wood,wp,.66]]){const o=new THREE.InstancedMesh(g,mt,l.length);l.forEach((p,i)=>{M.makeRotationY(i*1.3);M.setPosition(p.x,p.y+h,p.z);o.setMatrixAt(i,M)});o.castShadow=o.receiveShadow=true;o.frustumCulled=false;built.add(o)}
  // green tube gates between wooden posts
  const green=mat({color:0x2c6b3a,roughness:.45,metalness:.25}),steelC=mat({color:0x77797a,metalness:.5,roughness:.5}),Y=V(0,1,0),tube=(A,B,r,mt)=>{const d=B.clone().sub(A),o=new THREE.Mesh(new THREE.CylinderGeometry(r,r,d.length(),8),mt);o.position.copy(A).addScaledVector(d,.5);o.quaternion.setFromUnitVectors(Y,d.normalize());o.castShadow=o.receiveShadow=true;built.add(o)};
  for(const [p,q] of data.gates){const P=spot(...p),Q=spot(...q),d=Q.clone().sub(P);let lift=.12;for(let t=0;t<=1;t+=.05)lift=Math.max(lift,height(p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t)+.1-(P.y+d.y*t));
    for(const c of[P,Q]){const o=new THREE.Mesh(new THREE.CylinderGeometry(.115,.13,2.2,12),wood);o.position.copy(c);o.position.y+=.72+lift*.5;o.castShadow=o.receiveShadow=true;built.add(o)}
    const L=Math.hypot(d.x,d.z),a=(s,h)=>P.clone().addScaledVector(d,s/L).add(V(0,lift+h,0)),s0=.24,s1=L-.26;
    for(const h of[0,.19,.38,.6,.86,1.15])tube(a(s0,h),a(s1,h),h===0||h===1.15?.027:.021,green);
    for(const s of[s0,s1])tube(a(s,-.02),a(s,1.17),.027,green);for(const k of[.25,.5,.75])tube(a(s0+(s1-s0)*k,0),a(s0+(s1-s0)*k,1.15),.016,green);
    for(const h of[.19,.95])tube(a(.09,h),a(s0,h),.018,steelC);tube(a(s1,.86),a(L-.08,.9),.012,steelC)}
  const upTo=(mt,d)=>{mt.onBeforeCompile=s=>{s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nvarying float vEye;').replace('#include <project_vertex>','#include <project_vertex>\nvEye=length(mvPosition.xyz);');s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\nvarying float vEye;').replace('#include <color_fragment>','#include <color_fragment>\ndiffuseColor.a*=1.-smoothstep('+(d*.35).toFixed(1)+','+d.toFixed(1)+',vEye);')};mt.customProgramCacheKey=()=>'wire'+d;return mt};
  for(const [l,d] of[[wire,110],[barb,16]]){const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(l,3));built.add(new THREE.LineSegments(g,upTo(new THREE.LineBasicMaterial({color:0x6b6660,transparent:true,opacity:.85,depthWrite:false}),d)))}}
// waterfall where the upper creek meets the main one, with fallen trees across it (the family's description; the details are a guess)
const falls=new THREE.Group(),curtain=new THREE.Group();scene.add(falls);falls.add(curtain);
{ const wm=new THREE.MeshStandardMaterial({color:0xdfeaec,roughness:.35,transparent:true,side:THREE.DoubleSide,depthWrite:false});wm.defines={USE_UV:''};
  wm.onBeforeCompile=s=>{Object.assign(s.uniforms,{flow});s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\nuniform float flow;'+NOISE).replace('#include <color_fragment>',`#include <color_fragment>
   float st=vn(vec2(vUv.x*7.,vUv.y*1.1-flow*3.2))*.55+vn(vec2(vUv.x*17.,vUv.y*2.4-flow*4.6))*.45;
   diffuseColor.rgb=mix(vec3(.42,.55,.58),vec3(.95,.98,1.),smoothstep(.25,.7,st));
   diffuseColor.a=smoothstep(.16,.52,st+.35*(1.-abs(vUv.x)))*smoothstep(-.85,.1,vUv.y)*smoothstep(1.,.72,abs(vUv.x)+.25*vn(vec2(vUv.y*2.-flow*2.,vUv.x*3.)));`)};
  const sheet=(a,b,w,out)=>{const dx=b[0]-a[0],dy=b[1]-a[1],l=Math.hypot(dx,dy),ux=dx/l,uy=dy/l,pos=[],uv=[],nor=[],idx=[],nx=10,ny=20,H=a[2]-b[2];
    for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){const lead=j<4,t=lead?0:(j-3)/(ny-3),s=i/nx*2-1,f=lead?(j-3)*.3:out*Math.sqrt(t)+.06*Math.sin(i*2.1)*Math.min(1,t*4),W=w*(1+.2*t);pos.push(SX(a[0]+ux*f-uy*s*W),a[2]-BASE+.04-H*t,SZ(a[1]+uy*f+ux*s*W));uv.push(s,lead?(j-3)*.3:t*H);nor.push(ux,.5,-uy)}
    for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){const o=j*(nx+1)+i;idx.push(o,o+nx+1,o+1,o+1,o+nx+1,o+nx+2)}
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setAttribute('normal',new THREE.Float32BufferAttribute(nor,3));g.setIndex(idx);const o=new THREE.Mesh(g,wm);o.receiveShadow=true;curtain.add(o)};
  const F=fallPath;for(const [i,w,out] of[[4,1.05,1.2],[6,1.1,1.15],[9,1.1,1.15]]){sheet(F[i],F[i+1],w,out);sheet(F[i],F[i+1],w*.7,out+.18)}
  sheet(F[11],F[12],.8,1.8);
  // snow settles on whatever faces up
  var cap=mt=>{mt.onBeforeCompile=s=>{Object.assign(s.uniforms,{ice});s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\nuniform float ice;').replace('#include <normal_fragment_maps>','#include <normal_fragment_maps>\ndiffuseColor.rgb=mix(diffuseColor.rgb,vec3(.86,.89,.94),ice*smoothstep(.35,.6,(vec4(normal,0.)*viewMatrix).y));')};return mt};
  // ledges: stacked, broken layers of rock behind each drop, then boulders at the sides and in the pools
  const rg=rocks.geometry,kinds=[1,2,3].map(k=>({g:rockShape(small?4:6,k*2.1),l:[]})),M=new THREE.Matrix4(),q=new THREE.Quaternion();let k=0;
  const put=(e,n,y,sx,sy,sz,yaw,tilt,v)=>{q.setFromEuler(new THREE.Euler((rnd()-.5)*tilt,yaw,(rnd()-.5)*tilt));kinds[k++%3].l.push([M.clone().compose(V(SX(e),y,SZ(n)),q,V(sx,sy,sz)),new THREE.Color(.47*v,.42*v,.35*v)])};
  const boulder=(e,n,y,s,v=.8+rnd()*.35)=>put(e,n,y,s*(1+rnd()*.45),s*(.9+rnd()*.5),s*(.9+rnd()*.3),rnd()*6.283,.6,v);
  for(const i of[4,6,9]){const a=F[i],b=F[i+1],dx=b[0]-a[0],dy=b[1]-a[1],l=Math.hypot(dx,dy),ux=dx/l,uy=dy/l,yaw=Math.atan2(ux,uy),H=a[2]-b[2];
    for(let h=-.1;h<H-.22;h+=.24)for(let s=-2.5;s<=2.5;s+=.62){const o=s+(rnd()-.5)*.4,back=(Math.abs(o)<1.15?-.12:.42)+.34*(1-h/H)-Math.max(0,Math.abs(o)-1.2)*.3+(rnd()-.5)*.2,e=a[0]+ux*back-uy*o,n=a[1]+uy*back+ux*o;put(e,n,b[2]-BASE+h+rnd()*.06,.52+rnd()*.3,.2+rnd()*.09,.5+rnd()*.2,-yaw+(rnd()-.5)*.5,.12,Math.abs(o)<1.1?.5+rnd()*.14:.72+rnd()*.3)}
    for(let j=0;j<26;j++){const side=rnd()<.5?-1:1,d=1.7+rnd()*1.7,t=rnd()*1.9-.3,e=a[0]-uy*side*d+ux*t,n=a[1]+ux*side*d+uy*t;boulder(e,n,height(e,n)+.03,.2+Math.pow(rnd(),2)*.55)}}
  for(let j=0;j<70;j++){const p=F[6+Math.floor(rnd()*8)],a=rnd()*6.283,d=.9+rnd()*2,e=p[0]+Math.cos(a)*d,n=p[1]+Math.sin(a)*d;boulder(e,n,height(e,n)+.02,.1+Math.pow(rnd(),2)*.36)}
  for(const {g,l} of kinds){const rm=new THREE.InstancedMesh(g,stone(mat({color:0xffffff})),l.length);l.forEach(([m,c],i)=>{rm.setMatrixAt(i,m);rm.setColorAt(i,c)});rm.castShadow=rm.receiveShadow=true;rm.frustumCulled=false;falls.add(rm)}
  // fallen trunks: [from e,n,up, to e,n,up, radius, birch?, root plate?]
  const skin=(base,marks,horiz)=>cap(mat({map:paint(128,512,(c,w,h)=>{c.fillStyle=base;c.fillRect(0,0,w,h);for(let i=0;i<120;i++){c.fillStyle=marks+(.2+rnd()*.5)+')';horiz?c.fillRect(rnd()*w,rnd()*h,8+rnd()*30,1.5+rnd()*4):c.fillRect(rnd()*w,rnd()*h,1+rnd()*3,20+rnd()*70)}})}));
  const birch=skin('#d9d3c4','rgba(52,44,38,',1),grey=skin('#7d7468','rgba(38,31,25,',0),cut=mat({color:0xb89a6c}),soil=cap(mat({color:0x3f3022,flatShading:true})),up=V(0,1,0);
  const bar=(A,B,r0,r1,m)=>{const d=B.clone().sub(A),o=new THREE.Mesh(new THREE.CylinderGeometry(r1,r0,d.length(),9),[m,cut,cut]);o.position.copy(A).addScaledVector(d,.5);o.quaternion.setFromUnitVectors(up,d.normalize());o.castShadow=o.receiveShadow=true;falls.add(o)};
  for(const [e,n,u,E,N2,U,r,b,root] of[[318.6,529.6,.35,309.3,532.6,.35,.19,1,1],[320.2,528.6,.35,318.3,538.4,.35,.23,0,1],[308.9,535.2,.4,317.4,536.4,.3,.17,1,0],[319.6,533.4,.3,317.4,542.4,.35,.2,0,0],[306,533.4,.3,307.9,542.6,.35,.15,1,1],[310.9,533.4,.35,315.4,534.5,.4,.12,1,0],[304.8,539.6,.3,309.3,536.8,.3,.13,0,0]]){
    const A=spot(e,n,u),B=spot(E,N2,U),d=B.clone().sub(A),m=b?birch:grey;bar(A,B,r,r*.5,m);const dir=d.clone().normalize();
    for(let i=0;i<9;i++){const t=.3+rnd()*.68,P=A.clone().addScaledVector(d,t),v=V(rnd()-.5,rnd()*.9-.1,rnd()-.5).normalize().addScaledVector(dir,.7).normalize();bar(P,P.clone().addScaledVector(v,.35+rnd()*1.3),r*.28,r*.08,m)}
    if(root){const o=new THREE.Mesh(rg,soil);o.position.copy(A);o.quaternion.setFromUnitVectors(up,dir);o.scale.set(r*3.6,r*1.5,r*3.6);o.castShadow=o.receiveShadow=true;falls.add(o);for(let i=0;i<9;i++){const v=V(rnd()-.5,rnd()-.5,rnd()-.5).normalize().addScaledVector(dir,-.35).normalize();bar(A,A.clone().addScaledVector(v,r*(3.5+rnd()*2.5)),r*.25,r*.06,grey)}}}
}
const lines=new THREE.Group();scene.add(lines);
const ghosts=[],drape=(line,step=2)=>{const o=[];for(let i=1;i<line.length;i++){const [a,b]=[line[i-1],line[i]],n=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/step));for(let k=0;k<n;k++)o.push([a[0]+(b[0]-a[0])*k/n,a[1]+(b[1]-a[1])*k/n])}o.push(line.at(-1));return o};
// a line of constant thickness on screen, lying on the ground; where brush or a rise hides it, it shows faintly
function strip(line,px,color,into,{up=.3,ghost=.38,step=2}={}){const g=new LineGeometry();g.setPositions(drape(line,step).flatMap(([e,n])=>[SX(e),yAt(e,n)+up,SZ(n)]));
  const add=(o,ord)=>{const m=new LineMaterial({color,linewidth:px,fog:false,toneMapped:false,...o}),l=new Line2(g,m);l.frustumCulled=false;l.renderOrder=ord;into.add(l);return l};
  if(ghost){const l=add({transparent:true,opacity:ghost,depthTest:false,depthWrite:false},4);if(ghost<.8){l.userData.full=ghost;ghosts.push(l)}}if(ghost<1)add({polygonOffset:true,polygonOffsetFactor:-3,polygonOffsetUnits:-6},5);return g}
const dropLines=g=>{for(const o of[...g.children]){g.remove(o);o.geometry?.dispose();o.material?.dispose()}};
{ const post=new THREE.CylinderGeometry(.06,.07,1.7,10),top=new THREE.CylinderGeometry(.075,.075,.28,10),wood=mat({color:0xcabf9f}),red=mat({color:0xe0283f,roughness:.6}),done=[];
  for(const p of data.parcels){strip(p,small?2.4:2.8,0xff4d68,lines);
    p.slice(0,-1).forEach((c,i)=>{const a=p[(i||p.length-1)-1],b=p[i+1],t=Math.abs(Math.atan2((c[0]-a[0])*(b[1]-c[1])-(c[1]-a[1])*(b[0]-c[0]),(c[0]-a[0])*(b[0]-c[0])+(c[1]-a[1])*(b[1]-c[1])));
      if(t<.16||done.some(d=>Math.hypot(d[0]-c[0],d[1]-c[1])<4))return;done.push(c);for(const [g,m,y] of[[post,wood,.6],[top,red,1.45]]){const o=new THREE.Mesh(g,m);o.position.copy(spot(c[0],c[1],y));o.castShadow=o.receiveShadow=true;lines.add(o)}})}}

// ---------- neighboring parcels and the driveway (orange where it crosses someone else's land)
const others=new THREE.Group();scene.add(others);
for(const l of data.neighbors.lines)strip(l,small?1.5:1.8,0xffd94a,others,{ghost:.3});
for(const [own,l] of data.neighbors.drive)strip(l,small?2.4:2.8,own?0xffffff:0xff8a1f,others,{ghost:.25});

// ---------- labels
const tags=[['Cabin',376.7,428,5],['Woodpile',363.5,436.3,2,60],['Shed and garage',393.5,420.9,6.5,170],['Creek',232,400,8],['Upper creek',610,517,5],['Waterfall',313.8,529.5,3,70],['Culvert',culverts[0].e,culverts[0].n,1.5,60],['Sleight Canyon Road',228,530,5],['Cabin parcel',450,300,6],['East parcel',648,350,6],...data.neighbors.labels.map(([t,e,n])=>[t,e,n,6,1e5,1])].map(([t,e,n,up,max=1e5,nb=0])=>{const el=document.createElement('div');el.className=nb?'tag nb':'tag';el.textContent=t;$('tags').append(el);return{el,max,nb,p:spot(e,n,up),v:V()}});

// ---------- seasons, and the real sun path at 42.23 N, 111.43 W on each date
const S={spring:{date:'late April',dec:12.5,off:1,snow:0,dry:.42,straw:[.92,.84,.52],wash:[.97,1,.93],leaf:TWIG,creek:0x39402f},
 summer:{date:'late June',dec:23.2,off:1,snow:0,dry:0,straw:[1,.9,.6],wash:[.95,1.05,.9],leaf:LEAF,creek:0x24302c},
 fall:{date:'mid October',dec:-8.5,off:1,snow:0,dry:1,straw:[1.1,.84,.5],wash:[.95,.9,.84],leaf:LEAF,creek:0x222d2a},
 winter:{date:'mid January',dec:-21,off:0,snow:1,dry:.8,straw:[1,.88,.62],wash:[.95,.95,.97],leaf:TWIG,creek:0x1d282c}};
let season='summer',night=false;
// night: sun's right ascension on each date, a good hour, and the compass direction of the Milky Way then
const N={spring:[2.05,27.6,142],summer:[6.4,23.8,148],fall:[13.35,20.5,216],winter:[19.75,19.8,326]};
const noon=s=>12+s.off+(111.43-105)/15+(s.dec<-20?.155:s.dec<0?-.237:s.dec<20?-.02:.055);
function setSeason(n){season=n;const s=S[n];G.snow.value=s.snow;G.dry.value=s.dry;G.straw.value.setRGB(...s.straw);G.wash.value.setRGB(...s.wash);frost.value=s.snow*.5;
  drifts.forEach(d=>d.visible=!!s.snow);creek.material.color.set(s.creek);curtain.visible=n==='spring'||n==='summer';creek.geometry.setDrawRange(0,n==='spring'||n==='summer'?Infinity:mainWater); // the upper channels only run in irrigation season
  ice.value=s.snow;treeRow.set(s.leaf,s.leaf===TWIG?TX.twig:n==='fall'?TX.leafFall:TX.leaf);pineRow.set(PINE,TX.needle);gU.gA.value.setRGB(...{spring:[.13,.19,.05],summer:[.12,.165,.05],fall:[.33,.27,.12],winter:[.4,.34,.2]}[n]);gU.gB.value.setRGB(...{spring:[.38,.33,.17],summer:[.42,.36,.18],fall:[.50,.41,.21],winter:[.5,.42,.25]}[n]);gU.gBlue.value=n==='fall'||n==='winter'?0:1;gU.gTall.value={spring:.7,summer:1,fall:1,winter:.9}[n];blades.visible=!s.snow;lowRow.set(TX.sageFar,SAGE);beyondRow.set(TX.sageFar);sageRow.set(TX.sageFar,SAGE);tuftRow.set(TX.tuft);tuftRow.mesh.visible=!s.snow;lowRow.mesh.position.y=s.snow?-.38:0;sageRow.mesh.position.y=s.snow?-.42:0;beyondRow.mesh.position.y=s.snow?-.38:0;
  for(const o of rows){o.list.forEach((p,i)=>o.mesh.setColorAt(i,o.tint(n,p,i)));o.mesh.instanceColor.needsUpdate=true}
  document.querySelectorAll('#seasons button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.s===n));
  const half=Math.acos(-Math.tan(42.232*DEG)*Math.tan(s.dec*DEG))/DEG/15,r=$('sun');const lo=night?noon(s)+half+1.7:noon(s)-half+.1,hi=night?noon(s)+24-half-1.7:noon(s)+half-.1,want=night?N[n][1]:wasNight?dayTime:+r.value;r.min=lo.toFixed(2);r.max=hi.toFixed(2);r.value=Math.max(lo,Math.min(hi,want));wasNight=night;
  $('when').textContent=(night?'Time of night, ':'Time of day, ')+s.date;r.setAttribute('aria-label',night?'Time of night':'Time of day');night?setStars(+r.value):setSun(+r.value)}
let wasNight=false,dayTime=10.5;const dimmed=[];
const clock=h=>{const mm=Math.round(h*60)%1440,hh=Math.floor(mm/60);$('time').textContent=`${(hh+11)%12+1}:${String(mm%60).padStart(2,'0')} ${hh<12?'am':'pm'}`;$('sun').setAttribute('aria-valuetext',$('time').textContent)};
function setStars(h){const t=(N[season][0]+(h-noon(S[season]))*1.0027)*15*DEG,c=Math.cos(t),s=Math.sin(t),C=Math.cos(42.232*DEG),P=Math.sin(42.232*DEG);
  heaven.matrix.set(-s,c,0,0,C*c,C*s,P,0,P*c,P*s,-C,0,0,0,0,1);heaven.matrixWorldNeedsUpdate=true;
  // no moon: only a soft skyglow from overhead, brighter than real life so the land can be seen
  sunDir.set(.25,1,.2).normalize();maskDue=true;const w=S[season].snow;
  sun.color.setRGB(.42,.55,1);sun.intensity=w?.22:.46;sun.shadow.intensity=.5;hemi.color.setHex(0x7f9be0);hemi.groundColor.setHex(0x232a3a);hemi.intensity=w?.22:.46;
  scene.fog.color.setRGB(.012,.018,.03);renderer.toneMappingExposure=.95;scene.environmentIntensity=.012;clock(h);dirty=3}
function setNight(on){if(on===night)return;if(on)dayTime=+$('sun').value;night=on;heaven.visible=on;lamps.visible=on;pane.emissive.setHex(on?0xffa648:0);pane.emissiveIntensity=1.5;
  if(!on){hemi.color.setHex(0xbfd6ee);hemi.groundColor.setHex(0x8a7a5c)}
  if(!dimmed.length)for(const g of[lines,others])g.traverse(o=>o.material&&!dimmed.some(d=>d.m===o.material)&&dimmed.push({m:o.material,c:o.material.color.clone()}));
  for(const d of dimmed)d.m.color.copy(d.c).multiplyScalar(on?.3:1);
  for(const b of document.querySelectorAll('#daynight button'))b.setAttribute('aria-pressed',(b.id==='night')===on);
  ctl.maxPolarAngle=on?2.5:1.53;mwButton.hidden=!on;setSeason(season);solid();if(on)go('Milky Way');else if(camera.position.y<ctl.target.y)go('Cabin')}
function milkyView(){const a=N[season][2]*DEG,x=Math.sin(a),z=-Math.cos(a),e=378,n=428,south=z<0,d=south?30:21,p=spot(e-x*d,n+z*d,south?2.4:5);return[p,p.clone().add(V(x*26,south?6.5:7,z*26)),camera.aspect<1?80:72]}
function setSun(h){
  const s=S[season],lat=42.232*DEG,dec=s.dec*DEG,H=(h-noon(s))*15*DEG;
  const alt=Math.asin(Math.sin(lat)*Math.sin(dec)+Math.cos(lat)*Math.cos(dec)*Math.cos(H));
  const south=Math.cos(H)*Math.cos(dec)*Math.sin(lat)-Math.sin(dec)*Math.cos(lat),west=Math.sin(H)*Math.cos(dec);
  const d=V(-west,Math.max(Math.sin(alt),.015),south).normalize();sunDir.copy(d);maskDue=true;
  const T=sunlight(sunDir.y),E=3.5,up=Math.max(0,Math.min(1,alt/(1.2*DEG))),K={spring:[.50,.7],summer:[.46,.55],fall:[.36,.8],winter:[.42,.9]}[season];
  sun.color.setRGB(...T);sun.intensity=E*up;sun.shadow.intensity=1;
  const z=[[0,1,0],[.8,.6,0],[-.8,.6,0],[0,.6,.8],[0,.6,-.8]].map(v=>skyAt(V(...v),sunDir)),av=[0,1,2].map(k=>z.reduce((a,v)=>a+v[k],0)/5*E*GAIN*Math.PI),alb=s.snow?[.72,.75,.8]:season==='fall'?[.24,.19,.12]:[.21,.19,.12];
  hemi.color.setRGB(av[0]*1.12+.05*T[0],av[1]*1.04+.05*T[1],av[2]*.92+.05*T[2]);hemi.groundColor.setRGB(...alb.map((a,k)=>a*(E*T[k]*Math.max(.05,sunDir.y)+av[k])));hemi.intensity=1.2;
  scene.environment=heavens.set(sunDir,K[0],K[1],E,new THREE.Color(...alb.map((a,k)=>a*(E*T[k]*Math.max(.05,sunDir.y)+av[k])/Math.PI)));scene.environmentIntensity=1;
  const m=Math.max(.18,sunDir.y);renderer.toneMappingExposure=(s.snow?1.2:1.72)*Math.min(2.6,Math.pow(.75/(m*T[1]+.10),.42));hazeE=E;
  clock(h);dirty=3}
let dirty=3;
var maskDue,hazeE;
// haze takes the colour of the sky low in the direction you look
function haze(){const d=camera.getWorldDirection(V());d.y=.03;d.normalize();const L=skyAt(d,sunDir),k=hazeE*GAIN*.8;scene.fog.color.setRGB(L[0]*k,L[1]*k,L[2]*k)}

// ---------- cameras
const ctl=new OrbitControls(camera,$('c'));ctl.enableDamping=!calm;ctl.maxPolarAngle=1.53;ctl.minDistance=4;ctl.maxDistance=1600;ctl.zoomToCursor=true;ctl.addEventListener('change',()=>dirty=2);
const along=(e,n,back,up,ahead)=>{const c=creekPath,i=c.reduce((b,p,k)=>Math.hypot(p[0]-e,p[1]-n)<Math.hypot(c[b][0]-e,c[b][1]-n)?k:b,0),a=c[Math.max(0,i-back)],b=c[Math.min(c.length-1,i+ahead)];return[V(SX(a[0]),a[2]-BASE+up,SZ(a[1])),V(SX(b[0]),b[2]-BASE+.2,SZ(b[1])),58]};
const views={'Whole property':[spot(735,-10,235),spot(450,360),50],'From above':[V(SX(450),760,SZ(369)),spot(450,370),50],'Cabin':[spot(421,392,10),spot(388,423,2),45],'Creek':along(230,390,0,1.7,6),'Waterfall':[spot(311.5,544.8,2),V(SX(313.6),1853.4-BASE,SZ(530.5)),58]};
let fly=null,walk=false,yaw=0,pit=0;const keys={};
function go(n){if(TOURS.includes(n))return startTour(n);stopTour();setWalk(false);const [p,t,f]=n==='Milky Way'?milkyView():views[n],asp=camera.aspect<1&&n!=='Creek'&&n!=='Waterfall'&&n!=='Milky Way'?1.35:1,to=t.clone().add(p.clone().sub(t).multiplyScalar(asp));
  document.querySelectorAll('#views button').forEach(b=>b.setAttribute('aria-pressed',b.textContent===n));
  if(calm||!window.ready3d){camera.position.copy(to);ctl.target.copy(t);camera.fov=f;camera.updateProjectionMatrix();ctl.update()}
  else fly={a:camera.position.clone(),b:to,c:ctl.target.clone(),d:t,f0:camera.fov,f1:f,s:performance.now()};dirty=3}
function setWalk(on){if(on)stopTour();walk=on;ctl.enabled=!on;$('pad').classList.toggle('on',on);$('hint').textContent=on?'Drag to look. Walk with W A S D, arrow keys or the buttons':'Drag to turn, scroll or pinch to zoom, right-drag or two fingers to move';
  if(on){fly=null;camera.position.copy(spot(418,398,1.7));const d=spot(390,422,2).sub(camera.position);yaw=Math.atan2(-d.x,-d.z);pit=0;camera.fov=65;camera.updateProjectionMatrix();document.querySelectorAll('#views button').forEach(b=>b.setAttribute('aria-pressed',b.textContent==='Walk'));$('c').focus({preventScroll:true})}
  else{keys.f=keys.b=0;const dir=camera.getWorldDirection(V());ctl.target.copy(camera.position).addScaledVector(dir,30)}dirty=3}
var mwButton,tour=null;const [eastRoad,switchback]=data.roads,[fenceTrack,,diagonal,spur]=data.tracks,TOURS=['Switchback tour','Old road tour'];for(const n of[...Object.keys(views),'Walk',...TOURS,'Milky Way']){const b=document.createElement('button');b.textContent=b.dataset.n=n;b.setAttribute('aria-pressed','false');b.onclick=()=>n==='Walk'?setWalk(true):tour?.name===n?stopTour():go(n);if(n==='Milky Way'){mwButton=b;b.hidden=true}$('views').append(b)}

// ---------- guided tour: a drive that stays on the roads and paths, sampled ten times a second and smoothed
const nearest=(l,q)=>l.reduce((b,p,k)=>Math.hypot(p[0]-q[0],p[1]-q[1])<Math.hypot(l[b][0]-q[0],l[b][1]-q[1])?k:b,0);
function planTour(old){const down=[[304,575],...[...switchback].reverse()],a=nearest(down,spur[0]),b=nearest(down,[266.7,508.5]),up=down.slice(b),c=nearest(eastRoad,up[up.length-1]),yard=[[416,406.5],[409,403.5],[400,403.5],[391,406],[384,409]],f=nearest(fenceTrack,[545,241]);
  const path=[...spur].slice(0,-3),inn=[...eastRoad].reverse(),m=nearest(inn,[culverts[1].e+9,culverts[1].n+5]),plan=old?[
    {stay:3,look:spot(730,575.2,1),say:'The east gate on Sleight Canyon Road'},{go:inn.slice(0,m+1),v:11,up:2.7,say:'The old road, straight in to the cabin'},
    {stay:4,look:spot(culverts[1].e-3,culverts[1].n-3,.2),say:'The upper creek crosses here. It runs in spring and summer'},{go:[...inn.slice(m),...yard],v:10,up:2.8},
    {stay:4.5,look:spot(379,428,2),say:'The cabin and the shed'},{go:[...yard.reverse(),...diagonal],v:14,up:3.2,say:'Out on the dirt track that angles down to the south fence'}]:[
    {stay:3,look:spot(294.5,564.2,1),say:'The gate on Sleight Canyon Road'},{go:[...down.slice(0,a),...path],v:6.5,up:2.5},
    {stay:4.5,look:V(SX(313.6),1853.8-BASE,SZ(530.5)),say:'Where the two creeks meet, a waterfall under fallen trees'},{go:[...path.reverse(),...down.slice(a,b+1)],v:5.5,up:2.4},
    {stay:4,look:spot(265.4,494,-.3),say:'The creek passes under the road in a culvert'},{go:[...up,...eastRoad.slice(0,c).reverse(),...yard],v:10,up:2.8,say:'Up the switchback to the cabin'},
    {stay:4.5,look:spot(379,428,2),say:'The cabin and the shed'},{go:[...yard.reverse(),...fenceTrack.slice(0,f)],v:14,up:3.2,say:'South on the dirt track, then along the inside of the fence'}];
  const P=[],Y=[],caps=[];let at=plan[1].go[0],h=plan[1].up;const aim=(p,q)=>{const d=q.clone().sub(p),yw=Math.atan2(-d.x,-d.z),last=Y.length?Y[Y.length-1][0]:yw;Y.push([yw+Math.PI*2*Math.round((last-yw)/(Math.PI*2)),Math.atan2(d.y,Math.hypot(d.x,d.z))])};
  for(const s of plan){const t0=P.length;if(s.stay){const p=spot(at[0],at[1],h);for(let k=0;k<s.stay*10;k++){P.push(p.clone());aim(p,s.look)}caps.push([t0,P.length,s.say,1]);continue}
    const g=s.go,L=[0];for(let k=1;k<g.length;k++)L.push(L[k-1]+Math.hypot(g[k][0]-g[k-1][0],g[k][1]-g[k-1][1]));const len=L[L.length-1];let w=0;const pt=q=>{let k=1;while(k<g.length-1&&L[k]<q)k++;const u=Math.max(0,Math.min(1,(q-L[k-1])/(L[k]-L[k-1]||1)));return[g[k-1][0]+(g[k][0]-g[k-1][0])*u,g[k-1][1]+(g[k][1]-g[k-1][1])*u]};
    h=s.up;for(let q=0;q<len;q+=s.v/10){const e=pt(q),p=spot(e[0],e[1],h),a=pt(q+Math.max(7,s.v*.9));if(Math.hypot(a[0]-e[0],a[1]-e[1])>4)w=0;P.push(p);if(q+4<len)aim(p,spot(a[0],a[1],h-.9));else Y.push([...Y[Y.length-1]])}
    at=g[g.length-1];if(s.say)caps.push([t0+8,t0+60,s.say])}
  const [vp,vt]=views['Whole property'],end=vt.clone().add(vp.clone().sub(vt).multiplyScalar(camera.aspect<1?1.35:1)),from=P[P.length-1].clone(),dir=Y[Y.length-1],l0=from.clone().add(V(-Math.sin(dir[0]),Math.tan(dir[1]),-Math.cos(dir[0])).multiplyScalar(60)),n0=P.length;
  for(let k=0;k<110;k++){const u=Math.min(1,k/75),m=u*u*(3-2*u),p=from.clone().lerp(end,m);p.y+=30*m*(1-m);P.push(p);aim(p,l0.clone().lerp(vt,Math.min(1,m*1.6)))}caps.push([n0+70,P.length,'The whole property',1]);
  const blur=(A,r)=>{for(let z=0;z<2;z++){const n=A.length,S=[0];for(const v of A)S.push(S[S.length-1]+v);A=A.map((_,k)=>{const m=Math.min(r,k,n-1-k);return(S[k+m+1]-S[k-m])/(2*m+1)})}return A};
  const c3=['x','y','z'].map(k=>blur(P.map(p=>p[k]),5)),yw=blur(Y.map(y=>y[0]),12),pi=blur(Y.map(y=>y[1]),10);
  return{n:P.length,caps,frame(t){const q=Math.max(0,Math.min(P.length-1.001,t*10)),k=Math.floor(q),u=q-k,m=A=>A[k]+(A[k+1]-A[k])*u,a=m(yw),b=m(pi),p=V(m(c3[0]),m(c3[1]),m(c3[2]));return[p,p.clone().add(V(-Math.sin(a)*Math.cos(b),Math.sin(b),-Math.cos(a)*Math.cos(b)).multiplyScalar(30))]}}}
function startTour(name=TOURS[0]){stopTour();setTool(null);if(walk)setWalk(false);fly=null;tour={...planTour(name===TOURS[1]),name,t:0,from:[camera.position.clone(),ctl.target.clone(),camera.fov],lead:calm?0:2.5};ctl.enabled=false;$('hint').textContent='Tap the view to stop the tour';document.querySelectorAll('#views button').forEach(b=>{const me=b.dataset.n===name;b.setAttribute('aria-pressed',me);if(me)b.textContent='Stop tour'});solid()}
function stopTour(done){if(!tour)return;tour=null;ctl.enabled=true;if(done){ctl.target.copy(views['Whole property'][1])}$('cap').hidden=true;$('hint').textContent='Drag to turn, scroll or pinch to zoom, right-drag or two fingers to move';document.querySelectorAll('#views button').forEach(b=>{b.textContent=b.dataset.n;b.setAttribute('aria-pressed',done&&b.textContent==='Whole property')});solid()}
function runTour(dt){const T=tour;T.t+=dt;let p,l,f=58,cap='',t=T.t-T.lead;
  if(t<0){const u=T.t/T.lead,k=u*u*(3-2*u),[a,b]=T.frame(0);p=T.from[0].clone().lerp(a,k);l=T.from[1].clone().lerp(b,k);f=T.from[2]+(58-T.from[2])*k}
  else{if(calm){const s=T.caps.filter(c=>c[3]),k=Math.floor(t/4.5);if(k>=s.length){stopTour(true);return}t=k===s.length-1?T.n/10:(s[k][0]+s[k][1])/20;cap=s[k][2]} // reduced motion: cut from stop to stop
    else{if(t*10>=T.n){stopTour(true);return}cap=T.caps.find(c=>t*10>=c[0]&&t*10<c[1])?.[2]||'';if(t*10>T.n-110)f=58-8*Math.min(1,(t*10-T.n+110)/75)}
    [p,l]=T.frame(t)}
  const e=p.x+W/2,n=D/2-p.z;if(e>0&&e<W&&n>0&&n<D)p.y=Math.max(p.y,height(e,n)+1.4);
  camera.position.copy(p);ctl.target.copy(l);camera.lookAt(l);if(Math.abs(camera.fov-f)>.01){camera.fov=f;camera.updateProjectionMatrix()}$('cap').hidden=!cap;if(cap&&$('cap').textContent!==cap)$('cap').textContent=cap;dirty=2}
const K={KeyW:'f',ArrowUp:'f',KeyS:'b',ArrowDown:'b',KeyA:'l',ArrowLeft:'l',KeyD:'r',ArrowRight:'r'};
addEventListener('keydown',e=>{if(walk&&K[e.code]&&e.target.type!=='range'){keys[K[e.code]]=1;e.preventDefault()}});addEventListener('keyup',e=>{if(K[e.code])keys[K[e.code]]=0});addEventListener('blur',()=>{for(const k in keys)keys[k]=0});
for(const [i,k] of[['fwd','f'],['back','b']]){$(i).onpointerdown=()=>keys[k]=1;for(const v of['pointerup','pointerleave','pointercancel'])$(i).addEventListener(v,()=>keys[k]=0)}
let drag=null;$('c').addEventListener('pointerdown',e=>{if(walk){drag=[e.clientX,e.clientY];$('c').setPointerCapture(e.pointerId)}else{fly=null;stopTour()}});$('c').addEventListener('wheel',()=>stopTour(),{passive:true});
$('c').addEventListener('pointermove',e=>{if(walk&&drag){yaw+=(e.clientX-drag[0])*.004;pit=Math.max(-1.2,Math.min(1.2,pit+(e.clientY-drag[1])*.004));drag=[e.clientX,e.clientY];dirty=2}});
for(const v of['pointerup','pointercancel'])$('c').addEventListener(v,()=>drag=null);

// ---------- where you are, and measuring
const aids=new THREE.Group(),here=new THREE.Group(),FT=3.28084,num=v=>Math.round(v).toLocaleString('en-US');scene.add(aids,here);
const dotTex=(fill,ring)=>paint(64,64,c=>{c.clearRect(0,0,64,64);c.beginPath();c.arc(32,32,26,0,7);c.fillStyle=ring;c.fill();c.beginPath();c.arc(32,32,18,0,7);c.fillStyle=fill;c.fill()});
const dotMat=(fill,ring)=>new THREE.SpriteMaterial({map:dotTex(fill,ring),sizeAttenuation:false,depthTest:false,depthWrite:false,fog:false,toneMapped:false,transparent:true}),pinMat=dotMat('#ffffff','#1d2419'),meMat=dotMat('#1f7bff','#ffffff');
const dot=(m,e,n,s)=>{const o=new THREE.Sprite(m);o.scale.setScalar(s);o.position.set(SX(e),yAt(e,n)+.4,SZ(n));o.renderOrder=9;return o};
// ground under a tap: step along the line of sight until it goes below the land
function tapAt(cx,cy){const r=$('c').getBoundingClientRect(),d=V((cx-r.left)/r.width*2-1,1-(cy-r.top)/r.height*2,.5).unproject(camera).sub(camera.position).normalize(),o=camera.position,gap=t=>{const x=o.x+d.x*t,z=o.z+d.z*t;return o.y+d.y*t-yAt(x+W/2,D/2-z)};
  let a=0;for(let t=.5;t<2500;t+=Math.max(.5,t*.006)){if(gap(t)<0){let b=t;for(let k=0;k<16;k++){const m=(a+b)/2;gap(m)<0?b=m:a=m}return[o.x+d.x*b+W/2,D/2-o.z-d.z*b]}a=t}return null}
let tool=null,picks=[];
const flat=l=>l.slice(1).reduce((s,p,i)=>s+Math.hypot(p[0]-l[i][0],p[1]-l[i][1]),0),long=m=>m*FT>5279?`${(m/1609.344).toFixed(2)} miles`:`${num(m*FT)} ft`;
function drawPicks(){dropLines(aids);for(const p of picks)aids.add(dot(pinMat,p[0],p[1],small?.034:.024));const ring=tool==='area'&&picks.length>2;if(picks.length>1)strip(ring?[...picks,picks[0]]:picks,3,0x5fe3ff,aids,{ghost:1});
  let t=tool==='area'?'Tap the corners of an area':'Tap two points on the ground';
  if(tool==='line'&&picks.length===1)t='Now tap the second point';if(tool==='area'&&picks.length&&picks.length<3)t=`Tap ${3-picks.length} more corner${picks.length===1?'s':''}`;
  if(tool==='line'&&picks.length>1){const a=picks[0],b=picks.at(-1),h=Math.round((yAt(...b)-yAt(...a))*FT),walk=drape(picks,1).map(p=>[...p,yAt(...p)]).reduce((s,p,i,l)=>i?s+Math.hypot(p[0]-l[i-1][0],p[1]-l[i-1][1],p[2]-l[i-1][2]):0,0),f=flat(picks);
    t=`${long(f)}, ${h?`${num(Math.abs(h))} ft ${h>0?'up':'down'}`:'level'}`+(walk>f*1.02?`. Along the ground: ${long(walk)}`:'')}
  if(ring){let s=0;picks.forEach((p,i)=>{const q=picks[(i+1)%picks.length];s+=p[0]*q[1]-q[0]*p[1]});const m=Math.abs(s)/2;t=`${(m/4046.856).toFixed(2)} acres`+(m<4047?` (${num(m*FT*FT)} sq ft)`:'')+`, ${long(flat([...picks,picks[0]]))} around`}
  $('tmsg').textContent=t;$('tundo').disabled=$('tclear').disabled=!picks.length;dirty=3}
function setTool(n){if(n&&tour)stopTour();tool=n;picks=[];$('tool').hidden=!n;$('stage').classList.toggle('pick',!!n);$('mline').setAttribute('aria-pressed',n==='line');$('marea').setAttribute('aria-pressed',n==='area');$('hint').hidden=!!n&&small;n?drawPicks():dropLines(aids);dirty=3}
$('mline').onclick=()=>setTool(tool==='line'?null:'line');$('marea').onclick=()=>setTool(tool==='area'?null:'area');$('tdone').onclick=()=>setTool(null);$('tclear').onclick=()=>{picks=[];drawPicks()};$('tundo').onclick=()=>{picks.pop();drawPicks()};
{ let d=null,touches=0;const c=$('c');c.addEventListener('pointerdown',e=>{touches++;d=touches===1&&e.button===0?[e.clientX,e.clientY,performance.now()]:null});
  addEventListener('pointercancel',()=>{touches=Math.max(0,touches-1);d=null});
  addEventListener('pointerup',e=>{touches=Math.max(0,touches-1);if(!d||!tool)return;const [x,y,t]=d;d=null;if(Math.hypot(e.clientX-x,e.clientY-y)>8||performance.now()-t>700)return;const p=tapAt(x,y);if(p){picks.push(p);drawPicks()}})}
// latitude and longitude -> metres east and north of the model's south-west corner (UTM zone 12)
function toLocal(lat,lon){const a=6378137,f=1/298.257222101,k0=.9996,e2=f*(2-f),p=lat*DEG,l=(lon+111)*DEG,s=Math.sin(p),c=Math.cos(p),t=Math.tan(p)**2,ep=e2/(1-e2),C=ep*c*c,A=l*c,Nn=a/Math.sqrt(1-e2*s*s),
  M=a*((1-e2/4-3*e2*e2/64-5*e2**3/256)*p-(3*e2/8+3*e2*e2/32+45*e2**3/1024)*Math.sin(2*p)+(15*e2*e2/256+45*e2**3/1024)*Math.sin(4*p)-35*e2**3/3072*Math.sin(6*p));
  return[500000+k0*Nn*(A+(1-t+C)*A**3/6+(5-18*t+t*t+72*C-58*ep)*A**5/120)-464330,k0*(M+Nn*Math.tan(p)*(A*A/2+(5-t+9*C+4*C*C)*A**4/24+(61-58*t+t*t+600*C-330*ep)*A**6/720))-4675270]}
const inPoly=(p,[x,y])=>{let r=false;for(let i=0,j=p.length-1;i<p.length;j=i++){const [a,b]=p[i],[c,d]=p[j];if((b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a)r=!r}return r},onLand=q=>data.parcels.some(p=>inPoly(p,q));
const outer=data.parcels.flatMap(p=>p.slice(1).map((b,i)=>[p[i],b])).filter(([a,b])=>{const l=Math.hypot(b[0]-a[0],b[1]-a[1])||1,x=(a[0]+b[0])/2,y=(a[1]+b[1])/2,u=-(b[1]-a[1])/l*1.5,v=(b[0]-a[0])/l*1.5;return!(onLand([x+u,y+v])&&onLand([x-u,y-v]))});
const toEdge=([x,y])=>Math.min(...outer.map(([a,b])=>{const u=b[0]-a[0],v=b[1]-a[1],t=Math.max(0,Math.min(1,((x-a[0])*u+(y-a[1])*v)/(u*u+v*v||1)));return Math.hypot(x-a[0]-u*t,y-a[1]-v*t)}));
let watchId=null,found=false;
function stopWhere(msg=''){if(watchId!==null)navigator.geolocation.clearWatch(watchId);watchId=null;found=false;dropLines(here);$('where').setAttribute('aria-pressed','false');$('wmsg').textContent=msg;dirty=3}
function onFix({coords:c}){const p=toLocal(c.latitude,c.longitude),off=Math.hypot(p[0]-W/2,p[1]-D/2);
  if(!(off<1900)){stopWhere(`You're about ${off>16093?num(off/1609.344):(off/1609.344).toFixed(1)} miles from the land. Tap again once you're there.`);return}
  dropLines(here);const r=Math.max(2,c.accuracy);strip([...Array(49)].map((_,i)=>[p[0]+Math.cos(i/24*Math.PI)*r,p[1]+Math.sin(i/24*Math.PI)*r]),2,0x5aa0ff,here,{ghost:.9});here.add(dot(meMat,p[0],p[1],small?.05:.036));
  const g=toEdge(p),ins=onLand(p),err=num(c.accuracy*FT);$('wmsg').textContent=(g<c.accuracy?'You\'re too close to the property line for GPS to say which side you\'re on.':`You're about ${long(g)} ${ins?'inside':'outside'} the nearest Ivie property line.`)+` GPS is good to about ${err} ft right now.`;
  if(!found){found=true;stopTour();setWalk(false);document.querySelectorAll('#views button').forEach(b=>b.setAttribute('aria-pressed','false'));const t=V(SX(p[0]),yAt(...p),SZ(p[1]));fly={a:camera.position.clone(),b:t.clone().add(V(0,120,105)),c:ctl.target.clone(),d:t,f0:camera.fov,f1:50,s:performance.now()}}dirty=3}
$('where').onclick=()=>{if(watchId!==null)return stopWhere();if(!navigator.geolocation)return stopWhere('This browser can\'t share a location.');$('where').setAttribute('aria-pressed','true');$('wmsg').textContent='Finding you';
  watchId=navigator.geolocation.watchPosition(onFix,e=>{if(e.code===1)stopWhere('Location is blocked for this page. Allow it in your browser\'s site settings, then tap again.');else if(!found)$('wmsg').textContent='Still looking for a GPS signal. It works best in the open.'},{enableHighAccuracy:true,maximumAge:3000,timeout:20000})};

// ---------- switches
const solid=()=>{const p=$('points').checked&&cloud;land.visible=around.visible=built.visible=creek.visible=rocks.visible=falls.visible=!p;plants.visible=!p&&$('plants').checked;if(cloud)cloud.visible=!!p;sky.visible=!p&&!night;heaven.visible=!p&&night;scene.background=p?new THREE.Color(0x10140f):null;lines.visible=$('bounds').checked;others.visible=$('neighbors').checked&&!tour;$('tags').hidden=!$('names').checked;dirty=3};
let cloud=null,asked=false;
for(const i of['bounds','neighbors','plants','names'])$(i).onchange=solid;
$('points').onchange=async()=>{if(!cloud&&$('points').checked&&!asked){asked=true;
  try{const d=await getJSON('lidar.json',6877365,v=>$('pmsg').textContent=`Loading points, ${Math.round(v*100)}%`),raw=bytes(d.pts),dv=new DataView(raw.buffer),p=new Float32Array(d.n*3),c=new Uint8Array(d.n*3);
    for(let i=0;i<d.n;i++){const o=i*9;p[i*3]=SX(dv.getUint16(o,true)/70);p[i*3+2]=SZ(dv.getUint16(o+2,true)/70);p[i*3+1]=dv.getUint16(o+4,true)/250+1800-BASE;for(let k=0;k<3;k++)c[i*3+k]=Math.min(255,raw[o+6+k]*1.1)}
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(p,3));g.setAttribute('color',new THREE.BufferAttribute(c,3,true));
    cloud=new THREE.Points(g,new THREE.PointsMaterial({size:small?.6:.42,fog:false,vertexColors:true,sizeAttenuation:true,toneMapped:false}));scene.add(cloud);$('pmsg').textContent=`${d.n.toLocaleString()} of the 11.9 million laser returns, densest around the cabin. Yellow to red is taller above the ground.`}
  catch(e){$('pmsg').textContent='The points did not load. Tick the box to try again.';$('points').checked=false}asked=false}solid()};
$('sun').oninput=()=>(night?setStars:setSun)(+$('sun').value);$('day').onclick=()=>setNight(false);$('night').onclick=()=>setNight(true);

// ---------- draw loop: only redraws when something changed
function size(){const r=$('stage').getBoundingClientRect();if(!r.width||!r.height)return;renderer.setSize(r.width,r.height,false);const px=renderer.getPixelRatio();lens.size(Math.floor(r.width*px),Math.floor(r.height*px));camera.aspect=r.width/r.height;camera.updateProjectionMatrix();dirty=3}
const watch=new ResizeObserver(size);watch.observe($('stage'));size();
let faint=-1;function fadeGhosts(){const p=camera.position,k=Math.max(0,Math.min(1,(p.y-yAt(p.x+W/2,D/2-p.z)-14)/50));if(Math.abs(k-faint)<.004)return;faint=k;for(const g of ghosts){g.material.opacity=g.userData.full*k;g.visible=k>0}}
let lastC=V(1e9,0,0),lastS='';
function closeUp(){const p=camera.position;gU.gEye.value.copy(p).addScaledVector(camera.getWorldDirection(V()).setY(0).normalize(),small?7:12);const high=p.y-yAt(p.x+W/2,D/2-p.z);blades.visible=!S[season].snow&&high<70;if(lastS===season&&p.distanceToSquared(lastC)<6)return;lastC.copy(p);lastS=season;lodC.value.copy(p);for(const o of rows)o.near?.(p,season)}
function light(){const t=walk?camera.position:ctl.target,dist=walk?40:camera.position.distanceTo(ctl.target),R=Math.max(walk?55:34,Math.min(620,dist*.9)),s=sun.shadow.camera;
  sun.target.position.copy(t);sun.position.copy(t).addScaledVector(sunDir,900);if(Math.abs(s.right-R)>R*.08){s.left=s.bottom=-R;s.right=s.top=R;s.near=100;s.far=1900;sun.shadow.normalBias=Math.max(.05,R/500);sun.shadow.bias=-.00003;s.updateProjectionMatrix()}}
const clear=p=>{const a=camera.position;for(let k=1;k<48;k++){const u=k/48,x=a.x+(p.x-a.x)*u+W/2,z=D/2-(a.z+(p.z-a.z)*u);if(x>0&&x<W&&z>0&&z<D&&height(x,z)>a.y+(p.y-a.y)*u+.5)return false}return true};
const rank=['Cabin','Waterfall','Shed and garage','Sleight Canyon Road','Creek','Cabin parcel','East parcel','Upper creek','Culvert','Woodpile'],order=[...tags].sort((a,b)=>a.nb-b.nb||rank.indexOf(a.el.textContent)-rank.indexOf(b.el.textContent));
document.fonts?.ready.then(()=>{for(const t of tags)t.w=0;dirty=2});
function placeTags(){if($('tags').hidden)return;const w=$('stage').clientWidth,h=$('stage').clientHeight,used=[],hb=$('hint');if(!hb.hidden)used.push([hb.offsetLeft,hb.offsetTop,hb.offsetLeft+hb.offsetWidth,h]);const cb=$('cap');if(!cb.hidden){const l=(w-cb.offsetWidth)/2;used.push([l,0,l+cb.offsetWidth,cb.offsetTop+cb.offsetHeight+4])}
  for(const t of order){t.v.copy(t.p).project(camera);let ok=(!t.nb||(others.visible&&camera.position.y>(innerWidth<700?450:45)))&&t.v.z<1&&Math.abs(t.v.x)<1&&Math.abs(t.v.y)<1&&camera.position.distanceTo(t.p)<t.max&&clear(t.p);
    if(ok){if(!t.w){t.w=t.el.offsetWidth;t.h=17}const x=(t.v.x+1)/2*w,y=(1-t.v.y)/2*h;ok=false;
      const hw=t.w/2,cx=Math.max(hw+4,Math.min(w-hw-4,x));for(const up of t.nb?[0,20]:[0,20,40,60]){const b=[cx-hw-5,y-25-up-t.h-2,cx+hw+5,y-22-up],stem=[x-2,y-25-up,x+2,y-3];if(b[1]<0)break;
        const hit=(p,q)=>p[0]<q[2]&&p[2]>q[0]&&p[1]<q[3]&&p[3]>q[1];if(used.some(q=>hit(b,q)||hit(stem,q)))continue;
        used.push(b,stem);t.el.style.setProperty('--stem',22+up+'px');t.el.style.setProperty('--dx',(x-cx).toFixed(1)+'px');t.el.style.transform=`translate(${cx}px,${y}px) translate(-50%,-100%)`;ok=true;break}}
    t.el.style.visibility=ok?'visible':'hidden'}}
// if the device can't keep up, draw fewer pixels rather than stutter
let slow=0,ran=0;function pace(dt){if(++ran<25||dt>=.1)return;slow=slow*.93+dt*.07;if(ran>70&&slow>1/27&&renderer.getPixelRatio()>.85){renderer.setPixelRatio(Math.max(.85,renderer.getPixelRatio()*.84));ran=0;size()}}
let last=performance.now(),wetCheck=0,nearWater=false;
function frame(now){requestAnimationFrame(frame);const dt=Math.min(.1,(now-last)/1000);last=now;
  if(fly){const u=Math.min(1,(now-fly.s)/1600),k=u*u*(3-2*u);camera.position.lerpVectors(fly.a,fly.b,k);ctl.target.lerpVectors(fly.c,fly.d,k);camera.fov=fly.f0+(fly.f1-fly.f0)*k;camera.updateProjectionMatrix();if(u===1)fly=null;dirty=2}
  if(tour)runTour(dt);
  else if(walk){const f=(keys.f||0)-(keys.b||0),s=(keys.r||0)-(keys.l||0),v=6*dt;if(f||s){const p=camera.position;p.x+=(-Math.sin(yaw)*f+Math.cos(yaw)*s)*v;p.z+=(-Math.cos(yaw)*f-Math.sin(yaw)*s)*v;dirty=2}
    const p=camera.position;p.x=Math.max(-W/2+5,Math.min(W/2-5,p.x));p.z=Math.max(-D/2+5,Math.min(D/2-5,p.z));p.y=height(p.x+W/2,D/2-p.z)+1.7;camera.rotation.set(pit,yaw,0,'YXZ')}
  else{ctl.update();const p=camera.position,e=p.x+W/2,n=D/2-p.z;if(e>0&&e<W&&n>0&&n<D){const m=height(e,n)+1.2;if(p.y<m){p.y=m;dirty=2}}}
  if(!calm&&creek.visible){const p=camera.position,e=p.x+W/2,n=D/2-p.z;if(now-wetCheck>400){wetCheck=now;nearWater=streams.some(S=>S.c.some(c=>Math.hypot(c[0]-e,c[1]-n,c[2]-BASE-p.y)<70))}if(nearWater){flow.value=(flow.value+dt)%600;dirty=Math.max(dirty,1)}}
  if(!night&&heavens.step(now))dirty=Math.max(dirty,1);
  if(!calm&&!small&&plants.visible&&camera.position.y-yAt(camera.position.x+W/2,D/2-camera.position.z)<30&&!document.hidden){wind.value=(wind.value+dt)%3600;dirty=Math.max(dirty,1)}
  if(dirty<=0)return;dirty--;if(maskDue){maskDue=false;const d=sunDir;nearMask.fill(d);farMask.fill(d)}sky.position.copy(camera.position);if(heaven.visible){heaven.matrix.setPosition(camera.position);heaven.matrixWorldNeedsUpdate=true;starU.px.value=renderer.getPixelRatio()}fadeGhosts();light();closeUp();if(!night)haze();dt<.1&&pace(dt);lens.render(scene,camera,$('points').checked?0:1);
  placeTags()}
for(const n of Object.keys(S)){const b=document.createElement('button');b.textContent=n[0].toUpperCase()+n.slice(1);b.dataset.s=n;b.onclick=()=>{const aim=night&&mwButton.getAttribute('aria-pressed')==='true';setSeason(n);if(aim)go('Milky Way')};$('seasons').append(b)}
scene.traverse(o=>{if(o.material)(Array.isArray(o.material)?o.material:[o.material]).forEach(shadeByHills)});
setSeason('summer');go('Whole property');solid();window.ready3d=true;window.model={beyond,yAt,setTool,tapAt,onFix,toLocal,setNight,startTour,stopTour,tourPath:o1=>{const T=planTour(o1),o=[];for(let k=0;k<T.n;k++){const [p,l]=T.frame(k/10);o.push([k/10,0,p.x+W/2,D/2-p.z,p.y,p.y-height(p.x+W/2,D/2-p.z),l.x+W/2,D/2-l.z,l.y])}return o},trees:allTrees,streams,culverts,height,setSeason,go,setWalk,setSun,camera,ctl};$('bar').value=1;
window.model.redraw=()=>{dirty=3};window.model.info=()=>'pixel ratio '+renderer.getPixelRatio().toFixed(2);
requestAnimationFrame(t=>{frame(t);requestAnimationFrame(()=>$('load').remove())});
