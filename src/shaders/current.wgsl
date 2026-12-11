// Ensamble's light samples share 384 knots per streamline. The resting
// curves live in a landmark's frame. Displacements keep moving after the
// pressure that displaced them has travelled on.
struct Node { p:vec4f, col:vec4f };
struct Wake { displacement:vec4f, velocity:vec4f };
struct Stream { p:vec3f, width:f32, light:f32, dye:f32 };
@group(0) @binding(1) var<storage,read_write> nodes:array<Node>;
@group(0) @binding(2) var<storage,read_write> wakes:array<Wake>;
@group(0) @binding(4) var colony:texture_2d_array<f32>;
@group(0) @binding(5) var colonySampler:sampler;
const SAMPLES=384u;
const LANES=128u;

// Three sediment shelves, cut at different angles. A fourth family runs
// lengthwise, picking out the seam where the current undercuts the banks.
fn delta(x:f32,w:f32,lane:f32,phi:f32,contour:vec4f,note:f32)->Stream {
  let t=u.clock.z;
  let p=x*2.-1.;
  let rush=sin(4.6*p+phi-.42*t);
  if(lane==3.){
    let curl=3.8*p+phi-.25*t+w*.9;
    let bank=sin(curl)+.32*cos(1.85*curl+phi);
    let y=-.55-.09*w+.081*rush-.11*contour.y+.08*contour.x;
    let q=vec3f(.74*bank+.48*w,y+.073*sin(2.7*curl+w*4.),p*2.6);
    let light=.21+.42*sq(cos(curl+1.9*w))+.28*note;
    return Stream(q,.018+.049*sq(w*2.),light,.58+.36*rush);
  }
  let angle=.48*sin(phi+lane*2.4);
  let dist=(lane-1.)*1.42+w*.98;
  let xy=rot(vec2f(p*3.6,dist),angle);
  let sweep=1.15*xy.x+.53*xy.y+phi-.19*t;
  let ridge=.75*sin(sweep)+.43*cos(sweep*1.76+w*.53+lane);
  let crest=pow(sat(.5+ridge*.43),3.);
  let ripples=sin(9.*sweep+ridge*4.+w*2.3);
  let well=exp(-sq(xy.x*.82))*(.16+.26*contour.y+.16*u.voices.x);
  let y=-.53-.28*w+.41*ridge+(.03+.08*note)*ripples+.18*contour.x-well;
  let q=vec3f(xy.x,y+.09*crest*contour.w,xy.y+.21*ridge+.18*rush);
  let light=.12+.42*sq(cos(2.*sweep+w*2.3))+.47*crest+.23*contour.w;
  return Stream(q,.016+.042*crest,light,.095+.36*sq(sin(sweep+w)));
}

// Pairs of lancets. A missing segment and the splay above it are functions
// of stored damage. A fresh snare knocks loose sparks at the fracture.
fn nave(x:f32,w:f32,lane:f32,phi:f32,contour:vec4f,reg:vec4f,note:f32)->Stream {
  let side=select(-1.,1.,lane==1.||lane==3.);
  let aisle=select(0.,1.,lane>=2.);
  let leaf=sin(PI*x);
  let rib=floor((w+.5)*3.99);
  let wire=fract((w+.5)*3.99)-.5;
  let axis=phi+2.4*aisle+.61*rib;
  let reach=.79+.22*aisle+.048*wire+.14*sin(axis)+.15*u.song.y;
  let tip=1.2+.42*reg.w+.19*cos(axis)+.22*contour.x;
  let crown=pow(x,3.3+.85*aisle);
  let point=reach*(1.-crown)+.04*wire-.087*leaf;
  let broken=sat(reg.z*.73+.91*contour.z);
  let seam=.45+.21*cos(axis+side);
  let split=smoothstep(seam-.022,seam+.027,x)*broken;
  let chip=exp(-abs(x-seam)*55.);
  let flutter=(.021+.091*u.voices.w)*sin(13.*x+axis+2.1*wire-u.clock.z*.72)*leaf;
  let offset=point+split*(.11+.32*leaf+.22*wire)+flutter;
  let y=mix(-1.37,tip,x)+.14*wire*leaf-.38*split*(.65+wire);
  let z=(aisle-.5)*1.88+.41*(rib-1.5)+.16*wire+.37*leaf*cos(axis)+split*.22*side;
  let shard=chip*broken*(.25+.75*u.voices.z);
  let q=vec3f(offset*side,y,z)+shard*vec3f(wire,.36*side,.4*cos(27.*w));
  let gap=1.-smoothstep(.42,.78,broken)*(1.-smoothstep(.001,.043,abs(x-seam)));
  let beam=sq(cos(1.5*PI*x+.52*axis+.3*wire));
  let light=gap*(.16+.43*beam+.24*note+.2*crown)+1.1*shard;
  return Stream(q,.014+.043*sq(2.*wire)+.12*shard,light,.47+.46*cos(axis+1.8*x));
}

