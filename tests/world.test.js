import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createLiveAnalyzer } from '../src/audio/analyzer.js';
import { analyzeMusic } from '../src/audio/file.js';
import { fileScore, LiveScore } from '../src/audio/score.js';
import { World, prepareWorld } from '../src/world.js';

const rate = 16000;
const a = [60, 64, 67, 72, 62, 69, 65, 71, 67, 64, 69, 62, 71, 67, 65, 72];
const b = [...a].reverse();

// Stereo lets the test compare the percussion sample-for-sample. The other
// channel plays the same pitches and envelopes in two different orders.
function recording(phrases) {
  const lead = new Float32Array(phrases.length * 8 * rate);
  const drums = lead.slice();
  const wave = (hz, t) => Math.sin(2 * Math.PI * hz * t);
  for (const [i, midi] of phrases.flat().entries()) {
    const hz = 440 * 2 ** ((midi - 69) / 12);
    for (let j = 0; j < rate / 2; j++) {
      const t = j / rate;
      const k = (rate / 2) * i + j;
      lead[k] = 0.29 * wave(hz, t) * Math.exp(-3 * t);
      drums[k] = 0.56 * Math.exp(-19 * t) * wave(57, t);
      if (i % 2) drums[k] += 0.2 * Math.exp(-32 * t) * (wave(1850, t) + wave(3400, t));
    }
  }
  return [lead, drums];
}
const pcm = recording([a, b, a]);
const map = analyzeMusic(pcm, rate);
const file = (score) => ({ mode: 'file', score });
const at = (world, audio, t) => world.sample(fileScore(audio.score, t), audio);
const channel = (site, index) => site.notes.filter((_, i) => i % 4 === index);

test('reordering the same pitches changes terrain with identical percussion and tempo', () => {
  const reversed = recording([b, a, b]);
  assert.deepEqual(reversed[1], pcm[1]);
  const other = analyzeMusic(reversed, rate);
  assert.equal(map.bpm, 120);
  assert.equal(other.bpm, map.bpm);
  assert.equal(map.events.length, 48);
  assert.deepEqual(other.events, map.events);
  const first = at(new World(), file(map), 7.95);
  const second = at(new World(), file(other), 7.95);
  assert.notEqual(first.seed, second.seed);
  const reliefA = channel(first, 0);
  const reliefB = channel(second, 0);
  // The first and last notes trade octaves. The middle pair holds the
  // same 62 -> 69 interval in both takes, so its elevation should match.
  assert(reliefA[0] < reliefB[0] - 0.5);
  assert(reliefA[15] > reliefB[15] + 0.5);
  assert(Math.abs(reliefA[5] - reliefB[5]) < 0.01);
});

test('frame skips, seeking, and repeated analysis replay every stored edit', () => {
  const audio = file(map);
  const visits = prepareWorld(map);
  assert.equal(visits.length, 3);
  const normal = new World(),
    scrub = new World(),
    replay = new World();
  const fresh = file(analyzeMusic(pcm, rate));
  const expected = [];
  for (let i = 0; i < 24 * 60; i++) {
    const sample = at(normal, audio, i / 60);
    if (i % 13 === 0) expected.push([i / 60, structuredClone(sample)]);
  }
  for (const [i, [time, site]] of expected.reverse().entries()) {
    if (i % 7 === 0) scrub.reset();
    assert.deepEqual(at(scrub, audio, time), site);
    assert.deepEqual(at(replay, fresh, time), site);
    assert.deepEqual(at(replay, fresh, time), site);
  }
  const before = at(normal, audio, 7.95);
  const bridge = at(normal, audio, 12);
  const back = at(normal, audio, visits[2].t);
  assert.notEqual(bridge.id, before.id);
  assert.equal(before.id, back.id);
  assert.equal(before.seed, back.seed);
  assert.equal(back.visits, 2);
  assert(before.scar > 0);
  assert.equal(back.scar, before.scar);
  assert.deepEqual(channel(back, 2), channel(before, 2));
  assert(at(normal, audio, 23.95).scar > back.scar);
  assert.equal(at(normal, audio, 0.25).scar, 0);
});

test('a distant return never reveals damage that has not happened yet', () => {
  const world = new World(),
    audio = file(map);
  const future = prepareWorld(map)[2].t;
  for (const t of [0.2, 1.8, 5.45, 9.5]) {
    const here = at(world, audio, t);
    const visible = world.region(audio, future, t, here);
    const observed = at(world, audio, t < 8 ? t : future);
    assert.equal(visible.seed, observed.seed);
    assert(visible.scar <= observed.scar + 1e-6, 'future scar previewed at ' + t);
    assert(visible.growth <= observed.growth + 1e-6, 'future growth previewed at ' + t);
    const cracks = channel(observed, 2);
    assert(channel(visible, 2).every((v, i) => v <= cracks[i] + 1e-6));
  }
});

