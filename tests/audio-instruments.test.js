import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveAnalyzer } from '../src/audio/analyzer.js';
import { analyzeMusic } from '../src/audio/file.js';
import { fileScore, LiveScore } from '../src/audio/score.js';

const rate = 24000;
function arrangement({ bpm, pitch, pan, drums }) {
  const period = 60 / bpm;
  const left = new Float32Array(Math.ceil(rate * 28 * period));
  const right = left.slice();
  for (let i = 0; i < left.length; i++) {
    const t = i / rate,
      beat = Math.floor(t / period),
      age = t - beat * period;
    const note = 0.064 * Math.sin(2 * Math.PI * pitch * t);
    // A bright short tick keeps time through the eight-beat absence of bass.
    let attack = 0.31 * Math.exp(-45 * age) * Math.sin(2 * Math.PI * 6750 * age);
    if (drums && (beat < 12 || beat >= 20)) {
      const phase = 54 * age + 1.8 * (1 - Math.exp(-65 * age));
      attack += 0.66 * Math.exp(-16 * age) * Math.sin(2 * Math.PI * phase);
    }
    left[i] = note * (1 - pan) + attack;
    right[i] = note * (1 + pan) - attack;
  }
  return [left, right];
}

test('the same pulse train writes different harmony, stereo position and drum weight', () => {
  for (const song of [
    { bpm: 100, pitch: 261.6256, pan: -0.8, drums: true, note: 0 },
    { bpm: 150, pitch: 440, pan: 0.8, drums: false, note: 9 },
  ]) {
    const channels = arrangement(song),
      map = analyzeMusic(channels, rate);
    const at = (beat) => fileScore(map, (beat * 60) / song.bpm);
    assert.equal(map.bpm, song.bpm);
    const mid = at(16);
    assert.equal(mid.pitch, song.note);
    assert(mid.chroma[song.note] > 0.99 && mid.tone > 0.7);
    assert(mid.pan * Math.sign(song.pan) > 0.7);
    assert(mid.air > 0.8 && mid.hit < 0.2 && mid.kick < 0.1);
    assert.equal(mid.beatIndex, 16);
    assert.equal(mid.phrase, 1);
    assert(mid.barPhase < 0.01);
    if (song.drums) {
      assert.equal(mid.section, 'breakdown');
      assert(mid.momentum < at(8).momentum / 2);
      const back = at(20);
      assert.equal(back.section, 'drop');
      assert(back.downbeat > 0.8 && back.drop > 0.8 && back.hit > 0.8);
      assert(at(21).drop < back.drop && at(24).drop === 0);
      assert.deepEqual(mid, at(16), 'seeking must recover the same score');
    } else {
      assert.equal(mid.section, 'groove');
      assert(!map.events.some((e) => e.drop));
      assert(at(20).hit < 0.2);
    }
    const score = new LiveScore();
    const analyzer = createLiveAnalyzer(rate, (f) => score.push(f));
    const t = (20 * 60) / song.bpm;
    analyzer.push(channels.map((c) => c.subarray(0, Math.round(rate * (t + 0.22)))));
    for (const key of ['pulse', 'momentum', 'drop', 'kick', 'pan', 'hue', 'build'])
      assert(Math.abs(score.sample(t)[key] - at(20)[key]) < 1e-5, key);
    assert.equal(score.sample(t).section, at(20).section);
    if (!song.drums) assert(score.sample(t, t).hit < 0.2, 'direct predictions must respect the timbre');
  }
});

test('opposite phase preserves a three-note chord and silence clears tonal energy', () => {
  const pcm = Float32Array.from({ length: 3 * rate }, (_, i) =>
    i >= 1.5 * rate
      ? 0
      : [261.6256, 329.6276, 391.9954].reduce(
          (sum, hz) => sum + 0.14 * Math.sin((2 * Math.PI * hz * i) / rate),
          0,
        ),
  );
  const map = analyzeMusic([pcm, pcm.map((v) => -v)], rate);
  const chord = fileScore(map, 1.2);
  assert(Math.abs(chord.pan) < 0.01);
  for (let j = 0; j < 12; j++)
    assert([0, 4, 7].includes(j) ? chord.chroma[j] > 0.65 : chord.chroma[j] < 0.25, 'class ' + j);
  const silent = fileScore(map, 2.9);
  assert.equal(silent.pitch, -1);
  assert.equal(silent.section, 'silence');
  assert.equal(silent.hit, 0);
  assert.equal(silent.tone, 0);
});
