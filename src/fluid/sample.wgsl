// Insert fluid.sampler in a consumer shader after the Splash compute pass.
// Sampling uses the same local frame as fluid.positions and returns local
// units per second. Empty space has exactly zero momentum.
@group(0) @binding(3) var<storage, read> splashGrid: array<vec4i>;
const splashSide: u32 = SPLASH_SIDE_VALUE;
const splashCenter = .5 * f32(splashSide);
const splashScale = splashCenter - 3.;
const splashUnits = 10. / (splashScale * 1048576.);
fn splashAddress(g: vec3u) -> u32 {
  return (g.x * splashSide + g.y) * splashSide + g.z;
}
fn splashRead(i: u32) -> vec3f {
  let c = splashGrid[i];
  // Discard stray grid momentum in cells with a negligible particle mass.
  return vec3f(c.xyz) * (splashUnits * min(1., f32(c.w) / 32768.));
}
fn fluidVelocityFast(p: vec3f) -> vec3f {
  if (dot(p,p) > 1.) { return vec3f(0.); }
  return splashRead(splashAddress(vec3u(p * splashScale + splashCenter)));
}
fn fluidVelocity(p: vec3f) -> vec3f {
  if (dot(p,p) > 1.) { return vec3f(0.); }
  let g = p * splashScale + (splashCenter - .5);
  let base = splashAddress(vec3u(g));
  let f = fract(g);
  let b = base + splashSide;
  let c = base + splashSide * splashSide;
  let d = c + splashSide;
  let lo = mix(mix(splashRead(base), splashRead(base + 1u), f.z),
               mix(splashRead(b), splashRead(b + 1u), f.z), f.y);
  let hi = mix(mix(splashRead(c), splashRead(c + 1u), f.z),
               mix(splashRead(d), splashRead(d + 1u), f.z), f.y);
  return mix(lo, hi, f.x);
}

// Trilinear interpolation of the actual deposited mass, in units of rest
// density. Light and solid accretion use the same cells as the pressure pass.
fn splashMass(i:u32)->f32 {
  return f32(splashGrid[i].w) / (3. * 1048576.);
}
fn fluidDensity(p:vec3f)->f32 {
  if (dot(p,p) > 1.) { return 0.; }
  let g = p * splashScale + (splashCenter - .5);
  let a = splashAddress(vec3u(g));
  let f = fract(g);
  let b = a + splashSide;
  let c = a + splashSide*splashSide;
  let d = c + splashSide;
  let lo = mix(mix(splashMass(a),splashMass(a+1u),f.z),
               mix(splashMass(b),splashMass(b+1u),f.z),f.y);
  let hi = mix(mix(splashMass(c),splashMass(c+1u),f.z),
               mix(splashMass(d),splashMass(d+1u),f.z),f.y);
  return mix(lo,hi,f.x);
}
