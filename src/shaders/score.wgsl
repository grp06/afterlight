// All participants read the same score and camera snapshot in one queue submission.
struct Gateway {
  origin:vec4f, shape:vec4f, color:vec4f, randoms:vec4f, notes:array<vec4f,3>,
}
struct Score {
  clock:vec4f, rhythm:vec4f, bands:vec4f, section:vec4f, eye:vec4f,
  core:vec4f, rotation:vec4f, state:vec4f, load:vec4f, identity:vec4f,
  body:vec4f, controls:vec4f, aim:vec4f, timbre:vec4f,
  gates:array<Gateway,4>, memory:array<vec4f,32>, act:vec4f,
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
  return mix(warm(h),cold(h),smoothstep(.22,.78,side));
}
fn shock(depth:f32)->f32 {
  let t=u.state.y;
  let diff=depth-(t*37.0-1.);
  return exp(-.100*diff*diff)*u.controls.w;
}
