// Self-contained so the exact same matcher can run in the file-analysis worker
// and on 10 ms tab frames. The live version never looks past its current input.
export function createMotifTracker(offline = false) {
  const sat = (x) => Math.max(0, Math.min(1, x));
  const empty = { seed: 0, motif: 0, returnStrength: 0, hue: 0, complexity: 0, twist: 0, openness: 1 };
  const atlas = [],
    timeline = [],
    notes = new Float32Array(12);
  let serial = 0,
    current = empty,
    bar = null,
    start,
    previous,
    lastSound,
    lastTime;
  // Each half-beat carries a 12-bin harmonic vector, 3 attack maxima and
  // 3 timbre averages. Keeping the order distinguishes two melodies using
  // exactly the same notes. Tempo changes stretch the bins with the music.
  function fresh(k, t) {
    return { k, t, v: new Float32Array(8 * 18), n: new Uint16Array(8), preview: false };
  }
  function descriptor(b, bins) {
    const a = b.v.slice(0, bins * 18);
    for (let i = 0; i < bins; i++) {
      const o = 18 * i,
        n = Math.max(1, b.n[i]);
      for (let j = 0; j < 12; j++) a[o + j] /= n;
      for (let j = 15; j < 18; j++) a[o + j] /= n;
    }
    return a;
  }
  function similarity(a, b) {
    let hh = 0,
      ha = 0,
      hb = 0,
      rr = 0,
      ra = 0,
      rb = 0,
      color = 0;
    for (let i = 0; i < a.length; i += 18) {
      for (let j = i; j < i + 12; j++) {
        hh += a[j] * b[j];
        ha += a[j] ** 2;
        hb += b[j] ** 2;
      }
      for (let j = i + 12; j < i + 15; j++) {
        rr += a[j] * b[j];
        ra += a[j] ** 2;
        rb += b[j] ** 2;
        color += Math.abs(a[j + 3] - b[j + 3]);
      }
    }
    // A drum-only recording has no stable pitch. Let rhythm carry the
    // decision there. For legato music the same applies in reverse.
    const harmonic = hh / Math.sqrt(ha * hb + 1e-12);
    const rhythm = rr / Math.sqrt(ra * rb + 1e-12);
    const h = Math.max(ha, hb) > 0.026 ? 0.59 : 0;
    const r = Math.max(ra, rb) > 0.075 ? 0.29 : 0;
    const tint = sat(1 - (color * 9) / a.length);
    return (h * harmonic + r * rhythm + 0.12 * tint) / (h + r + 0.12);
  }
  function match(a) {
    let best = null,
      score = 0;
    for (const ref of atlas) {
      const s = similarity(a, ref.a);
      if (s > score) {
        score = s;
        best = ref;
      }
    }
    return { best, score };
  }
  function sculpt(a, id) {
    let hash = 2166136261,
      x = 0,
      y = 0,
      width = 0,
      sharp = 0,
      low = 0,
      mass = 0;
    // Quantize the musical evidence before hashing. Neither playback time
    // nor the numerical order of discovery participates in a world's seed.
    for (let i = 0; i < a.length; i += 18) {
      for (let j = 0; j < 18; j++) {
        const v = a[i + j];
        hash = Math.imul(hash ^ Math.round(v * 8), 16777619);
        if (j < 12) {
          x += v * Math.cos((j * Math.PI * 7) / 6);
          y += v * Math.sin((j * Math.PI * 7) / 6);
          width += v;
          mass += v * v;
        }
      }
      sharp += a[i + 12] + a[i + 13] + a[i + 14];
      low += a[i + 15];
    }
    hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
    hash = Math.imul(hash ^ (hash >>> 15), 0x846ca68b);
    const seed = ((hash ^ (hash >>> 16)) >>> 0) / 4294967296;
    const n = a.length / 18;
    const hue = mass > 0.01 ? (1 + Math.atan2(y, x) / (2 * Math.PI)) % 1 : seed;
    const voices = sat(((width * width) / (n * mass + 1e-5) - 1) / 4);
    const density = sat(sharp / (1.65 * n));
    return {
      motif: id,
      seed,
      hue,
      returnStrength: 0,
      complexity: sat(0.15 + 0.44 * density + 0.34 * voices + 0.12 * seed),
      twist: Math.sin((hue + 0.61 * seed) * Math.PI * 2),
      openness: sat(0.96 - (0.47 * low) / n - 0.23 * density + 0.09 * voices),
    };
  }
  function finish() {
    if (!bar) return;
    const a = descriptor(bar, 8);
    const { best, score } = match(a);
    const full = bar.n.filter((x) => x > 0).length >= 6;
    if (full && score >= 0.865) {
      current = { ...best.form, returnStrength: previous === best ? 0 : sat((score - 0.8) * 5) };
      // Retain frequent themes even in long radio sessions.
      atlas.splice(atlas.indexOf(best), 1);
      atlas.push(best);
      previous = best;
    } else {
      current = sculpt(a, ++serial);
      // An unambiguous first half can already name a new theme live. Keep
      // that seed while the second half fills in the shape. If two themes
      // open alike their complete fingerprints still get different seeds.
      if (full) {
        const prefix = a.subarray(0, 4 * 18);
        if (match(prefix).score <= 0.945) current.seed = sculpt(prefix, serial).seed;
      }
      previous = null;
      if (full) {
        if (atlas.length === 128) atlas.shift();
        previous = { a, form: current };
        atlas.push(previous);
      }
    }
    if (offline) timeline.push({ t: bar.t, form: current });
    bar = null;
  }
  function push(f) {
    const t = f.t;
    if (t === lastTime) return current;
    const dt = lastTime == null ? 0.01 : Math.max(0, t - lastTime);
    lastTime = t;
    const audible = (f.level ?? f.energy ?? 0) > 0.008;
    for (let i = 0; i < 12; i++) {
      const value = audible ? f.chroma?.[i] || 0 : 0;
      notes[i] += (value - notes[i]) * (1 - Math.exp(-dt / (value > notes[i] ? 0.13 : 0.48)));
    }
    if (audible) lastSound = t;
    if (!audible && (lastSound == null || t - lastSound > 1.15)) {
      if (bar) finish();
      start = previous = null;
      return current;
    }
    start ??= t;
    // Beatless passages use elapsed *audible* time measured from the first
    // sound. A silence lead-in cannot shift the window or create a motif.
    const p = f.beatPosition > 0 ? f.beatPosition : (t - start) * 2;
    const k = Math.floor((p + 1e-6) / 4);
    if (bar && (k > bar.k || k < bar.k - 1)) finish();
    if (!bar && !audible) return current;
    bar ??= fresh(k, t);
    const cell = Math.min(7, Math.max(0, Math.floor((p - bar.k * 4) * 2 + 1e-6)));
    const o = 18 * cell,
      v = bar.v;
    bar.n[cell]++;
    const tonal = 0.18 + 0.82 * (f.tone ?? 1);
    for (let j = 0; j < 12; j++) v[o + j] += (f.chroma?.[j] || 0) ** 2 * tonal;
    v[o + 12] = Math.max(v[o + 12], f.onset || 0);
    v[o + 13] = Math.max(v[o + 13], f.snare || 0);
    v[o + 14] = Math.max(v[o + 14], f.air || 0);
    v[o + 15] += f.bass || 0;
    v[o + 16] += f.mid || 0;
    v[o + 17] += f.high || 0;
    if (!offline) {
      // During the very first bar an immediate sketch is available. A tab
      // can recognize a return after two beats, then verify the whole bar.
      if (!current.motif) current = sculpt(descriptor(bar, 1), 1);
      if (cell >= 4 && !bar.preview) {
        bar.preview = true;
        const a = descriptor(bar, 4),
          { best, score } = match(a);
        if (score > 0.945) {
          current = { ...best.form, returnStrength: previous === best ? 0 : sat((score - 0.8) * 5) };
        } else current = sculpt(a, serial + 1);
      }
    }
    return current;
  }
  return { push, finish, timeline, notes, empty };
}

export class Genome {
  constructor() {
    this.reset();
  }
  reset() {
    this.tracker = createMotifTracker();
  }

  sample(f, map = null) {
    if (!f) return { ...this.tracker.empty, notes: new Float32Array(12) };
    if (map?.motifs) {
      let l = 0,
        r = map.motifs.length;
      while (l < r) {
        const j = (l + r) >>> 1;
        if (map.motifs[j].t <= f.t + 1e-6) l = j + 1;
        else r = j;
      }
      const at = Math.max(0, Math.min(map.frameCount - 1, Math.round(f.t * map.fps) - 1)) * 12;
      return {
        ...(map.motifs[l - 1]?.form ?? this.tracker.empty),
        notes: map.noteMemory.slice(at, at + 12),
      };
    }
    if (f.form) return { ...f.form, notes: f.recentNotes };
    return { ...this.tracker.push(f), notes: this.tracker.notes.slice() };
  }
}
