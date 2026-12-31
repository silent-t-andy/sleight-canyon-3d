// Light, air and camera: a physical sky with ray-marched clouds, haze, contact shading and film-like output
import * as THREE from 'three';
const V=(x,y,z)=>new THREE.Vector3(x,y,z),C=THREE.ShaderChunk;

// ---------- air: sunlight scattered by molecules, dust and ozone, seen from 1.9 km up (lengths in km)
const BR=[.0058,.0135,.0331],BO=[.00065,.00188,.000085],BM=.0045,RE=6360,H0=1.9;
const dens=h=>[Math.exp(-h/8),Math.exp(-h/1.3),Math.max(0,1-Math.abs(h-25)/15)];
function depth(h,mu){ // optical depth from height h toward the sun
  const r=RE+h,b=r*mu,top=Math.sqrt(b*b-r*r+(RE+80)**2)-b;if(mu<0&&r*Math.sqrt(1-mu*mu)<RE)return null;
  let a=0,m=0,o=0;const n=24;for(let i=0;i<n;i++){const t0=(i/n)**2*top,t1=((i+1)/n)**2*top,t=(t0+t1)/2,hh=Math.sqrt(r*r+t*t+2*r*mu*t)-RE,d=dens(hh),s=t1-t0;a+=d[0]*s;m+=d[1]*s;o+=d[2]*s}
  return[a,m,o]}
const through=d=>d?BR.map((b,k)=>Math.exp(-(b*d[0]+BM*1.1*d[1]+BO[k]*d[2]))):[0,0,0];
export const sunlight=mu=>through(depth(H0,mu));
export function skyAt(d,s){const mu=Math.max(d.y,.012),r=RE+H0,b=r*mu,top=Math.sqrt(b*b-r*r+(RE+80)**2)-b,c=d.dot(s),pr=.0597*(1+c*c),g=.76,pm=.1194*(1-g*g)*(1+c*c)/((2+g*g)*Math.pow(1+g*g-2*g*c,1.5)),L=[0,0,0],n=20;let a=0,m=0,o=0;
  for(let i=0;i<n;i++){const t0=(i/n)**2*top,t1=((i+1)/n)**2*top,t=(t0+t1)/2,ds=t1-t0,rr=Math.sqrt(r*r+t*t+2*r*mu*t),h=rr-RE,q=dens(h);a+=q[0]*ds;m+=q[1]*ds;o+=q[2]*ds;const T=through([a,m,o]),S=through(depth(h,(r*s.y+t*c)/rr));for(let k=0;k<3;k++)L[k]+=T[k]*(S[k]*(BR[k]*q[0]*(pr+.05)+BM*q[1]*(pm+.03)))*ds}
  return L}
const ATM=`const vec3 BR=vec3(.0058,.0135,.0331),BO=vec3(.00065,.00188,.000085);const float BM=.0045,RE=6360.,H0=1.9;
vec3 dn(float h){return vec3(exp(-h/8.),exp(-h/1.3),max(0.,1.-abs(h-25.)/15.));}
vec3 thr(vec3 d){return exp(-(BR*d.x+BM*1.1*d.y+BO*d.z));}
vec3 toSun(float h,float mu){float r=RE+h,b=r*mu;if(mu<0.&&r*sqrt(1.-mu*mu)<RE)return vec3(0.);float top=sqrt(b*b-r*r+(RE+80.)*(RE+80.))-b;vec3 a=vec3(0.);for(int i=0;i<8;i++){float t0=float(i)/8.,t1=float(i+1)/8.;t0*=t0*top;t1*=t1*top;float t=(t0+t1)*.5;a+=dn(sqrt(r*r+t*t+2.*r*mu*t)-RE)*(t1-t0);}return thr(a);}
vec3 air(vec3 d,vec3 s){float mu=max(d.y,.012),r=RE+H0,b=r*mu,top=sqrt(b*b-r*r+(RE+80.)*(RE+80.))-b,c=dot(d,s),pr=.0597*(1.+c*c),pm=.1194*.4224*(1.+c*c)/(2.5776*pow(1.5776-1.52*c,1.5));vec3 L=vec3(0.),a=vec3(0.);
 for(int i=0;i<18;i++){float t0=float(i)/18.,t1=float(i+1)/18.;t0*=t0*top;t1*=t1*top;float t=(t0+t1)*.5,ds=t1-t0,rr=sqrt(r*r+t*t+2.*r*mu*t),h=rr-RE;vec3 q=dn(h);a+=q*ds;L+=thr(a)*toSun(h,(r*s.y+t*c)/rr)*(BR*q.x*(pr+.05)+BM*q.y*(pm+.03))*ds;}return L;}`;
