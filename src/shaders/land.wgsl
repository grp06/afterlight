// The rendered mesh and the collision field share one camera, score and place atlas.
// Triangle strips provide a depth-writing surface even in the gaps between tracers.
@group(0) @binding(1) var colony:texture_2d_array<f32>;
@group(0) @binding(2) var smp:sampler;
struct LandVertex {
  @builtin(position) clip:vec4f,
  @location(0) p:vec3f,
  @location(1) material:vec4f,
  @location(2) coord:vec4f,
}
fn facet(p:vec3f,mat:vec4f,uv:vec4f)->LandVertex{
  return LandVertex(project(p),p,mat,uv);
}
fn sampleSite(uv:vec2f,layer:f32)->vec4f {
  if(layer< -.5){return vec4f(0.);}
  return textureSampleLevel(colony,smp,uv,i32(layer),0.);
}
fn traceCell(j:u32,x:f32)->vec4f{
  let row=fract(x)*16.;
  let i=u32(row);
  return mix(u.relief[16u*j+(i%16u)],u.relief[16u*j+((i+1u)%16u)],smoothstep(0.,1.,fract(row)));
}
fn terrain(x:f32,z:f32,index:u32,layer:f32)->vec4f{
  let site=u.regions[index];
  let climate=u.climates[index];
  let a=site.x*TAU;
  let d=z-u.gates[index].origin.z;
  let b=.018*(d+x);
  let v=traceCell(index,.5+b);
  let ax=abs(x);
  let pos=vec2f(x*.03125+.5,d/32.+.5);
  let life=sampleSite(pos,layer);
  let foot=smoothstep(1.7,8.4,ax);
  let ridge=.54*sin(.58*x+.34*d+a)+.28*cos(.84*x-.63*d+a*.64)+.18*cos(1.7*d+.38*x);
  let sand=sin(.42*x+.25*d+ridge+a);
  var y=-4.85-.7*v.y+foot*(1.8+2.25*v.x+1.65*ridge);
  if(site.y<.5) {
    let fold=sin(.27*d+.34*x+a+.88*ridge);
    y+=.85+(.5+foot*1.5)*fold+foot*(2.1+1.2*sand+.8*ridge);
  }else if(site.y<1.5) {
    let steppe=sin(ax*2.8)*.10+min(ax*.85,12.)*.19;
    y+=-.3+steppe+.08*foot*sin(x*7.);
  }else if(site.y<2.5){
    y+=.57+foot*(1.6+1.3*life.y+.68*sin(x-.41*d));
  }else{
    y+=.65+foot*(2.+3.3*sin(.37*d+1.7*ridge+a)+2.*ridge);
  }
  // A channel cut by the bass remains when the wave which cut it is gone.
  let river=exp(-.26*sq(x-1.8*ridge-2.7*v.x));
  y-=river*(1.4*v.y+.65*u.voices.x);
  y+=(.09+.21*foot)*(life.r*.42+life.g*.67+life.a*.64)+v.w*.72;
  // From chiseled steps to suspended shelves to sheer basalt cliffs.
  let blocks=floor(y*1.55)/1.55;
  y=mix(y,blocks,foot*climate.y*.73);
  y+=foot*(climate.x*3.6*ridge+climate.w*2.5*sand+climate.z*1.4*sin(d*.23));
  y-=river*climate.x*(1.2+1.1*life.a);
  return vec4f(y,life.r,river,.5+.5*sand);
}
@vertex fn bed(@builtin(vertex_index) v:u32,@builtin(instance_index) strip:u32)->LandVertex {
  let x=(f32(v/2u)/192.-.5)*45.;
  let z=.16+f32(strip+(v%2u))*.2734375;
  let j=clamp((z-u.gates[0].origin.z)/26.,0.,2.9999);
  let k=u32(j);
  let t=fract(j);
  let blend=smoothstep(.12,.88,t);
  let a=u.gates[k].origin.xyz;
  let b=u.gates[k+1u].origin.xyz;
  let path=mix(a.xy,b.xy,t);
  let shape=mix(terrain(x,z,k,u.layers[k]),terrain(x,z,k+1u,u.layers[k+1u]),blend);
  let tide=sat(u.biome.x+.84*u.biome.z);
  let water=smoothstep(.18,.71,tide);
  let worldZ=z+u.eye.x;
  let bedY=shape.x-4.6*water-3.*u.biome.z+shock(z)*.37;
  let ripple=sin(3.9*worldZ+.4*x+.06*sin(x*9.)+u.clock.z)*.022+sin(7.*x-worldZ)*.014;
  let sea=-3.95+1.4*water+.32*shock(z)+ripple;
  let mask=smoothstep(-.5,.5,sea-bedY)*water;
  let height=mix(bedY,sea,mask);
  let plane=rot(path,-u.eye.w);
  let ground=height+plane.y;
  let span=abs(x+plane.x);
  let bank=1.-smoothstep(1.3,4.2,span);
  let depression=bank*(1.-smoothstep(1.8,7.8,z))*max(0.,ground+1.85);
  // Keep the sea level across the route even through a sharp dive.
  let seaY=min(-.92,sea-.81*(u.camera.y+1.18));
  let finalY=mix(bedY-depression,seaY-plane.y,mask);
  let p=vec3f(rot(vec2f(x,finalY),u.eye.w)+path,z);
  let uv=vec2f(x,z+u.eye.x)/22.;
  return facet(p,vec4f(.08+.4*shape.w,.04*shape.z+.11*shape.y,mask,0.),vec4f(uv,u.visit.y,0.));
}

