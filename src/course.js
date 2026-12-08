// Every section of the course is measured twice. The music gives it a duration
// in seconds and a length in uncorrected, energy-driven travel. Interpolating
// the latter keeps rests still and preserves accelerations inside each phrase.
export const spacing = 26;
export const plane = (i) => 17 + spacing * i;
export const upcoming = (z) => Math.floor((z + 9) / spacing);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export function before(list, t) {
  let l = 0,
    r = list.length;
  while (l < r) {
    const j = (l + r) >>> 1;
    if (list[j].time <= t) l = j + 1;
    else r = j;
  }
  return l - 1;
}

function nearest(list, t) {
  const n = before(list, t);
  if (n < 0) return list[0];
  const a = list[n],
    b = list[n + 1];
  return b && b.time - t < t - a.time ? b : a;
}

// Cubic Hermite with analytic derivative, including at either end.
function curve(x, span, length, first, last) {
  const u = x / span;
  const a = (3 * length) / span - 2 * first - last;
  const b = first + last - (2 * length) / span;
  return { distance: x * (first + u * (a + b * u)), speed: first + u * (2 * a + 3 * b * u) };
}

function odometer(map) {
  const { frameCount: n, fps, events } = map;
  const distance = new Float64Array(n + 1);
  const speed = new Float32Array(n + 1);
  let j = 0,
    last = -100;
  const rate = 1 - Math.exp(-8 / fps);
  for (let i = 0; i < n; i++) {
    const t = (i + 1) / fps;
    if (map.level[i] > 0.002 || map.energy[i] > 0.002) {
      const first = last < 0;
      last = t;
      if (first) continue;
    }
    while (j < events.length && events[j].time <= t) j++;
    const hit = events[j - 1],
      next = events[j];
    // Ease into a known impact before it happens, then coast out of it.
    const charge = next?.drop ? next.drop * Math.exp((t - next.time) * 2.6) : 0;
    const pulse = hit ? (hit.kick * 3 + 10 * hit.drop) * Math.exp((hit.time - t) * 5) : 0;
    const drive =
      (2.65 +
        map.momentum[i] * 3 +
        map.energy[i] * 2 +
        map.bass[i] * 1.4 +
        1.45 * map.build[i] +
        pulse) *
        (1 - 0.48 * map.breakdown[i]) +
      9 * charge;
    // A full stop can otherwise map the entire silent plateau to the
    // upcoming drop's exact distance. Allow just the final 180 ms of its
    // approach to move, leaving the rest of that silence perfectly still.
    const approach = last >= 0 && next?.drop ? clamp(1 - (next.time - t) / 0.18, 0, 1) : 0;
    const activity = Math.max(approach, clamp(1 - (t - last) * 2.5, 0, 1));
    speed[i + 1] = (speed[i] + rate * (drive - speed[i])) * activity;
    distance[i + 1] = distance[i] + (speed[i] + speed[i + 1]) / (2 * fps);
  }
  return (t) => {
    const p = clamp(t * fps, 0, n);
    const i = Math.min(n - 1, Math.floor(p)),
      u = p - i;
    if (i < 0) return { distance: 0, speed: 0 };
    const v = speed[i] + u * (speed[i + 1] - speed[i]);
    return { distance: distance[i] + (u * (speed[i] + v)) / (2 * fps), speed: v };
  };
}

// The file grid includes weak beats through fills. Count elapsed beats to
// avoid moving the bar phase if a single beat disappears. A confirmed drop
// always establishes a fresh downbeat even when the previous tempo was lost.
function anchors(map, read) {
  const candidates = [];
  const drops = map.events.filter((e) => e.drop > 0.45);
  let previous,
    beat = 0,
    drop = 0;
  for (const b of map.beats) {
    while (drops[drop]?.time <= b.time + 0.09) {
      previous = drops[drop++].time;
      beat = 0;
    }
    if (previous != null) beat += Math.max(0, Math.round(((b.time - previous) * b.bpm) / 60));
    previous = b.time;
    if (beat % 4 || b.confidence < 0.22) continue;
    const e = nearest(map.events, b.time);
    const time = e && Math.abs(e.time - b.time) < 0.075 && e.kick > 0.25 ? e.time : b.time;
    candidates.push({ time, drop: false });
  }
  // Beatless music still has harmonic phrases. Use their actual start times
  // only where the tempo tracker has no local coverage.
  for (const m of map.motifs) {
    const b = nearest(map.beats, m.t);
    if (!b || Math.abs(b.time - m.t) > 1.2) candidates.push({ time: m.t, drop: false });
  }
  for (const e of drops) candidates.push({ time: e.time, drop: true });
  candidates.sort((a, b) => a.time - b.time || b.drop - a.drop);
  const knots = [{ time: 0, raw: 0, distance: 0 }];
  for (const c of candidates) {
    const raw = read(c.time).distance;
    let prev = knots.at(-1);
    if (c.drop) {
      while (knots.length > 1 && !prev.drop && (raw - prev.raw < 13 || c.time - prev.time < 1.58)) {
        knots.pop();
        prev = knots.at(-1);
      }
    }
    const minSpace = c.drop ? 0.6 : knots.length === 1 ? 10.5 : 18;
    if (raw - prev.raw < minSpace || (!c.drop && c.time - prev.time < 1.48)) continue;
    knots.push({ ...c, raw, distance: plane(knots.length - 1) });
  }
  // Piecewise harmonic slopes preserve monotonicity and join with C1
  // continuity. The unscored tail joins the same slope and coasts naturally.
  for (let i = 0; i < knots.length; i++) {
    const x = knots[i],
      a = knots[i - 1],
      b = knots[i + 1];
    const left = a ? (x.distance - a.distance) / (x.raw - a.raw) : 1;
    const right = b ? (b.distance - x.distance) / (b.raw - x.raw) : 1;
    x.slope = (2 * left * right) / (left + right);
  }
  return knots;
}