export const GAIN=2.3; // sky light bounced around more than once, folded into one number

// tiling 3D noise for the clouds
function noise3(n=64){const d=new Uint8Array(n**3),R=new Float32Array(n**3);let s=11;const rnd=()=>(s=(s*16807)%2147483647)/2147483647;
  for(const [f,w] of[[4,.5],[8,.27],[16,.15],[32,.08]]){const g=Float32Array.from({length:f**3},rnd),k=f/n,e=t=>t*t*(3-2*t);
    for(let z=0,o=0;z<n;z++){const Z=z*k,z0=Z|0,w2=e(Z-z0),z1=(z0+1)%f;for(let y=0;y<n;y++){const Y=y*k,y0=Y|0,v=e(Y-y0),y1=(y0+1)%f;for(let x=0;x<n;x++,o++){const X=x*k,x0=X|0,u=e(X-x0),x1=(x0+1)%f,q=(a,b,c)=>g[(c*f+b)*f+a],m=(a,b,t)=>a+(b-a)*t;
      R[o]+=w*m(m(m(q(x0,y0,z0),q(x1,y0,z0),u),m(q(x0,y1,z0),q(x1,y1,z0),u),v),m(m(q(x0,y0,z1),q(x1,y0,z1),u),m(q(x0,y1,z1),q(x1,y1,z1),u),v),w2)}}}}
  for(let i=0;i<R.length;i++)d[i]=255*Math.max(0,Math.min(1,(R[i]-.2)/.6));
  const t=new THREE.Data3DTexture(d,n,n,n);t.format=THREE.RedFormat;t.minFilter=t.magFilter=THREE.LinearFilter;t.wrapS=t.wrapT=t.wrapR=THREE.RepeatWrapping;t.unpackAlignment=1;t.needsUpdate=true;return t}