// Five binary decisions give each stalk 32 tips. Knots share a path until
// their first different decision. Pitch changes bifurcation and tip height.
fn reef(x:f32,w:f32,lane:f32,local:u32,phi:f32,contour:vec4f,reg:vec4f,note:f32)->Stream {
  let side=select(-1.,1.,lane==1.||lane==3.);
  let far=select(-1.,1.,lane>=2.);
  let az=phi+lane*2.04;
  let lengthwise=x*(.78+.22*reg.w);
  var q=vec3f(side*(.88+.23*sin(az)),-1.02+.2*cos(az),far*1.04);
  var yaw=az+.5*sin(az);
  var theta=.17*cos(az*3.);
  var start=0.;
  for(var level=0u;level<6u;level++){
    let height=.30*pow(.774,f32(level));
    let span=clamp(lengthwise-start,0.,height);
    q+=2.28*span*vec3f(sin(theta)*cos(yaw),cos(theta),sin(theta)*sin(yaw));
    let turn=select(-1.,1.,((local>>level)&1u)!=0u);
    yaw+=1.014+turn*.42;
    theta=theta*.64+turn*(.54+.2*sin(az+start*7.)+.15*contour.x);
    start+=height;
  }
  let bud=smoothstep(.6,.99,x);
  let breath=sin(3.*x+az+.74*u.clock.z);
  q.x+=.22*x*breath+(.27*contour.x+.12*note)*bud;
  q.y+=.17*bud*contour.w-.12*contour.z*bud;
  q.z+=.12*x*x*sin(5.*x+az+.43*u.clock.z)+.27*bud*w;
  let polyps=pow(sat(.5+.5*cos(56.*x+az+2.*w)),6.);
  let light=(.028+.53*x*x+.6*bud*polyps+.44*bud*note)*(.77+.37*breath);
  return Stream(q,.021+.03*(1.-x)+.06*bud*polyps,light,.69+.27*sin(az+w*3.+4.*x));
}

// Long Gerstner-like rolling faces and their overhanging, wind-torn crests.
// The crest turns back on itself, leaving an open channel below the break.
fn swell(x:f32,w:f32,lane:f32,phi:f32,contour:vec4f,note:f32)->Stream {
  let t=u.clock.z;
  let side=select(-1.,1.,lane==1.||lane==3.);
  let mist=select(0.,1.,lane>=2.);
  let z=(x-.5)*4.92+.12*sin(w*5.+phi);
  let run=1.44*z+side*1.82+phi-.56*t;
  let peak=.5+.5*sin(run);
  let surf=w+.5;
  let a=.54+surf*2.21+mist*2.18+peak*.63+.28*contour.x;
  let roll=.47+.23*peak+.1*note;
  let curl=(.55+.45*surf)*roll;
  let froth=sin(run*3.2+.8*t+w*2.1);
  let wall=1.01+.22*cos(run*1.45+phi)+.12*contour.x;
  let xx=wall+curl*sin(a)+.038*froth+mist*w*.18;
  let y=.34-.83*cos(a)+.51*(peak-.5)+.16*contour.x-.25*contour.y;
  let spray=mist*(.19+.81*peak)*(.6+u.voices.y);
  let q=vec3f(side*xx,y+.12*spray*froth,z+.24*curl*cos(a)+.21*mist*froth);
  let light=(.23+.43*peak+.26*sq(froth)+.31*spray)*(1.-.37*mist);
  return Stream(q,.019+.026*surf+.091*spray,light,.75+.25*cos(run*.72+w+.3*mist));
}

