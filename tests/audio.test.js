import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveAnalyzer } from '../src/audio/analyzer.js';
import { analyzeMusic } from '../src/audio/file.js';
import { LiveScore, fileScore } from '../src/audio/score.js';
import { AudioEngine, outputTime } from '../src/audio/index.js';

function run(pcm, rate, block = 128, stereo = false) {
  const frames = [],
    analyzer = createLiveAnalyzer(rate, (f) => frames.push(f));
  for (let i = 0; i < pcm.length; i += block) {
    const left = pcm.subarray(i, i + block);
    analyzer.push(stereo ? [left, left.map((v) => -v)] : [left]);
  }
  return frames;
}

function rhythm(rate) {
  const pcm = new Float32Array(rate * 18);
  const times = [];
  for (let t = 0.21; t < 18; t += t < 8 ? 0.5 : 0.4) {
    if (t >= 8 && t < 10) continue;
    times.push(t);
    const at = Math.round(t * rate);
    for (let k = 0; k < rate * 0.19 && at + k < pcm.length; k++) {
      const x = k / rate;
      pcm[at + k] =
        0.5 * Math.exp(-16 * x) * Math.sin(2 * Math.PI * (55 * x + 2.4 * (1 - Math.exp(-67 * x))));
    }
  }
  return { pcm, times };
}

function normalized(f) {
  for (const key of [
    'level',
    'bass',
    'mid',
    'high',
    'drive',
    'energy',
    'confidence',
    'hit',
    'brightness',
    'onset',
  ])
    assert(Number.isFinite(f[key]) && f[key] >= 0 && f[key] <= 1, key + '=' + f[key]);
  assert(f.pulse >= -0.26 && f.pulse <= 1);
}
test('live timestamps survive non-aligned audio blocks, phase inversion, silence and tempo change', () => {
  const rate = 44100,
    { pcm, times } = rhythm(rate);
  const frames = run(pcm, rate, 128, true);
  const irregular = run(pcm, rate, 701, false);
  assert.equal(frames.length, 1800);
  assert.deepEqual(
    frames.map((f) => f.beatTime),
    irregular.map((f) => f.beatTime),
  );
  assert(Math.abs(frames[700].bpm - 120) < 2);
  assert(Math.abs(frames[1600].bpm - 150) < 2);
  assert.equal(frames[984].level, 0);
  assert.equal(frames[984].nextBeat, null);
  const hits = [...new Set(frames.map((f) => f.beatTime).filter((t) => t != null))];
  for (const t of times)
    assert(
      hits.some((h) => Math.abs(h - t) < 0.01),
      'kick at ' + t,
    );
});

test('buffered and whole-song scoring recover the same peaks under seeks and skipped frames', () => {
  const rate = 48000,
    { pcm, times } = rhythm(rate);
  const map = analyzeMusic([pcm, pcm.map((x) => -x)], rate);
  const score = new LiveScore();
  const queue = times.filter((t) => t < 17.75);
  for (const frame of run(pcm, rate)) {
    score.push(frame);
    const at = frame.t - 0.22;
    normalized(score.sample(at));
    if (at < queue[0] || !queue.length) continue;
    const t = queue.shift();
    for (const sample of [(s) => score.sample(s), (s) => fileScore(map, s)]) {
      const f = sample(t);
      normalized(f);
      assert(f.hit > 0.32, 'no response at ' + t);
      assert(f.pulse > sample(t + 0.145).pulse + 0.22);
      assert(f.pulse > sample(t - 0.095).pulse + 0.22);
      assert.deepEqual(f, sample(t));
    }
  }
  assert.equal(queue.length, 0);
  assert.equal(fileScore(map, 9.6).hit, 0);
  assert(score.frames.length <= 256 && score.events.length < 20);
});

