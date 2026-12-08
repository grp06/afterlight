// Ensamble's flow-driven particle pass, rebuilt around a bank of fully 3D
// streamlines. Shared nodes let a single field steer millions of light samples.
struct Node {p:vec4f, col:vec4f};
@group(0) @binding(1) var<storage,read_write> nodes:array<Node>;
@group(0) @binding(2) var<storage,read> drops:array<vec4f>;
const SAMPLES=384u;
const LANES=128u;
@compute @workgroup_size(128)
fn flow(@builtin(global_invocation_id) gid:vec3u) {
  let id=gid.x;
  let k=id%SAMPLES;
  let row=(id/SAMPLES)%LANES;
  let index=id/(SAMPLES*LANES);
  let g=u.gates[index];
  let c=g.origin;
  let family=row/32u;
  let local=row%32u;
  let f=f32(local)/31.;
  let w=f-.5;
  let x=f32(k)/f32(SAMPLES-1u);
  let lane=f32(family);
  let seed=g.shape.x;
  let arms=g.shape.y;
  let spin=u.clock.w;
  let twist=g.shape.z;
  let t=u.clock.z;
  let form=g.color.y;
  let r=g.randoms;
  let angular=lane*1.571+seed*6.+.45*spin;
  let j=(row+u32(r.x*12.))%12u;
  let note=g.notes[j/4u][j%4u];
  let z=c.z;
  let a=TAU*x;


  let timbre=u.body.x+.12*u.rhythm.w;
  let excite=u.rhythm.x+.48*u.rhythm.y;
  let kick=u.rhythm.y;
  var angle=a+angular+u.eye.w;
  var rad=1.;
  var thick=.026;
  var forward=0.;
  var pos=vec3f(0.);
  var strength=1.;
  var dye=0.;


  if(family<2u){
    // Two intertwined families of luminous shell, each scored by twelve pitch lanes.
    let inv=select(1.,-1.,family==1u);
    let b=angular+inv*(w*1.46+.12*sin(6.283*f+spin));
    let u1=angle+inv*.4;
    let op=sin(u1*2.+.8*spin+seed*12.);
    let ruffle=sin((arms+2.)*u1+3.2*f+spin*.7);
    let lobe=.5+.5*sin(u1*arms+inv*2.7*w+spin);
    let fan=sin(1.5*a+spin+lane*1.8+w*3.)*.5+.5;
    rad=.91+.41*w+.225*op+.072*ruffle+.13*note+.042*excite;
    forward=.28*sin(3.*angle+b+inv*spin)+.24*op+.77*w;
    if(form==1.){
      rad+=.52*pow(lobe,2.)+.19*ruffle;
      forward+=.72*cos(arms*angle+spin+f);
      angle+=.18*sin(arms*angle+b);
    }else if(form==2.){
      rad=.54+1.24*abs(cos(1.5*angle+spin*.31+w))+.35*f+.11*ruffle;
      forward+=1.3*sin(2.*angle+4.*f+spin*.3);
    }else if(form==3.){
      rad=.79+.52*w+.07*ruffle+.06*op;
      forward+=1.72*(x-.5)+.57*sin(5.*angle+w*4.);
      angle+=1.8*x+f*.8;
    }else if(form==4.){
      rad=.72+.47*lobe+.16*op+.53*f+.1*ruffle;
      forward+=.41*cos(arms*angle+spin)+w*1.8;
    }
    let beatFront=shock(z+forward*c.w);
    rad+=.146*beatFront+.10*u.section.y;
    angle+=.21*op+inv*.16*w+twist*.24*sin(a*2.+f+spin*.7);
    let tilt=.29+.32*r.z+.23*sin(spin*.6+seed*11.);
    pos=vec3f(cos(angle)*rad,sin(angle)*rad,forward);
    let q=rot(pos.yz,inv*tilt+.18*sin(t*.15));
    pos=vec3f(rot(vec2f(pos.x,q.x),u.eye.w+.32*spin+inv*.31),q.y);
    let ripple=sin(a*(19.+arms)+3.*spin+w*9.);
    pos+=.007*vec3f(ripple,sin(39.*a-w*9.+spin),cos(26.*a+f*7.));
    let density=.5+.5*cos(2.*angle+spin+2.45*w);
    strength=(.17+.95*pow(density,2.)+.3*fan+.33*note)*(.65+.6*beatFront);
    dye=.5+.46*sin(angle+inv*.3+1.67*w+.6*spin);
    thick=.014+.068*fan+.034*note;
  } else if(family==2u){
    // Open, braided streams span the spaces between landmarks, crossing the lens.
    let p=f32(local/8u);
    let h=f32(local%8u)/7.-.5;
    let loc=x*2.-1.;
    let po=loc*loc;
    let theta=p*1.5708+twist+r.z*4.+u.eye.w+.39*spin+loc*(1.35+twist*.79)+.35*h;
    let scroll=loc*4.2+2.55*p+t*.16;
    let curl=.46*sin(scroll+seed*14.+h*.84);
    angle=theta+curl+.28*sin(1.1*scroll+twist*3.1+h*.59);
    rad=.89+.69*po+.33*cos(scroll+p+seed*8.)+.2*h+.08*note;
    rad+=.088*sin(4.*scroll+p+1.8*h)+.1*shock(z+loc*14.);
    pos=vec3f(rot(vec2f(rad,0.),angle),2.46*loc+.3*sin(scroll*.8+h));
    dye=.5+.49*sin(p*1.67+seed*4.5+loc*.7);
    strength=(.48+.63*sq(cos(scroll)))*smoothstep(0.,.22,x)*smoothstep(0.,.22,1.-x);
    thick=.055+.105*sq(sin(x*PI));
  } else {
    // A tilted accretion disk. Musical transients leave fine, expanding wakes.
    let s=vec2f(cos(a),sin(a));let m=u.memory[local];
    let history=select(0.,m.w,m.x> -48.);
    let bend=(.05+.12*r.z)*sin(3.*a+spin*.7+f*2.);
    rad=.58+f*f*(1.92+.44*g.shape.w)+.14*cos(2.*a+seed*3.+spin*.28+f*2.);
    rad+=.04*history+.09*note+.055*sin(a*7.+f*11.+spin*.51);
    let hh=.075*cos(2.*a+f*1.9+spin)+.18*w+.04*sin(f*8.+spin);
    let el=rot(vec2f(s.y*rad,hh+bend),1.14+.27*sin(seed*8.+spin*.43));
    pos=vec3f(rot(vec2f(s.x*rad,el.x),u.eye.w+.21*spin-.13+twist*.51),el.y);
    dye=.5+.48*cos(a-.2);
    strength=.18+.6*pow(abs(cos(a)),3.)+.21*history;
    thick=.035+.04*f;
  }
  // The Splash field lives in local right-handed coordinates, with positive Z toward the eye.
  if(index==1u){
    let p=vec3f(pos.xy,-pos.z)*c.w/u.core.w;
    let q=rot(p.xy,-u.rotation.z);
    let yz=rot(vec2f(q.y,p.z),-u.rotation.y);
    let xz=rot(vec2f(q.x,yz.y),u.rotation.x);
    let v=fluidVelocity(vec3f(xz.x,yz.x,xz.y));
    let drift=drops[(row*977u+k*7u)%arrayLength(&drops)];
    let laminar=clamp(v,vec3f(-3.),vec3f(3.));
    let force=yawPitchRoll(laminar,u.rotation.xyz);
    pos+=vec3f(force.xy,-force.z)*.045*u.rotation.w;
    strength*=1.+u.rotation.w*(-.14+.19*sat(drift.w)+.14*length(laminar));
  }
  let loc=pos*c.w+c.xyz;
  let opacity=smoothstep(-11.,5.,z)*(1.-smoothstep(42.,74.,z));
  let fog=mix(.22,1.,exp(-.035*max(z-16.,0.)));
  let h=fract(g.color.x*.6+u.state.x*.4);
  let chroma=mix(corona(h,dye),vec3f(.95,.89,.86),.09+.27*sq(sin(2.*angle+f*5.4+spin)));
  let b=.54+.24*u.state.z+.16*u.act.z+.14*timbre+.10*u.bands.y+.29*excite+.46*u.section.y;
  let delta=1.-.60*abs(w);
  let power=strength*delta*opacity*fog*b;
  nodes[id].p=vec4f(loc,thick);
  nodes[id].col=vec4f(chroma*power,power);
}
