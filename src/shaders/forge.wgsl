// A stave is born ahead of the listener at an absolute distance along the
// course. Its age comes from PCM time. Every child grows from the parent's
// position on that curve, including the cloth edge and the broken joint.
struct Art {
  @builtin(position) clip:vec4f,
  @location(0) p:vec3f,
  @location(1) uv:vec4f,
  @location(2) tint:vec4f,
}
fn art(p:vec3f,uv:vec4f,c:vec4f)->Art{return Art(project(p),p,uv,c);}
fn emptyArt()->Art{return Art(vec4f(0.,0.,-1.,1.),vec3f(0.),vec4f(0.),vec4f(0.));}
fn signature(s:Stroke)->f32{return fract(s.pitch.x*.618034+s.seed.y*.57);}
fn reach(s:Stroke)->f32{
  return smoothstep(-.034,.59-.24*s.drum.w-.18*s.seed.x,s.origin.w);
}
fn curve(s:Stroke,t:f32,side:f32,flute:f32)->vec3f{
  let key=signature(s);
  let phase=(key+.11*side)*TAU;
  let note=clamp((s.pitch.x-55.)/27.,-.6,1.);
  let width=5.6+3.1*s.drum.z+1.2*key;
  let choir=sat(.13+.72*s.pitch.z+.34*s.pitch.w+.72*s.seed.x);
  let bend=smoothstep(.05,1.,t);
  let bend2=t*t*t;
  let fork=flute*smoothstep(.24,.94,t);
  let curl=sin(phase+4.*t)*sin(PI*t);
  let closed=choir*(.34+.66*key);
  let blade=.42+1.63*s.drum.y+1.2*(1.-choir);
  let suspension=u.biome.z;
  let x=width*(1.-bend2*closed)+1.12*sin(t*PI)+.85*curl+fork*blade+
     4.8*suspension+2.4*u.biome.x+u.biome.y*(.6*floor(5.*t)-1.);
  let y=-4.25+suspension*(5.+2.8*sin(phase))+(8.5+5.*note+3.1*s.pitch.w+4.2*s.seed.x)*t+.54*curl-abs(fork)*.72;
  let offset=.87*sin(phase+t*3.)+.127*clamp(s.pitch.y,-12.,12.)*bend+fork*1.18;
  var xy=vec2f(side*x,y);
  let lean=(.16*side+.41*(key-.5))*sin(t*PI);
  xy=rot(xy,lean);
  return s.origin.xyz+vec3f(rot(xy,u.eye.w),offset);
}
fn colorOf(s:Stroke,side:f32)->vec3f{
  return corona(u.state.x,sat(.45+.35*side+.35*(signature(s)-.5)));
}
@vertex fn arch(@builtin(vertex_index) v:u32,@builtin(instance_index) id:u32)->Art{
  let s=u.strokes[id/48u];
  let side=select(-1.,1.,(id/24u)%2u==1u);
  let flute=f32((id/8u)%3u)-1.;
  let k=signature(s);
  let age=s.origin.w;
  let sideAge=age-.05*abs(flute);
  let grown=reach(s);
  let t=mix(select(.0,.18,flute!=0.),grown,f32(v/2u)/44.);
  if(grown<.002 || s.origin.z< -3. || (flute!=0. && (s.pitch.w<.16||grown<.18))){return emptyArt();}
  let polar=f32(id%8u+v%2u)/8.;
  let angle=polar*TAU+.34+.74*t+side*.15;
  let joint=.48+.17*k;
  let split=smoothstep(.14,.51,s.drum.x);
  let cut=split*smoothstep(joint-.02,joint+.02,t);
  let gap=split*(1.-smoothstep(.01,.065,abs(t-joint)));
  let tip=smoothstep(.77,1.,t);
  let taper=(1.-.94*tip)*(.68+.32*smoothstep(.0,.27,sideAge));
  let girth=(.078+.19*s.drum.w+.14*s.pitch.w+.30*s.seed.x)*taper*(1.-.51*u.biome.z);
  let collar=pow(.5+.5*cos(t*PI*(14.+floor(4.*k))),16.);
  let radius=girth*(1.+.34*collar)*select(.32,1.,flute==0.)*(1.-smoothstep(8.,11.,age));
  let center=curve(s,t,side,flute);
  let tangent=normalize(curve(s,t+.003,side,flute)-center+vec3f(1e-6));
  let right=normalize(cross(tangent,vec3f(0.,0.,1.))+vec3f(1.e-7));
  let shift=cut*smoothstep(.02,.65,age);
  let pos=center+radius*(cos(angle)*right+sin(angle)*cross(tangent,right))+
      vec3f(rot(vec2f(side*.78,-.54),u.eye.w),.45)*shift;
  let heat=exp(-24.*abs(grown-t)-3.*max(0.,age-.3));
  return art(pos,vec4f(t,polar,heat,gap),vec4f(colorOf(s,side),.18+collar*.39+s.drum.y+.9*split*exp(-abs(t-joint)*31.)));
}
// The release grows a hollow rosette from the same harmonic and interval
// data. Each fluted petal has an open flight path through its centre.
@vertex fn iris(@builtin(vertex_index) v:u32,@builtin(instance_index) id:u32)->Art{
  let s=u.strokes[u32(u.stage.z)];
  let i=id/6u;
  let n=18u+2u*(u32(abs(s.pitch.x))%10u);
  if(i>=n*2u||s.origin.z< -5.){return emptyArt();}
  let outer=f32(i/n);
  let a=f32(i%n)/f32(n);
  let t=f32(v/2u)/46.;
  let h=f32(id%6u+v%2u)/6.;
  let wave=.5+.5*cos(TAU*a*(3.+floor(signature(s)*5.)));
  let age=s.origin.w;
  let unfurl=smoothstep(-.04,.43+.22*wave,age);
  let opening=1.-smoothstep(.58,2.1,age);
  let radius=3.15+2.45*outer+2.8*(1.-opening)+(.7+2.8*wave+outer*3.3)*t+1.35*t*t;
  let theta=TAU*a+u.eye.w+.22*outer+.58*unfurl*(t+.5*outer)+.35*(1.-unfurl)+s.seed.y*TAU;
  let crack=u.notes[(i+u32(s.pitch.x))%16u].z*sat(u.visit.x-1.);
  let petals=sin(PI*t);
  let skin=(.11+.63*petals)*unfurl;
  let r=radius+(1.-unfurl)*7.+cos(h*TAU)*skin+crack*t*3.;
  let pos=s.origin.xyz+vec3f(rot(vec2f(r,sin(h*TAU)*skin),theta),3.8*t-4.2*petals*unfurl-2.7*outer+wave*1.45);
  let fire=.38*exp(-6.*age)+.09*pow(.5+.5*cos(TAU*(t-age*.55)),12.);
  let seam=exp(-abs(t-.53)*58.)*crack;
  return art(pos,vec4f(t,h,fire+.38*seam,seam),vec4f(corona(u.state.x,wave),.54+.4*wave));
}
@fragment fn alloy(v:Art)->@location(0) vec4f{
  let x=v.uv.x;
  let y=v.uv.y;
  let n=normalize(cross(dpdx(v.p),dpdy(v.p))+vec3f(1e-8));
  let eye=normalize(-v.p);
  let fres=pow(1.-sat(abs(dot(n,eye))),3.);
  let r=reflect(-eye,n);
  let key=pow(sat(dot(r,normalize(vec3f(-.43,.64,.58)))),24.);
  let strip=exp(-23.*abs(r.y+.23*r.x+.24*sin(3.*r.z)));
  let rib=pow(abs(cos(y*PI*8.)),24.);
  let veins=pow(.5+.5*cos(x*425.+7.*sin(24.*y+x*6.)),6.);
  let lamp=v.uv.z+(.09+.45*shock(v.p.z))*v.tint.w;
  let gold=mix(v.tint.rgb,vec3f(1.,.82,.6),.44);
  let coat=mix(vec3f(.004,.006,.016),v.tint.rgb,.046+.12*fres);
  var col=coat+gold*(.54*key+.24*strip+.095*veins*strip+.21*lamp);
  col+=v.tint.rgb*(.022+.44*lamp+rib*(.043+.16*lamp));
  col+=vec3f(1.5,1.32,.97)*(v.uv.z*1.28+fres*.13+.52*v.uv.w);
  if(v.p.z<.76||v.uv.w>.5){discard;}
  return vec4f(col*exp(-.019*v.p.z)*smoothstep(.76,3.3,v.p.z),1.);
}
// Sustain stretches a woven, translucent film from one sounding rib to
// the preceding one. Both selvedges use the actual extruded centreline.
@vertex fn choir(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->Art{
  let j=i/24u;
  let a=u.strokes[j];
  let b=u.strokes[j+1u];
  let side=select(-1.,1.,(i/12u)%2u==1u);
  let mixBy=f32(i%12u+v%2u)/12.;
  let t=f32(v/2u)/36.;
  let voice=smoothstep(.23,.83,a.pitch.z);
  if(voice<.025||abs(a.origin.z-b.origin.z)>7.||a.origin.z< -1.){return emptyArt();}
  let q=.31+t*.66;
  let p=curve(a,q*reach(a),side,0.);
  let prev=curve(b,q*reach(b),side,0.);
  let pleat=sin(PI*mixBy)*sin(t*12.+a.seed.y*TAU-.81*u.clock.z);
  let pos=mix(p,prev,mixBy)+vec3f(rot(vec2f(.74*side,.28)*pleat,u.eye.w),.2*pleat);
  return art(pos,vec4f(q,mixBy,pleat,t),vec4f(colorOf(a,side),voice*reach(a)*(1.-smoothstep(8.,11.,b.origin.w))));
}
@fragment fn film(i:Art)->@location(0) vec4f{
  let thread=pow(.5+.5*cos(195.*i.uv.x+5.*i.uv.z),7.);
  let line=pow(abs(i.uv.w*2.-1.),20.);
  let shift=.5+.5*cos(6.*i.uv.z+13.*i.uv.y+7.*i.uv.w);
  let hue=mix(i.tint.rgb,vec3f(.47,.86,1.),shift*.63);
  let glow=(.036+.115*thread+.23*line)*(.34+.66*shift);
  return vec4f(hue*glow*i.tint.a*smoothstep(1.,5.,i.p.z),1.);
}
// Ballistic faceted chips originate on the same cut and collapse towards
// the basin. Fine grains respond to hats, large splinters to fractures.
@vertex fn shatter(@builtin(vertex_index) v:u32,@builtin(instance_index) id:u32)->Art{
  let j=id/256u;
  let s=u.strokes[j];
  var key=pcg(u32(s.seed.w*2000.)+id%256u);
  let side=select(-1.,1.,rnd(&key)>.5);
  let chip=rnd(&key);
  let scale=max(s.drum.x*1.45,s.drum.y*.58)+.23*s.seed.x;
  let age=s.origin.w-.12*chip;
  if(scale<.03||age<0.||age>1.95||s.origin.z< -4.){return emptyArt();}
  let joint=.48+.17*signature(s);
  let impact=curve(s,joint,side,0.);
  let theta=rnd(&key)*TAU;
  let impulse=vec3f(cos(theta)*3.8,1.7+rnd(&key)*4.7,sin(theta)*4.8)*(.67+scale);
  let delta=impulse*age+vec3f(-side*age*1.9,-6.2*age*age,0.);
  let a=theta+age*(4.+chip*9.);
  let h=f32(v%2u);
  let p=TAU*f32(v/2u)/3.;
  let radius=(.011+.094*chip*chip)*scale*(1.-smoothstep(.8,1.93,age));
  let local=vec3f(rot(vec2f(.4*cos(p),h*2.85-1.425),a),.49*sin(p));
  let pos=impact+vec3f(rot(delta.xy,u.eye.w),delta.z)+radius*local;
  let flicker=.5+.5*cos(a*2.);
  return art(pos,vec4f(h,p,flicker*.57,0.),vec4f(colorOf(s,side),1.));
}
