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
  let bin=i>>24u;
  let local=i&0xffffffu;
  let copies=u32(ceil(u.load.x*f32(bin+1u)/(4.*196096.)));
  let packed=segments[bin*196608u+local/copies];
  let seg=packed&0x3ffffu;
  let layer=local%copies;
  let density=f32(packed>>18u)*(1./256.);
  if(f32(layer)>=density){return Projection(vec4f(2.,2.,2.,1.),vec3f(0.),vec2f(0.));}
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

  let frac=(f32(knot)+fract(s))/383.;
  let tail=smoothstep(0.,.035,min(frac,1.-frac));
  let correction=clamp(density-f32(layer),0.,1.);
  let power=(.028+.274*r3*r3+1.08*pow(r3,28.))* (1e6/196096.) / density;
  let amount=power*visible(p)*tail*clamp(p.z*.068,.4,1.45)*correction;
  return Projection(project(p),hue*amount,vec2f(0.));
}
@fragment fn point(in:Projection)->@location(0) vec4f {return vec4f(in.c,1.);}
@vertex fn motes(@builtin(vertex_index) vertex:u32,@builtin(instance_index) i:u32)->Projection{
  var h=pcg(7u*i+912763u);
  let r=rnd(&h);let b=rnd(&h);let z=fract(rnd(&h)-u.eye.x/56.)*56.;
  let a=r*TAU;
  let d=(.35+b*b*31.);
  let burst=u.voices.y*pow(max(0.,1.-b),3.);
  let p=rot(vec2f(cos(a),sin(a))*(d+burst*1.8),u.eye.w*.74+u.clock.w*.13);
  var pos=vec3f(p+vec2f(.8*sin(z*.17+u.body.z),.7*cos(z*.23)),z);
  let base=project(pos);
  let v=vec2f(f32(vertex&1u),f32(vertex/2u))*2.-1.;
  let light=rnd(&h);
  let size=.00084+.0026*pow(light,9.)+.011*pow(light,81.)+.0016*burst;
  let bright=visible(pos)*(.24+u.bands.y*.85+u.rhythm.x*.38+burst*1.4)*(.23+2.*light*light);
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


// The upper partials of a sustained voice unfurl an iridescent veil. Each
// vertex reads the note and attack that were heard at this world distance.
@vertex fn veil(@builtin(vertex_index) vertex:u32,@builtin(instance_index) inst:u32)->Projection{
  let row=inst%32u;
  let wing=inst/32u;
  let t=f32(vertex/2u)/191.;
  let f=f32(row+vertex%2u)/32.;
  let s=f-.5;
  let side=select(-1.,1.,wing==1u);
  let z=2.+t*49.;
  var mid=0.;var loud=0.;var accum=.002;
  // Read records by birth distance. Inserting a new note leaves the tail in place.
  for(var j=0;j<32;j++){
    let m=u.memory[j];
    let w=exp(-.087*sq((44.+m.x)-z))*step(-62.,m.x);
    mid+=w*max(0.,m.y)/11.;
    loud+=w*m.z;
    accum+=w;
  }
  mid/=accum;
  loud/=accum;
  let phase=side*u.place.x*TAU;
  let roll=u.eye.w;
  let note=mid-.5;
  let sway=.14*(z+u.eye.x)+phase+.22*u.clock.z;
  let angle=side*(.99+.53*cos(sway)+.43*note)+s*.81;
  let drift=sin(3.1*sway+f*6.9+phase);
  let singing=u.voices.w;
  let span=1.85+1.7*singing+.52*u.song.y;
  let height=5.8+1.12*note+1.1*sin(sway)+s*span+.32*drift+.37*shock(z);
  let along=vec2f(sin(angle),cos(angle))*height;
  let point=rot(along-u.camera.xy*.70+vec2f(.13,.27)+z*u.aim.xy,roll);
  let pos=vec3f(point,z);
  let rim=.26+.81*pow(.5+.5*cos(11.*s+drift+phase),5.);
  let fade=smoothstep(2.,9.,z)*(1.-smoothstep(34.,51.,z));
  let hue=corona(u.state.x,.5+.46*sin(2.*s+phase+note*1.84+sway));
  let color=mix(hue,vec3f(.95,.91,.86),.075+.34*sq(cos(sway*1.7+f*1.3)));
  let energy=fade*(.18+.82*loud)*(.16+1.45*singing+.97*u.section.z)*rim;
  return Projection(project(pos),color*energy,vec2f(f,t));
}
@fragment fn velvet(in:Projection)->@location(0) vec4f{
  let f=in.uv.x;
  let selvedge=exp(-min(f,1.-f)*180.);
  let thread=pow(.5+.5*cos(f*TAU*62.),12.)*(1.-smoothstep(.003,.009,fwidth(f)));
  let filament=pow(.5+.5*cos(f*TAU*6.+.4*sin(in.uv.y*21.)),6.);
  return vec4f(in.c*(.024+.18*thread+.053*filament+.77*selvedge),1.);
}
