struct Node {p:vec4f, col:vec4f};
@group(0) @binding(1) var<storage,read> nodes:array<Node>;
@group(0) @binding(2) var<storage, read> segments:array<u32>;
struct Projection { @builtin(position) p: vec4f, @location(0) c:vec3f, @location(1) uv:vec2f }
fn visible(v:vec3f)->f32 {
  return smoothstep(.55,3.6,v.z)*(1.-smoothstep(36.,72.,v.z));
}
@vertex fn silk(@builtin(vertex_index) vert:u32,@builtin(instance_index) inst:u32)->Projection{
  let n=nodes[inst*384u+vert/2u];
  let next=nodes[inst*384u+min(vert/2u+1u,383u)];
  let prev=nodes[inst*384u+max(vert/2u,1u)-1u];
  let dir=(next.p.xyz-prev.p.xyz);
  let v=select(-1.,1.,vert%2u==1u);
  let side=normalize(cross(dir,n.p.xyz)+vec3f(1.e-7));
  let r=pcg(inst*17u);
  let fine=r%6u;
  let width=select(.0028+f32(r%17u)*.00035, n.p.w*.68,fine<2u);
  let p=n.p.xyz+side*width*v;
  let tint=select(.33,.061,fine<2u);
  let power=select(1.,3.8,r%16u==0u);
  let fade=sin(PI*f32(vert/2u)/383.);
  return Projection(project(p),n.col.xyz*visible(p)*tint*power*min(fade*9.,1.),vec2f(v,0.));
}
@fragment fn gloss(in:Projection)->@location(0) vec4f{
  return vec4f(in.c*(1.-abs(in.uv.x)),1.);
}
// A particle's local coordinate runs along a streamline. Density can change
// without re-seeding existing points, so quality changes don't cause a jump.
@vertex fn stars(@builtin(vertex_index) i:u32)->Projection{
  let copies=u32(ceil(u.load.x/196096.));
  let seg=segments[i/copies];
  let layer=i%copies;
  let knot=seg%384u;
  let lane=(seg/384u)%128u;
  let src=pcg((layer+3u)*114109u+(lane+7u)*33463u);
  let velocity=.0215+.039*f32(src&1023u)*(1./1024.);
  let s=fract(u.clock.w*velocity+u.eye.x*.002)*383.+f32((src>>10u)&65535u)*(1./65536.);
  let k=(knot+766u-u32(floor(s)))%383u;
  let seed=pcg(src+k*78317u);
  let scatter=pcg(seed+34303u);
  let r3=f32(scatter&65535u)*(1./65536.);
  let c=vec3f(f32(seed&1023u),f32((seed>>10u)&1023u),f32((seed>>20u)&1023u))*(2./1024.)-1.;
  let a=nodes[seg];let b=nodes[seg+1u];
  let pos=mix(a.p,b.p,fract(s));
  let hue=mix(a.col.xyz,b.col.xyz,fract(s));
  let w=.5+6.*r3*r3*r3;
  let p=pos.xyz+c*(pos.w*w+.003);
  let density=u.load.x/196096.;
  let frac=(f32(knot)+fract(s))/383.;
  let tail=smoothstep(0.,.035,min(frac,1.-frac));
  let correction=clamp(density-f32(layer),0.,1.);
  let power=(.028+.274*r3*r3+1.08*pow(r3,28.))*1e6/u.load.x;
  let amount=power*visible(p)*tail*clamp(p.z*.068,.4,1.45)*correction;
  return Projection(project(p),hue*amount,vec2f(0.));
}
@fragment fn point(in:Projection)->@location(0) vec4f {return vec4f(in.c,1.);}
@vertex fn motes(@builtin(vertex_index) vertex:u32,@builtin(instance_index) i:u32)->Projection{
  var h=pcg(7u*i+912763u);
  let r=rnd(&h);let b=rnd(&h);let z=fract(rnd(&h)-u.eye.x/56.)*56.;
  let a=r*TAU;
  let d=(.35+b*b*31.);
  let p=rot(vec2f(cos(a),sin(a))*d,u.eye.w*.74+u.clock.w*.13);
  var pos=vec3f(p+vec2f(.8*sin(z*.17+u.body.z),.7*cos(z*.23)),z);
  let base=project(pos);
  let v=vec2f(f32(vertex&1u),f32(vertex/2u))*2.-1.;
  let light=rnd(&h);
  let size=.00084+.0026*pow(light,9.)+.011*pow(light,81.);
  let bright=visible(pos)*(.24+u.bands.y*.85+u.rhythm.x*.38)*(.23+2.*light*light);
  let dir=normalize(pos.xy+vec2f(.00001));
  let stretch=dot(v,dir)*min(11.,u.load.z*1.5/max(pos.z,.3));
  let delta=(v+dir*stretch)*vec2f(1./u.eye.z,1.)*size;
  let color=mix(corona(u.state.x,rnd(&h)),vec3f(1.),light*.66);
  return Projection(base+vec4f(delta*max(9.,z),0.,0.),color*bright,v);
}
@fragment fn sparkle(in:Projection)->@location(0) vec4f{
  let r=length(in.uv);
  let hot=exp(-r*r*32.)+.048*max(0.,1.-r);
  return vec4f(in.c*hot,1.);
}

// A scored rib is born on each measured half beat. The record keeps its birth
// distance, note, energy and accent while the listener flies past it.
@vertex fn ribs(@builtin(vertex_index) vertex:u32,@builtin(instance_index) i:u32)->Projection{
  let m=u.memory[i/6u];
  let spoke=f32(i%6u);
  let pitch=max(0.,m.y);
  let z=23.+m.x;
  let t=f32(vertex/2u)/159.;
  let side=f32(vertex%2u)*2.-1.;
  let note=TAU*pitch/12.;
  let arc=TAU*spoke/6.+note+u.eye.w+.065*m.x+u.clock.w*.36;
  let scale=1.18+.63*m.z+.37*cos(note+.15*m.x);
  let a=arc+(t-.5)*scale;
  let crest=sin(t*PI);
  let ripple=.35*sin(3.*a+note+u.clock.w)+.11*cos(12.*t+note);
  let r=4.2+.57*m.w+.29*sin(note+3.1*spoke)+.84*(1.-crest)+ripple;
  let s=fract(pitch/7.+spoke*.167);
  let arcWidth=(.012+.092*m.w)*crest;
  let l=r+side*arcWidth;
  let xy=rot(vec2f(l,0.),a);
  let p=vec3f(xy+vec2f(u.aim.x,u.aim.y)*z,z+crest*1.3+sin(a*3.+u.clock.w)*.6);
  let fade=visible(p)*smoothstep(0.,3.,-m.x)*(1.-smoothstep(14.,23.,-m.x));
  let lit=.26+.5*sq(cos(2.*a+u.clock.w))+1.95*shock(z)+.65*u.rhythm.x;
  let hue=mix(corona(u.state.x,s),vec3f(1.,.92,.84),.13+.30*crest*crest);
  let on=(.15+.84*u.act.x+.5*u.section.x)*(.15+.85*m.z)*(.35+.77*m.w);
  return Projection(project(p),fade*hue*on*lit,vec2f(side,t));
}
@fragment fn glassRib(in:Projection)->@location(0) vec4f {
  let side=in.uv.x;
  let v=in.uv.y;
  let sheen=pow(sat(.5+.5*sin(PI*3.*v+u.clock.w*1.5+side*.4)),16.);
  let b=.038+.11*sheen+.64*exp(-abs(side+.78)*12.)+.16*pow(abs(side),4.);
  return vec4f(in.c*b,1.);
}