// The pre-play sculpture has no recorded music or visit history.
fn sculpture(x:f32,w:f32,lane:f32,local:u32,g:Gateway,note:f32)->Stream {
  let f=w+.5;
  let a=TAU*x;
  let spin=u.clock.w;
  let seed=g.shape.x;
  let twist=g.shape.z;
  let angular=lane*1.571+seed*6.+.45*spin;
  let angle=a+angular+u.eye.w;
  let arms=g.shape.y;
  if(lane<2.){
    let inv=select(1.,-1.,lane==1.);
    let b=angular+inv*(w*1.46+.12*sin(6.283*f+spin));
    let u1=angle+inv*.4;
    let op=sin(u1*2.+.8*spin+seed*12.);
    let ruffle=sin((arms+2.)*u1+3.2*f+spin*.7);
    let fan=.5+.5*sin(1.5*a+spin+lane*1.8+w*3.);
    let rad=.91+.41*w+.225*op+.072*ruffle+.13*note;
    let forward=.28*sin(3.*angle+b+inv*spin)+.24*op+.77*w;
    let turn=angle+.21*op+inv*.16*w+twist*.24*sin(a*2.+f+spin*.7);
    let tilt=.29+.32*g.randoms.z+.23*sin(u.clock.z*.15);
    let yz=rot(vec2f(sin(turn)*rad,forward),inv*tilt+.18*sin(u.clock.z*.15));
    var q=vec3f(rot(vec2f(cos(turn)*rad,yz.x),u.eye.w+.32*spin+inv*.31),yz.y);
    q+=.007*vec3f(sin(a*(19.+arms)+3.*spin+w*9.),sin(39.*a-w*9.+spin),cos(26.*a+f*7.));
    let density=.5+.5*cos(2.*turn+spin+2.45*w);
    let light=(.17+.95*sq(density)+.3*fan+.33*note)*.65;
    return Stream(q,.014+.068*fan+.034*note,light,.5+.46*sin(turn+inv*.3+1.67*w+.6*spin));
  }
  if(lane==2.){
    let p=f32(local/8u);
    let h=f32(local%8u)/7.-.5;
    let v=x*2.-1.;
    let theta=p*1.5708+twist+g.randoms.z*4.+u.eye.w+.39*spin+v*(1.35+twist*.79)+.35*h;
    let scroll=v*4.2+2.55*p+u.clock.z*.16;
    let curl=.46*sin(scroll+seed*14.+h*.84);
    let turn=theta+curl+.28*sin(1.1*scroll+twist*3.1+h*.59);
    let rad=.89+.69*v*v+.33*cos(scroll+p+1.8*h)+.2*h+.08*note;
    let q=vec3f(rot(vec2f(rad,0.),turn),2.46*v+.3*sin(scroll*.8+h));
    let light=(.48+.63*sq(cos(scroll)))*smoothstep(0.,.22,x)*smoothstep(0.,.22,1.-x);
    return Stream(q,.055+.105*sq(sin(x*PI)),light,.5+.49*sin(p*1.67+seed*4.5+v*.7));
  }
  let bend=(.05+.12*g.randoms.z)*sin(3.*a+spin*.7+f*2.);
  let rad=.58+f*f*(1.92+.44*g.shape.w)+.14*cos(2.*a+seed*3.+spin*.28+f*2.)+.09*note+.055*sin(a*7.+f*11.+spin*.51);
  let hh=.075*cos(2.*a+f*1.9+spin)+.18*w+.04*sin(f*8.+spin);
  let el=rot(vec2f(sin(a)*rad,hh+bend),1.14+.27*sin(seed*8.+spin*.43));
  let q=vec3f(rot(vec2f(cos(a)*rad,el.x),u.eye.w+.21*spin-.13+twist*.51),el.y);
  return Stream(q,.035+.04*f,.18+.6*sq(cos(a)),.5+.46*sin(angle-1.+1.67*w+.6*spin));
}