// The primary branch and its subsidiary flutes are generated from ordered notes.
// Gaps in the main struts and the settling of their crowns survive a return.
@vertex fn spine(@builtin(vertex_index) v:u32,@builtin(instance_index) inst:u32)->LandVertex{
  let line=inst/7u;
  let k=line/112u;
  let r=line%112u;
  let polar=f32(inst%7u+v%2u)/7.;
  let t=f32(v/2u)/48.;
  let site=u.regions[k];
  let gate=u.gates[k];
  let seed=site.x;
  let side=select(-1.,1.,(r&1u)>0u);
  let branch=r/2u;
  let row=branch/4u;
  let flute=f32(branch%4u);
  let rank=f32(row)/13.;
  let angle=polar*TAU+seed*TAU;
  var key=pcg(row+u32(seed*168720.));
  let a=rnd(&key);
  let b=rnd(&key);
  let c=rnd(&key);
  let aux=flute/3.;
  let primary=flute==0.;
  let sound=u.relief[k*16u+((row+select(0u,2u,side>0.))%16u)];
  let grow=site.w*.58+.42*sound.w;
  let phi=seed*TAU;
  let dz=25.*(rank-.5)+.47*flute;
  let stem=vec2f(.5+side*(.165+.067*aux),rank);
  let layer=u.layers[k];
  let vein=sampleSite(stem,layer);
  let wave=shock(gate.origin.z+dz);
  let scar=sat(.82*sound.z+.3*site.z);
  let split=.48+.22*b;
  let injury=smoothstep(split-.012,split+.042,t)*scar;
  let cut=abs(t-split);
  var rad=(.34+.24*b)*select(.25,.91,primary);
  let width=5.65+1.82*a+flute*.69;
  var x=width;
  var y=-5.;
  var z=dz;
  let arc=sin(PI*t);
  if(site.y<.5){
    // Strata of wind-scoured ochre fins jut above the flooded valley.
    let peak=2.6+5.8*pow(a,2.)+2.5*sound.x+2.6*grow+aux;
    x=width+2.1+4.3*aux+1.8*sin(phi+rank*6.3+t*2.6)-1.8*t;
    y+=t*peak+.6*aux;
    z+=3.3*t+1.6*t*t*sin(phi+rank*4.);
    rad*=1.55*pow(1.-t,.45)*(.88+.15*cos(t*21.+a*9.));
  }else if(site.y<1.5){
    // Lancets meet on the keystone. On a return, missing masonry reveals sky.
    let vault=12.6+3.2*grow+2.2*sound.x+2.4*cos(rank*6.28+phi)+.8*flute;
    let bend=pow(t,3.35+.52*flute);
    x=width*(1.-bend)+aux*1.15-.66*arc+.29*sin(4.2*t+phi);
    y+=vault*t-.46*aux;
    z+=.75*arc*cos(phi+rank*5.3)+.7*bend*sin(rank*3.1);
    rad*=.59+.14*arc+.36*pow(t,5.)+.29*pow(.5+.5*cos(12.*t*PI),12.);
  }else if(site.y<2.5){
    // A fan of four diverging, tapered branches with luminous buds.
    let division=smoothstep(.26,.82,t);
    let yaw=phi+flute*1.95+7.5*rank;
    let h=6.4+5.4*a+3.6*grow+1.8*sound.x;
    x=width-.48*flute+sin(4.*t+phi+rank*7.)*1.48+division*3.45*cos(yaw)+1.4*arc;
    y+=h*t-.7*flute*division+1.18*sin(yaw)*division;
    z+=division*3.4*sin(yaw)+1.25*arc*cos(6.*t+phi);
    rad*=(.68+.24*primaryF(primary))*pow(1.-t,.68)+.24*exp(-sq((t-.96)*34.));
  }else{
    // Fluted crests curl over the camera at different rates on either bank.
    let sweep=t*(2.65+.86*a+.53*grow)+rank*2.4+phi+flute*.09;
    let radius=5.55+2.6*aux+1.23*sound.x+.67*sin(phi+t*5.);
    x=radius*cos(sweep);
    y=side*radius*sin(sweep)+1.3*sin(4.*rank+phi);
    z+=3.55*(t-.5)+2.*arc;
    rad*=(.38+.57*arc)*(.83+.15*sin(15.*t+phi));
  }
  // Unheard phrases are scaffolds. As each pitched subdivision fills in,
  // the corresponding ribs physically extend from the substrate.
  let cell=(row+select(0u,2u,side>0.))%16u;
  let first=u.born[k*4u+cell/4u][cell%4u];
  let age=u.clock.x-first;
  let lift=select(0.,smoothstep(-.01,.52,age),first>=0.);
  let profile=u.climates[k];
  let sprout=smoothstep(.0,.8,.19*site.w+.6*sound.w+.26*vein.g+.12*sound.y);
  let baseHeight=select(.018,.095,primary)+.13*site.w;
  let morph=mix(baseHeight,1.,max(sprout,.76*lift));
  // A continuous profile changes the topology of the route. Sustained
  // voices suspend the tips, clattering rhythms form toothed terraces.
  let hover=profile.z*profile.z;
  let tooth=profile.y*(.5+.5*cos(rank*PI*13.));
  x+=t*(profile.x*1.8+1.7*tooth-1.65*profile.w)+2.2*hover*arc*sin(phi+rank*4.);
  y+=hover*(3.3+1.4*sin(rank*TAU+phi))+.9*tooth*t;
  z+=2.6*profile.w*arc*sin(phi+rank*5.);
  rad*=.55+.57*morph+.2*tooth;
  if(site.y==3.){x*=1.+.55*(1.-morph);y*=1.+.55*(1.-morph);rad*=morph;}
  if(site.y!=3.){
    y=-4.35+(y+4.35)*morph;
    if(site.y==1.){x+=3.4*(1.-morph)*t*t;}
  }
  rad*=.21+.79*morph;
  let loose=injury*(1.35+1.3*aux);
  x+=loose*(.96+wave*.45)+.16*wave+.23*arc*u.voices.w*cos(5.*t+phi+u.clock.z);
  y-=loose*(.68+.4*c);
  z+=loose*side*.74;
  rad*=1.+.22*vein.a+.18*grow;
  // In a suspended passage the entire valley opens into a high horizon.
  // Dark ridges separate into staccato organ pipes during a percussion run.
  let openSky=max(u.biome.z,.55*u.biome.x);
  x+=openSky*(5.+2.7*aux);
  y+=openSky*(3.2*abs(sin(rank*4.1))+.8);
  rad*=1.-.84*openSky;
  rad*=1.+.36*u.biome.y*step(.5,fract(t*12.));
  let tip=vec2f(cos(angle),sin(angle))*rad;
  var pos=vec3f(side*x+tip.x,y,z+tip.y);
  if(site.y==3.){
    let bend=atan2(y,x*side);
    pos=vec3f(side*x+tip.x*cos(bend),y+tip.x*sin(bend),z+tip.y);
  }
  // Keep the flight corridor open by moving the branch axis as a whole.
  // Independent displacement of the seven sides could invert a nearby tube.
  let zEye=gate.origin.z+z;
  let root=rot(gate.origin.xy,-u.eye.w);
  let close=1.-smoothstep(2.5,10.,abs(zEye));
  if(site.y!=3.) {
    let height=y+root.y;
    let reach=1.-smoothstep(1.7,4.2,abs(height));
    let push=max(0.,3.65-(x+side*root.x))*close*reach;
    pos.x+=side*push;
  }else{
    let radial=vec2f(side*x,y)+root;
    let push=max(0.,3.1-length(radial))*close;
    pos+=vec3f(normalize(radial+vec2f(.002))*push,0.);
  }
  let p=gate.origin.xyz+vec3f(rot(pos.xy,u.eye.w),pos.z);
  let focus=.5+.5*sin(phi+rank*5.4+side*.7+1.1*aux);
  let chip=scar*(1.-smoothstep(.003,.052,cut));
  let veinLight=.024+select(0.,.76*exp(-abs(t-lift)*21.-max(0.,age-.42)*5.),first>=0.)+.24*wave+.072*vein.b+.11*vein.a+.52*chip;
  return facet(p,vec4f(focus,veinLight,select(.45,1.,primary),chip),
    vec4f(vec2f(polar*.16+rank*.85+side*.1,t*.93+.05),layer,1.+aux));
}
fn primaryF(on:bool)->f32{return select(0.,1.,on);}

