import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { scoreKey } from '../tools/score-key.mjs';
import { unpackScore } from '../src/audio/demo.js';
import { fileScore } from '../src/audio/score.js';
import {
  Budget,
  Cadence,
  FluidClock,
  memoryTier,
  surfaceRect,
  upcomingImpact,
} from '../src/performance.js';

test('render cadence tracks display time across refresh rates, stalls and cap changes', () => {
  for (const display of [60, 90, 120, 144])
    for (const rate of [0, 30, 60, 120]) {
      const clock = new Cadence();
      let draws = 0;
      for (let i = 0; i < display * 4; i++) if (clock.due((i * 1000) / display, rate)) draws++;
      assert.equal(draws, Math.min(rate || display, display) * 4);
      assert(clock.due(9000, 30));
      assert(!clock.due(9001, 30));
      assert(clock.due(9002, 60));
    }
});
test('anticipation uses buffered evidence only and holds room for an upcoming release', () => {
  const audio = {
    mode: 'tab',
    score: {
      events: [
        { time: 1, drop: 1 },
        { time: 4, kick: 1 },
      ],
    },
  };
  assert.equal(upcomingImpact(audio, 0.91), 0);
  audio.buffered = true;
  assert.equal(upcomingImpact(audio, 0.91), 1);
  assert.equal(upcomingImpact(audio, 1.2), 0);
  assert.equal(upcomingImpact({ ...audio, mode: 'file', buffered: false }, 3.94), 0.42);
  const usual = new Budget(),
    release = new Budget();
  for (let i = 0; i < 24; i++) {
    const stats = { timeQueries: true, ms: 8.3, gpuSamples: i };
    usual.update(1 / 60, stats, 0, 0);
    release.update(1 / 60, stats, 0, 1);
  }
  assert(release.count < usual.count);
  assert.equal(release.scale, 1);
});
test('adaptive resolution is a last resort and recovers before growing the point budget', () => {
  const b = new Budget();
  for (let i = 0; i < 300; i++) b.update(1 / 60, { timeQueries: false }, 0, 0);
  assert.equal(b.scale, 1);
  assert(b.count >= 4000000);
  for (let i = 0; i < 250; i++)
    b.update(1 / 60, { timeQueries: true, ms: 22, gpuSamples: i }, 120, 0);
  assert(b.count >= 450000 && b.scale < 1 && b.scale >= 0.57);
  for (let i = 0; i < 1500; i++)
    b.update(1 / 60, { timeQueries: true, ms: 3, gpuSamples: i }, 60, 0);
  assert.equal(b.scale, 1);
  assert.equal(b.count, 8000000);
});
test('distant liquid coalesces steps without delaying impacts or mixing sites', () => {
  const c = new FluidClock(),
    dt = 1 / 120;
  assert.equal(c.step(dt, 1, true), dt);
  assert.equal(c.step(dt, 1, true), null);
  assert.equal(c.step(dt, 1, false), 2 * dt);
  assert.equal(c.step(dt, 1, true), null);
  assert.equal(c.step(dt, 2, true), dt);
  assert.equal(c.step(1 / 60, 2, true), 1 / 60);
});
test('water bounds contain the projected surface at different depths and angles', () => {
  const lens = new Float32Array(18);
  lens.set([2, 1, -12, 0.05, 3, 0, 1, 0, 0, 2, 0, 0, -1, 0, 3, 0, 1, 0.6]);
  const [x, y, w, h] = surfaceRect(lens, 1000, 600);
  assert(w * h < 600000);
  for (let i = 0; i < 1000; i++) {
    const b = (2 * i) / 999 - 1,
      r = Math.sqrt(1 - b * b),
      a = r * Math.cos(i),
      c = r * Math.sin(i);
    const depth = 12 + a - 3 * c;
    const px = 500 + (500 * (2 + 3 * a + c)) / depth,
      py = 300 - (500 * (1 + 2 * b)) / depth;
    assert(px >= x && px < x + w && py >= y && py < y + h);
  }
  lens[0] = -100;
  assert.equal(surfaceRect(lens, 1000, 600), null);
  lens[0] = 0;
  lens[2] = -1;
  assert.deepEqual(surfaceRect(lens, 1000, 600), [0, 0, 1000, 600]);
  lens[2] = 10;
  assert.equal(surfaceRect(lens, 1000, 600), null);
});
test('memory policy caps dormant worlds on smaller machines', () => {
  assert.deepEqual(memoryTier({ deviceMemory: 4, hardwareConcurrency: 12 }), {
    tiles: 8,
    water: 3,
  });
  assert.deepEqual(memoryTier({ hardwareConcurrency: 8 }), { tiles: 20, water: 5 });
  assert.deepEqual(memoryTier({ hardwareConcurrency: 16 }), { tiles: 40, water: 8 });
});
test('the shipped score matches the current analyzer and keeps sub-frame events intact', async () => {
  const data = gunzipSync(await readFile('public/audio/' + (await scoreKey()) + '.score'));
  const bytes = Uint8Array.from(data).buffer;
  const map = unpackScore(bytes);
  assert.equal(map.source, 'precomputed');
  assert.equal(map.frameCount, 9000);
  assert(map.events.some((e) => Math.abs(e.time * 100 - Math.round(e.time * 100)) > 0.05));
  for (const t of [0, 5, 30, 60, 89.9]) {
    const f = fileScore(map, t);
    assert.equal(f.t, t);
    assert(Number.isFinite(f.kick + f.level + f.harmony + f.chroma[3]));
  }
  assert.throws(() => unpackScore(bytes.slice(0, -9)));
});
