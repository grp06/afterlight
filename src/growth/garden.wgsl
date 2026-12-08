// UMBRAL VX (9be97e2), adapted from Physarum's three-sensor walk,
// Chladni's square plate modes and the Gray-Scott stencil in reaction.js.
// One active page shares the plate, intermediate cells and atomic bins.
struct Score {
  page: vec4u,             // layer, tick, first visit, Splash count
  rock: vec4f,             // seed, kind, scar, growth
  line: vec4f,             // MIDI, interval, harmony, lead
  voice: vec4f,            // sub, hat, fracture, vocal
  mixdown: vec4f,          // kick, energy, drop, visits
  history: array<vec4f,16>, // melodic contour, cut, fracture and growth
}
override FLOCK: u32;
const TAU = 6.283185307;
@group(0) @binding(0) var<uniform> s: Score;
@group(0) @binding(1) var<storage,read_write> bank: array<vec2u>;
@group(0) @binding(2) var<storage,read_write> temp: array<vec2u>;
@group(0) @binding(3) var<storage,read_write> colony: array<vec4f>;
@group(0) @binding(4) var<storage,read_write> bins: array<atomic<u32>>;
@group(0) @binding(5) var<storage,read_write> resonance: array<f32>;
@group(0) @binding(6) var<storage,read> water: array<vec4f>;
@group(0) @binding(7) var relief: texture_storage_2d_array<rgba8unorm,write>;

fn noise(i: u32) -> f32 {
  let h = i * 747796405u + 2891336453u;
  let x = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  return f32((x >> 22u) ^ x) * (1.0 / 4294967296.0);
}
fn at(p: vec2u) -> u32 { return (p.y & 255u) * 256u + (p.x & 255u); }
fn base() -> u32 { return s.page.x * 65536u; }
fn packCell(q: vec4f) -> vec2u { return vec2u(pack2x16unorm(q.xy), pack2x16unorm(q.zw)); }
fn readCell(q: vec2u) -> vec4f { return vec4f(unpack2x16unorm(q.x), unpack2x16unorm(q.y)); }
fn direction(a: f32) -> vec2f { return vec2f(cos(a),sin(a)); }

// Each place owns a characteristic mode. A changing lead bends the nodal
// lines with another mode, while leaving the underlying symmetry legible.
fn mode(uv: vec2f, m: f32, n: f32, signum: f32) -> f32 {
  let a = cos(uv * (TAU * m));
  let b = cos(uv * (TAU * n));
  return a.x*b.y + signum * b.x*a.y;
}
@compute @workgroup_size(16,16)
fn plate(@builtin(global_invocation_id) g: vec3u) {
  let i = at(g.xy);
  let uv = (vec2f(g.xy) + 0.5) / 256.;
  let seed = s.rock.x;
  let m = 1. + floor(seed * 3.99);
  let n = m + 1. + floor(fract(seed * 13.73) * 4.);
  let signum = select(-1.,1.,fract(seed*5.9) > .5);
  // Bind the plate to the same 16 authored subdivisions as the relief.
  // Reconstruct the large features from history even after a cache miss.
  let k = u32(uv.x*16.);
  let cellPhase = fract(uv.x*16.);
  let memory = mix(s.history[k],s.history[(k+1u)%16u],smoothstep(0.,1.,cellPhase));
  let cut = memory.z*(1.-smoothstep(.005,.04,abs(cellPhase-.5+.14*sin(uv.y*TAU*4.))));
  let p = uv + vec2f(seed, seed * 3.7+.024*memory.x+.014*memory.y-.017*cut);
  let pitch = max(0.,s.line.x);
  let a = 1. + floor(fract(pitch / 12.) * 5.);
  let b = a + 1. + floor(fract(pitch / 25.) * 3.);
  let vibration = mode(p,m,n,signum) + (.12 + .31*s.line.w)*mode(p,a,b,-signum);
  let strength = (1. - smoothstep(.015, .20 + .07*s.line.z,abs(vibration)))*(1.-cut);
  resonance[i] = strength;
  if (s.page.z == 1u) {
    // Adjacent coarse cells break the standing wave into viable coral
    // colonies instead of a uniform line that decays everywhere together.
    let salt = u32(seed*16777215.);
    let cell = g.xy / 16u;
    let grain = noise(at(cell) ^ salt);
    let center = 4. + 8.*vec2f(grain,noise(at(cell)*377u + salt));
    let r = distance(vec2f(g.xy & vec2u(15u)),center);
    let pip = (1.-smoothstep(2.,5.,r)) * smoothstep(.54,.67,grain);
    let ripples = cos(uv.x*TAU*6.+seed*27.) + sin(uv.y*TAU*4.);
    let starter = max(pip, max(memory.w,smoothstep(-.5,.8,ripples))*strength);
    let trail = (.65+.29*memory.w) * strength * (.45 + .55*grain);
    bank[base()+i] = packCell(vec4f(1.-.51*starter,.38*starter,trail,0.));
    atomicStore(&bins[i],0u);
  }
}