// Both renderers see precisely the same worklet stream. One normally draws
// every 10 ms, the other skips as much as 1.71 s of video between updates.
function playTab(channels, sampleRate, times, buffered = true) {
  const full = new World(),
    sparse = new World();
  const score = new LiveScore();
  const audio = { mode: 'tab', buffered, score };
  const lag = buffered ? 0.22 : 0;
  const picked = [];
  let n = 0;
  createLiveAnalyzer(sampleRate, (frame) => {
    score.push(frame);
    const target = times[picked.length];
    const capture = frame.t - lag + 1e-6 >= target;
    const f = score.sample(capture ? target : frame.t - lag);
    const now = full.sample(f, audio, f.form);
    if (++n % 171 === 0 || capture) {
      const late = sparse.sample(f, audio, f.form);
      assert.deepEqual(late, now, 'tab state diverged at ' + f.t);
      const before = structuredClone(late);
      assert.deepEqual(sparse.sample(f, audio, f.form), before);
      if (capture) picked.push(before);
    }
  }).push(channels);
  assert.equal(picked.length, times.length);
  return picked;
}

test('live recognition recalls the first site and keeps it through the final bar', () => {
  const [first, bridge, back, last] = playTab(pcm, rate, [7.75, 15.75, 18.5, 23.65]);
  assert.notEqual(first.id, bridge.id);
  assert.equal(first.id, back.id);
  assert.equal(first.seed, back.seed);
  assert.equal(back.visits, 2);
  assert(back.scar >= first.scar && first.scar > 0);
  assert.equal(last.id, back.id, 'the last bar of A is not the first bar of B');
  assert(last.scar > back.scar);
});

test('Perihelion revisits the same damaged landmark through file and tab analysis', (t) => {
  let bytes;
  try {
    bytes = execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-i',
        fileURLToPath(new URL('../public/audio/perihelion.mp3', import.meta.url)),
        '-ar',
        '48000',
        '-ac',
        '2',
        '-f',
        'f32le',
        'pipe:1',
      ],
      { maxBuffer: 64e6 },
    );
  } catch (error) {
    if (error.code === 'ENOENT') return t.skip('FFmpeg is required to decode the demo MP3');
    throw error;
  }
  const raw = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
  const channels = [new Float32Array(raw.length / 2), new Float32Array(raw.length / 2)];
  for (let i = 0; i < raw.length; i++) channels[i % 2][i >> 1] = raw[i];
  const score = analyzeMusic(channels, 48000);
  const drops = score.events.filter((e) => e.drop > 0.45);
  assert.equal(drops.length, 2);
  const world = new World(),
    audio = file(score);
  const [start, again] = drops.map((e) => at(world, audio, e.time));
  assert.equal(again.id, start.id);
  assert.equal(again.seed, start.seed);
  assert.equal(again.visits, start.visits + 1);
  assert.equal(start.scar, 0);
  assert(again.scar > 0.1);
  const end = at(world, audio, drops[1].time + 7);
  assert(end.scar > again.scar);
  assert.deepEqual(at(world, audio, drops[0].time), start);
  const [arrival, a, returnEdge, b] = playTab(
    channels,
    48000,
    drops.flatMap((e) => [e.time, e.time + 2.5]),
  );
  assert.equal(arrival.first, drops[0].time);
  assert.equal(returnEdge.first, drops[1].time);
  assert.equal(arrival.id, returnEdge.id);
  assert.equal(arrival.id, a.id);
  assert.equal(a.id, b.id);
  assert.equal(a.seed, b.seed);
  assert(returnEdge.visits > arrival.visits && returnEdge.scar >= a.scar);
  assert(b.scar > returnEdge.scar);
});

test('a mistaken opening match never writes its scars onto the original site', () => {
  const decoy = [60, 71, 62, 65, ...a.slice(4)];
  const stream = recording([a, b, a, b, decoy, b, a]);
  // Put a sustained pad between releases. The first 500 ms of all three
  // releases are identical. The decoy diverges from the second note onward.
  for (const t of [8, 24, 40]) {
    stream[1].fill(0, t * rate, (t + 8) * rate);
    for (let i = 0; i < 8 * rate; i++)
      stream[0][t * rate + i] = 0.08 * Math.sin((2 * Math.PI * 440 * i) / rate);
  }
  for (const buffered of [true, false]) {
    const [original, guess, confirmed, ambiguous, back] = playTab(
      stream,
      rate,
      [23.95, 32.25, 34.5, 48.25, 50.5],
      buffered,
    );
    assert.equal(original.id, guess.id);
    assert.notEqual(confirmed.id, original.id);
    assert.equal(confirmed.visits, 1);
    assert.equal(ambiguous.visits, 1);
    assert.equal(back.id, original.id);
    assert.equal(back.visits, 2);
    assert(back.scar > original.scar);
  }
});