export function planCourse(map) {
  const read = odometer(map);
  const knots = anchors(map, read);
  const gates = knots.slice(1);
  function at(t) {
    const o = read(t);
    const i = Math.max(0, before(knots, t));
    const a = knots[i],
      b = knots[i + 1];
    const p = o.distance - a.raw;
    const r = b
      ? curve(p, b.raw - a.raw, b.distance - a.distance, a.slope, b.slope)
      : { distance: p * a.slope, speed: a.slope };
    return { distance: a.distance + r.distance, speed: o.speed * r.speed };
  }
  return { at, gates };
}

// Forecast the next phrase in a live tab. Re-plan from the actual current
// position AND velocity, so a correction is never a camera teleport. If a
// track unexpectedly goes quiet, the ordinary damped integrator takes over.
export function liveLeg(state, f, score, lead) {
  const index = upcoming(state.distance);
  const remaining = plane(index) - state.distance;
  const t = f.t;
  const old = state.leg?.index === index ? state.leg : null;
  if (t - state.lastSound > 0.12 || !score) return null;
  const beat =
    f.bpm > 0 && f.confidence >= 0.28
      ? 60 / f.bpm
      : f.breakdown > 0.3 || f.build > 0.1
        ? state.tempo
        : 0;
  let end = old?.end;
  if (!old && beat && remaining > 1.25) {
    const cruise = 7.25 - 3.35 * f.breakdown + 0.9 * f.build;
    const bars = Math.max(1, Math.round((remaining / cruise / beat + (f.beatPosition % 4)) / 4));
    end = t + (bars * 4 - (f.beatPosition % 4)) * beat - lead;
  }
  const forecast = score.forecasts?.at(-1);
  if (beat && forecast && forecast.time > t - 0.06 && end > t + 0.22 && forecast.weight > 0.3) {
    const delta = end + lead - forecast.time;
    const error = Math.round(delta / forecast.period) * forecast.period - delta;
    end += clamp(error, -0.04, 0.04);
  }
  // Only commit to a late surprise when it is physically reachable. A
  // distant, unpredictable drop can still strike a wave on its own sample.
  const event = score.events?.at(-1);
  if (event && event.time > t + 0.028 && event.kick > 0.28 && !lead) {
    const near = Math.abs(event.time - end) < 0.085;
    const reachable = remaining / (event.time - t);
    if ((near || event.drop > 0.45) && reachable < 23 && reachable > state.speed / 2.6)
      end = event.time;
  }
  if (state.hold && !old?.confirmed && !(event?.drop > 0.45 && end === event.time)) return null;
  if (!(end > t) || (old && end === old.end)) return old;
  const mean = remaining / (end - t);
  if (mean < state.speed * 0.39 || mean > 23 || mean < 1.7) return old;
  const speed = Math.min(mean * 1.28, 3 * mean - state.speed, 7.25 + 3 * f.energy + 4 * f.build);
  return {
    start: t,
    base: state.distance,
    first: state.speed,
    index,
    end,
    speed,
    confirmed: !lead && event?.time === end,
  };
}

export function liveAt(leg, t) {
  const target = plane(leg.index);
  if (t >= leg.end) return { distance: target + (t - leg.end) * leg.speed, speed: leg.speed };
  const r = curve(t - leg.start, leg.end - leg.start, target - leg.base, leg.first, leg.speed);
  return { distance: leg.base + r.distance, speed: r.speed };
}
