import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveAnalyzer } from '../src/audio/analyzer.js';
import { analyzeMusic } from '../src/audio/file.js';
import { LiveScore, fileScore } from '../src/audio/score.js';
import { Flight, prepareFlight } from '../src/flight.js';
import { liveLeg, liveAt, plane, planCourse } from '../src/course.js';

// Two repeating drum patterns, each with eight beats of pitched breakdown.
// The recording contains no event list, bar or drop metadata.
const rate = 16000;
const pcm = Float32Array.from({ length: rate * 35 }, (_, i) => {
  const t = i / rate,
    beat = Math.floor(t * 2),
    age = t - beat * 0.5;
  if (t >= 29) return 0;
  const bass =
    beat % 24 < 16
      ? 0.57 *
        Math.exp(-14 * age) *
        Math.sin(2 * Math.PI * (53 * age + 2 * (1 - Math.exp(-70 * age))))
      : 0;
  const note = [220, 277, 330, 440][beat % 4];
  return (
    bass +
    0.08 * Math.cos(2 * Math.PI * note * t) +
    0.09 * Math.exp(-60 * age) * Math.sin(2 * Math.PI * 5900 * age)
  );
});
const map = analyzeMusic([pcm], rate);
const file = { mode: 'file', score: map };
const drops = map.events.filter((e) => e.drop > 0.45);
function render(fl, t, player = file) {
  const f = player.mode === 'file' ? fileScore(map, t) : player.score.sample(t);
  fl.update(f, player);
  return fl.pack(f, 16 / 9, 1 / 60, false, 0, 1, 3000, 4000000, [0, 0, 0]);
}

test('actual plane changes index on the detected drop, even between integration ticks', async () => {
  await prepareFlight(map);
  assert.equal(drops.length, 2);
  const fl = new Flight();
  for (const e of drops) {
    const previous = render(fl, e.time - 0.00001);
    const now = render(fl, e.time);
    const later = render(fl, e.time + 0.00001);
    assert.equal(previous.crossingTime, e.time);
    assert.equal(now.lastCrossing, e.time);
    assert.equal(now.gateTimes[0], e.time);
    assert.equal(now.idx, previous.idx + 1);
    assert.equal(now.travel, plane(previous.idx));
    assert.equal(now.shape.motif, previous.shape.motif);
    assert(Math.abs(previous.data[34] - later.data[34]) < 0.004);
    assert(Math.abs(previous.camera[0] - later.camera[0]) < 0.001);
    assert(now.camera.every(Number.isFinite));
  }
  const a = render(fl, drops[0].time + 0.75),
    b = render(fl, drops[1].time + 0.75);
  assert.equal(a.shape.motif, b.shape.motif);
  assert.notDeepEqual(a.camera, b.camera);
});

test('pressure fronts are causal, overlap and survive seeking without 30 Hz quantization', () => {
  const fl = new Flight();
  const kicks = map.events.filter((e) => e.kick > 0.5);
  for (const e of kicks) {
    const a = render(fl, e.time - 0.0001);
    assert(!a.waves[1] || a.waves[0] > 0.1);
    const b = render(fl, e.time);
    assert.equal(b.waves[0], 0);
    assert(b.waves[1] >= e.kick - 1e-6);
    assert(Math.abs(b.waves[2]) < 0.0001);
  }
  const all = render(fl, kicks[8].time + 0.007);
  for (let j = 0; j < 5; j++) {
    assert(all.waves[4 * j + 1] > 0.5);
    assert(Math.abs(all.waves[4 * j] - (kicks[8].time + 0.007 - kicks[8 - j].time)) < 1e-6);
  }
  assert.deepEqual(render(new Flight(), kicks[8].time + 0.007).waves, all.waves);
});

test('course stays monotonic at all joins and stops in a sustained rest', () => {
  const course = planCourse(map);
  let last = 0;
  for (let i = 0; i <= 35000; i++) {
    const p = course.at(i / 1000);
    assert(p.distance >= last && p.speed >= 0);
    last = p.distance;
  }
  assert.equal(course.at(33).speed, 0);
  assert.equal(course.at(32).distance, course.at(34).distance);
});

test('buffered live input stages a reachable drop and crosses on its measured edge', () => {
  const score = new LiveScore();
  const analyzer = createLiveAnalyzer(rate, (f) => score.push(f));
  const fl = new Flight();
  const player = { mode: 'tab', score, buffered: true };
  let cursor = 0,
    last = 0;
  const observed = [];
  for (let i = 0; i < 28 * 60; i++) {
    const t = i / 60;
    const to = Math.round((t + 0.22) * rate);
    analyzer.push([pcm.subarray(cursor, to)]);
    cursor = to;
    const s = render(fl, t, player);
    assert(s.travel >= last && s.travel - last < 0.75);
    last = s.travel;
    if (s.lastCrossing >= 0 && s.lastCrossing !== observed.at(-1)) observed.push(s.lastCrossing);
  }
  for (const e of drops) assert(observed.includes(e.time), JSON.stringify(observed));
});

test('changing a direct tab forecast joins the existing path at its current velocity', () => {
  const state = { distance: 1, speed: 6, lastSound: 0 };
  const f = { t: 0, bpm: 120, confidence: 1, beatPosition: 0, breakdown: 0, build: 0, energy: 0.7 };
  const score = { forecasts: [{ time: 0.5, period: 0.5, weight: 0.99 }] };
  const first = liveLeg(state, f, score, 0.05);
  assert.equal(first.end, 1.95);
  const p = liveAt(first, 0.4);
  score.forecasts[0].time += 0.021;
  const revised = liveLeg(
    { ...state, ...p, lastSound: 0.4, leg: first },
    { ...f, t: 0.4 },
    score,
    0.05,
  );
  assert.deepEqual(liveAt(revised, 0.4), p);
  assert(Math.abs(revised.end - 1.971) < 1e-6);
  assert.equal(liveAt(revised, revised.end).distance, 17);
});

test('a rest before a drop cannot advance the crossing to the start of the rest', () => {
  const silence = { ...map, level: map.level.slice(), energy: map.energy.slice() };
  const t = drops[0].time;
  for (let i = 0; i < silence.frameCount; i++) {
    const at = (i + 1) / silence.fps;
    if (at > t - 2 && at < t) silence.level[i] = silence.energy[i] = 0;
  }
  const course = planCourse(silence);
  const goal = course.gates.find((g) => g.drop);
  assert.equal(course.at(t - 1.2).distance, course.at(t - 0.5).distance);
  assert(course.at(t - 0.001).distance < goal.distance);
  assert.equal(course.at(t).distance, goal.distance);
});