@compute @workgroup_size(128)
fn plant(@builtin(global_invocation_id) g: vec3u) {
  let h = g.x + u32(s.rock.x*1048576.);
  let uv = vec2f(noise(h*79u),noise(h*137u+13u));
  let phase = TAU*s.rock.x + 1.3*sin(uv.x*TAU*3.) - 1.1*cos(uv.y*TAU*2.);
  colony[s.page.x*FLOCK+g.x] = vec4f(uv*256.,phase + noise(h)*2.7,noise(h+237u));
}
fn feel(p:vec2f,a:f32,d:f32) -> f32 {
  let i = at(vec2u(p + direction(a)*d + 256.));
  let c = readCell(bank[base()+i]);
  return c.z + (.12+.18*s.voice.w)*c.y + .15*c.w + (.09+.14*s.line.z)*resonance[i];
}
@compute @workgroup_size(128)
fn forage(@builtin(global_invocation_id) g: vec3u) {
  let id = s.page.x*FLOCK+g.x;
  let insect = colony[id];
  var a = insect.z;
  let p = insect.xy;
  let spread = .42+.39*insect.w + .10*s.line.w;
  let d = 3.6 + 4.2*insect.w + 1.7*s.voice.x;
  let mid = feel(p,a,d);
  let l = feel(p,a+spread,d);
  let r = feel(p,a-spread,d);
  let random = noise(g.x*977u + s.page.y*97u);
  let turn = (.30+.31*random) * (.8 + .35*s.mixdown.y);
  if (max(l,r) > mid) {
    if (min(l,r) > mid) { a += (random*2. - 1.)*turn; }
    else { a += select(-turn,turn,l>r); }
  }
  // A change of melodic direction steers the growing tips. Percussion
  // breaks cohorts apart, leaving room for new tributaries to take root.
  a += .008*s.line.y*s.line.w + (random-.5)*(.09+1.25*s.voice.z+.35*s.voice.y);
  let next = fract((p + direction(a)*(.86+.63*insect.w+.67*s.mixdown.x))/256.)*256.;
  atomicAdd(&bins[at(vec2u(next))],1u);
  colony[id] = vec4f(next,a,insect.w);
}

// Rotate through one eighth of the solved particles per tick. A low word
// counts visits, the high word carries sparse quartz to the same XY cell.
@compute @workgroup_size(128)
fn mineral(@builtin(global_invocation_id) g: vec3u) {
  let id = g.x*8u + (s.page.y & 7u);
  if (id >= s.page.w) { return; }
  let droplet = water[id];
  let uv = clamp(droplet.xy*.5+.5,vec2f(0.),vec2f(.99999));
  atomicAdd(&bins[at(vec2u(uv*256.))],65536u);
}

fn feed(c:vec4f, lap:vec4f, node:f32) -> vec4f {
  let f = .030 + .011*s.line.z + .009*s.voice.w + .004*node;
  let k = .0585 + .0025*s.voice.x + .0014*s.rock.y - .002*s.rock.w;
  let reaction = c.x*c.y*c.y;
  let pigment = vec2f(lap.x-reaction+f*(1.-c.x), .50*lap.y+reaction-(k+f)*c.y);
  let scent = max(0.,(c.z + .22*lap.z)*(.966-.014*s.voice.z)-.00002);
  return vec4f(c.xy + pigment, scent, c.w);
}

// Halo reads share a tile across each 16 x 16 workgroup. Two Gray-Scott
// iterations per tick, coupling trail diffusion to the same neighborhood.
var<workgroup> tile: array<vec4f,324>;
fn evolve(g: vec2u, tid: vec2u, second: bool) {
  let origin = g - tid;
  for (var j = tid.y*16u+tid.x; j<324u; j+=256u) {
    let i = at(origin + vec2u(j%18u,j/18u) + 255u);
    if (second) { tile[j] = readCell(temp[i]); }
    else { tile[j] = readCell(bank[base()+i]); }
  }
  workgroupBarrier();
  let i = at(g);
  let j = (tid.y+1u)*18u+tid.x+1u;
  let c = tile[j];
  let lap = .2*(tile[j-1u]+tile[j+1u]+tile[j+18u]+tile[j-18u])
          + .05*(tile[j-17u]+tile[j+17u]+tile[j-19u]+tile[j+19u])-c;
  let node = resonance[i];
  var v = feed(c,lap,node);
  if (!second) { temp[i] = packCell(v); return; }
  let grains = atomicExchange(&bins[i],0u);
  let walkers = f32(grains & 65535u);
  let mineralHits = min(4.,f32(grains >> 16u));
  v.z += walkers*(.064+.034*s.voice.y+.013*s.mixdown.y);
  v.w += mineralHits*(1.-c.w)*(.012+.036*s.voice.z+.019*s.mixdown.z+.006*node);
  // Coral takes hold preferentially at a crossing or a mineralized vein.
  let germ = smoothstep(.42,.85,v.z)*smoothstep(.35,.85,node+c.w);
  v.y += .025*germ*(.4+.6*s.line.w);
  v.x -= .012*germ;
  bank[base()+i] = packCell(v);
  let bloom = smoothstep(.038,.38,v.y);
  textureStore(relief,vec2i(g),i32(s.page.x),vec4f(smoothstep(.055,.78,v.z),bloom,node,v.w));
}
@compute @workgroup_size(16,16)
fn diffuse(@builtin(global_invocation_id) g: vec3u,@builtin(local_invocation_id) t: vec3u) {
  evolve(g.xy,t.xy,false);
}
@compute @workgroup_size(16,16)
fn finish(@builtin(global_invocation_id) g: vec3u,@builtin(local_invocation_id) t: vec3u) {
  evolve(g.xy,t.xy,true);
}
