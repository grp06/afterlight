import { createMotifTracker } from '../genome.js';
import { createConductor } from '../conductor.js';

const { fields: bands, sections } = createConductor();
export const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const mix = (a, b, f) => a + f * (b - a);

// Find the last item at or before t. A whole-song score and a 2.5s live
// history both support random access, even after a seek or a skipped frame.
function before(list, t) {
  let lo = 0,
    hi = list.length;
  while (lo < hi) {
    const i = (lo + hi) >>> 1;
    if (list[i].time <= t) lo = i + 1;
    else hi = i;
  }
  return lo - 1;
}

// A symmetric center makes the closest refresh win even if the decay
// lasts longer than the attack. Outside the center, relax at musical speed.
function peak(dt, attack, tail, neck) {
  const r = dt <= neck ? dt / attack : neck / attack + (dt - neck) / tail;
  return Math.exp(-r * r);
}
function strike(out, dt, amp, period, kick, neck = 0.018) {
  const phase = dt / period;
  out.hit = Math.max(out.hit, amp * peak(dt, 0.056, period * 0.165, neck));
  out.kick = Math.max(out.kick, kick * peak(dt, 0.051, 0.095, neck));
  if (phase > 0.11 && phase < 0.82)
    out.recoil = Math.max(out.recoil, 0.255 * amp * Math.exp(-(((phase - 0.38) / 0.15) ** 2)));
}
function finish(out) {
  out.pulse = out.hit - out.recoil;
  delete out.recoil;
  // Integer sample bins can straddle the edge by a couple of milliseconds.
  const p = Math.max(0, out.beatPosition);
  const pos = Math.abs(p - Math.round(p)) < 0.007 ? Math.round(p) : p;
  out.beatIndex = Math.floor(pos + 1e-6);
  out.barPhase = (pos / 4) % 1;
  out.phrase = Math.floor(out.beatIndex / 16);
  out.downbeat = out.beatIndex % 4 === 0 ? out.kick : 0;
  out.section = out.drop > 0.08 ? 'drop' : sections[out.sectionId];
  delete out.sectionId;
  let max = 0;
  out.pitch = -1;
  for (let j = 0; j < 12; j++) {
    if (out.chroma[j] > max) {
      max = out.chroma[j];
      out.pitch = j;
    }
  }
  return out;
}

function respond(out, e, at, aligned = 0) {
  const dt = at - e.time;
  if (dt < -0.15 || dt > 2) return;
  if (e.drop && dt >= -0.003) {
    const decay = Math.max(0, dt - 0.12) / 1.72;
    out.drop = Math.max(out.drop, e.drop * Math.max(0, 1 - decay) ** 2);
    out.momentum = Math.max(out.momentum, out.drop);
    out.build *= 1 - out.drop;
    out.breakdown *= 1 - out.drop;
  }
  if (dt > 0.9) return;
  strike(out, dt, e.weight * (1 - aligned), e.period, e.kick * (1 - aligned));
  if (aligned && dt >= 0 && dt < 0.065) out.onset *= 1 - 0.78 * aligned;
}
function interpolate(key, a, b, x) {
  if (key === 'melody' || key === 'interval') return x < 0.5 ? a : b;
  if (key !== 'hue') return mix(a, b, x);
  const delta = b - a;
  return (1 + a + x * (delta - Math.round(delta))) % 1;
}
// Match the two-hop integration window for short attacks. The note selector
// also needs two consistent observations. Direct monitoring clamps to the
// latest available evidence and never extrapolates a new instrument.
function advanceFor(key) {
  if (key === 'melody' || key === 'interval' || key === 'lead') return 3;
  return key === 'air' || key === 'snare' || key === 'hat' || key === 'fracture' ? 2 : 0;
}
export function fileScore(map, t) {
  t = clamp(t, 0, map.duration);
  const s = clamp(t * map.fps - 1, 0, Math.max(0, map.frameCount - 1));
  const i = Math.floor(s),
    next = Math.min(Math.max(0, map.frameCount - 1), i + 1);
  const out = {
    t,
    hit: 0,
    recoil: 0,
    kick: 0,
    drop: 0,
    confidence: 0,
    bpm: 0,
    sectionId: map.sectionId[i],
    chroma: new Float32Array(12),
  };
  // The band attack comparison peaks two hops into a new transient.
  // Center it on the edge when that lookahead is available.
  for (const key of bands) {
    const ahead = advanceFor(key);
    const last = Math.max(0, map.frameCount - 1);
    out[key] = interpolate(
      key,
      map[key][Math.min(last, i + ahead)],
      map[key][Math.min(last, next + ahead)],
      s - i,
    );
  }
  for (let j = 0; j < 12; j++)
    out.chroma[j] = mix(map.chroma[12 * i + j], map.chroma[12 * next + j], s - i);
  const beat = map.beats[before(map.beats, t + 0.12)];
  if (beat && t - beat.time < 96 / beat.bpm) {
    out.bpm = beat.bpm;
    out.confidence = beat.confidence;
  }
  const events = map.events;
  for (let j = before(events, t + 0.15); j >= 0 && events[j].time >= t - 2; j--)
    respond(out, events[j], t);
  return finish(out);
}

