// Each visited place has sixteen musical subdivisions, storing elevation,
// bass incision, fractured rock and living mass. Every edit uses audio time.
const files = new WeakMap();
const clamp = (x) => Math.max(0, Math.min(1, x));
function atOrBefore(items, t) {
  let lo = 0,
    hi = items.length;
  while (lo < hi) {
    const k = (lo + hi) >>> 1;
    if (items[k].t <= t + 1e-7) lo = k + 1;
    else hi = k;
  }
  return lo - 1;
}
function hash(x) {
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}
function createSite(id, form, drop = false) {
  const seed = form.seed;
  // The four coarse landmarks remain useful for navigation. The actual
  // landscape interpolates independently along four continuous axes.
  const key = hash(Math.floor(seed * 16777216));
  const openness = form.openness ?? 0.6,
    complexity = form.complexity ?? 0.55;
  const kind = Math.floor(
    4 * ((key + 0.31 * openness + 0.24 * complexity + (drop ? 0.11 : 0)) % 1),
  );
  const climate = new Float32Array([
    1 - openness,
    complexity,
    0.3 + 0.4 * openness,
    0.25 + 0.45 * (form.hue ?? seed),
  ]);
  const births = new Float32Array(16).fill(-1);
  return {
    id,
    seed,
    kind,
    climate,
    births,
    visits: 0,
    growth: 0,
    scar: 0,
    notes: new Float32Array(64),
    lastSnap: -1,
    lastTime: -1,
    first: 0,
  };
}
function arrive(site, t) {
  site.visits++;
  site.first = t;
  site.lastTime = t;
  site.lastSnap = -1;
  return site;
}
function carve(site, f) {
  const { t, phase, bass, fracture, melody, lead, sustain, harmony, top, interval } = f;
  const dt = Math.min(0.05, Math.max(0, t - site.lastTime));
  site.lastTime = t;
  if (dt === 0) return;
  const k = Math.min(15, Math.floor(clamp(phase) * 16)),
    n = site.notes;
  if (site.births[k] < 0) site.births[k] = t;
  // Integrate evidence on the analyzer clock. Quiet passages keep their
  // contours. A returning motif inherits the same strata and growth tips.
  const c = site.climate;
  const rate = -Math.expm1(-dt * (site.visits > 1 ? 0.5 : 1.4));
  const drive = (i, v) => {
    c[i] += rate * (clamp(v) - c[i]);
  };
  drive(0, (bass - 0.25) * 1.65);
  drive(1, (f.hat || 0) * 6 + fracture * 3 + 0.06 * Math.abs(interval));
  drive(2, (sustain - 0.18) * 1.65 + 0.12 * lead);
  drive(3, (harmony - 0.27) * 1.7 + 0.11 * lead);
  const height = melody >= 0 ? Math.tanh((melody - 65) / 15 + 0.045 * interval) : (top - 5.5) / 6;
  // A snare hits one load-bearing rib. Subsequent hits deepen the same crack.
  if (fracture > 0.19 && t - site.lastSnap > 0.105) {
    const j = 4 * ((k + top) % 16) + 2;
    const damage = clamp(0.13 + 0.58 * fracture);
    n[j] += (1 - n[j]) * damage;
    site.scar += (1 - site.scar) * damage * 0.12;
    site.lastSnap = t;
  }
  const v = 4 * k;
  n[v] += (height - n[v]) * (1 - Math.exp(-dt * (2 + 15 * lead)));
  n[v + 1] += (1 - n[v + 1]) * (1 - Math.exp(-dt * 3.9 * bass));
  n[v + 3] +=
    (1 - n[v + 3]) * (1 - Math.exp(-dt * (0.08 + 2.1 * lead + 1.8 * harmony + 2.3 * sustain)));
  site.growth +=
    (1 - site.growth) *
    (1 - Math.exp(-dt * (0.065 + 0.13 * harmony + 0.12 * lead + 0.09 * sustain)));
}
function dominant(chroma, offset = 0) {
  let top = 0;
  for (let j = 1; j < 12; j++) if (chroma[offset + j] > chroma[offset + top]) top = j;
  return top;
}
function snapshot(site, t) {
  const { id, seed, kind, growth, scar, first, visits, notes } = site;
  return {
    id,
    seed,
    kind,
    growth,
    scar,
    first,
    visits,
    t,
    notes: notes.slice(),
    climate: site.climate.slice(),
    births: site.births.slice(),
  };
}
function plan(map) {
  const bars = map.motifs || [],
    places = new Map(),
    visits = [];
  let dropIndex = 0;
  const drops = map.events.filter((e) => e.drop > 0.45);
  // An interrupted phrase can be short. A release always opens a new room.
  // Pair the first two bar fingerprints to distinguish similar opening riffs.
  for (let i = 0; i < bars.length; ) {
    const first = bars[i],
      second = bars[i + 1];
    while (drops[dropIndex]?.time < first.t - 0.22) dropIndex++;
    const drop = drops[dropIndex]?.time;
    const released = Math.abs(drop - first.t) < 0.22;
    if (released) dropIndex++;
    const t = released ? drop : first.t;
    const key = first.form.motif + '/' + (second?.form.motif ?? 0);
    const previous = places.get(key) ?? -1;
    const site =
      previous < 0 ? createSite(places.size + 1, first.form, released) : visits[previous].site;
    places.set(key, visits.length);
    visits.push({ t, site, previous, frames: [] });
    let j = i + 1;
    while (
      j < bars.length &&
      j < i + 4 &&
      (dropIndex >= drops.length || Math.abs(drops[dropIndex].time - bars[j].t) > 0.22) &&
      bars[j].t - bars[j - 1].t < 5.5
    )
      j++;
    i = j;
  }
  for (let j = 0; j < visits.length; j++) {
    const v = visits[j],
      end = visits[j + 1]?.t ?? map.duration;
    arrive(v.site, v.t);
    v.frames.push(snapshot(v.site, v.t));
    const length = Math.max(0.1, end - v.t);
    const last = Math.min(map.frameCount, Math.floor(end * map.fps + 1e-7)) - 1;
    for (let i = Math.floor(v.t * map.fps); i <= last; i++) {
      const t = (i + 1) / map.fps;
      if (map.level[i] < 0.002 && map.energy[i] < 0.002) continue;
      // Compensate the first 10 ms of the attack window and three hops of
      // pitch tracking. Never import evidence from the following visit.
      const attack = Math.min(last, i + 1),
        note = Math.min(last, i + 3);
      carve(v.site, {
        t,
        phase: (t - v.t) / length,
        bass: map.sub?.[i] ?? map.bass[i],
        hat: map.hat?.[i],
        fracture: map.fracture?.[attack] ?? map.snare[i],
        melody: map.melody?.[note] ?? -1,
        lead: map.lead?.[note] ?? map.mid[i],
        sustain: map.vocal?.[i] ?? 0,
        harmony: map.harmony?.[i] ?? map.tone[i],
        interval: map.interval?.[note] ?? 0,
        top: dominant(map.chroma, 12 * i),
      });
      // A fracture has its own timestamp, even between regular checkpoints.
      if (i % 5 === 0 || i === last || v.site.lastSnap === t) v.frames.push(snapshot(v.site, t));
    }
  }
  return visits;
}
export function prepareWorld(map) {
  if (!files.has(map)) files.set(map, plan(map));
  return files.get(map);
}
const voidSite = snapshot(createSite(0, { seed: 0.314 }), 0);
export const preview = { ...voidSite, kind: 1, visits: 1, growth: 0.65, scar: 0.16 };

