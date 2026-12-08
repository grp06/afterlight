// Shared UMBRAL VX shader utilities and adaptive quality governor.
export const FS_VERT = /* wgsl */ `
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VO;
  o.pos = vec4f(p[i], 0.0, 1.0);
  o.uv = vec2f(p[i].x * 0.5 + 0.5, 0.5 - p[i].y * 0.5);
  return o;
}
`;

export const HASH = /* wgsl */ `
fn pcg(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
fn rnd(s: ptr<function, u32>) -> f32 {
  *s = pcg(*s);
  return f32(*s) * (1.0 / 4294967296.0);
}
`;

export class Governor {
  constructor({ min, max, value, stepUp, stepDown, lowMs = 12.5, highMs = 16.0, every = 0.6 }) {
    Object.assign(this, { min, max, value, stepUp, stepDown, lowMs, highMs, every });
    this.acc = 0;
    this.locked = false;
  }
  // ms: tiempo GPU (o intervalo de frame) suavizado
  update(dt, ms) {
    this.acc += dt;
    if (this.acc < this.every || ms == null) return false;
    this.acc = 0;
    const old = this.value;
    if (ms < this.lowMs && this.value < this.max)
      this.value = Math.min(this.max, this.stepUp(this.value));
    else if (ms > this.highMs && this.value > this.min)
      this.value = Math.max(this.min, this.stepDown(this.value));
    return this.value !== old;
  }
}