const MAP=`vec2 skyUv(vec3 d){return vec2(atan(d.z,d.x)/6.2831853+.5,sqrt(clamp(asin(clamp(d.y,-1.,1.))/1.5707963,0.,1.)));}`;
export class Sky{
  constructor(renderer,small){this.r=renderer;this.small=small;const rt=(w,h)=>{const t=new THREE.WebGLRenderTarget(w,h,{type:THREE.HalfFloatType,depthBuffer:false});t.texture.wrapS=THREE.RepeatWrapping;return t};
    this.lo=rt(small?768:1536,small?192:384);this.hi=[rt(small?3072:8192,small?640:1280),null];this.ready=false;this.strip=-1;this.sun=V(0,1,0);
    this.cam=new THREE.OrthographicCamera(-1,1,1,-1,0,1);this.quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2));this.quad.frustumCulled=false;this.qs=new THREE.Scene();this.qs.add(this.quad);
    this.bake=new THREE.ShaderMaterial({glslVersion:THREE.GLSL3,depthTest:false,depthWrite:false,uniforms:{s:{value:this.sun},N:{value:noise3()},cover:{value:.5},E:{value:3.4},wisp:{value:.5},amb:{value:V()}},
      vertexShader:'out vec2 q;void main(){q=uv;gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader:`precision highp sampler3D;in vec2 q;out vec4 o;uniform vec3 s,amb;uniform sampler3D N;uniform float cover,E,wisp;${ATM}
      float base(vec3 p){return texture(N,p*vec3(.105,.2,.105)).r;}
      float cd(vec3 p,bool fine){float h=(p.y-1.75)/1.25;if(h<0.||h>1.)return 0.;float w=texture(N,vec3(p.xz*.021,.37)).r,b=base(p);float shape=smoothstep(0.,.10,h)*mix(1.,.25,smoothstep(.25,1.,h));
        float d=b*.62+w*.55-(1.06-cover*.55)+shape*.17-(1.-shape)*.42;if(d<=0.)return 0.;if(fine)d-=(1.-texture(N,p*vec3(.72,.85,.72)).r)*.11+(1.-texture(N,p*2.6).r)*.05;return clamp(d*5.,0.,1.);}
      float hg(float c,float g){return .0796*(1.-g*g)/pow(1.+g*g-2.*g*c,1.5);}
      void main(){float el=q.y*q.y*1.5707963,az=(q.x-.5)*6.2831853;vec3 d=vec3(cos(el)*cos(az),sin(el),cos(el)*sin(az));vec3 a=air(d,s)*E*${GAIN.toFixed(2)};
       vec3 S=toSun(H0+2.,max(s.y,.0))*E;float c=dot(d,s);
       if(d.y>.02){vec2 w=d.xz/d.y*8.;float f=texture(N,vec3(w.x*.012+w.y*.004,w.y*.05,.2)).r*.6+texture(N,vec3(w.x*.05,w.y*.16+w.x*.03,.7)).r*.4,m=texture(N,vec3(w*.007,.9)).r;
         float ci=smoothstep(.45,.95,f)*smoothstep(.42,.72,m)*wisp*smoothstep(.02,.22,d.y);a=mix(a,S*(.13+.9*hg(c,.6))+amb*.4,ci*.55);}
       if(d.y>.026){float t0=1.75/d.y,t1=3./d.y,n=float(${small?26:44}),ds=min((t1-t0)/n,.16),t=t0+ds*fract(sin(dot(q,vec2(127.1,311.7)))*43758.5)*.6,T=1.;vec3 L=vec3(0.);float ph=mix(hg(c,.72),hg(c,-.18),.45)*3.4+.05;float dist=0.,wt=0.;
         for(int i=0;i<${small?26:44};i++){if(T<.02||t>t1)break;vec3 p=d*t;float k=cd(p,true);if(k>0.){float od=0.,st=.055;vec3 lp=p;for(int j=0;j<5;j++){lp+=s*st;od+=cd(lp,j<2)*st;st*=1.7;}
             float h=(p.y-1.75)/1.25,sg=k*17.;float lit=exp(-od*17.)*.75+exp(-od*3.4)*.3;vec3 src=S*lit*ph*1.25+amb*(.55+.65*h);float a1=1.-exp(-sg*ds);L+=T*a1*src;dist+=T*a1*t;wt+=T*a1;T*=1.-a1;}
           t+=ds*(k>0.?1.:1.);}
         float hz=wt>0.?exp(-(dist/wt)*.028):0.,fade=smoothstep(.026,.10,d.y);float A=(1.-T)*fade;a=mix(a,mix(a,L/max(1.-T,1e-3),hz),A);}
       o=vec4(max(a,0.),1.);}`});
    this.mat=new THREE.ShaderMaterial({side:THREE.BackSide,depthWrite:false,fog:false,uniforms:{map:{value:this.lo.texture},s:{value:this.sun},disc:{value:V()}},vertexShader:'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:`varying vec3 d;uniform sampler2D map;uniform vec3 s,disc;${MAP}void main(){vec3 v=normalize(d);vec3 c=texture2D(map,skyUv(v)).rgb;float k=dot(v,s);c+=disc*(smoothstep(.99994,.99998,k)*40.+pow(max(k,0.),1800.)*.5);gl_FragColor=vec4(c,1.);}`});
    this.pm=new THREE.PMREMGenerator(renderer);const es=this.es=new THREE.Scene();this.gm=new THREE.MeshBasicMaterial({color:0x888888,side:THREE.BackSide});
    es.add(new THREE.Mesh(new THREE.SphereGeometry(50,32,16),this.mat));const g=new THREE.Mesh(new THREE.SphereGeometry(40,24,12,0,7,Math.PI*.505,Math.PI*.495),this.gm);es.add(g)}
  draw(t){const r=this.r,k=r.getRenderTarget(),a=r.autoClear;this.quad.material=this.bake;r.autoClear=false;r.setRenderTarget(t);r.render(this.qs,this.cam);r.setRenderTarget(k);r.autoClear=a}
  // quick version now, sharp version in strips once the time slider rests
  set(sun,cover,wisp,E,ground){const u=this.bake.uniforms;this.sun.copy(sun);u.cover.value=cover;u.wisp.value=wisp;u.E.value=E;const z=skyAt(V(.3,.8,.2).normalize(),sun);u.amb.value.set(...z).multiplyScalar(E*GAIN*2.6);
    const T=sunlight(sun.y);this.mat.uniforms.disc.value.set(...T).multiplyScalar(E);this.lo.scissorTest=false;this.draw(this.lo);this.mat.uniforms.map.value=this.lo.texture;this.gm.color.copy(ground);
    const old=this.env;this.env=this.pm.fromScene(this.es,0,.1,100);old?.dispose();this.strip=0;this.wait=performance.now()+(this.first?320:0);this.first=true;return this.env.texture}
  // returns true when the picture changed
  step(now){const t=this.hi[0],n=this.small?10:24;if(this.strip<0||now<this.wait)return false;const w=Math.ceil(t.width/n);t.scissorTest=true;t.scissor.set(this.strip*w,0,w,t.height);this.draw(t);if(++this.strip<n)return false;this.strip=-1;this.mat.uniforms.map.value=t.texture;return true}
}

// ---------- haze that takes blue light out first, as real air does; fogNear carries the density
C.fog_fragment=`#ifdef USE_FOG
 { vec3 ex=exp(-vFogDepth*fogNear*vec3(.72,1.,1.42));gl_FragColor.rgb=gl_FragColor.rgb*ex+fogColor*(1.-ex); }
#endif`;
// reflections come from the sky picture; soft light stays with the hemisphere so it isn't counted twice
C.lights_fragment_maps=C.lights_fragment_maps.replace('iblIrradiance += getIBLIrradiance( geometryNormal );','');
// sunlight glowing through leaves and grass
{ const s=C.lights_fragment_begin,i=s.indexOf('RE_Direct(',s.indexOf('getDirectionalLightInfo('));C.lights_fragment_begin=s.slice(0,i)+`
  #ifdef LEAFY
   reflectedLight.directDiffuse+=directLight.color*material.diffuseColor*vec3(.95,1.05,.32)*(.05+.34*pow(saturate(dot(geometryViewDir,-directLight.direction)),4.));
  #endif
  `+s.slice(i)}

// ---------- camera: contact shading from depth, a little glow, film response
export class Lens{
  constructor(renderer,small){this.r=renderer;this.small=small;this.cam=new THREE.OrthographicCamera(-1,1,1,-1,0,1);this.quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2));this.quad.frustumCulled=false;this.sc=new THREE.Scene();this.sc.add(this.quad);
    const vs='varying vec2 q;void main(){q=uv;gl_Position=vec4(position.xy,0.,1.);}',sm=(u,f)=>new THREE.ShaderMaterial({uniforms:u,vertexShader:vs,fragmentShader:'varying vec2 q;'+f,depthTest:false,depthWrite:false});
    this.main=new THREE.WebGLRenderTarget(4,4,{type:THREE.HalfFloatType,samples:4});this.main.depthTexture=new THREE.DepthTexture(4,4,THREE.UnsignedIntType);
    const half=()=>new THREE.WebGLRenderTarget(4,4,{type:THREE.HalfFloatType,depthBuffer:false});this.ao=half();this.b1=half();this.b2=half();
    this.mao=sm({D:{value:this.main.depthTexture},P:{value:new THREE.Matrix4()},I:{value:new THREE.Matrix4()},px:{value:new THREE.Vector2()},res:{value:new THREE.Vector2()}},`uniform sampler2D D;uniform mat4 P,I;uniform vec2 px,res;
     vec3 vp(vec2 u){u=(floor(u*res+.25)+.5)/res;vec4 a=I*vec4(vec3(u,texture2D(D,u).r)*2.-1.,1.);return a.xyz/a.w;}
     void main(){vec3 p=vp(q);if(-p.z>420.){gl_FragColor=vec4(1.,-p.z,0.,1.);return;}
      vec3 r=vp(q+vec2(px.x,0.))-p,l=p-vp(q-vec2(px.x,0.)),t=vp(q+vec2(0.,px.y))-p,b=p-vp(q-vec2(0.,px.y));vec3 n=normalize(cross(abs(r.z)<abs(l.z)?r:l,abs(t.z)<abs(b.z)?t:b));
      float R=clamp(-p.z*.05,.35,2.2),sr=R*P[1][1]*.5/-p.z,o=0.;vec2 g=mod(floor(gl_FragCoord.xy),4.);float h=fract(dot(g,vec2(.25,.0625))+.03)*6.2831853;
      for(int i=0;i<${small?9:16};i++){float k=(float(i)+.5)/${small?'9.':'16.'},a=h+float(i)*2.39996;vec2 s=vec2(cos(a)*res.y/res.x,sin(a))*k*sr;vec3 v=vp(q+s)-p;float d=length(v);o+=max(0.,dot(v,n)/(d+1e-4)-.10-.012*-p.z/100.)*smoothstep(R*1.6,R*.3,d);}
      gl_FragColor=vec4(clamp(1.-o*${small?'2./9.':'2./16.'},0.,1.),-p.z,0.,1.);}`);
    this.mb=sm({T:{value:null},d:{value:new THREE.Vector2()},cut:{value:0}},`uniform sampler2D T;uniform vec2 d;uniform float cut;void main(){vec3 c=vec3(0.);float w=0.;for(int i=-6;i<=6;i++){float k=exp(-float(i*i)/14.);vec3 v=min(texture2D(T,q+d*float(i)).rgb,vec3(12.));c+=max(v-cut,0.)*k;w+=k;}gl_FragColor=vec4(c/w,1.);}`);
    this.mf=sm({T:{value:this.main.texture},A:{value:this.ao.texture},B:{value:this.b1.texture},px:{value:new THREE.Vector2()},amt:{value:1},k:{value:0}},`uniform sampler2D T,A,B;uniform vec2 px;uniform float amt,k;
     float hh(vec2 p){return fract(sin(dot(p,vec2(12.98,78.23)))*43758.5);}
     void main(){vec3 c=texture2D(T,q).rgb;float z=texture2D(A,q).g,s=0.,w=0.;for(int j=0;j<4;j++)for(int i=0;i<4;i++){vec2 a=texture2D(A,q+(vec2(i,j)-1.5)*px).rg;float g=1./(.12*z+abs(a.g-z));s+=a.r*g;w+=g;}
      float ao=mix(1.,s/w,amt);float lum=dot(c,vec3(.25,.6,.15));c*=mix(vec3(ao),vec3(1.),smoothstep(.5,2.2,lum)*.6);
      c+=texture2D(B,q).rgb*.10;vec2 v=q-.5;c*=1.-dot(v,v)*.34;
      gl_FragColor=vec4(c,1.);
      #include <tonemapping_fragment>
      float y=dot(gl_FragColor.rgb,vec3(.2126,.7152,.0722));gl_FragColor.rgb=max(mix(vec3(y),gl_FragColor.rgb,1.20),0.);gl_FragColor.rgb=pow(gl_FragColor.rgb,vec3(1.27))*1.15;
      #include <colorspace_fragment>
      gl_FragColor.rgb+=(hh(gl_FragCoord.xy+k)-.5)*.012;}`);this.mf.toneMapped=true}
  size(w,h){this.main.setSize(w,h);const a=Math.ceil(w/2),b=Math.ceil(h/2);this.ao.setSize(a,b);this.b1.setSize(Math.ceil(w/5),Math.ceil(h/5));this.b2.setSize(Math.ceil(w/5),Math.ceil(h/5));this.mao.uniforms.px.value.set(1/w,1/h);this.mao.uniforms.res.value.set(w,h);this.mf.uniforms.px.value.set(1/a,1/b);this.w=w;this.h=h}
  pass(m,t){this.quad.material=m;this.r.setRenderTarget(t);this.r.render(this.sc,this.cam)}
  render(scene,cam,ao=1){const r=this.r;r.setRenderTarget(this.main);r.render(scene,cam);const sh=r.shadowMap.autoUpdate;r.shadowMap.autoUpdate=false;
    const u=this.mao.uniforms;u.P.value.copy(cam.projectionMatrix);u.I.value.copy(cam.projectionMatrixInverse);if(ao)this.pass(this.mao,this.ao);
    const b=this.mb.uniforms;b.T.value=this.main.texture;b.cut.value=1.1;b.d.value.set(5/this.w,0);this.pass(this.mb,this.b2);b.T.value=this.b2.texture;b.cut.value=0;b.d.value.set(0,5/this.h);this.pass(this.mb,this.b1);
    this.mf.uniforms.amt.value=ao;this.pass(this.mf,null);r.shadowMap.autoUpdate=sh}
}
