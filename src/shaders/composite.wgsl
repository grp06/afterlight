@group(0) @binding(1) var scene:texture_2d<f32>;
@group(0) @binding(2) var surface:texture_2d<f32>;
@group(0) @binding(3) var smp:sampler;
@group(0) @binding(4) var vault:texture_2d<f32>;
@group(0) @binding(5) var sceneDepth:texture_depth_2d;
@group(0) @binding(6) var lightField:texture_2d<f32>;
fn env(d:vec3f,h:f32)->vec3f {
  // Two broad light boxes, grazing strips and a moving warm sun.
  let a=rot(d.xy,u.eye.w+u.clock.w*.18);
  let stripe=abs(a.y+.16+.23*sin(d.z*4.+a.x*4.));
  let roof=abs(a.y-.59+.22*d.z);
  let sum=vec3f(.002,.003,.007)+vec3f(.005,.009,.014)*sat(a.y+.5);
  let left=cold(h)*(.84*pow(sat(.5-.6*a.x),2.)+.08);
  let right=warm(h)*(.76*pow(sat(.5+.7*a.x),1.6)+.04);
  let edge=exp(-stripe*24.)+4.8*exp(-stripe*95.);
  let white=vec3f(.78,.87,1.)*(exp(-roof*21.)*.33+exp(-roof*92.)*2.64);
  let key=sat(dot(d,normalize(vec3f(-.42,.66,.53))));
  return sum+(left+right)*edge+white+vec3f(1.,.86,.58)*(pow(key,18.)*.51+pow(key,160.)*7.);
}
fn sampleScene(uv:vec2f)->vec3f {
  return textureSampleLevel(scene,smp,clamp(uv,vec2f(.002),vec2f(.998)),0.).rgb;
}
@fragment fn fs(in:VO)->@location(0) vec4f {
  let q=screen(in.uv);
  let z=u.core.z;
  let center=u.core.xy*.5*u.eye.y/max(z,2.);
  let v=q-center;
  let radius=length(v);
  let dir=v/max(.00001,radius);
  let h=u.state.x;
  let hit=u.rhythm.x;
  let k=u.rhythm.y;
  let tide=u.rotation.w;
  let dim=u.load.w*smoothstep(1.5,7.8,z)*(1.-smoothstep(19.5,26.,z));
  let rad=u.eye.y*(1.28+.73*u.section.x+.18*k+.19*u.section.y+.08*sin(u.clock.w*1.84))/max(z,4.);
  let r=radius/max(.001,rad);
  let edge=exp(-abs(r-1.)*18.);
  let lens=dim*.8;
  let warp=lens*rad*.59/max(.5,r);
  let angle=atan2(dir.y,dir.x);
  let wave=exp(-sq((radius-.042-u.state.y*.75)*43.))*u.controls.w*.36;
  let offset=-dir*(warp+.004*wave);
  let tc=toUV(q+offset);
  let hdr=textureSampleLevel(scene,smp,clamp(tc,vec2f(.002),vec2f(.998)),0.);
  var light=hdr.rgb;
  let water=1.-hdr.a;
  if(water>.002){
    let axis=rot(q,-u.eye.w);
    let ripple=.005*sin(188.*axis.y+7.*sin(axis.x*29.+u.clock.z))+.003*cos(471.*axis.y+u.clock.z);
    let reflected=rot(vec2f(axis.x+ripple,-axis.y*.88+.02+ripple*2.2),u.eye.w);
    let sampleUV=toUV(reflected);
    let fresnel=exp(-2.4*abs(axis.y));
    let mirror=(sampleScene(sampleUV)*.56+sampleScene(sampleUV+vec2f(.0,.012))*.22+sampleScene(sampleUV-vec2f(.0,.012))*.22);
    light+=water*fresnel*mirror*.72;
  }
  let vaultSize=vec2i(textureDimensions(vault));
  let rock=textureLoad(vault,clamp(vec2i(tc*vec2f(vaultSize)),vec2i(0),vaultSize-1),0);
  let size=vec2i(textureDimensions(sceneDepth));
  let depth=textureLoad(sceneDepth,clamp(vec2i(tc*vec2f(size)),vec2i(0),size-1),0);
  let terrainZ=.12/max(1.-depth,.0001);
  let solid=rock.a>.025 && rock.a<terrainZ && u.act.x>.008;
  let front=select(terrainZ,rock.a,solid);
  if(solid){light=mix(light,rock.rgb,u.act.x*.9);}
  let rim=vec3f(1.,.69,.34);
  let hue=corona(h,.5+.5*cos(angle+u.eye.w+.2));
  let inner=1.-smoothstep(.9,.985,r);
  let eclipse=(.974+.025*u.section.x)*dim;
  light*=1.-inner*eclipse;
  let arc=.25+.75*pow(.5+.5*sin(angle*2.+u.clock.w*.24+.31),2.);
  let flux=.18*exp(-abs(r-1.)*4.)+edge*.74+exp(-abs(r-1.)*113.)*4.8;
  light+=mix(hue,rim,.52)*flux*arc*dim*(.66+1.94*hit+.34*u.section.x);
  light+=hue*(.24*wave+.038*k)*exp(-radius*3.);
  if(u.controls.x<.5 && u.budget.w>.5){
    let scatter=textureSampleLevel(lightField,smp,in.uv,0.);
    light=light*scatter.a+scatter.rgb;
  }
  if(tide>.001){
    let sampleN=textureSampleLevel(surface,smp,in.uv,0.);
    let len=length(sampleN.xyz);
    if(len>.01 && sampleN.w<front+.024){
      let n=sampleN.xyz/len;
      let view=normalize(vec3f(-q*2.,u.eye.y));
      let d=reflect(-view,n);
      let facing=sat(dot(n,view));
      let fres=pow(1.-facing,3.);
      let current=textureSampleLevel(scene,smp,in.uv+.14*d.xy,0.).rgb;
      let through=sampleScene(in.uv-.038*n.xy);
      let filmP=toFluid(vec3f(q*2./u.eye.y,1.)*sampleN.w);
      let flowTint=corona(u.state.x,.5+.5*sin(filmP.x*5.+2.6*filmP.y+u.place.x*TAU));
      let reflection=env(d,h)*(.56+.29*hit)+current*.25;
      let line=pow(sat(dot(n,normalize(vec3f(.14,.63,.4)))),64.);
      let sparkle=pow(sat(dot(d,normalize(vec3f(.6,.2,.75)))),36.);
      let film=flowTint*(.032+.44*fres+.053*u.rhythm.z+.055*shock(sampleN.w));
      var liquid=mix(through*vec3f(.61,.69,.78),reflection,.55+.4*fres)+film;
      liquid+=hue*(.42+hit*.65)*pow(1.-facing,6.)+(line*1.2+sparkle*2.)*vec3f(1.,.79,.46);
      // Iridescent thin film, with a narrow moving glint from the sky.
      let lamp=normalize(vec3f(beacon()*2.,u.eye.y));
      let thin=.5+.5*cos(vec3f(1.4,1.7,2.1)*(9.*facing+1.8*filmP.y)+vec3f(.1,2.,4.));
      liquid+=thin*fres*(.14+.22*u.climate.z)+daylight()*pow(sat(dot(d,lamp)),58.)*1.3;
      let cover=mix(1.,smoothstep(.55,1.58,r),dim)*smoothstep(.23,.82,len)*tide;
      light=mix(light,liquid,cover*.986);
      light+=sampleScene(in.uv)*.038*tide;
    }
  }
  let born=mix(.014,1.,smoothstep(0.,.9,u.state.z));
  return vec4f(light*born,1.);
}
