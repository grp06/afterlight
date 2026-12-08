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
  air: f32, drop: f32, build: f32, radius: f32,
  axis: vec3f, wobble: f32,
  phase: vec4f,
}
@group(0) @binding(0) var<uniform> s: Score;
@group(0) @binding(1) var<storage, read_write> particles: array<Particle>;
@group(0) @binding(2) var<storage, read_write> cells: array<Cell>;
@group(0) @binding(3) var<storage, read_write> positions: array<vec4f>;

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

// A tide rotating through the fluid replaces the rectangular tank and mouse.
// Pitch orients the lobes. Bass spins up the ring, a build contracts it, and
// an off-axis kick drives sheets and jets out of the free surface.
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
  let h = dot(p, s.axis);
  let plane = p - h * s.axis;
  let radial = length(plane);
  let n = plane / max(radial, .001);
  let tangent = cross(s.axis, n);
  let wave = vec2f(n.x * n.x - n.y * n.y, 2. * n.x * n.y);
  let fold = dot(wave, s.phase.xy);
  let lobes = dot(vec2f(wave.x * n.x - wave.y * n.y, wave.x * n.y + wave.y * n.x), s.phase.zw);
  let lift = (.18 + .16 * s.energy + .09 * s.air) * fold;
  let orbit = s.radius + (.085 + .18 * s.bass) * lobes;
  var force = n * ((orbit - radial) * 2.5 - .08) + s.axis * ((lift - h) * 2.85);
  force += tangent * (.19 + .27 * s.bass + .18 * s.energy + .17 * s.wobble * fold);
  force += normal * ((.47 + .62 * lobes) * s.hit + .56 * s.drop);
  force += s.axis * (s.hit * .98 * lobes + s.drop * .91 * fold);
  // A pair of narrow moving jets can peel away from the bulk. Surface
  // cells receive more impulse, while the compressive wave still propagates
  // back through the pressure solve.
  let nozzle = smoothstep(.72, .995, abs(fold)) * (1. - .72 * smoothstep(.3, 3.1, m));
  let jet = nozzle * (2.7 * s.hit + 2.6 * s.drop + .58 * s.air);
  force += jet * (s.axis * fold + tangent * lobes - n * .54);
  force += tangent * (s.air + .66 * s.hit) * sin(dot(p, vec3f(9.2, 13., 5.1)) + 4. * s.phase.x);
  force -= normal * max(0., dist - .80) * 14.;
  var v = readVector(i) / m;
  v += (force - .32 * v) * s.dt;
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
  let next = clamp(p + s.dt * v, vec3f(1.01), vec3f(f32(SIDE) - 1.01));
  particles[id].C = B * 4.;
  particles[id].v = v;
  particles[id].p = next;
  positions[id] = vec4f((next - center) / (center - 3.), particles[id].density);
}
