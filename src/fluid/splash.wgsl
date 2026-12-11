// MLS-MPM adapted from matsuoka-601/Splash (MIT), mls-mpm/p2g_1.wgsl,
// p2g_2.wgsl, updateGrid.wgsl and g2p.wgsl. Each transfer uses Splash's
// full quadratic 3×3×3 stencil and the affine velocity gradient.
override SIDE: u32;
const FIXED = 1048576.0;
const REST = 3.0;
const STIFFNESS = 48.0;
const VISCOSITY = .106;
struct Particle {
  p: vec3f, density: f32,
  v: vec3f,
  C: mat3x3f,
}
struct Cell {
  x: atomic<i32>, y: atomic<i32>, z: atomic<i32>, mass: atomic<i32>,
}
struct Score {
  dt: f32, bass: f32, energy: f32, hit: f32,
  air: f32, drop: f32, build: f32, t: f32,
  seed: f32, kind: f32, scar: f32, growth: f32,
  sub: f32, fracture: f32, vocal: f32, hat: f32,
  lead: f32, harmony: f32, melody: f32, interval: f32,
  phase: vec4f,
  bed: vec4f, // bank, colony layer, age of falling crown, enabled
}
@group(0) @binding(0) var<uniform> s: Score;
@group(0) @binding(1) var<storage, read_write> particles: array<Particle>;
@group(0) @binding(2) var<storage, read_write> cells: array<Cell>;
@group(0) @binding(3) var<storage, read_write> positions: array<vec4f>;

@group(0) @binding(5) var<storage,read_write> deposits:array<vec4f>;
@group(0) @binding(6) var<storage,read_write> flux:array<atomic<u32>>;
@group(0) @binding(7) var growthAtlas:texture_2d_array<f32>;
fn elevation(ij:vec2u)->f32{
 return riverRock(bedXZ(ij),s.seed)+deposits[u32(s.bed.x)*4096u+bedId(ij)].x;
}
// Every moving particle contributes shear and sediment only where it touches
// the bed. No CPU readback. The next gather collides with the new contour.
@compute @workgroup_size(64)
fn erode(@builtin(global_invocation_id) g:vec3u){
  let k=g.x;
  let idx=u32(s.bed.x)*4096u+k;
  let ij=vec2u(k%64u,k/64u);
  let grain=atomicExchange(&flux[k],0u);
  let touch=min(1.,f32(grain&65535u)*.16);
  let shear=min(1.,f32(grain>>16u)*.013);
  var life=vec4f(0.);
  if(s.bed.y>=0.){life=textureLoad(growthAtlas,vec2i(ij*4u+2u),i32(s.bed.y),0);}
  let old=deposits[idx];
  let period=min(s.dt,.21);
  let quiet=touch*(1.-.85*shear);
  let mineral=clamp(old.y+period*(quiet*(.061+.1*s.hat)+.027*life.a-.025*shear),0.,1.);
  let channel=exp(-46.*pow(abs(bedXZ(ij).x-.16*sin(f32(ij.y)*.16+s.seed*6.)),2.));
  let bed=clamp(old.x+period*(.022*quiet+.011*life.g+.013*mineral-.062*shear-.022*s.sub*channel-.047*old.x),-.19,.18);
  deposits[idx]=vec4f(bed,mineral,max(touch,old.z*exp(-.21*period)),shear);
}
fn weight3(d: vec3f) -> mat3x3f {
  return mat3x3f(.5 * (.5 - d) * (.5 - d), .75 - d * d, .5 * (.5 + d) * (.5 + d));
}
fn first(p: vec3f) -> u32 {
  let g = vec3u(p) - 1u;
  return (g.x * SIDE + g.y) * SIDE + g.z;
}
fn index(i: u32, a: u32, b: u32, c: u32) -> u32 {
  return i + (a * SIDE + b) * SIDE + c;
}
fn addMomentum(i: u32, v: vec3f) {
  let q = vec3i(round(v * FIXED));
  atomicAdd(&cells[i].x, q.x);
  atomicAdd(&cells[i].y, q.y);
  atomicAdd(&cells[i].z, q.z);
}
fn readVector(i: u32) -> vec3f {
  return vec3f(vec3i(atomicLoad(&cells[i].x), atomicLoad(&cells[i].y), atomicLoad(&cells[i].z))) / FIXED;
}

