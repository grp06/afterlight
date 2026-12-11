import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { scoreKey } from '../tools/score-key.mjs';
import { unpackScore } from '../src/audio/demo.js';
import { fileScore } from '../src/audio/score.js';
import { Flight, prepareFlight } from '../src/flight.js';
import { Stage, words } from '../src/stage.js';
import { World, prepareWorld } from '../src/world.js';

const raw = await readFile('public/audio/' + (await scoreKey()) + '.score');
const score = unpackScore(Uint8Array.from(gunzipSync(raw)).buffer);
const audio = { mode: 'file', score };
await prepareFlight(score);
const places = prepareWorld(score);
const drops = score.events.filter((e) => e.drop > 0.45);
function render(t, flight = new Flight()) {
  const f = fileScore(score, t);
  flight.update(f, audio);
  const s = flight.pack(f, 16 / 9, 1 / 60, false, 0, 1, 56000, 4000000, [0, 0, 0]);
  const world = new World();
  const place = world.sample(f, audio, flight.dna);
  const regions = s.gateTimes.map((at) => world.region(audio, at, t, place));
  const data = new Float32Array(words);
  data.set(s.data);
  new Stage().pack(data, s, f, place, 0, regions, { layer: () => 0 }, 1 / 60, false);
  assert(data.every(Number.isFinite));
  assert(s.strokes.length <= 32 * 16);
  assert.equal(data[781], s.strokes.length / 16);
  return { data, s, place };
}
test('a release opens on the actual attack, before the next integration tick', () => {
  for (const { time } of drops) {
    const a = render(time - 0.0001),
      b = render(time),
      c = render(time + 0.12);
    assert.equal(a.data[782], -1);
    assert.equal(b.data[782], 0);
    assert(Math.abs(b.s.strokes[3]) < 1e-5);
    assert(b.s.strokes[12] > 0.45);
    assert(c.data[782] >= 0);
    const idx = c.data[782] * 16;
    assert(Math.abs(c.s.strokes[idx + 3] - 0.12) < 1e-5);
    assert(Math.abs(c.s.travel + c.s.strokes[idx + 2] - b.s.travel - b.s.strokes[2]) < 1e-4);
  }
});
test('camera and extrusions reconstruct on a seek with no future births', () => {
  const f = new Flight();
  for (const t of [0, 0.08, 5.21, 12.512, 30.1, 60.75, 17.82, 12.51, 12.63, 89.5]) {
    const a = render(t, f),
      b = render(t);
    assert.deepEqual(a.s.strokes, b.s.strokes);
    assert.deepEqual(a.s.camera, b.s.camera);
    assert(a.place.births.every((x) => x <= t + 0.00001));
    for (let i = 0; i < a.s.strokes.length; i += 16) assert(a.s.strokes[i + 3] >= 0);
  }
});
test('a returning phrase inherits the original construction and damage', () => {
  const [a, b] = drops.map((d) => render(d.time));
  assert.equal(a.place.id, b.place.id);
  assert(a.place.births.every((x) => x === -1));
  assert(b.place.births.some((x) => x >= a.place.first && x < b.place.first));
  assert(b.place.scar > a.place.scar);
  const profiles = places.map((p) => Array.from(p.frames.at(-1).climate));
  for (const i of [0, 1, 2, 3]) {
    const values = profiles.map((v) => v[i]);
    assert(Math.max(...values) - Math.min(...values) > 0.2);
  }
});
test('the same note on a new seed is not forced into a single release template', () => {
  const kinds = new Set();
  for (let j = 1; j <= 20; j++) {
    const world = new World();
    world.enter(0, 0, { seed: j / 21, openness: 0.6, complexity: 0.7 }, true, [], false);
    kinds.add(world.active.kind);
  }
  assert.equal(kinds.size, 4);
});
