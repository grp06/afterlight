import test from 'node:test';
import assert from 'node:assert/strict';
import { Genome, createMotifTracker } from '../src/genome.js';
import { analyzeMusic } from '../src/audio/file.js';
import { fileScore, LiveScore } from '../src/audio/score.js';
import { createLiveAnalyzer } from '../src/audio/analyzer.js';

const rate = 24000;
const A = [60, 64, 67, 62],
  B = [68, 66, 65, 71];
function phrasePCM(offset = 0) {
  const pcm = new Float32Array((8 + offset) * rate);
  for (const [i, pitch] of [A, B, A, A].flat().entries()) {
    const freq = 440 * 2 ** ((pitch - 69) / 12);
    const start = Math.round((offset + i / 2) * rate);
    for (let j = 0; j < rate / 2; j++) {
      const x = j / rate;
      pcm[start + j] =
        0.43 * Math.sin(Math.PI * 2 * freq * x) * Math.exp(-4 * x) +
        0.5 * Math.exp(-21 * x) * Math.sin(Math.PI * 2 * 57 * x);
    }
  }
  return pcm;
}

test('PCM changes the world on a new tune and recalls the first tune, independent of seeks and silence', () => {
  const map = analyzeMusic([phrasePCM()], rate);
  const padded = analyzeMusic([phrasePCM(8)], rate);
  const genome = new Genome();
  const at = (t, m = map) => genome.sample(fileScore(m, t), m);
  const a = at(1.4),
    b = at(3.4),
    returned = at(5.4);
  assert.notEqual(a.seed, b.seed);
  assert.equal(a.seed, returned.seed);
  assert.equal(a.motif, returned.motif);
  assert(returned.returnStrength > 0.6);
  assert.equal(at(7.4).returnStrength, 0, 'an adjacent loop is not a return');
  assert.deepEqual(at(1.4), a, 'an arbitrary backwards seek must restore the same notes');
  assert.deepEqual(at(13.4, padded), returned);
  assert.equal(at(6, padded).motif, 0);
  assert(a.notes instanceof Float32Array && a.notes.length === 12);
});

test('causal tab memory recalls a theme from incoming audio even if no video frames were drawn', () => {
  const pcm = phrasePCM();
  const live = new LiveScore(),
    genome = new Genome();
  const analyzer = createLiveAnalyzer(rate, (f) => live.push(f));
  const history = [];
  let from = 0;
  for (const t of [1.4, 3.4, 5.4]) {
    const end = Math.round((t + 0.22) * rate);
    analyzer.push([pcm.subarray(from, end)]);
    from = end;
    history.push(genome.sample(live.sample(t)));
  }
  const [a, b, again] = history;
  assert.notEqual(a.seed, b.seed);
  assert.equal(again.seed, a.seed);
  assert.equal(again.motif, a.motif);
  assert(again.returnStrength > 0.55);
  const map = analyzeMusic([pcm], rate);
  assert.equal(a.seed, genome.sample(fileScore(map, 1.4), map).seed);
});

test('note ordering, rhythm and tempo normalization all participate in motif matching', () => {
  const tracker = createMotifTracker(true);
  let t = 0;
  for (const [k, melody] of [A, [60, 64, 62, 67], A, A, A].entries()) {
    const hops = k === 2 ? 44 : 50;
    for (let j = 0; j < 4 * hops; j++) {
      const chroma = new Float32Array(12);
      chroma[melody[Math.floor(j / hops)] % 12] = 1;
      const onset = +(j % hops === (k === 3 ? hops / 2 : 0));
      tracker.push({ t, beatPosition: 4 * k + j / hops, chroma, level: 0.8, onset });
      t += 0.01;
    }
  }
  tracker.finish();
  const [a, b, c, d, e] = tracker.timeline.map((s) => s.form);
  assert.notEqual(a.seed, b.seed, 'identical first halves need a full-bar comparison');
  assert.equal(a.seed, c.seed);
  assert.notEqual(a.seed, d.seed, 'a syncopation changes the descriptor');
  assert.equal(a.seed, e.seed);
  assert(e.returnStrength > 0.95);
});

test('silence is inert and a reset clears the live fallback memory', () => {
  const genome = new Genome();
  for (let i = 0; i < 300; i++) {
    const g = genome.sample({ t: i / 60, level: 0 });
    assert.equal(g.motif, 0);
    assert(g.notes.every((x) => x === 0));
  }
  assert.equal(genome.sample({ t: 6, level: 1, bass: 0.8 }).motif, 1);
  genome.reset();
  assert.equal(genome.sample({ t: 0, level: 0 }).motif, 0);
});

test('a trailing rest cannot spawn a world on the extrapolated next beat', () => {
  const tracker = createMotifTracker(true);
  for (let i = 0; i < 520; i++)
    tracker.push({ t: i / 100, beatPosition: i / 50, level: i < 195 ? 1 : 0, bass: 0.55 });
  tracker.finish();
  assert.equal(tracker.timeline.length, 1);
});