// Compare the pitched tail of each opening attack after the first 50 ms of
// drum noise. Only identify the site from this short preview. Never apply its
// edits before the measured playhead. Use the same window after a frame skip.
function opening(frames, start) {
  if (frames.at(-1).t < start + 0.13) return null;
  const chord = new Float32Array(12);
  const votes = new Uint8Array(128);
  let note = -1,
    count = 0,
    weight = 0;
  for (let j = atOrBefore(frames, start + 0.13); j >= 0 && frames[j].t >= start + 0.05; j--) {
    const f = frames[j];
    for (let k = 0; k < 12; k++) chord[k] += f.chroma[k];
    if (f.melody >= 0 && ++votes[f.melody] > weight) {
      note = f.melody;
      weight = votes[note];
    }
    count++;
  }
  if (!count) return null;
  let norm = 0;
  for (const x of chord) norm += x * x;
  let seed = note + 1;
  for (let k = 0; k < 12; k++) {
    chord[k] /= Math.sqrt(norm) || 1;
    seed = Math.imul(seed ^ Math.round(chord[k] * 24), 16777619);
  }
  return { chord, note: weight >= count * 0.6 ? note : -1, seed: hash(seed) };
}
function recall(releases, sig) {
  if (!sig || sig.note < 0) return null;
  let match = null,
    best = 0,
    second = 0;
  for (const { signature, site } of releases.values()) {
    if (signature.note !== sig.note) continue;
    let cosine = 0;
    for (let k = 0; k < 12; k++) cosine += signature.chord[k] * sig.chord[k];
    if (cosine > best) {
      second = best;
      best = cosine;
      match = site;
    } else second = Math.max(second, cosine);
  }
  // Identical attacks can open different phrases. Wait for more notes
  // instead of choosing an arbitrary previously visited landmark.
  return best > 0.91 && best - second > 0.025 ? match : null;
}
function remember(book, key, value, limit) {
  book.delete(key);
  book.set(key, value);
  if (book.size > limit) book.delete(book.keys().next().value);
}

