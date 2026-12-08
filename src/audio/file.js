import { createMotifTracker } from '../genome.js';
import { createLiveAnalyzer } from './analyzer.js';
import { createConductor } from '../conductor.js';

export function analyzeMusic(channels, sampleRate) {
  return analyzeTrack(channels, sampleRate, createLiveAnalyzer, createConductor, createMotifTracker);
}

// Runs as a worker function in the standalone page. All timestamps refer to
// decoded PCM, including any leading silence. No audio leaves the browser.
function analyzeTrack(channels, sampleRate, makeAnalyzer, makeConductor, makeTracker) {
  const length = channels[0]?.length,
    rate = sampleRate,
    fps = 100;
  if (!length || !Number.isFinite(rate) || rate < 1000 || channels.some((c) => c.length !== length))
    throw Error('Invalid audio data');
  // Leading digital silence used to bias tempo inference toward half time.
  // Align every analysis window with the music. Keep sample-exact playback,
  // including rests, by restoring the omitted hops on the output timeline.
  let zeros = length - 1;
  for (const channel of channels) {
    let j = 0;
    while (j < zeros && channel[j] === 0) j++;
    zeros = j;
  }
  let a = Number.isInteger(rate) ? rate : 0,
    b = fps;
  while (b) [a, b] = [b, a % b];
  const quantum = rate / a;
  const cut = Number.isInteger(rate) ? Math.floor(zeros / quantum) * quantum : 0;
  const preRoll = Math.round((cut * fps) / rate);
  if (cut) channels = channels.map((c) => c.subarray(cut));
  const n = length - cut,
    duration = n / rate,
    F = Math.ceil(duration * fps);
  const series = () => new Float32Array(F),
    sat = (x) => Math.max(0, Math.min(1, x));
  const peak = (x) => x.reduce((a, b) => Math.max(a, b), 0);
  const quantile = (x, p) => {
    const a = x.filter((v) => v > 0).sort((a, b) => a - b);
    return a[Math.floor(p * (a.length - 1))] || 0;
  };
  const mean = (a, r) => {
    const b = series();
    let sum = 0;
    for (let i = 0; i < F + r; i++) {
      if (i < F) sum += a[i];
      if (i > 2 * r) sum -= a[i - 2 * r - 1];
      if (i >= r) b[i - r] = Math.max(0, sum) / (Math.min(i + 1, F) - Math.max(0, i - 2 * r));
    }
    return b;
  };
  // Analyze stereo as two independent real spectra in a single complex FFT.
  // Summing power preserves centered, hard-panned and out-of-phase attacks.
  // Triangular decimation bounds FFT cost even for high-rate recordings.
  const step = Math.max(1, Math.round(rate / 16000)),
    sr = rate / step;
  const N = 2 ** Math.ceil(Math.log2(0.041 * sr)),
    H = N / 2,
    B = 36;
  const re = new Float64Array(N),
    im = new Float64Array(N),
    rev = new Uint32Array(N);
  const win = new Float64Array(N),
    cos = new Float64Array(H),
    sin = new Float64Array(H);
  const index = new Uint8Array(H),
    frac = new Float32Array(H);
  const band = (hz) => (Math.log(1 + hz / 52) / Math.log(1 + sr / 104)) * (B - 1);
  for (let j = 0; j < N; j++) {
    rev[j] = (rev[j >> 1] >> 1) | ((j & 1) * H);
    win[j] = 0.5 - 0.5 * Math.cos((2 * Math.PI * j) / N);
    if (j < H) {
      cos[j] = Math.cos((2 * Math.PI * j) / N);
      sin[j] = -Math.sin((2 * Math.PI * j) / N);
      const b = band((j * sr) / N);
      index[j] = Math.min(B - 2, Math.floor(b));
      frac[j] = b - index[j];
    }
  }
  function fft() {
    for (let s = 1; s < N; s *= 2) {
      const stride = H / s;
      for (let base = 0; base < N; base += 2 * s)
        for (let k = 0; k < s; k++) {
          const a = base + k,
            b = a + s,
            u = cos[k * stride],
            v = sin[k * stride];
          const x = u * re[b] - v * im[b],
            y = v * re[b] + u * im[b];
          re[b] = re[a] - x;
          im[b] = im[a] - y;
          re[a] += x;
          im[a] += y;
        }
    }
  }
  const bands = new Float32Array(F * B),
    rms = series(),
    low = series();
  const sub = 5,
    fast = new Float32Array(F * sub + 1);
  const decimate = (c) => {
    if (!c) return null;
    const y = new Float32Array(Math.ceil(n / step) + N + 2);
    let left = 0,
      right = 0;
    for (let i = 0; i < n; i++) {
      const v = c[i];
      fast[Math.floor((i * fps * sub) / rate)] += v * v;
      const f = i % step;
      left += v * (step - f);
      right += v * f;
      if (f === step - 1 || i === n - 1) {
        y[H + Math.floor(i / step)] = left / (step * step);
        left = right;
        right = 0;
      }
    }
    return y;
  };
  for (let ch = 0; ch < channels.length; ch += 2) {
    const x = decimate(channels[ch]),
      y = decimate(channels[ch + 1]);
    for (let i = 0; i < F; i++) {
      const start = Math.round((i * sr) / fps);
      for (let j = 0; j < N; j++) {
        re[rev[j]] = x[start + j] * win[j];
        im[rev[j]] = y ? y[start + j] * win[j] : 0;
      }
      fft();
      for (let j = 1; j < H; j++) {
        // The two mirror bins cancel the cross term of the packed channels.
        const k = N - j,
          b = i * B + index[j],
          q = frac[j];
        const e = (re[j] ** 2 + im[j] ** 2 + re[k] ** 2 + im[k] ** 2) / (N * N * channels.length);
        bands[b] += e * (1 - q);
        bands[b + 1] += e * q;
      }
    }
  }
  const bassEnd = band(155),
    highStart = band(2400);
  for (let i = 0; i < F; i++) {
    let power = 0,
      bass = 0;
    for (let j = 0; j < B; j++) {
      const a = i * B + j,
        v = bands[a];
      power += v;
      bass += v * sat(bassEnd + 1 - j);
      bands[a] = Math.sqrt(v);
    }
    rms[i] = Math.sqrt(power);
    low[i] = Math.sqrt(bass);
  }
  // A track-relative noise floor keeps quiet sections audible without
  // promoting codec residue, reverb tails or silence into a regular pulse.
  const ref = Math.max(1e-7, quantile(rms, 0.96), peak(rms) * 0.035);
  const gate = rms.map((x) => sat((x / ref - 0.003) * 20));
  const bassRef = Math.max(0.09 * ref, quantile(low, 0.95));

  // Positive log-spectral flux. Compare with neighboring bins in the
  // preceding spectrum to suppress vibrato. Adapt the compression floor
  // independently for each band, retaining the contrast of a quiet kick.
  const raw = series(),
    kick = series(),
    treble = series();
  const floor = new Float64Array(B);
  for (let i = 0; i < F; i++) {
    let flux = 0,
      lf = 0,
      hf = 0;
    for (let j = 0; j < B; j++) {
      const k = i * B + j,
        p = k - 2 * B,
        x = bands[k];
      const old =
        p < 0 ? 0 : Math.max(bands[p], j ? 0.86 * bands[p - 1] : 0, j + 1 < B ? 0.86 * bands[p + 1] : 0);
      const base = 0.002 * ref + 0.28 * floor[j];
      const rise = Math.max(0, Math.log((base + x) / (base + old)));
      floor[j] += (x - floor[j]) * (x > floor[j] ? 0.045 : 0.012);
      flux += rise;
      lf += rise * sat(bassEnd + 1 - j);
      hf += rise * sat(j - highStart + 1);
    }
    raw[i] = (gate[i] * flux) / B;
    kick[i] = (gate[i] * lf) / (bassEnd + 1);
    treble[i] = (gate[i] * hf) / (B - highStart);
  }
  function novelty(x) {
    const background = mean(x, 15);
    const z = x.map((v, i) => Math.max(0, v - 0.93 * background[i] - 0.012));
    const local = mean(z, 150),
      scale = Math.max(0.055, quantile(z, 0.975) * 0.55);
    return z.map((v, i) => sat(v / (scale + 2.4 * local[i])));
  }
  const broad = novelty(raw),
    thump = novelty(kick),
    air = novelty(treble);
  // A stationary noisy texture has strong individual bin fluctuations.
  // Require a broadband change before treating those fluctuations as hits.
  const bed = mean(raw, 100);
  const attacks = broad.map((x, i) => {
    const contrast = Math.max(raw[i] / (0.003 + bed[i]) - 2.7, 7 * (raw[i] - 0.16));
    return sat(contrast) * (0.54 * x + 0.36 * thump[i] + 0.1 * air[i]);
  });
  // Use 2 ms broadband energy rises to recover the leading edge that
  // the centered spectral window smears across several frames.
  const finePeak = new Float32Array(fast.length);
  for (let i = 0; i < fast.length; i++) {
    const prev = (fast[i - 1] || 0) + (fast[i - 2] || 0) + (fast[i - 3] || 0);
    finePeak[i] = Math.max(0, Math.sqrt(fast[i] + (fast[i + 1] || 0) * 0.4) - Math.sqrt(prev * 0.46));
  }
  const events = series(),
    lowEvents = series(),
    positions = series(),
    kickPressure = series();
  for (let i = 0; i < F; i++) {
    const v = attacks[i];
    if (v < 0.043) continue;
    let best = true;
    for (let j = Math.max(0, i - 4); j <= Math.min(F - 1, i + 4); j++)
      if (attacks[j] > v || (j < i && attacks[j] === v)) {
        best = false;
        break;
      }
    if (!best) continue;
    let edge = 0,
      t = i * sub + 4;
    for (let j = Math.max(0, i * sub - 6); j <= Math.min(fast.length - 1, i * sub + 16); j++) {
      const weight = finePeak[j] * Math.exp(-0.005 * (j - i * sub - 4) ** 2);
      if (weight > edge) {
        edge = weight;
        t = j;
      }
    }
    const p = Math.min(F - 1, Math.round(t / sub));
    if (v > events[p]) {
      // Whitened flux also sees cymbals as broadband attacks. Weight the
      // tempo evidence by actual low-frequency pressure behind the edge.
      let pressure = 0;
      for (let j = p; j < Math.min(p + 7, F); j++) pressure = Math.max(pressure, low[j]);
      events[p] = v;
      lowEvents[p] = thump[i];
      kickPressure[p] = thump[i] * sat((pressure / bassRef - 0.12) * 1.2);
      positions[p] = Math.min(duration, (t + 0.5) / (sub * fps));
    }
  }
  const accents = [];
  for (let i = 0; i < F; i++)
    if (events[i] > 0.1)
      accents.push({ time: positions[i], strength: sat(0.71 * events[i] + 0.29 * lowEvents[i]) });
  const blur = (x) => {
    const out = series();
    for (let i = 0; i < F; i++)
      if (x[i])
        for (let j = Math.max(0, i - 6); j <= Math.min(F - 1, i + 6); j++)
          out[j] += x[i] * Math.exp(-0.125 * (j - i) ** 2);
    return out;
  };
  const pulse = blur(events),
    bottom = blur(lowEvents),
    kickTrain = blur(kickPressure);

  // A sliding tempogram votes for a period and its next three multiples.
  // Penalize octave errors when the intervening half-beats are just as
  // clear. Track the strongest trajectory, allowing abrupt tempo changes.
  const lo = 29,
    hi = 104;
  const count = hi - lo + 1,
    hop = 65,
    blocks = Math.ceil(F / hop);
  const scores = [],
    back = [],
    periods = new Float32Array(blocks);
  let last = new Float64Array(count);
  // Half/double time often competes for a few windows at the start of
  // a song. Switch octaves only when sustained evidence pays the cost.
  const octaveGap = (d) => Math.abs(Math.abs(d) - Math.LN2);
  const cost = Array.from({ length: count }, (_, i) =>
    Float64Array.from(last, (_, j) => {
      const d = Math.log((lo + i) / (lo + j));
      return Math.min(0.4, 8 * d * d + 0.19 * Math.abs(d)) + 0.42 * Math.exp(-80 * octaveGap(d) ** 2);
    }),
  );
  for (let k = 0; k < blocks; k++) {
    const center = k * hop,
      start = Math.max(0, center - 360),
      end = Math.min(F, center + 361);
    const corr = new Float32Array(hi * 4 + 1);
    // Prefix energies give normalized overlap for every lag. A short
    // overlap has less influence than several independent repetitions.
    const sum = new Float64Array(end - start + 1);
    for (let i = start; i < end; i++)
      sum[i - start + 1] = sum[i - start] + pulse[i] ** 2 + 0.42 * bottom[i] ** 2;
    for (let lag = 1; lag < corr.length && lag < end - start; lag++) {
      let s = 0;
      for (let i = start + lag; i < end; i++)
        s += pulse[i] * pulse[i - lag] + 0.42 * bottom[i] * bottom[i - lag];
      const n = end - start,
        a = sum[n] - sum[lag],
        b = sum[n - lag];
      corr[lag] = (s / (Math.sqrt(a * b) + 0.08)) * Math.min(1, (n - lag) / 210);
    }
    const bestLag = (p, w) => {
      let v = 0;
      for (
        let j = Math.max(1, Math.round(p) - w);
        j <= Math.min(corr.length - 1, Math.round(p) + w);
        j++
      )
        v = Math.max(v, corr[j] - 0.013 * Math.abs(p - j));
      return v;
    };
    const score = new Float32Array(count),
      value = new Float64Array(count),
      from = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      const p = lo + i;
      const periodic =
        0.52 * corr[p] + 0.26 * bestLag(2 * p, 1) + 0.14 * bestLag(3 * p, 2) + 0.08 * bestLag(4 * p, 3);
      score[i] = Math.max(0, periodic - 0.23 * bestLag(p / 2, 1) - 0.1 * bestLag(p / 3, 1));
      // At very fast apparent tempos, check if every other attack is
      // actually a light hat. Equally strong fast kicks stay at full speed.
      if (p < 37) {
        let every = 0,
          alternate = 0,
          total = 0;
        for (let j = start + 2 * p; j < end; j++) {
          const k = kickTrain[j];
          every += k * kickTrain[j - p];
          alternate += k * kickTrain[j - 2 * p];
          total += k * k;
        }
        score[i] -= 0.16 * sat((alternate - every) / (0.2 + total));
      }
      let best = -Infinity;
      for (let j = 0; j < count; j++)
        if (last[j] - cost[i][j] > best) {
          best = last[j] - cost[i][j];
          from[i] = j;
        }
      value[i] = best + score[i] - 0.05 * Math.log(p / 49) ** 2;
    }
    scores.push(score);
    back.push(from);
    last = value;
  }
  let pick = last.indexOf(Math.max(...last));
  for (let k = blocks - 1; k >= 0; k--) {
    periods[k] = lo + pick;
    pick = back[k][pick];
  }
  // Dense subdivisions can make a fixed-tempo mix look like it switches
  // meter. Prefer the strongest pulse from the complete track when its local
  // evidence competes with a subdivision. Keep genuine tempo changes intact.
  const meanScore = new Float64Array(count);
  for (const row of scores) for (let i = 0; i < count; i++) meanScore[i] += row[i] / blocks;
  const dominant = lo + meanScore.indexOf(Math.max(...meanScore));
  if (meanScore[dominant - lo] > 0.18)
    for (let i = 0; i < blocks; i++) {
      const ratio = periods[i] / dominant;
      const related = [0.5, 2 / 3, 1.5, 2].some((n) => Math.abs(ratio / n - 1) < 0.04);
      const local = scores[i][dominant - lo],
        best = scores[i][periods[i] - lo];
      if (related && best < 0.46 && local > 0.12 && local > 0.55 * best) periods[i] = dominant;
    }
  const block = (i) => Math.min(blocks - 1, Math.max(0, Math.round(i / hop)));
  const period = (i) => periods[block(i)];

  // Solve beat phase over the complete track. An unsupported beat costs
  // less than chasing every offbeat. The second pass below decides which
  // predicted beats have enough local evidence to actually animate.
  const previous = new Int32Array(F),
    value = new Float64Array(F);
  let end = 0;
  for (let i = 0; i < F; i++) {
    // Near a tempo jump the centered window can place the boundary a few
    // beats late. Let the neighboring tempo compete on actual onset times.
    const p = period(i),
      before = period(i - 3 * hop),
      after = period(i + 3 * hop);
    let best = 0,
      from = -1;
    for (let k = 0; k < 3; k++) {
      const q = k === 0 ? p : k === 1 ? before : after;
      if (k && (Math.abs(q - p) < 0.1 * p || octaveGap(Math.log(q / p)) < 0.09)) continue;
      for (let d = Math.round(0.64 * q); d <= Math.min(i, Math.round(1.55 * q)); d++) {
        const deviation = Math.log(d / q);
        const v = value[i - d] - 6.5 * deviation * deviation - (k ? 0.18 : 0);
        if (v > best) {
          best = v;
          from = i - d;
        }
      }
    }
    value[i] = best + 0.025 + pulse[i] + 0.22 * bottom[i];
    previous[i] = from;
    if (value[i] > value[end]) end = i;
  }
  const path = [];
  for (let i = end; i >= 0; i = previous[i]) {
    const radius = Math.min(7, Math.round(0.1 * period(i)));
    let pos = i,
      best = 0;
    for (let j = Math.max(0, i - radius); j <= Math.min(F - 1, i + radius); j++) {
      const v = events[j] * Math.exp(-0.045 * (j - i) ** 2);
      if (v > best) {
        pos = j;
        best = v;
      }
    }
    path.push({ i, time: best ? positions[pos] : i / fps, hit: events[pos], kick: lowEvents[pos] });
  }
  path.reverse();
  // A weak fill between two unambiguous accents can steal the missing
  // beat. Preserve phase when the surrounding attacks agree on the grid.
  for (let k = 1; k + 1 < path.length; k++) {
    const a = path[k - 1],
      b = path[k],
      c = path[k + 1],
      p = period(b.i) / fps;
    if (a.hit > 0.42 && c.hit > 0.42 && b.hit < 0.3 && Math.abs(c.time - a.time - 2 * p) < 0.08 * p)
      b.time = (a.time + c.time) / 2;
  }
  const beats = [],
    tempos = [];
  for (let k = 0; k < path.length; k++) {
    const { i, time, hit, kick } = path[k],
      b = block(i),
      p = period(i);
    let support = 0,
      possible = 0,
      left = false,
      right = false;
    const a = period(i - 3 * hop),
      c = period(i + 3 * hop);
    let early = 0,
      local = 0,
      late = 0;
    for (let j = Math.max(0, k - 4); j <= Math.min(path.length - 1, k + 4); j++) {
      const e = path[j],
        weight = 1 / (1 + 0.22 * Math.abs(j - k));
      possible += weight;
      support += weight * sat(e.hit * 3.8);
      if (e.hit <= 0.085) continue;
      if (j < k) left = true;
      if (j > k) right = true;
      // Demand three phase-aligned attacks at the same tempo. Consider
      // both sides of a transition, as in the path search above.
      const dt = (e.time - time) * fps,
        d = j - k,
        tol = 0.12 + 0.018 * Math.abs(d);
      if (Math.abs(dt / a - d) < tol) early++;
      if (Math.abs(dt / p - d) < tol) local++;
      if (Math.abs(dt / c - d) < tol) late++;
    }
    const periodic = scores[b][p - lo],
      lock = support / possible;
    const confidence = sat(0.65 * lock + 0.58 * periodic) * sat((periodic - 0.07) * 5.5);
    if (Math.max(early, local, late) < 3 || confidence < 0.13 || lock < 0.27) continue;
    if (!hit && (!left || !right || gate[i] < 0.16 || confidence < 0.42)) continue;
    if (hit < 0.045 && gate[i] < 0.1) continue;
    const strength = sat(
      (hit ? 0.13 + 0.82 * hit + 0.15 * kick : 0.23 * gate[i]) * (0.48 + 0.52 * confidence),
    );
    // Compare recurring emphases in triple and quadruple meter. Only
    // reinforce accents when multiple bars actually support that phase.
    let accent = 0;
    for (const meter of [3, 4]) {
      let own = 0,
        other = 0,
        n = 0,
        m = 0;
      for (let j = Math.max(0, k - 2 * meter); j <= Math.min(path.length - 1, k + 2 * meter); j++) {
        const e = path[j],
          weight = e.hit + 0.48 * e.kick;
        if ((j - k) % meter === 0) {
          own += weight;
          n++;
        } else {
          other += weight;
          m++;
        }
      }
      if (n >= 3 && m) accent = Math.max(accent, (own / n - other / m) / (own / n + 0.14));
    }
    beats.push({
      time,
      strength,
      confidence,
      bpm: Math.round((60 * fps) / p),
      accent: sat(0.5 * kick + 0.26 * hit + 0.56 * accent),
    });
    // Accumulate up to four measured intervals to avoid quantizing fast
    // songs to integer frame periods (e.g. 174 BPM becomes 171).
    if (confidence > 0.25 && hit) {
      const j = Math.max(0, k - 4),
        span = time - path[j].time,
        expected = ((k - j) * p) / fps;
      tempos.push(Math.abs(span - expected) < 0.16 * expected ? (60 * (k - j)) / span : (60 * fps) / p);
    }
  }
  const bpm = tempos.length ? Math.round(quantile(tempos, 0.5)) : 0;
  const confidence = beats.length ? beats.reduce((sum, b) => sum + b.confidence, 0) / beats.length : 0;
  const map = {
    duration: length / rate,
    fps,
    bpm,
    confidence,
    beats,
    accents,
  };
  // Keep the full-song tempo grid for advance tempo knowledge. Actual
  // movement, including every attack, uses the same evidence as a tab.
  const conductor = makeConductor();
  const keys = conductor.fields;
  const frames = F + preRoll;
  for (const key of keys) map[key] = new Float32Array(frames);
  map.melody.fill(-1);
  const tracker = makeTracker(true);
  map.noteMemory = new Float32Array(frames * 12);
  map.chroma = new Float32Array(frames * 12);
  map.sectionId = new Uint8Array(frames);
  map.events = [];
  let frameIndex = preRoll;
  makeAnalyzer(rate, (frame) => {
    const f = conductor.step(frame);
    for (const key of keys) map[key][frameIndex] = f[key];
    map.sectionId[frameIndex] = f.sectionId;
    map.chroma.set(f.chroma, frameIndex * 12);
    tracker.push(f);
    map.noteMemory.set(tracker.notes, frameIndex * 12);
    if (f.event && map.events.at(-1) !== f.event) map.events.push(f.event);
    frameIndex++;
  }).push(channels);
  tracker.finish();
  map.motifs = tracker.timeline;
  if (preRoll) {
    const offset = preRoll / fps;
    for (const series of [map.beats, map.events, map.accents])
      for (const event of series) event.time += offset;
    for (const motif of map.motifs) motif.t += offset;
  }
  map.frameCount = frameIndex;
  return map;
}

// Give the worker copies. The audio device will play the original PCM.
export function analyzeBuffer(buffer, signal) {
  const program = `onmessage=({data})=>{
    try {
      const map=(${analyzeTrack})(data.channels,data.rate,${createLiveAnalyzer},${createConductor},${createMotifTracker});
      postMessage({map},Object.values(map).filter(ArrayBuffer.isView).map(a=>a.buffer));
    } catch (e) { postMessage({error:e.message}) }
  }`;
  const url = URL.createObjectURL(new Blob([program], { type: 'text/javascript' }));
  let worker, abort;
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    worker = new Worker(url);
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = (e) => reject(Error(e.message));
    worker.onmessage = ({ data }) => (data.map ? resolve(data.map) : reject(Error(data.error)));
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
      buffer.getChannelData(i).slice(),
    );
    worker.postMessage(
      { channels, rate: buffer.sampleRate },
      channels.map((a) => a.buffer),
    );
  }).finally(() => {
    if (abort) signal.removeEventListener('abort', abort);
    worker?.terminate();
    URL.revokeObjectURL(url);
  });
}
