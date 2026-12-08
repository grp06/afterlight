import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveAnalyzer } from '../src/audio/analyzer.js';
import { analyzeMusic } from '../src/audio/file.js';
import { fileScore, LiveScore } from '../src/audio/score.js';

const rate = 24000;
const envelopes = ['sub', 'hat', 'fracture', 'harmony', 'lead', 'vocal'];
function fixture() {
  const pcm = new Float32Array(5.5 * rate);
  function add(start, length, notes, decay = 0) {
    const offset = Math.round(start * rate);
    for (let i = 0; i < rate * length; i++) {
      const t = i / rate;
      const amp = 0.13 * Math.exp(-t * decay);
      for (const hz of notes) pcm[offset + i] += amp * Math.sin(2 * Math.PI * hz * t);
    }
  }
  add(0.15, 0.5, [220]);
  add(0.65, 0.5, [440]);
  add(1.15, 0.5, [329.6276]);
  add(2, 0.5, [55]);
  add(2.8, 0.15, [6750], 35);
  add(3.2, 0.15, [1850, 3400], 28);
  add(3.6, 0.5, [220, 440, 660, 880]);
  add(4.1, 0.5, [261.6256, 329.6276, 391.9954]);
  return [pcm, pcm.map((x) => -x)];
}
const channels = fixture();
const map = analyzeMusic(channels, rate);
const at = (t) => fileScore(map, t);

test('the same pitch class in two octaves yields distinct notes and signed intervals', () => {
  assert.equal(at(0.02).melody, -1);
  assert.equal(at(0.3).pitch, at(0.8).pitch);
  assert.deepEqual(
    [0.3, 0.8, 1.45].map((t) => at(t).melody),
    [57, 69, 64],
  );
  assert.deepEqual(
    [0.3, 0.8, 1.45].map((t) => at(t).interval),
    [0, 12, -5],
  );
  assert(at(0.8).lead > 0.9 && at(0.8).harmony < 0.05 && at(0.8).vocal < 0.05);
  assert(at(0.8).sub < 0.05 && at(2.22).sub > 0.9);
  assert.equal(at(2.22).melody, -1);
  assert(at(4).vocal > 0.85 && at(4).harmony < 0.35);
  assert(at(4.45).vocal < 0.16 && at(4.45).harmony > 0.7);
  assert.equal(at(5.4).melody, -1);
  assert.equal(at(5.4).interval, 0);
  for (const key of envelopes) assert(at(5.4)[key] < 0.01, key);
});

test('a short high tick and a presence-band crack excite separate fast envelopes', () => {
  for (const [t, active, other] of [
    [2.8, 'hat', 'fracture'],
    [3.2, 'fracture', 'hat'],
  ]) {
    assert(at(t)[active] > 0.85);
    assert(at(t)[other] < 0.08);
    assert(at(t - 0.025)[active] < 0.05);
    assert(at(t + 0.1)[active] < 0.06);
    assert.equal(at(t).melody, -1);
    assert(at(t).kick < 0.001);
  }
});

test('every new voice survives stereo phase inversion and buffered worklet playback', () => {
  const score = new LiveScore();
  let comparisons = 0;
  const analyzer = createLiveAnalyzer(rate, (frame) => {
    score.push(frame);
    const t = frame.t - 0.217;
    if (t < 0) {
      assert.equal(score.sample(t).melody, -1);
      return;
    }
    const live = score.sample(t);
    const file = at(t);
    for (const key of envelopes) {
      assert(file[key] >= 0 && file[key] <= 1, key);
      assert(Math.abs(file[key] - live[key]) < 1e-5, key + ' at ' + t);
    }
    for (const key of ['melody', 'interval']) {
      assert(Number.isInteger(file[key]));
      assert.equal(file[key], live[key], key + ' at ' + t);
    }
    comparisons++;
  });
  for (let i = 0; i < channels[0].length; i += 128)
    analyzer.push(channels.map((c) => c.subarray(i, i + 128)));
  assert(comparisons > 520);
});