// Scatter mass and APIC momentum to the grid with fixed-point atomics.
@compute @workgroup_size(64)
fn p2g(@builtin(global_invocation_id) gid: vec3u) {
  let id = gid.x;
  if (id >= arrayLength(&particles)) { return; }
  let p = particles[id];
  let start = first(p.p);
  let d = fract(p.p) - .5;
  let w = weight3(d);
  for (var x = 0u; x < 3u; x++) {
    for (var y = 0u; y < 3u; y++) {
      for (var z = 0u; z < 3u; z++) {
        let m = w[x].x * w[y].y * w[z].z;
        let r = vec3f(f32(x), f32(y), f32(z)) - 1. - d;
        let i = index(start, x, y, z);
        atomicAdd(&cells[i].mass, i32(round(m * FIXED)));
        addMomentum(i, m * (p.v + p.C * r));
      }
    }
  }
}

// Gather density, compute isotropic pressure and symmetric viscous stress,
// then scatter the stress impulse. No surface reconstruction is needed here.
@compute @workgroup_size(64)
fn pressure(@builtin(global_invocation_id) gid: vec3u) {
  let id = gid.x;
  if (id >= arrayLength(&particles)) { return; }
  let p = particles[id];
  let start = first(p.p);
  let d = fract(p.p) - .5;
  let w = weight3(d);
  var rho = 0.;
  for (var x = 0u; x < 3u; x++) {
    for (var y = 0u; y < 3u; y++) {
      for (var z = 0u; z < 3u; z++) {
        let m = w[x].x * w[y].y * w[z].z;
        rho += m * f32(atomicLoad(&cells[index(start, x, y, z)].mass));
      }
    }
  }
  rho = max(rho / FIXED, .06);
  particles[id].density = rho / REST;
  let pressureForce = max(0., STIFFNESS * (rho / REST - 1.));
  let diagonal = mat3x3f(-pressureForce,0,0, 0,-pressureForce,0, 0,0,-pressureForce);
  let stress = diagonal + VISCOSITY * (p.C + transpose(p.C));
  let impulse = (-4. * s.dt / rho) * stress;
  for (var x = 0u; x < 3u; x++) {
    for (var y = 0u; y < 3u; y++) {
      for (var z = 0u; z < 3u; z++) {
        let m = w[x].x * w[y].y * w[z].z;
        let r = vec3f(f32(x), f32(y), f32(z)) - 1. - d;
        addMomentum(index(start, x, y, z), m * (impulse * r));
      }
    }
  }
}