test('direct prediction peaks once per beat at both extremes of sync adjustment', () => {
  const rate = 48000,
    { pcm, times } = rhythm(rate);
  const frames = run(pcm, rate);
  for (const offset of [-0.18, 0, 0.15]) {
    const score = new LiveScore(),
      peaks = [];
    let a = 0,
      b = 0;
    for (const frame of frames) {
      score.push(frame);
      const output = frame.t + 0.049 + offset;
      const f = score.sample(frame.t + Math.min(0, offset), output);
      normalized(f);
      if (b > 0.5 && b >= a && b > f.hit) peaks.push(output - 0.01);
      a = b;
      b = f.hit;
    }
    const locked = times.filter((t) => (t > 3 && t < 7.8) || (t > 13 && t < 17.7));
    for (const t of locked) assert.equal(peaks.filter((p) => Math.abs(p - t) < 0.065).length, 1);
    assert(!peaks.some((t) => t > 9.4 && t < 10));
  }
});

test('steady high and low notes drive different envelopes without inventing a tempo', () => {
  const rate = 48000;
  const pcm = Float32Array.from(
    { length: rate * 8 },
    (_, i) => 0.16 * Math.sin(((2 * Math.PI * i) / rate) * (i < rate * 4 ? 63 : 5400)),
  );
  const frames = run(pcm, rate);
  assert(frames[299].bass > 0.85 && frames[299].high < 0.02);
  assert(frames[749].high > 0.85 && frames[749].bass < 0.02);
  assert(frames.every((f) => !f.bpm));
});

test('output timestamp interpolation, stale-API fallback, idempotent cleanup', () => {
  const ctx = {
    state: 'running',
    currentTime: 10,
    baseLatency: 0.02,
    outputLatency: 0.07,
    getOutputTimestamp: () => ({ contextTime: 9.9, performanceTime: 1000 }),
  };
  assert.equal(outputTime(ctx, 1020), 9.92);
  assert.equal(outputTime(ctx, 1400), 9.91);
  ctx.state = 'suspended';
  assert.equal(outputTime(ctx, 1001), 9.91);
  const audio = new AudioEngine();
  audio.stop();
  audio.stop();
  assert.equal(audio.position, 0);
  assert.equal(audio.sample(), null);
  assert.equal(audio.playing, false);
});

test('offbeat subdivisions do not mask a real 3:2 tempo change in either direction', () => {
  const rate = 24000;
  for (const [a, b] of [
    [96, 144],
    [144, 96],
  ]) {
    const pcm = new Float32Array(rate * 29),
      kicks = [];
    let seed = 118;
    for (let t = 0.34; t < 28.6; ) {
      const interval = 60 / (t < 13 ? a : b);
      kicks.push(t);
      for (let i = 0; i < rate * 0.2; i++) {
        const x = i / rate;
        const pos = Math.round(t * rate) + i;
        pcm[pos] +=
          0.74 * Math.sin(2 * Math.PI * (52 * x + 1.7 * (1 - Math.exp(-63 * x)))) * Math.exp(-17 * x);
        const off = pos + Math.round(rate * interval * 0.5);
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        if (off < pcm.length) pcm[off] += 0.21 * (seed / 2147483648 - 1) * Math.exp(-46 * x);
      }
      t += interval;
    }
    const map = analyzeMusic([pcm], rate);
    for (const t of kicks)
      assert(
        map.beats.some((b) => Math.abs(b.time - t) < 0.025),
        'missing beat ' + t,
      );
    assert(Math.abs(fileScore(map, 7).bpm - a) < 3);
    assert(Math.abs(fileScore(map, 22).bpm - b) < 3);
  }
});

test('an off-grid attack crests on the closest display refresh, even with a long decay', () => {
  const map = analyzeMusic([rhythm(24000).pcm], 24000);
  const event = map.events.find((e) => e.kick > 0.5);
  map.events = [event];
  for (const hz of [30, 60, 90, 120, 144]) {
    for (const phase of [0.11, 0.38, 0.46, 0.49, 0.51, 0.72, 0.91]) {
      event.time = 2 + phase / hz;
      const before = fileScore(map, 2);
      const after = fileScore(map, 2 + 1 / hz);
      for (const band of ['hit', 'kick']) assert.equal(before[band] > after[band], phase < 0.5);
    }
  }
});
