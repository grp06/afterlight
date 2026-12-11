// March the projected light cone against the *current* opaque geometry.
// RGB stores in-scattered radiance. Alpha attenuates the direct illumination.
// A rotating light behind an arch leaves a gap in the shafts.
@group(0) @binding(1) var opaque:texture_depth_2d;
@group(0) @binding(2) var water:texture_2d<f32>;
@group(0) @binding(3) var smp:sampler;
fn distanceAt(uv:vec2f)->f32{
  let dims=vec2i(textureDimensions(opaque));
  let z=textureLoad(opaque,clamp(vec2i(uv*vec2f(dims)),vec2i(0),dims-1),0);
  return min(86.,.12/max(.001,1.-z));
}
fn glassRay(p:vec2f)->vec2f{
  let sampleN=textureSampleLevel(water,smp,p,0.);
  return sampleN.xy*(.84-.3*abs(sampleN.z));
}
@fragment fn scatter(in:VO)->@location(0) vec4f{
  let delta=beacon()-screen(in.uv);
  let offset=toUV(beacon())-in.uv;
  let len=length(delta);
  let z=distanceAt(in.uv);
  let jitter=fract(52.982*fract(dot(floor(in.pos.xy),vec2f(.06711,.00584))));
  let steps=select(12,24,u.budget.w>1.);
  var openSky=0.;
  var shade=0.;
  // The projected depth of the segment to a distant source is nonlinear.
  for(var k=0;k<steps;k++){
    let t=(f32(k)+jitter+.12)/f32(steps);
    let d=distanceAt(in.uv+offset*t);
    let zRay=z/max(.045,1.-.90*t);
    let occ=smoothstep(.24,2.+.1*z,zRay-d);
    openSky+=(.16+.84*smoothstep(7.,61.,d))*(1.-.73*t);
    shade+=occ*(1.-smoothstep(.04,.46,t));
  }
  let sky=openSky/f32(steps);
  let sun=daylight();
  let medium=1.-exp(-.066*z);
  let shafts=pow(sky*1.50,2.)*(.092+.17*u.climate.z+.074*u.section.x+.22*u.section.y);
  var radiance=sun*medium*(.014+.043*sky+shafts)*exp(-2.42*len);
  let shadow=1.-min(.5,shade*2.6/f32(steps))*(1.-smoothstep(36.,82.,z));
  // Use the actual normal field, projected toward the light. Where
  // neighbouring refracted rays converge, light concentrates on the stone.
  if(u.rotation.w>.008 && z<75.){
    let p=in.uv+offset*.18;
    let hit=textureSampleLevel(water,smp,p,0.);
    let spacing=vec2f(.004,.007);
    let x=glassRay(p+vec2f(spacing.x,0.))-hit.xy*(.84-.3*abs(hit.z));
    let y=glassRay(p+vec2f(0.,spacing.y))-hit.xy*(.84-.3*abs(hit.z));
    let strength=min(.049,.004*max(z-hit.w,0.));
    let area=abs(determinant(mat2x2f(vec2f(1.,0.)+x*strength/spacing.x,vec2f(0.,1.)+y*strength/spacing.y)));
    let focus=clamp(1./(.13+area)-.86,0.,3.);
    radiance+=sun*focus*.22*sat(length(hit.xyz))*u.rotation.w*smoothstep(0.,.65,z-hit.w);
  }
  return vec4f(radiance,shadow);
}