export class LiveScore {
  conductor = createConductor();
  tracker = createMotifTracker();
  frames = [];
  events = [];
  forecasts = [];
  get latest() {
    return this.frames.at(-1);
  }

  push(f) {
    const { frames, events, forecasts } = this;
    this.conductor.step(f);
    f.form = this.tracker.push(f);
    f.recentNotes = this.tracker.notes.slice();
    frames.push(f);
    if (frames.length > 256) frames.shift();
    for (const list of [events, forecasts]) while (list[0]?.time < f.t - 2.6) list.shift();
    if (f.event && events.at(-1) !== f.event) {
      // Determine prediction quality before incorporating this attack.
      f.event.match = forecasts.find((p) => Math.abs(p.time - f.event.time) < 0.065);
      events.push(f.event);
    }
    if (f.nextBeat != null && f.confidence > 0.28) {
      const p = forecasts.at(-1);
      const time = f.nextBeat;
      const weight = clamp((f.confidence - 0.28) / 0.44, 0, 1);
      if (p && Math.abs(p.time - time) < 0.075) {
        // Never weaken a forecast while approaching its crest. A playing
        // beat's confidence decays until the measured onset arrives.
        p.weight = Math.max(p.weight, weight);
        if (time > f.t + 0.075) p.time = time;
      } else if (!p || time > p.time + 0.15) {
        // A regular snare or hat can carry the clock. Give its forecast
        // the kick weight actually observed at the same place in the bar.
        const period = 60 / f.bpm;
        let kick = 0;
        for (const beats of [4, 2, 1]) {
          const prior = events.find((e) => Math.abs(time - e.time - beats * period) < 0.065);
          if (prior) {
            kick = prior.kick;
            break;
          }
        }
        forecasts.push({ time, weight, period, kick });
      }
    }
  }

  // at is the envelope clock. predictAt is only supplied for ordinary tab
  // capture, where the source is playing before the incoming signal arrives.
  sample(at, predictAt = null) {
    const { frames, events, forecasts } = this;
    if (!frames.length) return null;
    let i = frames.length - 1;
    while (i > 0 && frames[i].t > at) i--;
    const a = frames[i],
      b = frames[i + 1] || a;
    const x = clamp((at - a.t) / (b.t - a.t || 1), 0, 1);
    const out = {
      t: Math.max(0, at),
      hit: 0,
      recoil: 0,
      kick: 0,
      drop: 0,
      bpm: a.bpm,
      form: at < 0 ? this.tracker.empty : a.form,
      recentNotes: at < 0 ? new Float32Array(12) : a.recentNotes,
      confidence: a.confidence,
      sectionId: at < 0 ? 0 : a.sectionId,
      chroma: new Float32Array(12),
    };
    if (at >= 0) for (let j = 0; j < 12; j++) out.chroma[j] = mix(a.chroma[j], b.chroma[j], x);
    for (const key of bands) {
      const ahead = advanceFor(key);
      const u = frames[Math.min(i + ahead, frames.length - 1)],
        v = frames[i + ahead + 1] || u;
      out[key] = at < 0 ? (key === 'melody' ? -1 : 0) : interpolate(key, u[key], v[key], x);
    }
    if (predictAt != null) {
      const power = clamp(out.energy * 3 + out.level, 0, 1);
      const last = forecasts.at(-1);
      for (const p of forecasts) {
        const dt = predictAt - p.time;
        if (dt < -0.15 || dt > 1) continue;
        const strength = 0.92 * p.weight * power;
        const pulse = strength * (0.16 + 0.84 * p.kick);
        // Direct predictions need the full decay while the incoming levels catch up.
        strike(out, dt, pulse, p.period, p.kick * strength, 0);
        // Large positive offsets can look beyond one beat at high tempos.
        if (p === last && dt > 0.5 * p.period && a.confidence > 0.3)
          strike(out, dt - p.period, pulse, p.period, p.kick * strength, 0);
      }
    }
    for (const e of events) {
      // In direct mode, don't fire again as an already anticipated peak
      // arrives in the captured stream. Buffered mode only uses real hits.
      const aligned = predictAt == null || !e.match ? 0 : e.match.weight * (0.16 + 0.84 * e.match.kick);
      respond(out, e, at, aligned);
    }
    return finish(out);
  }
}
