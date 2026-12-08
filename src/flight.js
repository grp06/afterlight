import { Genome } from './genome.js';
import { fileScore } from './audio/score.js';

const sat = (v) => Math.min(1, Math.max(0, v));
const mix = (a, b, t) => a + (b - a) * t;
const ease = (a, b, v) => {
  const t = sat((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const fract = (x) => x - Math.floor(x);
const hash = (x) => fract(Math.sin(x * 123.73 + 34.9) * 43758.5453);
const tau = Math.PI * 2;
const step = 1 / 30;
const period = 26;
const blank = () => ({
  seed: 0.412,
  motif: 0,
  returnStrength: 0,
  hue: 0.55,
  complexity: 0.48,
  twist: 0.2,
  openness: 0.65,
  notes: new Float32Array(12),
});
export const waiting = {
  t: 0,
  hit: 0,
  kick: 0,
  energy: 0,
  air: 0,
  mid: 0,
  bass: 0,
  brightness: 0,
  level: 0,
  pan: 0,
  momentum: 0,
  onset: 0,
  drop: 0,
  build: 0,
  breakdown: 0,
  snare: 0,
  high: 0,
  pitch: -1,
  chroma: new Float32Array(12),
};

// Each score owns a small index, independent of transport and visual resets.
// Records in rings, waves and chords never mutate after birth. Checkpoints
// share those records and copy just the list heads and evolving chroma.
const plans = new WeakMap();
const stride = 60; // two seconds, at most 59 integrations after a seek
function planFor(map) {
  let plan = plans.get(map);
  if (!plan) {
    // Align the grid with the first audible analysis hop, not the file header.
    // Adding a silent pre-roll cannot change which hits land on a tick.
    let i = 0;
    while (i < map.frameCount && map.level[i] <= 0.002 && map.energy[i] <= 0.002) i++;
    const origin = Math.min(map.duration, (i + 1) / map.fps);
    plan = { origin, cursor: new Flight(), points: [] };
    plans.set(map, plan);
  }
  return plan;
}
function copyHistory(src, dst) {
  dst.chroma = src.chroma.slice();
  dst.rings = src.rings.slice();
  dst.chords = src.chords.slice();
  dst.waves = src.waves.slice();
}
function extend(plan, map, base) {
  const c = plan.cursor;
  while (c.tick < base) {
    const at = plan.origin + ++c.tick * step;
    c.integrate(fileScore(map, at), map, step);
    if (c.tick % stride === 0) {
      const { genome, ...point } = c;
      copyHistory(c, point);
      plan.points.push(point);
    }
  }
}

// Run once during file analysis, before the first audible sample. Keep input
// and paint responsive even when a DJ set is several hours long.
export async function prepareFlight(map, signal) {
  const plan = planFor(map);
  const end = Math.floor((map.duration - plan.origin) / step + 1e-8);
  let deadline = performance.now() + 5;
  while (plan.points.length * stride <= end) {
    signal?.throwIfAborted();
    extend(plan, map, plan.points.length * stride);
    if (performance.now() >= deadline) {
      if (globalThis.scheduler?.yield) await globalThis.scheduler.yield();
      else await new Promise((resolve) => setTimeout(resolve, 0));
      deadline = performance.now() + 5;
    }
  }
}

export class Flight {
  constructor() {
    this.genome = new Genome();
    this.reset();
  }
  reset() {
    this.genome.reset();
    this.hue = undefined;
    this.tick = -1;
    this.distance = 0;
    this.spin = 0;
    this.time = 0;
    this.dna = blank();
    this.active = 0;
    this.rings = [];
    this.chords = [];
    this.waves = [];
    this.lastHit = -10;
    this.drop = -10;
    this.lastKick = 0;
    this.pan = 0;
    this.chroma = new Float32Array(12);
    this.energy = 0;
    this.power = 0;
    this.drift = 0;
    this.lastBirth = -1;
    this.lastSound = -100;
    this.speed = 0;
    this.light = 0;
    this.impulse = 0;
    this.forces = null;
    this.map = null;
    this.origin = 0;
  }

  // Integrate the exponential response in closed form. A whole tick commits
  // to the canonical state. A subframe reads the same curve into scratch
  // space, so rendering twice, skipping frames or pausing changes nothing.
  advance(dt, out) {
    const u = this.forces;
    const smooth = (x, y, k) => mix(x, y, -Math.expm1(-dt * k));
    const integral = (x, y, k) => y * dt - ((x - y) * Math.expm1(-dt * k)) / k;
    const elapsed = integral(this.active, u.active, u.rate);
    out.distance = this.distance + integral(this.speed, u.desired, 5);
    out.speed = smooth(this.speed, u.desired, 5);
    out.active = smooth(this.active, u.active, u.rate);
    out.time = this.time + elapsed;
    out.spin = this.spin + elapsed * u.spin;
    out.drift = this.drift + elapsed * u.drift;
    out.energy = smooth(this.energy, u.energy, 3.2);
    out.power = smooth(this.power, u.bass, 2.8);
    out.pan = smooth(this.pan, u.pan, 1.8);
    out.light = smooth(this.light, u.brightness, 2);
    out.impulse = this.impulse * Math.exp(-dt * 6);
    out.hue = smooth(this.hue, u.hue, 0.82);
    const alpha = -Math.expm1(-dt * 5);
    for (let k = 0; k < 12; k++) out.chroma[k] = mix(this.chroma[k], u.chroma[k] || 0, alpha);
    return out;
  }
  integrate(f, map, dt) {
    if (this.forces) this.advance(dt, this);
    const g = this.genome.sample(f, map);
    const sounding = f.level > 0.002 || f.energy > 0.002 || f.hit > 0.04;
    if (sounding) this.lastSound = f.t;
    const active = sat(1 - (f.t - this.lastSound) * 1.85);
    this.dna = g;
    const struck = f.kick > 0.29 || f.hit > 0.35;
    if (struck && f.t - this.lastHit > 0.215 && (this.lastKick < 0.27 || f.kick > this.lastKick)) {
      this.lastHit = f.t;
      this.waves.unshift([this.distance, f.t, Math.max(f.kick, f.hit), g.seed]);
      this.waves.length = Math.min(this.waves.length, 5);
    }
    this.lastKick = f.kick;
    if (f.drop > 0.46 && f.t - this.drop > 1.8) this.drop = f.t;
    this.impulse = Math.max(this.impulse, f.kick * 0.8 + f.snare * 0.32);
    const rhythm = f.bpm > 0 ? Math.min(1.45, Math.max(0.72, f.bpm / 120)) : 1;
    const desired =
      active *
      (1.35 +
        rhythm *
          (2.5 * f.momentum +
            1.78 * f.energy +
            1.3 * f.bass +
            2.65 * this.impulse +
            1.2 * f.build +
            14 * f.drop)) *
      (1 - 0.33 * f.breakdown);
    this.hue ??= g.hue;
    this.forces = {
      active,
      desired,
      rate: active > this.active ? 9 : 3.6,
      energy: f.energy,
      bass: f.bass,
      pan: f.pan,
      brightness: f.brightness,
      chroma: f.chroma,
      hue: g.hue - Math.round(g.hue - this.hue),
      spin: 0.09 + 0.13 * f.mid + 0.19 * f.bass + 0.26 * f.high + 0.16 * g.twist + 0.87 * f.drop,
      drift: 0.1 + 0.45 * g.twist + 0.2 * f.pan,
    };
    // A phrase establishes its topology. The twelve lanes retain local harmonic detail.
    if (sounding) {
      const key = Math.floor((this.distance + 10) / period);
      if (key !== this.lastBirth) {
        this.chords.push({
          key,
          ...g,
          weight: this.power,
          air: this.light,
          notes: new Float32Array(this.chroma),
        });
        if (this.chords.length > 9) this.chords.shift();
        this.lastBirth = key;
      }
      const beat = Math.floor(f.beatPosition * 2);
      if (this.rings.at(-1)?.beat !== beat || !this.rings.length) {
        this.rings.push({
          beat,
          x: this.distance,
          energy: f.energy,
          onset: f.onset,
          pitch: f.pitch,
          seed: g.seed,
          bass: f.bass,
          air: f.air,
          tilt: f.pan,
          notes: new Float32Array(this.chroma),
        });
        if (this.rings.length > 48) this.rings.shift();
      }
    }
  }
  update(f, player) {
    const map = player.mode === 'file' ? player.score : null;
    if (map !== this.map) this.reset();
    if (map) {
      const plan = planFor(map);
      if (f.t < plan.origin) {
        if (this.tick >= 0) this.reset();
        this.map = map;
        this.origin = plan.origin;
        return;
      }
      const end = Math.floor((f.t - plan.origin) / step + 1e-8);
      if (this.tick < 0 || end < this.tick || end - this.tick >= stride) {
        const page = Math.floor(end / stride);
        // Offline callers can also use the engine without the async prepass.
        if (!plan.points[page]) extend(plan, map, page * stride);
        const point = plan.points[page];
        Object.assign(this, point);
        copyHistory(point, this);
      }
      this.map = map;
      this.origin = plan.origin;
      // Never use the render frame as the final integration sample. That
      // frame may be at any sub-tick position or have arrived late.
      while (this.tick < end)
        this.integrate(fileScore(map, plan.origin + ++this.tick * step), map, step);
      return;
    }
    const end = Math.floor((f.t + 1e-5) / step);
    if (this.tick > end || (this.tick < 0 && end > 10) || end - this.tick > 120) {
      this.reset();
      // A live tab has a 2.5 second ring of real observations.
      this.tick = Math.max(-1, end - 59);
      if (this.tick >= 0) this.distance = Math.floor((this.tick * step) / 5) * period;
    }
    for (let j = this.tick + 1; j <= end; j++) {
      const s = j === end ? f : player.score?.sample?.(j * step);
      if (s) this.integrate(s, null, step);
    }
    this.tick = end;
  }
  pack(f, aspect, dt, idle, phase, strength, stars, count, look) {
    // 14 vec4s for globals, four 7-vec4 gateways, 32 half-beat history records.
    const data = (this.data ??= new Float32Array(4 * (14 + 4 * 7 + 32)));
    const g = this.dna;
    const delta = Math.min(step, Math.max(0, f.t - this.origin - this.tick * step));
    const state =
      !idle && this.forces
        ? this.advance(delta, (this.view ??= { chroma: new Float32Array(12) }))
        : this;
    const move = idle ? phase * 0.125 : state.time;
    const spin = idle ? 0.07 * phase : state.spin;
    const travel = idle ? 0 : state.distance;
    const idx = Math.floor((travel + 9.0) / period);
    const heroZ = 17 + idx * period - travel;
    const progress = 1 - ease(3.0, 15, heroZ);
    const k = sat(f.kick * strength),
      drop = sat(f.drop * strength),
      hit = sat(f.hit * strength);
    const fov = 1.04 + 0.098 * state.energy + 0.08 * drop + 0.022 * k + Math.max(0, 1 - aspect) * 0.56;
    const scale = 1 / Math.tan(fov * 0.5);
    const release = idle ? 0.85 : state.active;
    const roll =
      (idle ? -0.26 : 0.26 * Math.sin(0.093 * travel + state.drift) + 0.09 * state.pan) + look[2];
    const facing = (z, s) => {
      const x = 2.75 * Math.sin(z * 0.063 + s * 0.65) + 1.24 * Math.sin(z * 0.119) - 1.7;
      const y = 1.44 * Math.cos(z * 0.09 + s * 0.44) - 1.18;
      return [x, y];
    };
    const eye = facing(travel, state.drift);
    const anchor = (z) => {
      const at = facing(travel + z, state.drift);
      const steer = idle ? 0.18 : 1;
      let x = steer * (at[0] - eye[0]) + z * (0.045 * state.pan + look[0]);
      let y = steer * (at[1] - eye[1]) + z * (0.016 * Math.sin(move * 0.42) + look[1] + 0.025);
      return [Math.cos(roll) * x - Math.sin(roll) * y, Math.sin(roll) * x + Math.cos(roll) * y];
    };
    const hue = idle ? 0.015 : (state.hue ?? g.hue);
    const model = idle ? 0 : Math.floor(g.seed * 7.991);
    const focus = anchor(heroZ);
    const shock = this.waves[0];
    const shape = this.chords.find((c) => c.key === idx) || g;
    let age = shock ? f.t - shock[1] : 10;
    const fluidScale =
      (idle ? 7.8 : 7.7 + shape.openness * 2.2 + state.power * 0.75) * (1 + 0.046 * k + 0.1 * drop);
    const fluidYaw = idle
      ? -0.14 + 0.2 * Math.cos(move)
      : 0.55 * Math.sin(spin * 0.98 + shape.seed * tau);
    const fluidPitch =
      (idle ? 0.61 : 0.25 + 0.56 * Math.cos(spin * 0.87 + shape.seed * 13)) + 0.05 * state.power;
    const fluidRoll = roll + 0.23 * Math.sin(spin * 0.93) + spin * 0.18;
    const fluid = {
      center: [focus[0], focus[1], -heroZ],
      scale: fluidScale,
      yaw: fluidYaw,
      pitch: fluidPitch,
      roll: fluidRoll,
      fov,
      aspect,
    };
    const lens = sat(0.76 + f.build * 0.65 + 0.16 * drop - 0.18 * state.power);
    data.set([
      f.t,
      dt,
      move,
      spin,
      hit,
      k,
      f.bass,
      f.energy,
      f.mid,
      f.air,
      f.snare,
      f.high,
      f.build,
      drop,
      f.breakdown,
      state.light,
      travel,
      scale,
      aspect,
      roll,
      focus[0],
      focus[1],
      heroZ,
      fluidScale,
      fluidYaw,
      fluidPitch,
      fluidRoll,
      ease(0.45, 4.8, heroZ) * (1 - ease(26, 34, heroZ)),
      hue,
      age,
      release,
      progress,
      count,
      stars,
      state.speed,
      lens,
      g.seed,
      g.returnStrength,
      g.complexity,
      g.openness,
      state.energy,
      state.power,
      state.drift,
      state.pan,
      idle ? 1 : 0,
      strength,
      model,
      shock?.[2] || 0,
      look[0],
      look[1],
      idx,
      state.impulse,
      f.onset,
      f.brightness,
      state.active,
      f.t - this.drop,
    ]);
    for (let j = 0; j < 4; j++) {
      const id = idx + j - 1,
        z = 17 + id * period - travel;
      const c = this.chords.find((v) => v.key === id) || (j === 1 ? shape : g);
      const seed = idle ? [0.62, 0.314, 0.715, 0.39][j] : c.seed;
      const at = anchor(z),
        size = 5.0 + c.openness * 1.6 + hash(seed + 8) * 0.8;
      const style = idle ? 0 : Math.floor(seed * 5);
      const off = (14 + j * 7) * 4;
      data.set(
        [
          at[0],
          at[1],
          z,
          size,
          seed,
          2 + Math.floor(hash(seed + 0.87) * 6),
          c.twist,
          c.complexity,
          idle ? 0.03 : c.hue,
          style,
          c.openness,
          c.returnStrength,
          hash(seed + 0.21),
          hash(seed + 4.73),
          hash(seed + 2.1),
          id,
        ],
        off,
      );
      for (let n = 0; n < 12; n++)
        data[off + 16 + n] = idle
          ? 0.22 + 0.17 * Math.cos(n * 2.2)
          : mix(c.notes[n] || 0, state.chroma[n], j === 1 ? 0.57 : 0.18);
    }
    const n = this.rings.length;
    for (let j = 0; j < 32; j++) {
      const r = this.rings[n - 1 - j];
      const off = (42 + j) * 4;
      if (r) data.set([r.x - travel, r.pitch, r.energy, Math.max(r.bass, r.onset)], off);
      else data.set([-90, -1, 0, 0], off);
    }
    return { data, fluid, release, heroZ, age, idx, motif: g.motif, travel, shape, progress };
  }
}