export class World {
  reset() {
    this.active = null;
    this.past = [];
    this.seen = new Map();
    this.releases = new Map();
    this.serial = 0;
    this.liveTime = -1;
    this.lastDrop = -1;
    this.anchor = 0;
    this.pending = null;
  }
  constructor() {
    this.reset();
  }
  region(audio, at, t, here) {
    if (at < 0) return here;
    if (audio.mode === 'tab' && at < here.first) {
      // A gate behind the camera can still have branches in front of it.
      // Keep those rooted at their original site across a phrase boundary.
      return this.past[atOrBefore(this.past, at)] ?? here;
    }
    if (audio.mode !== 'file') return here;
    const visits = prepareWorld(audio.score);
    let v = visits[atOrBefore(visits, at)];
    if (!v) return here;
    // A future visit starts with the previous visit's *final* state. Walk
    // back to a version that actually existed at this point in the song.
    while (v.t > t && v.previous >= 0) v = visits[v.previous];
    if (here.first === v.t && here.id === v.site.id) return here;
    const frames = v.frames;
    return frames[Math.max(0, atOrBefore(frames, t))];
  }
  enter(t, beat, form, drop, frames, buffered) {
    if (this.active) {
      this.past.push(snapshot(this.active, this.active.first));
      if (this.past.length > 8) this.past.shift();
    }
    this.anchor = Math.round(beat);
    const signature = buffered ? opening(frames, t) : null;
    const old = drop ? recall(this.releases, signature) : null;
    // Keep an untouched copy in the archive until the opening bar verifies
    // a quick match. This also keeps a mistaken preview from damaging it.
    const site = old
      ? snapshot(old, old.first)
      : createSite(++this.serial, signature || form, drop);
    this.active = arrive(site, t);
    this.pending = { drop, signature, old, edits: [], previewed: false };
    if (drop) this.lastDrop = t;
  }
  restore(known, form) {
    const { drop, signature, old, edits } = this.pending;
    if (known?.id === old?.id) return;
    // Move provisional edits to the recognized place. Copy it first so
    // an ambiguous opening can be revised without mutating the archive.
    const site = known
      ? snapshot(known, known.first)
      : createSite(++this.serial, signature || form, drop);
    this.active = arrive(site, this.active.first);
    this.pending.old = known;
    for (const edit of edits) carve(this.active, edit);
  }
  identify(g, beats, elapsed, frames) {
    const p = this.pending;
    if (!p.signature && elapsed >= 0.13) {
      p.signature = opening(frames, this.active.first);
      if (p.drop && p.signature) this.restore(recall(this.releases, p.signature), g);
    }
    // A preview can temporarily reuse the next serial number. Never store it
    // as a permanent identity until the tracker has completed the entire bar.
    const key = (p.drop ? 'release:' : 'phrase:') + g.motif;
    if (beats < 4 - 1e-6 && elapsed < 4.5) {
      if (!p.previewed && beats >= 2) {
        p.previewed = true;
        if (g.returnStrength > 0.15 && this.seen.has(key)) this.restore(this.seen.get(key), g);
      }
      return;
    }
    this.restore(this.seen.get(key), g);
    remember(this.seen, key, this.active, 256);
    if (p.drop && p.signature)
      remember(this.releases, this.active.id, { signature: p.signature, site: this.active }, 64);
    this.pending = null;
  }
  sample(f, audio, form) {
    if (audio.mode === 'idle') return preview;
    if (audio.mode === 'file') {
      const visits = prepareWorld(audio.score);
      const v = visits[atOrBefore(visits, f.t)];
      return v ? v.frames[Math.max(0, atOrBefore(v.frames, f.t))] : voidSite;
    }
    const frames = audio.score?.frames || [];
    if (!frames.length) return this.active || voidSite;
    let j = atOrBefore(frames, this.liveTime) + 1;
    // Read the measured release time even between 10 ms observations. A
    // buffered tab can see its fingerprint before the first audible sample.
    const drops = audio.score.events || [];
    let d = 0;
    const enterDrops = (until) => {
      while (d < drops.length && drops[d].time <= until + 1e-7) {
        const e = drops[d++];
        if (e.drop <= 0.45 || e.time <= this.lastDrop || e.time < this.liveTime - 0.1) continue;
        const onset = frames[Math.min(frames.length - 1, atOrBefore(frames, e.time) + 1)];
        this.enter(e.time, onset.beatPosition, onset.form || form, true, frames, audio.buffered);
      }
    };
    for (; j < frames.length && frames[j].t <= f.t + 1e-7; j++) {
      const sample = frames[j],
        g = sample.form || form;
      enterDrops(sample.t);
      this.liveTime = sample.t;
      if (!g?.motif || (sample.energy < 0.002 && sample.level < 0.002)) continue;
      const beat = sample.beatPosition;
      const elapsed = this.active ? sample.t - this.active.first : 0;
      const phase = beat > 0 ? beat - this.anchor : elapsed * 2;
      // Keep the phrase anchored to the drop. The previous bar may still be
      // the live match at the boundary. Confirm only the opening bar.
      if (!this.active || phase >= 16 || phase < -1 || (!beat && this.anchor > 0)) {
        this.enter(sample.t, beat, g, false, frames, audio.buffered);
      }
      const beats = Math.max(0, beat > 0 ? beat - this.anchor : (sample.t - this.active.first) * 2);
      if (this.pending) this.identify(g, beats, sample.t - this.active.first, frames);
      const next = audio.buffered ? frames[j + 1] : null;
      const note = audio.buffered ? frames[j + 3] || sample : sample;
      const attack =
        next && !(next.event?.drop > 0.45 && next.event.time > sample.t) ? next : sample;
      const edit = {
        t: sample.t,
        phase: beats / 16,
        bass: sample.sub ?? sample.bass,
        hat: sample.hat,
        fracture: attack.fracture ?? sample.snare,
        melody: note.melody ?? -1,
        lead: note.lead ?? sample.mid,
        sustain: sample.vocal ?? 0,
        harmony: sample.harmony ?? sample.tone,
        interval: note.interval ?? 0,
        top: dominant(sample.chroma),
      };
      this.pending?.edits.push(edit);
      carve(this.active, edit);
    }
    enterDrops(f.t);
    return this.active || voidSite;
  }
}
