// Screen-space reconstruction adapted from Splash's depthMap, narrowRangeFilter
// and fluid shaders (MIT, matsuoka-601). All distances here are in eye space.
struct Lens {
  centerRadius: vec4f,
  rowX: vec4f,
  rowY: vec4f,
  rowZ: vec4f,
  // Near-plane half extents at unit distance and inverse texture dimensions.
  optics: vec4f,
  // Depth normalization extent, projected radius at unit distance.
  range: vec4f,
}
@group(0) @binding(0) var<uniform> lens: Lens;
@group(0) @binding(1) var<storage, read> particles: array<vec4f>;
@group(0) @binding(2) var depths: texture_depth_2d;

fn ray(pixel: vec2f) -> vec3f {
  let ndc = (pixel * lens.optics.zw - 0.5) * vec2f(2, -2);
  return vec3f(ndc * lens.optics.xy, -1);
}

struct Splat {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(flat) sphere: vec4f,
}

@vertex fn particle(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Splat {
  let p = particles[i];
  let c = lens.centerRadius.xyz +
    vec3f(dot(p.xyz, lens.rowX.xyz), dot(p.xyz, lens.rowY.xyz), dot(p.xyz, lens.rowZ.xyz));
  let d = -c.z;
  let r = lens.centerRadius.w * mix(0.67, 1.12, smoothstep(0.02, 0.73, p.w));
  let corner = vec2f(f32(v & 1u), f32(v >> 1u)) * 2.0 - 1.0;

  // Tangents to the sphere give a tight quad even near the lens and at
  // extreme FOVs. A circular, camera-facing billboard would flatten the edges.
  let den = max(d*d - r*r, 1e-8);
  let halfSize = r * sqrt(c.xy*c.xy + den);
  let xy = (d*c.xy + corner*halfSize) / (den * lens.optics.xy);
  // Keep vertices finite for particles straddling the lens.
  let clip = select(vec2f(2), clamp(xy, vec2f(-2), vec2f(2)), d > r*1.001);
  return Splat(vec4f(clip, 0., 1.), vec4f(c, r));
}

@fragment fn front(f: Splat) -> @builtin(frag_depth) f32 {
  let q = ray(f.clip.xy);
  let c = f.sphere.xyz;
  let invLen2 = 1.0 / dot(q,q);
  let t = dot(c,q) * invLen2;
  let delta = c - t*q;
  let h2 = f.sphere.w*f.sphere.w - dot(delta,delta);
  if (h2 < 0.0) { discard; }
  return max(0.0, t - sqrt(h2 * invLen2)) / lens.range.x;
}

@vertex fn screen(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0, 0., 1.);
}

fn fetch(p: vec2i) -> f32 {
  let size = vec2i(textureDimensions(depths));
  return textureLoad(depths, clamp(p, vec2i(0), size - 1), 0);
}

// Follow continuous sheets along each axis. Reject pairs crossing a closer
// occluder. On the distant side of a silhouette roll the sheet away from
// the camera, rather than averaging a background depth into the liquid.
fn narrow(p: vec2i, axis: vec2i, spread: f32) -> f32 {
  let depth = fetch(p);
  if (depth >= 1.) { return 1.; }
  let r = lens.centerRadius.w / lens.range.x;
  let radius = clamp(spread * lens.range.y / max(depth*lens.range.x, 0.0001), 2.0, 16.0);
  let invVariance = -3.0 / (radius * radius);
  var sum = 0.0;
  var weights = 1.0;
  var lo = vec2f(-3.25*r);
  var hi = vec2f(3.25*r);
  for (var i = 1; i <= i32(ceil(radius)); i++) {
    let d = axis * i;
    let delta = vec2f(fetch(p - d), fetch(p + d)) - depth;
    if (any(delta < lo)) { break; }
    let ok = delta <= hi;
    let rel = select(vec2f(1.35*r), delta, ok);
    lo = select(lo, min(lo, rel - 2.25*r), ok);
    hi = select(hi, max(hi, rel + 2.25*r), ok);
    let w = exp2(f32(i*i) * invVariance) * min(1.0, radius + 1.0 - f32(i));
    sum += (rel.x + rel.y)*w;
    weights += 2.0*w;
  }
  return min(1., depth + sum / weights);
}