// These are force fields, not target particle positions. Changing a place
// preserves mass, momentum and the full deformation gradient. Each field
// selects a different way to feed the free surface against the pillars.
fn drivingForce(p:vec3f, m:f32, normal:vec3f) -> vec3f {
  let phase = s.seed*6.2831853 + s.t*1.47;
  let heave = s.bass*.41 + s.sub*.64;
  let flow = .36 + .34*s.energy + .45*heave;
  let note = s.lead*(s.melody-.5);
  let wave = sin(4.6*p.x + 1.6*p.z - phase + .7*s.phase.x);
  let crossWave = cos(4.*p.z + 2.2*p.y + phase*.74);
  var force:vec3f;
  if (s.kind < .5) {
    // Suspended sea. Orthogonal swells steepen against opposing currents.
    let tide = -.18 + wave*(.14+.18*heave) + (.08+.13*s.vocal)*crossWave;
    force = vec3f(flow*(.47 + 1.45*p.z), 4.7*(tide-p.y), -1.6*flow*p.x);
    force.x += .42*crossWave + note;
  } else if (s.kind < 1.5) {
    // Two curtains. Gravity accelerates the nearer spill and a return
    // current carries water up behind the wall, replenishing the crest.
    let dz = p.z - .12*wave - .09*note;
    let face = clamp(7.*dz,-1.,1.);
    let bend = smoothstep(.32,.77,abs(p.y));
    let head = .23 + .125*s.harmony;
    force = vec3f(.5*wave+.74*s.interval,
                  -face*(1.15+flow*1.6)*(1.-bend)-1.8*p.y*bend,
                  4.8*(head*face-dz)*(1.-bend)+3.7*p.y*bend);
    force.x += .38*crossWave;
  } else if (s.kind < 2.5) {
    // A singing, pleated film. The lead moves the ridge, sustained tones
    // widen the folds and a shear across their faces winds the edges.
    let accordion = (4.9+1.4*s.harmony)*p.y+3.1*p.x-phase+2.3*note;
    let ridge = (.19+.16*s.vocal)*sin(accordion)+.12*wave;
    force = vec3f(-p.y*flow*1.84+.65*s.interval,
                   p.x*flow*1.84+.44*crossWave, (ridge-p.z)*5.6);
  } else {
    // Alternating pressure vents feed fountains. Gravity carries detached
    // drops back through the jets. The accompaniment steers the vents.
    let v1 = p.xz-vec2f(.31+.17*s.phase.z,.16*s.phase.y+note*.32);
    let v2 = p.xz+vec2f(.36+.09*s.phase.w,.19*s.phase.x);
    let bore = exp(-15.*min(dot(v1,v1),dot(v2,v2)));
    let jet = (2.65+2.6*heave+1.6*s.hit)*bore*(1.-smoothstep(.16,.81,p.y));
    let swirl = (.66+.41*s.harmony)*vec2f(p.z,-p.x);
    let draw = 1.36*(.2-p.y)*p.xz;
    force = vec3f(swirl.x-draw.x,jet-.82-.59*p.y,swirl.y-draw.y);
  }
  // A drop releases stored pressure. Snares tear a narrow seam through
  // the sheet, while high-frequency energy predominantly strikes the spray.
  let seam = dot(p.xz,s.phase.xy)+.38*p.y-.2*s.interval;
  let crack = clamp(15.*seam,-1.,1.)*exp(-10.*seam*seam);
  let skin = 1.-smoothstep(.32,2.6,m);
  let crest = sin(dot(p,vec3f(15.,-8.,11.))+phase*2.7);
  force += normal*((.64+skin)*s.hit+1.41*s.drop-1.06*s.build+.15*s.scar);
  force += vec3f(s.phase.x,.38,s.phase.y)*crack*(3.35*s.fracture+.56*s.hit);
  force += skin*(.46*s.air+1.72*s.hat+.75*s.fracture)
           *vec3f(crest,crossWave+.5,cos(8.*p.y+phase));
  force += (.21*s.growth+.29*s.sub)*vec3f(-p.z, wave, p.x);
  if(s.bed.w>.5){
    let impulse=exp(-pow(abs((s.bed.z-.52)*24.),2.));
    let delta=p-vec3f(0.,-.13,.12);
    let strength=impulse*exp(-6.*dot(delta,delta));
    force+=vec3f(8.*delta.x,5.4,8.*delta.z)*strength;
  }
  return force;
}

@compute @workgroup_size(64)
fn advect(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= arrayLength(&cells)) { return; }
  let m = f32(atomicLoad(&cells[i].mass)) / FIXED;
  if (m <= 0.) { return; }
  let grid = vec3u(i / (SIDE * SIDE), (i / SIDE) % SIDE, i % SIDE);
  let center = .5 * f32(SIDE);
  let p = (vec3f(grid) + .5 - center) / (center - 3.);
  let dist = length(p);
  let normal = p / max(dist, .001);
  var force = drivingForce(p,m,normal);
  force -= normal * max(0.,dist-.79)*16.;
  var v = readVector(i) / m;
  v += (force - .29 * v) * s.dt;

  // Forbid inward velocity through the shared solid. Preserve tangential
  // momentum so the two sides of an intercepted jet form distinct wakes.
  let wall = barrierFrame(p,s.seed,s.kind,s.scar);
  let spacing = 1./(center-3.);
  let inward = min(dot(wall.xyz,v),0.);
  let influence = 1.-smoothstep(.28*spacing,1.6*spacing,wall.w);
  v += wall.xyz*influence*(min(1.25,max(0.,.32-wall.w/spacing))-inward);
  // Soft spherical containment, then a CFL limiter for nearly massless cells.
  v -= normal * max(0., dot(normal, v)) * smoothstep(.87, 1., dist);
  v *= min(1., 4.5 * inverseSqrt(max(.001, dot(v, v))));
  let q = vec3i(round(v * FIXED));
  atomicStore(&cells[i].x, q.x);
  atomicStore(&cells[i].y, q.y);
  atomicStore(&cells[i].z, q.z);
}

