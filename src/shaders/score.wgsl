// All participants read the same score and camera snapshot in one queue submission.
struct Gateway {
  origin:vec4f, shape:vec4f, color:vec4f, randoms:vec4f, notes:array<vec4f,3>,
}
struct Stroke { origin: vec4f, pitch: vec4f, drum: vec4f, seed: vec4f }
struct Score {
  clock:vec4f, rhythm:vec4f, bands:vec4f, section:vec4f, eye:vec4f,
  core:vec4f, rotation:vec4f, state:vec4f, load:vec4f, identity:vec4f,
  body:vec4f, controls:vec4f, aim:vec4f, timbre:vec4f,
  gates:array<Gateway,4>, memory:array<vec4f,32>, act:vec4f,
  place:vec4f, visit:vec4f, voices:vec4f, song:vec4f,
  notes:array<vec4f,16>, regions:array<vec4f,4>, layers:vec4f,
  waves:array<vec4f,5>, camera:vec4f,
  relief:array<vec4f,64>, sun:vec4f, shade:vec4f, stretch:vec4f, budget:vec4f,
  climates:array<vec4f,4>, born:array<vec4f,16>, climate:vec4f, stage:vec4f,
  strokes:array<Stroke,32>, biome:vec4f,
}
@group(0) @binding(0) var<uniform> u:Score;
const PI=3.14159265359;
const TAU=6.28318530718;
fn sat(a:f32)->f32 {return clamp(a,0.,1.);}
fn sq(a:f32)->f32 {return a*a;}
fn rot(p:vec2f,t:f32)->vec2f {let c=cos(t);let s=sin(t);return vec2f(c*p.x-s*p.y,s*p.x+c*p.y);}
fn yawPitchRoll(p:vec3f,ang:vec3f)->vec3f {
  let h=rot(p.xz,-ang.x);
  let v=rot(vec2f(p.y,h.y),ang.y);
  return vec3f(rot(vec2f(h.x,v.x),ang.z),v.y);
}
fn project(p:vec3f)->vec4f {
  return vec4f(p.xy*vec2f(u.eye.y/u.eye.z,u.eye.y),p.z-.12,p.z);
}
fn screen(p:vec2f)->vec2f { return (p-.5)*vec2f(u.eye.z,-1.); }
fn toUV(p:vec2f)->vec2f { return .5+p*vec2f(1./u.eye.z,-1.); }
fn warm(t:f32)->vec3f {
  let iris=.5-.5*cos(TAU*(t+.018));
  let a=mix(vec3f(1.,.262,.051),vec3f(1.,.051,.232),iris*iris*.64);
  let b=mix(vec3f(1.,.55,.14),vec3f(.92,.71,.49),iris);
  return mix(mix(a,b,sat(u.act.y)),vec3f(.77,.115,.98),sat(-u.act.y)*.85);
}
fn cold(t:f32)->vec3f {
  let blue=.5-.5*cos(TAU*t);
  let a=mix(vec3f(.023,.434,.91), vec3f(.18,.071,.8), blue*.75);
  return mix(mix(a,vec3f(.024,.77,.59),sat(u.act.y)),vec3f(.052,.31,.83),sat(-u.act.y));
}
fn corona(h:f32,side:f32)->vec3f {
  let old=mix(warm(h),cold(h),smoothstep(.22,.78,side));
  let pig=mix(u.sun.rgb,u.shade.rgb,smoothstep(.18,.82,side));
  return mix(old,pig,u.sun.a);
}
fn shock(depth:f32)->f32 {
  var pressure=0.;
  for (var i=0;i<5;i++){
    let w=u.waves[i];
    let diff=depth-w.z-w.x*37.;
    pressure=max(pressure,exp(-.105*diff*diff)*w.y);
  }
  return pressure;
}
fn toFluid(p:vec3f)->vec3f{
  let a=(p-u.core.xyz)*vec3f(1.,1.,-1.)/u.core.w;
  let q=rot(a.xy,-u.rotation.z);
  let yz=rot(vec2f(q.y,a.z),-u.rotation.y);
  let xz=rot(vec2f(q.x,yz.y),u.rotation.x);
  return vec3f(xz.x,yz.x,xz.y)/u.stretch.xyz;
}
fn fromFluid(p:vec3f)->vec3f{
  return u.core.xyz+yawPitchRoll(p*u.stretch.xyz,u.rotation.xyz)*vec3f(1.,1.,-1.)*u.core.w;
}

// One remote source for the sky, volume and specular highlights. The
// direction is inertial through a bank. Pitch pulls it toward the skyline.
fn beacon()->vec2f{
  let swing=.27*sin(.042*u.clock.z+.21*u.body.z)+.12*(u.climate.w-u.climate.y);
  let height=.115+.11*u.climate.z+.05*sin(.13*u.clock.z)+.012*u.stage.x;
  return rot(vec2f(swing,height),u.eye.w)+u.aim.xy*.46;
}
fn daylight()->vec3f{
  let lamp=mix(u.sun.rgb,u.shade.rgb,.27+.44*u.climate.z);
  return mix(lamp,vec3f(1.,.83,.58),.38+.16*u.section.x);
}