@fragment fn horizontal(@builtin(position) p: vec4f) -> @builtin(frag_depth) f32 {
  return narrow(vec2i(p.xy), vec2i(1, 0), 2.0);
}
@fragment fn vertical(@builtin(position) p: vec4f) -> @builtin(frag_depth) f32 {
  return narrow(vec2i(p.xy), vec2i(0, 1), 2.0);
}

// A circular coverage filter smooths the scalloped particle silhouettes.
// Compare depths as a sheet so a filament never bridges an occlusion.
@fragment fn polish(@builtin(position) pixel: vec4f) -> @builtin(frag_depth) f32 {
  let p = vec2i(pixel.xy);
  let center = fetch(p);
  let r = lens.centerRadius.w / lens.range.x;
  let offset = 2;
  let h = vec2i(offset, 0);
  let v = vec2i(0, offset);
  let ds = vec4f(fetch(p-h), fetch(p+h), fetch(p-v), fetch(p+v));
  if (all(ds == vec4f(1.0)) && center >= 1.0) { return 1.0; }
  let closest = min(min(ds.x, ds.y), min(ds.z, ds.w));
  let reference = select(center, closest, center >= 1.);
  var total = 0.;
  var area = 0.;
  var sum = 0.;
  for (var y = -3; y <= 3; y++) {
    for (var x = -3; x <= 3; x++) {
      let dist = x*x + y*y;
      if (dist <= 10) {
        let uv = p + vec2i(x,y);
        let d = fetch(uv);
        let kernel = 1.0 - 0.072*f32(dist);
        area += select(0., kernel, d < 1.0);
        let weight = kernel * (1.0 - smoothstep(2.25*r, 3.8*r, abs(d-reference)));
        total += weight;
        sum += weight*(d-reference);
      }
    }
  }
  // The 37 taps have a total weight of 21.448. Threshold the coverage
  // near half but retain a center sample where two distinct sheets meet.
  if (area < 10.5) { return 1.; }
  if (total < 7.) { return center; }
  return reference + sum / total + r*0.8*(1.0 - smoothstep(10.5, 21.45, area));
}

// Compute a centered tangent on smooth sheets and a one-sided tangent
// across silhouettes. The sign of each derivative follows raster coordinates.
fn slope(minus: f32, plus: f32, z: f32, limit: f32) -> f32 {
  let a = z - minus;
  let b = plus - z;
  let best = select(b, a, abs(a) < abs(b));
  let both = 0.5*(a+b);
  let disagreement = abs(a-b);
  return clamp(mix(both, best, smoothstep(0.25*limit, limit, disagreement)), -limit, limit);
}

@fragment fn normals(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let p = vec2i(pixel.xy);
  let depth = fetch(p);
  if (depth >= 1.0) { return vec4f(0.0); }
  let r = lens.centerRadius.w / lens.range.x;
  let ex = vec2i(1,0);
  let ey = vec2i(0,1);
  let x = slope(fetch(p-ex), fetch(p+ex), depth, r);
  let y = slope(fetch(p-ey), fetch(p+ey), depth, r);
  let d = slope(fetch(p-ex-ey), fetch(p+ex+ey), depth, 1.35*r);
  let e = slope(fetch(p-ex+ey), fetch(p+ex-ey), depth, 1.35*r);
  let f = slope(fetch(p-2*ex), fetch(p+2*ex), depth, 1.65*r);
  let g = slope(fetch(p-2*ey), fetch(p+2*ey), depth, 1.65*r);
  let sx = 0.25 * (x + d + e + 0.5*f);
  let sy = 0.25 * (y + d - e + 0.5*g);
  let q = ray(pixel.xy);
  let pixelSize = 2.0 * lens.optics.xy * lens.optics.zw * depth;
  let tx = q*sx + vec3f(pixelSize.x, 0., 0.);
  let ty = q*sy - vec3f(0., pixelSize.y, 0.);
  let n = normalize(cross(ty,tx));
  return vec4f(n, depth*lens.range.x);
}
