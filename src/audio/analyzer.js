// Causal analysis for the audio thread. Only envelopes and event times leave
// this closure. Its memory and work per attack are bounded by the recent beat
// window, independent of how long a tab plays.
export function createLiveAnalyzer(sampleRate, emit) {
  const unit = (x) => Math.max(0, Math.min(1, x));
  const follow = (value, target, rise, fall) =>
    value + (target - value) * (target > value ? rise : fall);

  // Per-channel filters isolate low drum pressure, claps and
  // cymbal energy without waiting for a long FFT window. Sum powers after
  // filtering so a wide or opposite-phase mix cannot cancel its own beat.
  function crossover(hz, damping = Math.SQRT2) {
    const g = Math.tan(Math.PI * Math.min(0.42, hz / sampleRate));
    const a = 1 / (1 + g * (g + damping));
    return { a, b: g * a, c: g * g * a };
  }
  const low = crossover(155),
    presence = crossover(1850, 0.54),
    top = crossover(2600),
    floorBand = crossover(82),
    fizz = crossover(5400);
  const state = [];
  const power = new Float64Array(7);
  // Quadrature resonators at C2..B6. Decimate before the bank, then
  // combine the channels' powers so wide, phase-inverted notes survive.
  const skip = Math.max(1, Math.round(sampleRate / 6000));
  const notes = 60,
    partials = new Float64Array(notes),
    poleR = new Float64Array(notes),
    poleI = new Float64Array(notes),
    gain = new Float64Array(notes),
    spectrum = new Float64Array(notes),
    classes = new Float64Array(12),
    harmony = new Float64Array(12);
  for (let j = 0; j < notes; j++) {
    const angle = (2 * Math.PI * 440 * 2 ** ((j - 33) / 12) * skip) / sampleRate;
    const pole = Math.exp(-angle / 46);
    poleR[j] = pole * Math.cos(angle);
    poleI[j] = pole * Math.sin(angle);
    gain[j] = (1 - pole) / skip;
  }
  let pan = 0,
    hue = 0;
  // Keep register before folding into pitch classes. The last octave supplies
  // upper-partial evidence. A semitone peak must rise above both neighbours
  // and survive two hops before it can steer the flight.
  let melody = -1,
    lastNote = -1,
    candidate = -1,
    sustained = 0,
    interval = 0,
    gap = 0,
    lead = 0,
    vocal = 0,
    richness = 0;
  const voices = new Float64Array(12);
  function trackVoice(gate, rms) {
    let best = -1,
      weight = 0,
      formants = 0;
    const reference = Math.max(0.00005, rms, 0.12 * peak[3]) * Math.sqrt(state.length);
    // The decimated bank can fold a bright cymbal into its pitched region.
    // Reject frames without underlying midrange support before tracking a note.
    const tonalGate = gate * unit(2.8 * (1 - current[2] / (current[3] + 1e-10)));
    voices.fill(0);
    for (let j = 0; j < notes; j++) {
      const left = spectrum[j - 1] || 0,
        right = spectrum[j + 1] || 0;
      const energy = spectrum[j] - 0.67 * (left + right);
      const amplitude = Math.sqrt(Math.max(0, energy)) / reference;
      partials[j] = follow(partials[j], tonalGate * amplitude, 0.54, 0.24);
    }
    for (let j = 12; j < 48; j++) {
      const a = partials[j];
      if (a < 0.026) continue;
      // Score an overtone stack without mistaking its fifth or octave for
      // another chord member. Avoid claiming that midrange energy alone is a voice.
      const pair = Math.min(a, partials[j + 12]);
      const third = Math.min(a, partials[j + 19] || 0);
      const fourth = Math.min(a, partials[j + 24] || 0);
      const lower = Math.max(partials[j - 12], partials[j - 19] || 0);
      const salience =
        (a + 0.58 * pair + 0.38 * third + 0.2 * fourth) *
        (0.66 + 0.34 * unit((j - 12) / 13)) *
        (melody === j + 36 ? 1.18 : 1);
      if (salience > weight) {
        weight = salience;
        best = j + 36;
      }
      voices[j % 12] = Math.max(voices[j % 12], Math.max(0, a - 0.43 * lower));
      if (j < 34) formants = Math.max(formants, Math.sqrt(pair * (third + 0.6 * fourth)));
    }
    let total = 0,
      strongest = 0;
    for (let j = 0; j < 12; j++) {
      strongest = Math.max(strongest, voices[j]);
      total += voices[j];
    }
    const pitch = tonalGate > 0.1 && weight > 0.056 ? best : -1;
    if (pitch >= 0) {
      gap = 0;
      if (candidate === pitch && pitch !== melody) {
        interval = lastNote < 0 ? 0 : pitch - lastNote;
        lastNote = melody = pitch;
        sustained = 0;
      }
      if (melody === pitch) sustained++;
    } else if (++gap >= 4) {
      melody = -1;
      interval = sustained = 0;
      if (gap > 45) lastNote = -1;
    }
    candidate = pitch;
    lead = follow(lead, pitch >= 0 ? unit((weight - 0.046) * 2.05) : 0, 0.55, 0.18);
    const texture = unit(((total - strongest) / (0.1 + strongest)) * 0.54);
    richness = follow(richness, gate * texture, 0.21, 0.1);
    // A sustained harmonic stack in a vocal register is a proxy. Reed and
    // string sounds can legitimately excite this surface too.
    vocal = follow(vocal, gate * unit((formants - 0.018) * 7) * unit(sustained / 10), 0.17, 0.085);
    return { melody, interval, lead, harmony: richness, vocal };
  }
  function music(gate, rms) {
    const l = state[0][6],
      r = state[1]?.[6] ?? l;
    pan += 0.13 * ((r - l) / (l + r + 1e-9) - pan);
    spectrum.fill(0);
    classes.fill(0);
    for (const s of state) {
      s[6] = 0;
      for (let j = 0; j < notes; j++) spectrum[j] += s[7 + j] ** 2 + s[7 + notes + j] ** 2;
    }
    let sum = 0,
      tonal = 0,
      max = 0;
    // Keep the original C2..B5 range for the bar fingerprint.
    for (let j = 0; j < 48; j++) {
      const power = spectrum[j];
      const near = 0.5 * ((spectrum[j - 1] || 0) + (j === 47 ? 0 : spectrum[j + 1]));
      // Reject broadband events. Reduce the lowest octave's influence so
      // a kick or a sustained sub does not mask the harmony.
      const v = Math.max(0, power - 1.35 * near);
      sum += power;
      tonal += v;
      classes[j % 12] += Math.sqrt(v) * (j < 12 ? 0.32 : 1);
    }
    const tone = gate * unit((1.65 * tonal) / (sum + 1e-9));
    for (let j = 0; j < 12; j++) {
      harmony[j] += 0.097 * (classes[j] * tone - harmony[j]);
      max = Math.max(max, harmony[j]);
    }
    const chroma = new Float32Array(12);
    if (max > 0.00001 && gate > 0) {
      let x = 0,
        y = 0;
      for (let j = 0; j < 12; j++) {
        chroma[j] = harmony[j] / max;
        const angle = (Math.PI * j * 7) / 6;
        x += chroma[j] * Math.cos(angle);
        y += chroma[j] * Math.sin(angle);
      }
      // Follow the circular centroid on the circle of fifths.
      const change = Math.atan2(y, x) / (2 * Math.PI) - hue;
      hue = (1 + hue + 0.06 * tone * (change - Math.round(change))) % 1;
    }
    return { pan, chroma, tone, hue, ...trackVoice(gate, rms) };
  }
  function accumulate(samples, from, to, s) {
    let [l1, l2, h1, h2] = s;
    let m1 = s[7 + 2 * notes],
      m2 = s[8 + 2 * notes],
      d1 = s[9 + 2 * notes],
      d2 = s[10 + 2 * notes],
      t1 = s[11 + 2 * notes],
      t2 = s[12 + 2 * notes],
      sub = 0,
      hiss = 0,
      snap = 0;
    let bass = 0,
      body = 0,
      air = 0,
      total = 0;
    for (let i = from; i < to; i++) {
      const x = samples[i];
      s[4] += x;
      if (++s[5] === skip) {
        for (let j = 0; j < notes; j++) {
          const re = s[7 + j],
            im = s[7 + notes + j];
          s[7 + j] = poleR[j] * re - poleI[j] * im + gain[j] * s[4];
          s[7 + notes + j] = poleI[j] * re + poleR[j] * im;
        }
        s[4] = s[5] = 0;
      }
      const lb = low.a * l1 + low.b * (x - l2),
        lp = l2 + low.b * l1 + low.c * (x - l2);
      l1 = 2 * lb - l1;
      l2 = 2 * lp - l2;
      const hb = top.a * h1 + top.b * (x - h2),
        hpLow = h2 + top.b * h1 + top.c * (x - h2);
      h1 = 2 * hb - h1;
      h2 = 2 * hpLow - h2;
      const mb = presence.a * m1 + presence.b * (x - m2),
        mLow = m2 + presence.b * m1 + presence.c * (x - m2);
      m1 = 2 * mb - m1;
      m2 = 2 * mLow - m2;
      const hp = x - Math.SQRT2 * hb - hpLow,
        mid = hpLow - lp - Math.SQRT2 * lb;
      const db = floorBand.a * d1 + floorBand.b * (x - d2),
        dl = d2 + floorBand.b * d1 + floorBand.c * (x - d2);
      d1 = 2 * db - d1;
      d2 = 2 * dl - d2;
      const tb = fizz.a * t1 + fizz.b * (x - t2),
        tl = t2 + fizz.b * t1 + fizz.c * (x - t2);
      t1 = 2 * tb - t1;
      t2 = 2 * tl - t2;
      const th = x - Math.SQRT2 * tb - tl;
      sub += dl * dl;
      hiss += th * th;
      bass += lp * lp;
      body += mid * mid;
      air += hp * hp;
      total += x * x;
      snap += mb * mb;
    }
    s[0] = l1;
    s[1] = l2;
    s[2] = h1;
    s[3] = h2;
    power[0] += bass;
    power[1] += body;
    power[2] += air;
    power[3] += total;
    s[6] += total;
    s[7 + 2 * notes] = m1;
    s[8 + 2 * notes] = m2;
    s[9 + 2 * notes] = d1;
    s[10 + 2 * notes] = d2;
    s[11 + 2 * notes] = t1;
    s[12 + 2 * notes] = t2;
    power[4] += snap;
    power[5] += sub;
    power[6] += hiss;
  }

  // Fit periods to real attacks. A candidate must explain several distinct
  // grid positions. Penalize empty positions and strong offbeats so a run of
  // eighth-note hats does not double the kick tempo. Weight recent evidence
  // most heavily when a new song or a tempo change breaks the old grid.
  const events = [],
    recent = new Float64Array(5);
  let period = 0,
    phase = 0,
    lock = 0;
  function trackBeat(now) {
    let best = 0,
      bestPeriod = 0,
      bestLock = 0,
      bestPhase = 0;
    function consider(p, origin, continuity) {
      const tolerance = Math.min(0.065, p * 0.14);
      let support = 0,
        off = 0,
        count = 0,
        last = -1,
        first = -1;
      let x = 0,
        y = 0,
        xx = 0,
        xy = 0;
      recent.fill(NaN);
      for (let k = events.length - 1; k >= 0; k--) {
        const e = events[k],
          age = now - e.time,
          n = Math.round((origin - e.time) / p);
        const value = e.weight / (1 + 0.38 * age * age);
        const error = (origin - e.time - n * p) / tolerance;
        if (n === last || Math.abs(error) > 1) {
          off += value;
          continue;
        }
        if (first < 0) first = n;
        if (n - first < recent.length) recent[n - first] = e.time;
        last = n;
        const w = value / (1 + error * error);
        count++;
        support += w;
        // Fit event time against beat number to reduce timestamp jitter.
        x += w * n;
        y += w * age;
        xx += w * n * n;
        xy += w * n * age;
      }
      if (count < 4) return;
      const coverage = count / (last - first + 1);
      const fit = support / (support + off + 0.001);
      if (coverage < 0.55 || fit < 0.4) return;
      const tempoPrior = 1 / (1 + 1.1 * Math.log(p / 0.51) ** 2 + Math.max(0, 0.36 - p) * 9);
      const score = support * coverage * Math.sqrt(fit) * tempoPrior * (continuity ? 1.13 : 1);
      if (score <= best) return;
      best = score;
      bestPeriod = (support * xy - x * y) / (support * xx - x * x);
      bestPhase = now - (y - bestPeriod * x) / support - first * bestPeriod;
      // A straight fit lags a tempo ramp. Extrapolate just one interval
      // when four consecutive spacings move in the same direction.
      const a = recent[0] - recent[1],
        b = recent[1] - recent[2];
      const c = recent[2] - recent[3],
        d = recent[3] - recent[4];
      const trend = (a - d) / 3;
      if (
        (a - b) * (b - c) > 0 &&
        (b - c) * (c - d) > 0 &&
        Math.abs(trend) < 0.04 * p &&
        Math.abs(trend) > 0.002
      ) {
        bestPeriod = a + trend;
        bestPhase = recent[0];
      }
      bestLock = unit((count - 2) / 3) * Math.sqrt(coverage * fit);
    }
    // The newest attack may be a fill. Let the existing grid compete even
    // when it does not contain this attack.
    if (period) consider(period, phase + Math.ceil((now - phase) / period) * period, true);
    for (let j = events.length - 2; j >= 0; j--) {
      const span = now - events[j].time;
      if (span > 4.4) break;
      for (let steps = 1; steps <= 5; steps++) {
        const p = span / steps;
        if (p >= 0.29 && p <= 1.06) consider(p, now, false);
      }
    }
    if (!best) return;
    period = bestPeriod;
    phase = bestPhase;
    lock = bestLock;
  }

  const history = Array.from({ length: 20 }, () => new Float64Array(power.length));
  const current = new Float64Array(power.length),
    previous = new Float64Array(power.length);
  const rises = new Float64Array(power.length),
    peak = new Float64Array(power.length),
    noise = new Float64Array(power.length);
  const edges = new Float64Array(12);
  let samples = 0,
    step = 0,
    next = Math.round(sampleRate / 500),
    prior = 0;
  let bass = 0,
    sub = 0,
    mid = 0,
    high = 0,
    brightness = 0,
    onset = 0,
    energy = 0,
    drive = 0,
    level = 0;
  let beatTime = null,
    strength = 0,
    accent = 0;
  let attackStep = -100,
    silent = 0;
  function frame() {
    const t = samples / sampleRate;
    const rms = Math.sqrt(current[3]);
    const gate = unit((rms - 0.000045) / (0.0004 + 0.018 * peak[3]));
    // Compare adjacent 20 ms windows. Subtract the recent typical rise per
    // band to reject stationary noise and the oscillations of sustained bass.
    for (let i = 0; i < power.length; i++) {
      const value = Math.sqrt(current[i]),
        before = Math.sqrt(previous[i]);
      peak[i] = Math.max(value, peak[i] * (value < 0.08 * peak[i] ? 0.987 : 0.997));
      const floor = Math.max(
        0.0005,
        peak[i],
        peak[3] * (i === 6 ? 0.026 : i === 2 || i === 4 ? 0.055 : 0.16),
      );
      const change = (gate * Math.max(0, value - before)) / floor;
      rises[i] = unit((change - 0.065 - 2.65 * noise[i]) * 1.45);
      noise[i] = follow(noise[i], Math.min(0.3, change), 0.035, 0.013);
    }
    const ref = Math.max(0.0005, peak[3]);
    const pressure = unit(Math.sqrt(current[0]) / Math.max(peak[0], 0.32 * ref));
    const treble = unit(Math.sqrt(current[2]) / Math.max(peak[2], 0.055 * ref));
    const color = unit((Math.sqrt(current[2]) / (rms + 0.0001)) * 1.65);
    const loud = gate * Math.sqrt(unit(rms / ref));
    bass = follow(bass, gate * pressure, 0.41, 0.088);
    mid = follow(
      mid,
      gate * unit(Math.sqrt(current[1]) / Math.max(peak[1], 0.18 * ref)),
      0.45,
      0.11,
    );
    high = follow(high, gate * treble, 0.62, 0.13);
    // Subtract overlapping upper-bass energy so a 220 Hz note cannot
    // normalize its own filter leakage into a full-strength sub signal.
    const bottom = 1.3 * Math.sqrt(current[5]) - 0.42 * Math.sqrt(current[0]);
    sub = follow(sub, gate * unit(bottom / Math.max(0.5 * ref, 0.84 * peak[5])), 0.31, 0.06);
    brightness = follow(brightness, gate * color, 0.078, 0.039);
    energy = follow(energy, loud, 0.13, 0.04);
    level = follow(level, loud, 0.72, 0.16);
    if (level < 0.001) level = 0;
    const kick = rises[0],
      body = rises[1],
      air = rises[2],
      broad = rises[3];
    const impact = unit(
      0.46 * kick + 0.3 * body + 0.28 * broad + 0.15 * air + 0.63 * Math.min(air, broad),
    );
    onset = Math.max(impact, 0.34 * air, onset * 0.84);
    drive = follow(drive, 0.42 * energy + 0.3 * bass + 0.28 * onset, 0.066, 0.022);
    silent = rms < 0.000045 ? silent + 0.01 : 0;
    if (silent > 1.15 || t - phase > 1.6 * period) {
      period = 0;
      lock = 0;
      if (silent > 1.15) events.length = 0;
    }
    if (impact > 0.17 && step - attackStep >= 40) {
      attackStep = step;
      // Locate the leading edge in the last 24 ms, before the slower bass
      // window peaks. A slight recency bias resolves closely spaced attacks.
      let edge = 0,
        age = 0;
      for (let i = 0; i < edges.length; i++) {
        const rise = edges[(step - 1 - i + edges.length) % edges.length] / (1 + i * 0.06);
        if (rise > edge) {
          edge = rise;
          age = i;
        }
      }
      const edgeTime = (step - age - 0.5) / 500;
      events.push({ time: edgeTime, weight: impact });
      while (events[0].time < edgeTime - 5.8) events.shift();
    }
    // Deliver an attack as soon as it clears the threshold. Refine its
    // weight in place for 30 ms before using it to estimate the next beat.
    if (step - attackStep <= 15) {
      const event = events[events.length - 1];
      event.weight = Math.max(event.weight, impact);
      const aligned =
        period &&
        Math.abs((event.time - phase) / period - Math.round((event.time - phase) / period)) < 0.15;
      if (aligned || event.weight > (period ? 0.58 : 0.36)) {
        if (beatTime !== event.time) {
          beatTime = event.time;
          accent = 0;
        }
        strength = unit(event.weight * (period && !aligned ? 0.68 : 1.18));
        accent = Math.max(accent, 0.65 * kick + 0.35 * broad);
      }
      if (step - attackStep === 15) trackBeat(event.time);
    }
    const confidence = period ? lock * unit((1.6 - (t - phase) / period) / 0.52) : 0;
    const nextBeat = confidence ? phase + (Math.floor((t - phase) / period) + 1) * period : null;
    emit({
      ...music(gate, rms),
      sub,
      hissRise: rises[6],
      hissPower: Math.sqrt(current[6]),
      rms,
      lowRise: kick,
      snapRise: rises[4],
      snapPower: Math.sqrt(current[4]),
      airRise: air,
      lowPower: Math.sqrt(current[0]),
      treblePower: Math.sqrt(current[2]),
      t,
      bass,
      mid,
      high,
      brightness,
      onset,
      energy,
      drive,
      level,
      bpm: confidence ? Math.round(60 / period) : 0,
      confidence,
      nextBeat,
      beatTime,
      strength,
      accent,
    });
  }
  function push(channels) {
    const count = channels.length;
    if (!count) return;
    if (state.length > count) state.length = count;
    while (state.length < count) state.push(new Float64Array(13 + 2 * notes));
    for (let from = 0; from < channels[0].length; ) {
      const n = Math.min(next - samples, channels[0].length - from);
      for (let c = 0; c < count; c++) accumulate(channels[c], from, from + n, state[c]);
      samples += n;
      from += n;
      if (samples !== next) continue;
      // Summing ten 2 ms bins keeps the detector cadence independent of
      // the browser's render quantum, including at fractional rates.
      const size = samples - Math.round((step * sampleRate) / 500);
      const oldest = history[step % 20],
        middle = history[(step + 10) % 20];
      for (let i = 0; i < power.length; i++) {
        const value = power[i] / (size * count * 10);
        previous[i] = Math.max(0, previous[i] + middle[i] - oldest[i]);
        current[i] = Math.max(0, current[i] + value - middle[i]);
        oldest[i] = value;
        power[i] = 0;
      }
      const amplitude = Math.sqrt(oldest[3]);
      edges[step % edges.length] = amplitude - prior;
      prior = amplitude;
      step++;
      next = Math.round(((step + 1) * sampleRate) / 500);
      if (step % 5 === 0) frame();
    }
  }
  return { push };
}