@compute @workgroup_size(128)
fn flow(@builtin(global_invocation_id) gid:vec3u) {
  let id=gid.x;
  let k=id%SAMPLES;
  let row=(id/SAMPLES)%LANES;
  let index=id/(SAMPLES*LANES);
  let g=u.gates[index];
  let c=g.origin;
  let lane=f32(row/32u);
  let local=row%32u;
  let f=f32(local)/31.;
  let w=f-.5;
  let x=f32(k)/f32(SAMPLES-1u);
  let j=(row+u32(g.randoms.x*12.))%12u;
  let note=g.notes[j/4u][j%4u];
  let idle=u.controls.x>.5;
  let reg=u.regions[index];
  let phi=reg.x*TAU;
  var stream:Stream;
  if(idle){
    stream=sculpture(x,w,lane,local,g,note);
  }else{
    // Interpolate the recorded phrase, so adjacent knots describe one
    // contour even when the two adjacent notes lie far apart in register.
    let along=x*15.;
    let bin=u32(along);
    let bar=index*16u;
    let contour=mix(u.relief[bar+bin],u.relief[bar+min(bin+1u,15u)],smoothstep(0.,1.,fract(along)));
    switch u32(reg.y) {
      case 0u: {stream=delta(x,w,lane,phi,contour,note);}
      case 1u: {stream=nave(x,w,lane,phi,contour,reg,note);}
      case 2u: {stream=reef(x,w,lane,local,phi,contour,reg,note);}
      default: {stream=swell(x,w,lane,phi,contour,note);}
    }
    let voice=u.voices.w*sin(8.*x+phi-.74*u.clock.z+2.2*w);
    stream.p.y+=.115*voice;
    let front=shock(c.z+stream.p.z*c.w);
    stream.p.y+=.083*front*(.62+w*.76);
    stream.p.x+=.041*front*cos(12.*x+phi);
    // Leave negative space in the unheard part of a phrase.
    stream.p.x*=1.+.56*u.biome.z;
    stream.p.y+=u.biome.z*(.64+.47*lane);
    stream.light*=(.16+.56*smoothstep(.0,.29,contour.w)+.18*reg.w)*(1.-.5*u.biome.z);
    stream.light*=.86+.87*front+.33*u.song.x+.52*abs(voice);
    let dust=pow(sat(.5+.5*cos(x*51.+w*2.1+phi+lane*2.4)),8.)*u.voices.y;
    stream.width+=dust*.091;
    stream.light+=dust*1.06;
    stream.p=vec3f(rot(stream.p.xy,u.eye.w),stream.p.z);
  }

  // Physical gate IDs are consecutive. Modulo four is a bijection for
  // the four visible gates, even when one crosses from slot 1 to slot 0.
  let gate=i32(g.randoms.w);
  let addr=u32(gate&3)*SAMPLES*LANES+row*SAMPLES+k;
  let tag=f32(gate+2);
  let old=wakes[addr];
  let valid=old.displacement.w==tag;
  var offset=select(vec3f(0.),old.displacement.xyz,valid);
  var velocity=select(vec3f(0.),old.velocity.xyz,valid);
  let roll=select(u.eye.w,0.,idle);
  let base=stream.p*c.w+c.xyz;
  let probe=base+vec3f(rot(offset.xy,roll),offset.z);
  let p=toFluid(probe);
  var flowForce=vec3f(0.);
  var density=0.;
  if(dot(p,p)<1.){
    density=sat(fluidDensity(p));
    let v=clamp(fluidVelocity(p),vec3f(-2.),vec3f(2.));
    let force=yawPitchRoll(v*u.stretch.xyz,u.rotation.xyz);
    flowForce=vec3f(rot(force.xy,-roll),-force.z)*u.core.w;
  }
  let dt=clamp(u.clock.y,0.,.042)*u.state.z;
  let coupling=density*u.rotation.w;
  // Damped second-order response keeps the free end moving after release.
  // Store in world units, removing the view roll before integrating.
  velocity+=(flowForce*(7.8*coupling)-offset*12.)*dt;
  velocity*=exp(-dt*(3.8+coupling*3.5));
  offset+=velocity*dt;
  offset*=min(1.,1.42*inverseSqrt(max(.0001,dot(offset,offset))));
  wakes[addr]=Wake(vec4f(offset,tag),vec4f(velocity,density));
  let loc=base+vec3f(rot(offset.xy,roll),offset.z);
  stream.light*=1.+.46*coupling+.12*min(length(velocity),3.);
  let layer=i32(u.layers[index]);
  if(!idle && layer>=0){
    var eco=textureSampleLevel(colony,colonySampler,vec2f(x,f)*.91+.045,layer,0.);
    if(index==1u && dot(p,p)<1.){
      let deposited=textureSampleLevel(colony,colonySampler,p.xy*.5+.5,layer,0.);
      eco.a=mix(eco.a,deposited.a,1.-smoothstep(.74,1.,dot(p,p)));
    }
    stream.light*=.72+.82*eco.r+.4*eco.g+.43*eco.b+.71*eco.a;
    stream.width*=.7+.64*eco.g+.62*eco.a;
    stream.dye=mix(stream.dye,.17+.62*eco.g,.36*eco.r);
  }

  let opacity=smoothstep(-11.,5.,c.z)*(1.-smoothstep(42.,74.,c.z));
  let fog=mix(.22,1.,exp(-.035*max(c.z-16.,0.)));
  let h=fract(g.color.x*.6+u.state.x*.4);
  let glint=.09+.27*sq(sin(2.*TAU*x+f*5.4+u.clock.w+lane));
  let chroma=mix(corona(h,stream.dye),vec3f(.95,.89,.86),glint);
  let excite=u.rhythm.x+.48*u.rhythm.y;
  let b=.54+.24*u.state.z+.16*u.act.z+.14*(u.body.x+.12*u.rhythm.w)+.10*u.bands.y+.29*excite+.46*u.section.y;
  let power=select(2.50,1.,idle)*stream.light*(1.-.6*abs(w))*opacity*fog*b;
  nodes[id].p=vec4f(loc,stream.width);
  nodes[id].col=vec4f(chroma*power,power);
}