// Reconstruct velocity and its local affine field. Fold Splash's extra
// position-copy dispatch into this final gather.
@compute @workgroup_size(64)
fn g2p(@builtin(global_invocation_id) gid: vec3u) {
  let id = gid.x;
  if (id >= arrayLength(&particles)) { return; }
  let p = particles[id].p;
  let start = first(p);
  let d = fract(p) - .5;
  let w = weight3(d);
  var B = mat3x3f();
  var v = vec3f(0.);
  for (var x = 0u; x < 3u; x++) {
    for (var y = 0u; y < 3u; y++) {
      for (var z = 0u; z < 3u; z++) {
        let m = w[x].x * w[y].y * w[z].z;
        let r = vec3f(f32(x), f32(y), f32(z)) - 1. - d;
        let u = m * readVector(index(start, x, y, z));
        B += mat3x3f(u * r.x, u * r.y, u * r.z);
        v += u;
      }
    }
  }
  let center = .5 * f32(SIDE);
  let scale = center - 3.;
  var local = (p+s.dt*v-center)/scale;
  // The final non-penetration constraint deals with thin tips and cells
  // that just became solid. Limit recovery speed at a change of place.
  if(s.bed.w>.5 && local.y<.13){
    let ij=clamp(bedCoord(local.xz),vec2u(1u),vec2u(62u));
    let floorY=elevation(ij);
    let gap=local.y-floorY;
    if(gap<.057){
      let dx=vec2u(1u,0u);
      let dz=vec2u(0u,1u);
      let n=normalize(vec3f(elevation(ij-dx)-elevation(ij+dx),.06349,elevation(ij-dz)-elevation(ij+dz)));
      let push=smoothstep(0.,.056,.057-gap);
      let shear=u32(clamp(length(v)*8.,0.,48.));
      atomicAdd(&flux[bedId(ij)],1u+(shear<<16u));
      local.y+=clamp(.013-gap,0.,.034);
      v-=n*min(dot(v,n),0.)*push;
      v*=1.-.032*push;
    }
  }
  let wall = barrierFrame(local,s.seed,s.kind,s.scar);
  let margin = .36/scale;
  if (wall.w < margin) {
    local += wall.xyz*min(margin-wall.w, .92/scale);
    v -= wall.xyz*min(0.,dot(v,wall.xyz));
  }
  local *= min(1.,inverseSqrt(max(.001,dot(local,local))));
  let next = center + local*scale;
  particles[id].C = B * 4.;
  particles[id].v = v;
  particles[id].p = next;
  positions[id] = vec4f((next - center) / (center - 3.), particles[id].density);
}

// Keep all 16 physics floats and the three projected coordinates. Redoing
// the projection on restore can round differently on some GPUs. There is
// no padding between scalar array elements in storage memory.
// Each invocation exchanges its own row, including when the cache is full.
struct Stored { data:array<f32,19> }
@group(0) @binding(4) var<storage,read_write> archive:array<Stored>;
override RESTORE: bool = false;
@compute @workgroup_size(128)
fn exchange(@builtin(global_invocation_id) g:vec3u){
 let i=g.x;
 if(i>=arrayLength(&particles)){return;}
 let p=particles[i];
 let q=positions[i];
 let packed=Stored(array<f32,19>(p.p.x,p.p.y,p.p.z,p.density,p.v.x,p.v.y,p.v.z,
  p.C[0].x,p.C[0].y,p.C[0].z,p.C[1].x,p.C[1].y,p.C[1].z,p.C[2].x,p.C[2].y,p.C[2].z,q.x,q.y,q.z));
 if(RESTORE){
   let h=archive[i].data;
   particles[i]=Particle(vec3f(h[0],h[1],h[2]),h[3],vec3f(h[4],h[5],h[6]),
    mat3x3f(h[7],h[8],h[9],h[10],h[11],h[12],h[13],h[14],h[15]));
   positions[i]=vec4f(h[16],h[17],h[18],h[3]);
 }
 archive[i]=packed;
}
