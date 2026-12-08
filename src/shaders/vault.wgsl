// A chamber cut through a family of UMBRAL Mandelboxes, sampled in world
// space. Each step advances by the local conservative distance estimate.
fn mineral(p:vec3f)->vec3f {
  let size=3.6;
  let twist=.068*p.z+.21*u.clock.w;
  let q=rot(p.xy,twist);
  let aperture=2.95+.34*cos(p.z*.86+u.clock.w)-.11*u.rhythm.y;
  let tube=aperture-length(p.xy);
  if(tube>1.25){return vec3f(tube*.65,1.,0.);}
  // Repeated bevels, with the heart of the chamber kept navigable.
  let ax=abs(q);
  let face=vec2f(max(ax.x,ax.y),min(ax.x,ax.y));
  let sector=abs(rot(face,-PI*.125));
  let ring=floor((p.z+1.6)/3.2);
  let dz=abs(p.z-ring*3.2);
  let flute=abs(sector.y-round(sector.y/.54)*.54);
  let range=4.6+.59*sin(ring*1.21+u.clock.w*.3);
  let blade=range-sector.x-.46*sin(sector.y*4.6+ring*.87)-.25*cos(p.z*2.);
  let wall=blade+max(.0,dz-.12)*1.2;
  let spine=max(3.55+.52*flute-.29*cos(p.z*1.43)-sector.x,abs(sector.y)-.115);
  let edge=min(abs(dz-.12),abs(flute-.23));
  let y=vec3f(sector-vec2f(3.91,1.45),dz)/size;
  let v0=y+vec3f(-.21,.37,.11);
  var v=v0;var dr=1.;var trap=1.e3;var seams=20.;
  let factor=-2.11+.23*u.act.w;
  for(var j=0;j<4;j++){
    v=2.*clamp(v,vec3f(-1.),vec3f(1.))-v;
    let r2=dot(v,v);
    let m=clamp(1./max(.21,r2),1.,4.8);
    v=v*(factor*m)+v0;
    dr=dr*abs(factor)*m+1.;
    trap=min(trap,r2);seams=min(seams,abs(v.x)+abs(v.z));
  }
  let d=length(v)/dr*size;
  let relief=.083*min(1.,d*4.4);
  let ridge=max(tube,min(spine,wall*.55+relief));
  return vec3f(.67*ridge,trap,edge);
}
@fragment fn fs(in:VO)->@location(0) vec4f{
  if(u.act.x<.008){return vec4f(0.);}
  let uv=screen(in.uv);
  let rd=normalize(vec3f((uv-u.aim.xy*.7)*2.,u.eye.y));
  let ro=vec3f(.54*sin(.14*u.eye.x),.37*cos(.23*u.eye.x),u.eye.x);
  var t=1.4;var occ=0.;var h=vec3f(0.);
  var hit=false;var ao=0.;
  for(var j=0;j<49;j++){
    let p=ro+rd*t;
    h=mineral(p);
    let tolerance=.0026*t;
    if(h.x<tolerance){hit=true;ao=f32(j);break;}
    t+=.83*h.x;
    if(t>29.){break;}
    occ+=.007*exp(-h.x*3.);
  }
  let tint=corona(u.state.x,.5+.5*sin(atan2(rd.x,rd.y)+u.clock.w*.41));
  if(!hit){return vec4f(tint*.10*occ,0.);}
  let p=ro+rd*t;
  let e=max(.018,.0034*t);
  let x=vec2f(e,0.);
  let n=normalize(vec3f(mineral(p+x.xyy).x,mineral(p+x.yxy).x,mineral(p+x.yyx).x)-h.x+vec3f(1.e-6));
  let key=normalize(vec3f(-1.,1.6,-.8));
  let spec=pow(sat(dot(reflect(rd,n),key)),21.);
  let diff=sat(.32+.68*dot(n,key));
  let fres=pow(1.-abs(dot(n,rd)),2.);
  let rim=exp(-h.z*67.)*(.13+.98*shock(t)+.28*u.rhythm.x);
  let mirror=pow(sat(dot(reflect(rd,n),normalize(vec3f(.2,-.36,.7)))),7.);
  let patina=mix(vec3f(.59,.70,.86),tint,sat(.23+h.y));
  let ink=1.2*exp(-t*.042)*(.43+.57*exp(-ao*.035));
  let lighting=patina*(.008+.083*diff+.095*fres+mirror*.97)+tint*(rim+.16*occ)+spec*1.6;
  return vec4f(lighting*ink,(1.-smoothstep(18.,30.,t))*.9);
}
