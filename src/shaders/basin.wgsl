@group(0) @binding(1) var<storage,read> floorMap:array<vec4f>;
struct Deposit {
  @builtin(position) clip:vec4f,
  @location(0) p:vec3f,
  @location(1) rock:vec4f,
  @location(2) uv:vec3f,
}
fn deposit(ij:vec2u,offset:vec3f,tip:f32)->Deposit{
  let r=floorMap[u32(u.budget.z)*4096u+bedId(ij)];
  let xz=bedXZ(ij);
  let q=vec3f(xz.x,riverRock(xz,u.place.x)+r.x,xz.y)+offset;
  let p=fromFluid(q);
  return Deposit(project(p),p,r,vec3f(xz,tip));
}
@vertex fn shoal(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->Deposit{
  return deposit(vec2u(v/2u,i+v%2u),vec3f(0.),0.);
}
@vertex fn salt(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->Deposit{
  let ij=vec2u(i%64u,i/64u);
  let weather=floorMap[u32(u.budget.z)*4096u+i];
  let seed=f32(pcg(i+u32(u.place.x*2877.))%1024u)/1024.;
  let mass=smoothstep(.008,.46,weather.y);
  let t=f32(v%2u);
  let angle=TAU*f32(v/2u)/5.;
  let offset=vec3f(cos(angle),0.,sin(angle))*.014*(1.-t)
      +vec3f(.04*seed,.025+.17*seed*seed+.021*u.voices.y,.025)*t;
  return deposit(ij,offset*mass,1.+t);
}
// The same spire that fractured in the pressure solve gives up a crown
// of fragments. Their landing time also sends a secondary impulse into it.
@vertex fn fall(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->Deposit{
  var key=pcg(i+u32(u.place.x*1684.));
  let a=TAU*rnd(&key);
  let age=max(0.,u.stage.w);
  let t=sat(age/.52);
  let ij=bedCoord(vec2f(cos(a),sin(a))*(.18+.18*rnd(&key))+vec2f(.0,.12));
  let origin=vec3f(.18*(u.place.x-.5),.64-.31*u.place.z,select(.22,-.22,u.place.y>1.5));
  let landing=vec3f(bedXZ(ij).x,-.13,bedXZ(ij).y);
  let pos=mix(origin,landing,t)+vec3f(.024*cos(a),(.12+rnd(&key)*.28)*sin(t*PI),.024*sin(a));
  let r=.009+.023*rnd(&key);
  let spin=a+t*7.;
  let q=TAU*f32(v/2u)/4.;
  let chip=vec3f(rot(vec2f(cos(q),3.*f32(v%2u)-1.5),spin),sin(q));
  let p=fromFluid(pos+chip*r*(1.-smoothstep(.42,.56,age)));
  return Deposit(project(p),p,vec4f(0.,1.,.43,1.),vec3f(pos.xz,1.+f32(v%2u)));
}
@fragment fn slate(i:Deposit)->@location(0) vec4f{
  let dp=normalize(cross(dpdx(i.p),dpdy(i.p))+vec3f(1.e-8));
  if(dot(i.uv.xy,i.uv.xy)>.81||i.p.z<1.2){discard;}
  let base=corona(u.state.x,.5+.47*sin(9.*i.uv.x+5.*i.uv.y));
  let e=normalize(-i.p);
  let r=reflect(-e,dp);
  let glint=pow(sat(dot(r,normalize(vec3f(.26,.61,.72)))),20.);
  let wet=i.rock.z;
  let cut=pow(.5+.5*cos(i.rock.x*162.+27.*length(i.uv.xy)),8.);
  let film=base*(.014+.052*cut+.31*i.rock.y+.14*wet);
  let amber=vec3f(1.,.77,.48);
  var c=film+amber*(glint*(.24+wet)+.15*cut*i.rock.w);
  c+=mix(base,amber,.34)*max(i.uv.z-1.,0.)*(.72+2.1*u.voices.y+shock(i.p.z));
  return vec4f(c*u.rotation.w,1.);
}
