// March the exact columns used by Splash, then carve a Mandelbox orbit trap
// into the optical coating. Ray parameter t is eye depth, the same as Mercury.
@group(0) @binding(1) var plates:texture_2d_array<f32>;
@group(0) @binding(2) var smp:sampler;
fn enamel(p:vec3f)->vec2f{
  var q=p;
  var trap=2.;
  var seam=2.;
  let scale=-1.94-.22*u.place.x;
  for(var k=0;k<6;k++){
    q=2.*clamp(q,vec3f(-1.),vec3f(1.))-q;
    let d=dot(q,q);
    trap=min(trap,d);
    seam=min(seam,abs(q.x+q.z*.25));
    q=q*clamp(1./max(.18,d),1.,5.)*scale+p;
  }
  return vec2f(trap,seam);
}
@fragment fn fs(in:VO)->@location(0) vec4f{
  let rd=vec3f(screen(in.uv)*2./u.eye.y,1.);
  let ro=toFluid(vec3f(0.));
  let dir=toFluid(rd*u.core.w)-ro;
  let inv=inverseSqrt(dot(dir,dir));
  let ray=dir*inv;
  let b=dot(ro,ray);
  let d=b*b-dot(ro,ro)+1.04;
  if(d<=0.){return vec4f(0.);}
  var t=max(.025,-b-sqrt(d));
  let farZ=-b+sqrt(d);
  var p=vec3f(0.);
  var hit=false;
  var n=vec3f(0.);
  for(var k=0;k<32;k++){
    p=ro+ray*t;
    let dist=barrierFrame(p,u.place.x,u.place.y,u.place.z);
    if(dist.w<.00175){n=dist.xyz;hit=true;break;}
    t+=dist.w;
    if(t>farZ){break;}
  }
  if(!hit){return vec4f(0.);}
  let uv=p.xy*.5+.5;
  let life=textureSampleLevel(plates,smp,uv,i32(u.visit.y),0.);
  let vein=enamel(p*vec3f(6.8,2.8,6.8)+vec3f(.71,u.place.x,.21));
  let trench=exp(-vein.y*75.);
  let col=corona(u.state.x,.5+.52*sin(7.3*p.x+1.8*p.y+u.place.x*TAU));
  let z=t*inv*u.core.w;
  let bounce=reflect(ray,n);
  let strip=pow(sat(1.-abs(bounce.x+.23*bounce.z-.12)),19.);
  let fres=pow(1.-sat(dot(n,-ray)),4.);
  let rim=vec3f(1.2,.93,.67)*(.61*strip+.14*fres);
  let dark=mix(vec3f(.005,.008,.023),col,.065+.075*life.g);
  let pattern=.09*trench+.09*life.r+.32*life.r*life.b+.14*life.a+.062*exp(-6.*vein.x);
  let spark=exp(-sq((p.y-.54+.37*u.place.z)*60.));
  let cloud=col*(pattern*(1.+1.44*shock(z)+.8*u.rhythm.y)+.47*spark);
  return vec4f(dark+cloud+rim,z);
}
