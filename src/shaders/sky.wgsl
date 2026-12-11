// A distant layer of turbulent gas and recursively folded matter. The orbit
// trap is adapted from UMBRAL VX's Mandelbox distance estimator.
@group(0) @binding(1) var noiseTex:texture_2d<f32>;
@group(0) @binding(2) var smp:sampler;
fn noise(p:vec2f)->f32 {return textureSampleLevel(noiseTex,smp,p/256.,0.).x;}
fn cloud(p:vec2f)->f32 {
  var q=p;var a=.50;var v=0.;
  for(var k=0;k<7;k++){
    v+=a*noise(q); a*=.53;
    q=vec2f(1.62*q.x-1.32*q.y,1.32*q.x+1.62*q.y)+4.81;
  }
  return v;
}
fn folded(p:vec3f)->vec2f{
  var z=p;var dr=1.;var trap=1.e4;
  for(var i=0;i<6;i++){
    z=clamp(z,vec3f(-1.),vec3f(1.))*2.-z;
    let r2=dot(z,z);
    let h=clamp(1./max(.25,r2),1.,4.);
    z=z*h*(-1.94)+p;
    dr=dr*h*1.94+1.;
    trap=min(trap,r2);
  }
  return vec2f(length(z)/dr,trap);
}
@fragment fn fs(in:VO)->@location(0) vec4f {
  let time=u.clock.z;
  let uv=screen(in.uv);
  let q=rot(uv+.06*vec2f(sin(time*.088),cos(time*.11))+u.aim.xy,-.37-u.eye.w*.46+sin(time*.05)*.45);
  let base=vec2f(q.x*2.3,q.y*4.7)+vec2f(16.+time*.017,23.);
  let warp=vec2f(cloud(base*1.23),cloud(base+73.));
  let steam=cloud(base+warp*2.1);
  let c=cloud(base*2.7+warp*3.3+steam);
  let lane=q.y+.21*(steam-.5)+.05*sin(5.*q.x+time*.13);
  let plane=exp(-abs(lane)*6.6);
  let highlight=exp(-abs(lane+.04*(c-.6))*23.);
  let h=u.state.x;
  let hue=corona(h,smoothstep(-.40,.37,q.x+.63*(warp.x-.5)));
  let dust=pow(max(0.,steam*.6+c*.64-.22),3.);
  let lit=plane*(dust+.017)*.44+highlight*(c*c*c)*.21;
  var col=vec3f(.0008,.0016,.005)+mix(hue,vec3f(.18,.28,.54),.42)*(lit+.06*dust);
  let ts=u.clock.w*.09;
  let pos=vec3f(rot(q,ts)*3.2,1.44+.065*sin(ts*4.)+u.eye.x*.002);
  let fractal=folded(pos+vec3f(.71,.39,0.));
  let haze=exp(-32.*fractal.x)*exp(-2.1*fractal.y);
  let aurora=abs(steam-.46);
  col+=hue*haze*(.012+.08*plane)*(.18+u.section.x+u.identity.y);
  col+=vec3f(.022,.039,.079)*sq(sat(.18+warp.x*.69))*exp(-3.*length(uv));
  col*=.56+.62*u.state.z+.095*u.rhythm.x;
  if(u.controls.x<.5){
    let lamp=beacon();
    let sun=daylight();
    let disc=length(uv-lamp);
    let night=mix(.24,.80,u.climate.z);
    col*=night;
    // Diffraction rings and veils of dust at the far end of the flight.
    let horizon=rot(uv-lamp,-u.eye.w);
    let radius=.023+.013*u.climate.w+.005*u.rhythm.y;
    let ring=exp(-abs(disc-radius)*390.);
    let penumbra=smoothstep(.0,.023,disc-radius);
    let band=exp(-abs(horizon.y)*135.)*exp(-abs(horizon.x)*6.);
    let halo=exp(-disc*8.)*(.36+.48*steam)+.13*exp(-disc*2.7);
    col+=sun*((halo+band*.32)*penumbra+ring*2.1);
    col+=sun*(1.-smoothstep(.0,radius,disc))*.016;
    col+=hue*.052*cloud(base*1.4+steam)*exp(-abs(horizon.y)*5.);
  }
  return vec4f(col,1.);
}
