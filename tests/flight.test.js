import test from 'node:test';
import assert from 'node:assert/strict';
import { Flight, prepareFlight } from '../src/flight.js';
import { analyzeMusic } from '../src/audio/file.js';
import { fileScore } from '../src/audio/score.js';

const rate = 16000;
function recording(padding = 0) {
  const pcm = new Float32Array((padding + 42) * rate);
  for (let i = 0; i < 84; i++) {
    const f = [220, 277, 330, 369, 440, 330, 293, 246][(i + Math.floor(i / 24)) % 8];
    const at = Math.round((padding + 0.5 * i) * rate);
    for (let j = 0; j < rate / 2; j++) {
      const t = j / rate;
      const kick = i >= 24 && i < 32 ? 0 : 0.6 * Math.exp(-21 * t) * Math.sin(2 * Math.PI * 57 * t);
      pcm[at + j] = 0.25 * Math.sin(2 * Math.PI * f * t) * Math.exp(-4 * t) + kick;
    }
  }
  return analyzeMusic([pcm], rate);
}
const map = recording();
const player = { mode: 'file', score: map };
function render(fl, t, audio = player, dt = 1 / 60) {
  const f = fileScore(audio.score, t);
  fl.update(f, audio);
  const s = fl.pack(f, 1.6, dt, false, 0, 1, 50000, 1800000, [0, 0, 0]);
  // pack reuses its uniform buffer. The RenderPass delta is intentionally
  // external. All other words including phase, hue and history must agree.
  const data = s.data.slice();
  data[1] = 0;
  return { ...s, data };
}

test('arbitrary seeks, scrubbing with UI resets and dropped frames restore uninterrupted flight', async () => {
  await prepareFlight(map);
  const normal = new Flight(),
    slow = new Flight(),
    scrub = new Flight();
  const times = [0, 0.021, 2.009, 2.01, 2.011, 7.824, 15.975, 16.002, 27.2375, 39.961, 41.999, 42];
  const expected = [];
  let i = 0;
  for (const t of times) {
    while (i / 73 < t) render(normal, i++ / 73, player, 1 / 73);
    const frame = render(normal, t);
    expected.push(frame);
    assert.deepEqual(render(slow, t, player, 0.058), frame);
    assert(frame.data.every(Number.isFinite));
  }
  assert(expected.at(-1).idx > 6);
  let work = 0;
  const integrate = scrub.integrate.bind(scrub);
  scrub.integrate = (...args) => {
    work++;
    integrate(...args);
  };
  for (const i of [9, 0, 11, 1, 3, 7, 2, 6, 4, 8, 10, 5, 9]) {
    scrub.reset();
    work = 0;
    assert.deepEqual(render(scrub, times[i]), expected[i]);
    assert(work <= 59, 'seek must restore a checkpoint');
    assert.deepEqual(render(scrub, times[i], player, 0.04), expected[i], 'repacking must be pure');
  }
  for (const i of [4, 7, 5, 1, 11, 0, 9]) {
    assert.deepEqual(render(scrub, times[i]), expected[i], 'backwards seek without UI reset');
  }
});

test('fluid and gateway share the subframe trajectory through every simulation tick', () => {
  const fl = new Flight();
  render(fl, 0.5);
  for (let i = 50; i < 880; i += 11) {
    const t = fl.origin + i / 30;
    const left = render(fl, t - 1e-6),
      center = render(fl, t),
      right = render(fl, t + 1e-6);
    for (const s of [left, center, right]) {
      assert.equal(s.data[22], s.data[4 * (14 + 7) + 2]);
      assert.equal(s.fluid.center[2], -s.heroZ);
      assert.equal(s.heroZ, 17 + 26 * s.idx - s.travel);
    }
    const a = (center.travel - left.travel) * 1e6;
    const b = (right.travel - center.travel) * 1e6;
    assert(Math.abs(a - b) < 0.0003, 'travel must join continuously at tick ' + i);
    assert(Math.abs(a - center.data[34]) < 0.0003);
  }
});

test('silent lead-in creates no gateways and preserves the flight relative to the music', async () => {
  const pad = 8.15;
  const padded = { mode: 'file', score: recording(pad) };
  await prepareFlight(padded.score);
  for (const key of ['beats', 'accents', 'events'])
    assert.deepEqual(
      padded.score[key],
      map[key].map((e) => ({ ...e, time: e.time + pad })),
    );
  assert.deepEqual(
    padded.score.motifs,
    map.motifs.map((m) => ({ ...m, t: m.t + pad })),
  );
  const a = new Flight(),
    b = new Flight();
  for (const t of [0, 1, 4, 7.5]) {
    assert.equal(render(b, t, padded).travel, 0);
    assert.equal(b.chords.length, 0);
  }
  for (const t of [1.331, 8.85, 15.1, 16.1, 25.49, 39.82]) {
    const l = render(a, t),
      r = render(b, t + pad, padded);
    assert.equal(r.idx, l.idx);
    assert.equal(r.shape.seed, l.shape.seed);
    assert(
      Math.abs(r.travel - l.travel) < 0.001,
      'travel shifted at ' + t + ' by ' + (r.travel - l.travel),
    );
  }
});

test('the prepass is cancellable and a cancelled score does not poison later loading', async () => {
  const other = { ...map };
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(prepareFlight(other, controller.signal), { name: 'AbortError' });
  await prepareFlight(other);
  assert.deepEqual(
    render(new Flight(), 37.147, { mode: 'file', score: other }),
    render(new Flight(), 37.147),
  );
});