// Sparse mineral outcrops grow only where particles actually deposited mass.
// A six-sided strip covers each shard, tapering to an oblique point.
@vertex fn crystal(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->LandVertex{
  var key=pcg(i+u32(u.place.x*17137.));
  let a=rnd(&key);
  let b=rnd(&key);
  let uv=(vec2f(f32(i%96u),f32(i/96u))+vec2f(a,b))/96.;
  let life=sampleSite(uv,u.visit.y);
  let mass=smoothstep(.12,.88,life.a);
  let t=f32(v%2u);
  let angle=TAU*f32(v/2u)/6.;
  let size=(.0025+.006*a)*mass;
  let root=vec3f((uv-.5)*2.,-.25+.054*sin(24.*uv.x+u.place.x*6.));
  let axis=vec3f((a-.5)*.048,.005+.07*pow(b,4.),.012+.055*a);
  let q=root+vec3f(cos(angle),0.,sin(angle))*size*(1.-t)+axis*t*mass;
  let p=fromFluid(q);
  let shine=.06+.33*mass+.16*life.b+.45*t;
  return facet(p,vec4f(a,shine,t,0.),vec4f(uv,u.visit.y,3.));
}

@fragment fn stone(v:LandVertex)->@location(0) vec4f{
  let pos=v.p;
  let mat=v.material;
  let kind=v.coord.w;
  let dp=cross(dpdx(pos),dpdy(pos));
  let n=normalize(dp+vec3f(1.e-8));
  let eye=normalize(-pos);
  let normal=select(-n,n,dot(n,eye)>0.);
  let fres=pow(1.-sat(dot(normal,eye)),3.);
  let life=sampleSite(v.coord.xy,round(v.coord.z));
  let solar=normalize(vec3f(-.54,.86,.29));
  let rim=normalize(vec3f(.48,.21,.82));
  let facing=sat(dot(normal,solar));
  let mirror=reflect(-eye,normal);
  let spec=pow(sat(dot(mirror,solar)),38.);
  let glint=pow(sat(dot(mirror,rim)),56.);
  let metal=pow(sat(1.-abs(mirror.y-.28-.19*sin(4.*mirror.x+2.*mirror.z))),23.);
  let gold=corona(u.state.x,mat.x);
  let pale=mix(gold,vec3f(1.,.9,.75),.58);
  let base=mix(vec3f(.001,.002,.006),gold*.028,.11+.64*life.g);
  let edge=pow(sat(1.-abs(fract(v.coord.x*43.75)*2.-1.)),11.);
  let grain=.53+.47*cos(153.*v.coord.y+3.*sin(v.coord.x*91.));
  let branch=life.r*(.13+.49*life.g)+.16*life.b+.28*life.a;
  let fire=mat.y*(.091+1.11*branch+.09*grain+.99*edge)+.016*branch;
  let ray=shock(pos.z);
  var light=base*(.66+1.4*facing)+pale*(spec*.48+glint*.81+metal*(.031+.18*fres));
  light+=gold*(fire*(1.+1.45*ray+.48*u.rhythm.x)+.078*fres);
  if(kind<.5){
    let strata=.5+.5*sin(pos.y*18.+sin(v.coord.x*62.+v.coord.y*42.)*1.2);
    let bank=smoothstep(.04,.5,abs(v.coord.x));
    let strand=.5+.5*cos(260.*v.coord.x+11.*sin(5.*v.coord.y)+3.*sin(11.*v.coord.x+3.*v.coord.y));
    let fine=pow(strand,14.)*(.06+.11*ray)*(.32+life.b+life.r);
    let local=mix(u.shade.xyz,u.sun.xyz,.5+.5*sin(5.*v.coord.x+6.*v.coord.y));
    light=light*.116+local*(.011*strata+.022*branch+.026*ray+fine+.22*life.r*life.b);
    light+=pale*(.076+.21*ray)*pow(life.g,4.)*life.r*life.r;
  }else if(kind>2.5){
    light+=pale*(.17+mat.z*.24+.69*ray)*u.rotation.w;
  }else{
    let vines=sampleSite(v.coord.xy*vec2f(3.1,1.27),round(v.coord.z));
    let chisel=pow(.5+.5*sin(937.*v.coord.x+2.3*sin(v.coord.y*18.)),16.);
    let inscription=(.39*vines.b+.24*life.a+.24*life.r)*vines.r;
    light+=gold*(.067*edge+.74*mat.w+.1*veinEdge(life)+.095*chisel+inscription)*mat.z;
  }
  let absorption=1.-.47*u.climate.x+.11*u.climate.z;
  light*=absorption;
  let fog=1.-exp(-.021*max(0.,pos.z-4.));
  let haze=mix(u.sun.xyz,u.shade.xyz,sat(.48+.046*pos.x));
  let air=haze*(.023+.050*exp(-.15*abs(pos.y))+.035*u.section.y);
  if(mat.w>.42 || (kind>2.5 && u.rotation.w<.12) || length(pos)<1.26){discard;}
  var water=0.;
  if(kind<.5){
    water=mat.z;
    let tide=mix(u.shade.xyz,u.sun.xyz,.12+.24*ray);
    let gleam=pow(.5+.5*cos(73.*v.coord.y+3.7*sin(18.*v.coord.x)+u.clock.z),15.);
    light=mix(light,tide*(.012+.04*gleam+.12*ray)+.38*pale*spec,water);
  }
  return vec4f(mix(light,air,fog),1.-water);
}
fn veinEdge(life:vec4f)->f32{return life.r*life.b+.15*life.a;}

// A harmonic stack of suspended islands. In a percussive passage the
// same masses articulate into rectilinear monoliths anchored to the floor.
@vertex fn island(@builtin(vertex_index) v:u32,@builtin(instance_index) id:u32)->LandVertex {
  let k=id/(12u*24u);
  let index=(id/24u)%12u;
  let gate=u.gates[k];
  let note=u.relief[16u*k+index];
  let air=u.biome.z;
  let teeth=u.biome.y;
  let h=sat(air+teeth);
  let t=f32(v/2u)/16.;
  let angle=f32(id%24u+v%2u)*TAU/24.;
  let seed=u.regions[k].x;
  var rng=pcg(u32(seed*875318.)+index*173u);
  let side=select(-1.,1.,index%2u==0u);
  let distance=8.9+rnd(&rng)*13.;
  let altitude=3.7+rnd(&rng)*8.8+2.6*note.x;
  let volume=(.72+2.75*rnd(&rng))*(.46+.63*note.w)*h;
  let spin=rnd(&rng)*TAU;
  let cut=sin(3.*angle+spin)+.54*cos(7.*angle-spin);
  let wall=vec2f(cos(angle),sin(angle));
  let chisel=wall/max(abs(wall.x),abs(wall.y));
  let outline=mix(wall*(1.+cut*.15),chisel,teeth);
  let lift=smoothstep(.11,.78,air);
  let level=mix(-5.,altitude,lift)+.42*sin(spin+.43*u.clock.z)*lift;
  let vertical=mix(t*altitude*1.58,(t-.72)*(3.25+2.*volume),lift);
  let width=mix(.73+.3*floor(t*3.)*.24,pow(max(0.,sin(PI*t)),.55)*(.31+.92*t),lift);
  let crown=1.-smoothstep(.9,1.,t);
  let ring=volume*outline*max(.001,width*crown)*(.94+.08*cos(t*47.+spin));
  let pos=vec3f(side*distance+ring.x,level+vertical,ring.y+(f32(index)/12.-.5)*25.);
  let p=gate.origin.xyz+vec3f(rot(pos.xy,u.eye.w),pos.z);
  let ledge=pow(.5+.5*cos(t*44.+cut*.3),17.);
  let flash=shock(p.z);
  return facet(p,vec4f(.3+.36*sin(spin),.048+.29*ledge+.26*flash,.55,0.),
    vec4f(angle/TAU,t,u.layers[k],1.7));
}
