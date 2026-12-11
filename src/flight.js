import { Genome } from './genome.js';
import { fileScore } from './audio/score.js';
import {
  before,
  liveAt,
  liveLeg,
  planCourse,
  plane,
  spacing as period,
  upcoming,
} from './course.js';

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
// Records in rings and chords never mutate after birth. Checkpoints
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
    const cursor = new Flight();
    cursor.course = planCourse(map);
    cursor.origin = origin;
    // An arrival defines the place we are about to fly through. Keep the
    // returning motif on the exit side of a drop as well as on the approach.
    cursor.gates = cursor.course.gates.map((k, index, gates) => {
      const arrival = gates[index - 1]?.drop ? gates[index - 1] : k;
      const t = Math.min(map.duration, arrival.time + 0.18);
      return { ...cursor.genome.sample({ t }, map), key: index, time: k.time };
    });
    plan = { origin, cursor, points: [] };
    plans.set(map, plan);
  }
  return plan;
}
function copyHistory(src, dst) {
  dst.chroma = src.chroma.slice();
  dst.rings = src.rings.slice();
  dst.strokes = src.strokes.slice();
  dst.chords = src.chords.slice();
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
  signal?.throwIfAborted();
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
    this.strokes = [];
    this.lastStrike = -100;
    this.lastCut = -100;
    this.melody = -1;
    this.elevation = 0;
    this.solo = 0;
    this.build = 0;
    this.chords = [];
    this.waves = [];
    this.predicted = new WeakMap();
    this.course = null;
    this.gates = [];
    this.leg = null;
    this.tempo = 0;
    this.hold = false;
    this.lastCrossing = -1;
    this.drop = -10;
    this.pan = 0;
    this.chroma = new Float32Array(12);
    this.energy = 0;
    this.power = 0;
    this.suspension = 0;
    this.drift = 0;
    this.trackX = 0;
    this.trackY = 0;
    this.aperture = 0;
    this.leading = null;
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
    const position = this.course?.at(u.at + dt) ?? (this.leg && liveAt(this.leg, u.at + dt));
    out.distance = position?.distance ?? this.distance + integral(this.speed, u.desired, 5);
    out.speed = position?.speed ?? smooth(this.speed, u.desired, 5);
    out.active = smooth(this.active, u.active, u.rate);
    out.time = this.time + elapsed;
    out.spin = this.spin + elapsed * u.spin;
    out.drift = this.drift + elapsed * u.drift;
    out.energy = smooth(this.energy, u.energy, 3.2);
    out.power = smooth(this.power, u.bass, 2.8);
    out.suspension = smooth(this.suspension, u.suspension, 2.2);
    out.pan = smooth(this.pan, u.pan, 1.8);
    out.elevation = smooth(this.elevation, u.elevation, 2.5);
    out.solo = smooth(this.solo, u.solo, 2.3);
    out.build = smooth(this.build, u.build, 2.8);
    out.trackX = smooth(this.trackX, u.trackX, 3.7);
    out.trackY = smooth(this.trackY, u.trackY, 3.7);
    out.aperture = smooth(this.aperture, u.aperture, 4.2);
    out.light = smooth(this.light, u.brightness, 2);
    out.impulse = this.impulse * Math.exp(-dt * 6);
    out.hue = smooth(this.hue, u.hue, 0.82);
    const alpha = -Math.expm1(-dt * 5);
    for (let k = 0; k < 12; k++) out.chroma[k] = mix(this.chroma[k], u.chroma[k] || 0, alpha);
    return out;
  }
  integrate(f, map, dt, live, lead) {
    const oldDistance = this.distance;
    if (this.forces) this.advance(dt, this);
    if (!map && upcoming(this.distance) !== upcoming(oldDistance)) {
      const pct = (plane(upcoming(oldDistance)) - oldDistance) / (this.distance - oldDistance);
      this.lastCrossing = this.leg?.end ?? f.t - dt * (1 - pct);
    }
    const g = this.genome.sample(f, map);
    const sounding = f.level > 0.002 || f.energy > 0.002 || f.hit > 0.04;
    if (sounding) this.lastSound = f.t;
    const active = sat(1 - (f.t - this.lastSound) * 1.85);
    this.dna = g;
    if (!map) {
      if (f.confidence >= 0.35 && f.bpm > 0) this.tempo = 60 / f.bpm;
      if (f.t - this.lastSound > 1.1) this.tempo = 0;
      // In a buffered breakdown we can hover just short of the next
      // threshold until a measured attack gives us the final approach.
      this.hold = !lead && f.breakdown > 0.48 && f.confidence < 0.28;
      this.leg = liveLeg(this, f, live, lead);
    }
    if (f.drop > 0.46 && f.t - this.drop > 1.8) this.drop = f.t;
    this.impulse = Math.max(this.impulse, f.kick * 0.8 + f.snare * 0.32);
    const rhythm = f.bpm > 0 ? Math.min(1.45, Math.max(0.72, f.bpm / 120)) : 1;
    const desired = this.hold
      ? active *
        Math.min(9, Math.max(0, plane(upcoming(this.distance)) - this.distance - 2.05) * 0.84)
      : active *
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
    // Track the sounding architecture in world space. A projected rib is
    // most legible 8–20 units out. Ease off before it reaches the lens.
    // Reprise shots approach from the other bank. The longitudinal path
    // remains exactly the same and the user's steering stays additive.
    let tx = 0,
      ty = 0,
      total = 0.48,
      aperture = 0;
    for (let i = this.strokes.length - 1; i >= 0; i--) {
      const mark = this.strokes[i];
      const z = mark.x - this.distance + 19 + mark.drop * 7;
      const age = f.t - mark.at;
      if (z < -7 || age > 11) break;
      const focus = ease(3, 11, z) * (1 - ease(18, 24, z)) * ease(0.06, 0.47, age);
      const weight = focus * (mark.voice + 0.76 * mark.lead);
      const side = (mark.seed > 0.5 ? 1 : -1) * (g.returnStrength > 0.35 ? -1 : 1);
      const tip =
        (8.5 +
          5 * Math.max(-0.6, Math.min(1, (mark.pitch - 55) / 27)) +
          3.1 * mark.lead +
          4.2 * mark.drop) *
          0.58 -
        4.25;
      tx += weight * side * (0.5 + 0.45 * mark.bass);
      ty += weight * tip;
      total += weight;
      aperture = Math.max(aperture, mark.drop * ease(2, 14, z));
    }
    this.forces = {
      trackX: tx / total,
      trackY: ty / total,
      aperture,
      at: f.t,
      active,
      desired,
      rate: active > this.active ? 9 : 3.6,
      energy: f.energy,
      suspension: f.breakdown * active,
      bass: f.bass,
      pan: f.pan,
      elevation: f.melody >= 0 ? Math.tanh((f.melody - 63) / 13) : 0,
      solo: sat(0.6 * (f.vocal || 0) + 0.45 * (f.lead || 0)),
      build: f.build || 0,
      brightness: f.brightness,
      chroma: f.chroma,
      hue: g.hue - Math.round(g.hue - this.hue),
      spin: 0.09 + 0.13 * f.mid + 0.19 * f.bass + 0.26 * f.high + 0.16 * g.twist + 0.87 * f.drop,
      drift: 0.1 + 0.45 * g.twist + 0.2 * f.pan,
    };
    // A phrase establishes its topology. The twelve lanes retain local harmonic detail.
    if (sounding) {
      // A stroke is an immutable bit of architecture at the distance where
      // we heard the sound. File checkpoints also retain these records.
      const events = (map || live)?.events || [];
      const e = events[before(events, f.t)];
      const strike =
        e &&
        e.time > this.lastStrike &&
        e.time >= f.t - step - 0.0001 &&
        Math.max(e.weight, e.kick, e.drop || 0) > 0.23;
      const cut = f.fracture > 0.19 && f.t - this.lastCut > 0.105;
      const pitch = f.melody >= 0 && f.lead > 0.12 ? Math.round(f.melody) : -1;
      const note =
        pitch >= 0 && pitch !== this.melody && f.t - (this.strokes.at(-1)?.at ?? -5) > 0.12;
      if (strike || cut || note) {
        const at = strike ? e.time : f.t;
        if (strike) this.lastStrike = at;
        if (cut) this.lastCut = f.t;
        if (pitch >= 0) this.melody = pitch;
        const x = this.course?.at(at).distance ?? this.distance - (f.t - at) * this.speed;
        this.strokes.push({
          at,
          x,
          pitch: pitch >= 0 ? pitch : (f.pitch || 0) + 54,
          interval: f.interval || 0,
          voice: f.vocal || 0,
          lead: f.lead || 0,
          cut: cut ? f.fracture : 0,
          hat: f.hat || 0,
          bass: f.sub ?? f.bass,
          hit: strike ? e.kick : 0,
          drop: strike ? e.drop || 0 : 0,
          seed: g.seed,
        });
        if (this.strokes.length > 32) this.strokes.shift();
      }
      const key = Math.floor((this.distance + 10) / period);
      if (key !== this.lastBirth) {
        this.chords.push(
          this.gates[key] ?? {
            key,
            ...g,
            weight: this.power,
            air: this.light,
            notes: new Float32Array(this.chroma),
          },
        );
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
  // Read the hit ledger at presentation time. A 30 Hz integration tick
  // must never quantize a pressure front or launch it on the leading tail
  // of an interpolated kick envelope.
  wavefronts(f, score, lead = 0) {
    const events = score?.events ?? [];
    const waves = [];
    const add = (time, amplitude) => {
      if (amplitude < 0.25 || time > f.t || f.t - time > 2.5) return;
      const old = this.waves.find((w) => w[1] === time);
      const distance =
        old?.[0] ??
        this.course?.at(time).distance ??
        (this.leg && this.leg.start <= time
          ? liveAt(this.leg, time).distance
          : this.distance + (time - (this.forces?.at ?? f.t)) * this.speed);
      const seed =
        old?.[3] ?? (this.map ? this.genome.sample({ t: time }, this.map).seed : this.dna.seed);
      waves.push([distance, time, amplitude, seed]);
    };
    if (lead)
      for (const p of score?.forecasts ?? []) {
        if (p.weight <= 0.42 || p.kick <= 0.29) continue;
        // Capture age fluctuates. Once a predicted wave is visible, it must
        // keep its original birth time instead of following that jitter.
        const time = this.predicted.get(p) ?? p.time - lead;
        if (time <= f.t) this.predicted.set(p, time);
        add(time, p.weight * p.kick);
      }
    for (let j = before(events, f.t); j >= 0 && events[j].time >= f.t - 2.5; j--) {
      const e = events[j];
      if (lead && e.match?.weight > 0.42 && e.match.kick > 0.29) continue;
      add(e.time, Math.max(e.kick, e.weight));
      if (!lead && waves.length === 5) break;
    }
    if (lead) waves.sort((a, b) => b[1] - a[1]);
    this.waves = waves.slice(0, 5);
    const latest = events[before(events, f.t)];
    this.leading =
      latest &&
      latest.time > this.lastStrike &&
      latest.time > (this.forces?.at ?? -1) &&
      Math.max(latest.weight, latest.kick, latest.drop || 0) > 0.23
        ? latest
        : null;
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
        this.wavefronts(f, map);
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
      this.wavefronts(f, map);
      return;
    }
    const end = Math.floor((f.t + 1e-5) / step);
    if (this.tick > end || (this.tick < 0 && end > 10) || end - this.tick > 120) {
      this.reset();
      // A live tab has a 2.5 second ring of real observations.
      this.tick = Math.max(-1, end - 59);
      if (this.tick >= 0) this.distance = Math.floor((this.tick * step) / 5) * period;
    }
    const latest = player.score?.latest;
    const latency =
      latest && player.ctx
        ? Math.min(0.04, Math.max(0, player.ctx.currentTime - latest.origin - latest.t))
        : 0;
    const lead = player.buffered
      ? 0
      : Math.max(
          0.001,
          latency +
            0.029 +
            (player.lead ?? player.interval ?? 1000 / 60) / 1000 +
            Math.max(0, player.offset || 0) / 1000,
        );
    for (let j = this.tick + 1; j <= end; j++) {
      const t = j * step;
      const s = player.score?.sample?.(t, lead ? t + lead : null) ?? { ...f, t };
      this.integrate(s, null, step, player.score, lead);
    }
    this.tick = end;
    this.wavefronts(f, player.score, lead);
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
    const idx = upcoming(travel);
    const heroZ = plane(idx) - travel;
    const gateShapes = Array.from({ length: 4 }, (_, j) => {
      const key = idx + j - 1;
      return this.gates[key] ?? this.chords.find((c) => c.key === key) ?? g;
    });
    const shape = gateShapes[1];
    const crossingTime =
      this.course?.gates[idx]?.time ?? (this.leg?.index === idx ? this.leg.end : -1);
    let lastCrossing = this.course?.gates[idx - 1]?.time ?? this.lastCrossing;
    if (!this.course && idx > upcoming(this.distance)) {
      const frac = (plane(idx - 1) - this.distance) / (travel - this.distance);
      lastCrossing = this.leg?.end ?? f.t - delta * (1 - frac);
    }
    const gateTimes = [
      lastCrossing,
      crossingTime,
      this.course?.gates[idx + 1]?.time ?? -1,
      this.course?.gates[idx + 2]?.time ?? -1,
    ];
    const progress = 1 - ease(3.0, 15, heroZ);
    const k = sat(f.kick * strength),
      drop = sat(f.drop * strength),
      hit = sat(f.hit * strength);
    // C1 excursions meet at the common centerline with zero lateral
    // velocity. Deliberately change altitude and orbit on a return visit.
    const legPhase = 1 - heroZ / period;
    const sweep = idle ? 0 : Math.sin(Math.PI * legPhase) ** 2;
    const heading = tau * shape.seed + 2.15 * shape.returnStrength;
    const rest = state.suspension;
    const turn = (legPhase - 0.5) * (1.8 + 2.7 * shape.complexity);
    // During the breakdown trade forward travel for a slow orbit. On
    // reprises reverse the approach and skim the opposite side of the site.
    const angle = heading + turn * (1 - 2 * shape.returnStrength);
    const bank = sweep * Math.sin(angle) * (0.16 + 0.26 * shape.complexity);
    const dive = sweep * (1.3 + 1.8 * shape.openness) * (1 + 0.3 * shape.returnStrength);
    // Frame the growth front. Lift out of a bass trench with the build,
    // skim it in the rest, follow pitched lines, then reveal the full span.
    // All envelopes live in the seekable integrator, never a render timer.
    const solo = state.solo,
      rise = state.build;
    const lift = idle
      ? 0
      : sweep *
        (2.45 * rise +
          1.12 * state.elevation * solo -
          1.7 * rest -
          0.75 * state.power +
          0.37 * state.trackY);
    const reveal = idle
      ? 0
      : 0.19 * state.aperture + sweep * (0.14 * rise + 0.084 * shape.returnStrength - 0.1 * solo);
    const fov =
      1.04 +
      reveal +
      0.098 * state.energy +
      0.08 * drop +
      0.022 * k +
      sweep * (0.16 * Math.cos(heading) - 0.065 * shape.returnStrength) +
      Math.max(0, 1 - aspect) * 0.56;
    const scale = 1 / Math.tan(fov * 0.5);
    const release = idle ? 0.85 : state.active;
    const roll =
      (idle
        ? -0.26
        : 0.19 * Math.sin(0.093 * travel + state.drift) + 0.09 * state.pan + 0.76 * bank) + look[2];
    const facing = (z, s) => {
      const x = 2.75 * Math.sin(z * 0.063 + s * 0.65) + 1.24 * Math.sin(z * 0.119) - 1.7;
      const y = 1.44 * Math.cos(z * 0.09 + s * 0.44) - 1.18;
      return [x, y];
    };
    const eye = facing(travel, state.drift);
    const orbit = rest * (1 - Math.exp(-6 * sweep));
    eye[0] +=
      sweep *
      (0.97 * state.trackX +
        0.96 * solo * state.elevation +
        1.2 * state.pan +
        0.67 * rise * Math.sin(angle));
    eye[1] += lift;
    eye[0] += dive * Math.cos(angle) + orbit * 1.1 * Math.sin(move * 0.97);
    eye[1] +=
      dive * (0.62 * Math.sin(angle) + 0.38 * Math.cos(heading)) +
      orbit * 0.92 * Math.cos(move * 0.97);
    const camera = new Float32Array([eye[0], eye[1], roll, scale]);
    const anchor = (z) => {
      const at = facing(travel + z, state.drift);
      const steer = idle ? 0.18 : 1;
      let x = steer * (at[0] - eye[0]) + z * (0.045 * state.pan + look[0] - 0.044 * state.trackX);
      let y =
        steer * (at[1] - eye[1]) +
        z *
          (0.016 * Math.sin(move * 0.42) +
            look[1] +
            0.025 +
            lift * 0.022 -
            sweep * 0.026 * solo -
            0.021 * state.trackY);
      return [Math.cos(roll) * x - Math.sin(roll) * y, Math.sin(roll) * x + Math.cos(roll) * y];
    };
    const hue = idle ? 0.015 : (state.hue ?? g.hue);
    const model = idle ? 0 : Math.floor(g.seed * 7.991);
    const focus = anchor(heroZ);
    const shock = this.waves[0];
    const waves = new Float32Array(20);
    this.waves.forEach(([z, t, a, seed], i) => waves.set([f.t - t, a, z - travel, seed], i * 4));
    const age = shock ? f.t - shock[1] : 10;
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
      const c = gateShapes[j];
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
    // Show sub-tick attacks on their first audible frame. The next fixed
    // integration tick commits the permanent record at the same onset.
    let rows = this.strokes;
    if (this.leading && !idle) {
      const e = this.leading;
      rows = [
        ...rows.slice(-31),
        {
          at: e.time,
          x: this.course?.at(e.time).distance ?? travel - (f.t - e.time) * state.speed,
          pitch: f.melody >= 0 ? f.melody : (f.pitch || 0) + 54,
          interval: f.interval || 0,
          voice: f.vocal || 0,
          lead: f.lead || 0,
          cut: 0,
          hat: f.hat || 0,
          bass: f.sub ?? f.bass,
          hit: e.kick,
          drop: e.drop || 0,
          seed: g.seed,
        },
      ];
    }
    const strokes = new Float32Array(16 * rows.length);
    let strokeCount = 0;
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i];
      const age = f.t - row.at;
      const z = row.x - travel + 19 + row.drop * 7;
      if (z < -10 || age < 0 || age > 11) continue;
      const a = anchor(z);
      const index = 16 * strokeCount++;
      strokes.set(
        [
          a[0],
          a[1],
          z,
          age,
          row.pitch,
          row.interval,
          row.voice,
          row.lead,
          row.cut,
          row.hat,
          row.bass,
          row.hit,
          row.drop,
          row.seed,
          row.x,
          row.at,
        ],
        index,
      );
    }

    return {
      data,
      strokes: strokes.subarray(0, strokeCount * 16),
      lift,
      fluid,
      release,
      heroZ,
      age,
      idx,
      motif: g.motif,
      travel,
      shape,
      progress,
      camera,
      waves,
      crossingTime,
      lastCrossing,
      gateShapes,
      gateTimes,
    };
  }
}
