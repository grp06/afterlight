// Run npm run dev, then node tests/tab-sync.cjs with full Chromium installed.
// PW can point to a Playwright installation. REPORT and TRACE are optional paths.
// A new browser profile captures only a generated tab. Its output is suppressed
// by the app and the test replaces the delayed monitoring sink with a silent tap.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require(process.env.PW || 'playwright-core');
const url = process.env.AUDIO_TEST_URL || 'http://127.0.0.1:43129/';
const title = 'Afterlight timing fixture ' + process.pid;
const music = process.argv.includes('--song')
  ? fs.readFileSync('public/audio/perihelion.mp3', 'base64')
  : null;
const passages = [
  { start: 0, bpm: 120, count: 16 },
  { start: 11, bpm: 150, count: 20 },
  // Change without a pause. 127 BPM also moves the kick across refresh phases.
  { start: 19, bpm: 127, count: 18 },
];
const first = 0.125;
// Different from the first 54 regular kicks. These are unpredictable to
// the receiver and begin after the last known beat grid has expired.
const free = [29.881, 30.382, 31.079, 31.518, 32.415, 33.018, 33.414, 34.287];

// Runs in a separate tab. Neither the kick schedule nor a time code is ever
// given to the visualizer. Bass, soft hats and a stereo pluck sit under the kick.
async function synthesize({ title, passages, first, free, music }) {
  document.title = title;
  // Chromium must see a painted surface for the picker’s initial video frame,
  // even though the visualizer immediately releases video to keep only sound.
  document.body.innerHTML = '<canvas width="640" height="300"></canvas>';
  const paint = document.querySelector('canvas').getContext('2d');
  function redraw() {
    paint.fillStyle = '#222';
    paint.fillRect(0, 0, 640, 300);
    paint.fillStyle = '#ccc';
    paint.font = '17px sans-serif';
    paint.fillText('Afterlight test source', 32, 75);
    paint.fillRect(32, 120, (performance.now() / 10) % 576, 2);
  }
  redraw();
  setInterval(redraw, 100);
  await new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  await ctx.resume();
  const rate = ctx.sampleRate;
  const buffer = music
    ? await ctx.decodeAudioData(Uint8Array.fromBase64(music).buffer)
    : ctx.createBuffer(2, Math.round(rate * 36), rate);
  if (!music) {
    const left = buffer.getChannelData(0),
      right = buffer.getChannelData(1);
    const tau = 2 * Math.PI;
    let seed = 8712;
    for (const { start, bpm, count } of passages) {
      const beat = 60 / bpm;
      for (let k = 0; k < count; k++) {
        const from = Math.round((start + first + k * beat) * rate);
        const note = [220, 329.6276, 293.6648, 261.6256][k % 4];
        for (let i = 0; i < beat * rate; i++) {
          const t = i / rate;
          const env = Math.min(1, t * 2200, (beat - t) * 100);
          const noise = (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2147483648 - 1;
          const kick =
            Math.sin(tau * (50 * t + 2.35 * (1 - Math.exp(-56 * t)))) * Math.exp(-13 * t);
          const hat = noise * Math.exp(-95 * (t % (beat / 2)));
          const bass = Math.sin(((tau * note) / 4) * t) * Math.exp(-5 * t) * Math.min(1, 7 * t);
          const lead = Math.exp(-5 * t) * Math.min(1, 24 * t);
          const x = 0.045 * env * (kick + 0.1 * hat + 0.45 * bass);
          left[from + i] += x + 0.004 * env * lead * Math.sin(tau * note * t);
          right[from + i] += x + 0.004 * env * lead * Math.sin(tau * note * 1.005 * t);
        }
      }
    }
    for (const t of free) {
      const start = Math.round(t * rate);
      for (let i = 0; i < 0.23 * rate; i++) {
        const x = i / rate;
        const tone =
          0.049 * Math.exp(-20 * x) * Math.sin(tau * (55 * x + 2.2 * (1 - Math.exp(-68 * x))));
        left[start + i] = right[start + i] = tone;
      }
    }
  }
  window.schedule = () => {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    const start = ctx.currentTime + 0.65;
    source.start(start, 0, music ? 66 : buffer.duration);
    // Use the source clock only to know when the test track has finished.
    window.finished = new Promise((resolve) => (source.onended = () => resolve(true)));
    return { rate, latencyMs: Math.round(ctx.outputLatency * 1000) };
  };
}

function instrument() {
  const delay = AudioContext.prototype.createDelay;
  AudioContext.prototype.createDelay = function (...args) {
    return (window.testDelay = delay.apply(this, args));
  };
  const capture = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getDisplayMedia = async (options) => {
    const stream = await capture(options);
    window.testTracks = stream.getTracks();
    return stream;
  };

  // Register the adapter actually used by the tested page, not a second probe.
  const requestDevice = GPUAdapter.prototype.requestDevice;
  const gpu = (window.testGpu = { errors: [], samples: [], submits: 0, observing: false });
  GPUAdapter.prototype.requestDevice = async function (...args) {
    const { vendor, architecture, description, isFallbackAdapter } = this.info;
    gpu.adapter = { vendor, architecture, description, isFallbackAdapter };
    const device = await requestDevice.apply(this, args);
    device.addEventListener('uncapturederror', (e) => gpu.errors.push(e.error.message));
    device.lost.then((info) => gpu.errors.push('Device lost ' + info.message));
    return device;
  };

  // Observe the actual Score uniform upload. WebGPU offsets within a typed
  // array are in elements, whereas the destination offset is always in bytes.
  const write = GPUQueue.prototype.writeBuffer;
  const submit = GPUQueue.prototype.submit;
  let pending = null;
  GPUQueue.prototype.writeBuffer = function (buffer, dest, data, offset = 0, size) {
    const result = write.apply(this, arguments);
    if (gpu.observing && buffer.label === 'Score' && dest === 0) {
      const step = data.BYTES_PER_ELEMENT || 1;
      const start = (data.byteOffset || 0) + offset * step;
      const length = size == null ? data.byteLength - offset * step : size * step;
      if (length >= 24) {
        const bytes = new DataView(data.buffer || data, start, length);
        pending = {
          scoreTime: bytes.getFloat32(0, true),
          hit: bytes.getFloat32(16, true),
          kick: bytes.getFloat32(20, true),
        };
      }
    }
    return result;
  };
  GPUQueue.prototype.submit = function (...args) {
    const result = submit.apply(this, args);
    gpu.submits++;
    gpu.queue = this;
    if (pending) {
      const frame = pending;
      pending = null;
      frame.submitted = performance.timeOrigin + performance.now();
      // The app completes its stats update in the submitting animation callback.
      queueMicrotask(() => {
        const {
          frames,
          gpu: active,
          hit,
          kick,
          place,
          visits,
          scar,
          growth,
          restored,
          gate,
          gateZ,
          travel,
          tile,
        } = window.afterlight.stats;
        Object.assign(frame, { place, visits, scar, growth, restored, gate, gateZ, travel, tile });
        Object.assign(frame, { frames, active, statHit: hit, statKick: kick });
      });
      // Requesting from inside the submit callback avoids an extra refresh
      // caused by the relative ordering of two separate animation loops.
      requestAnimationFrame(() => {
        frame.at = performance.timeOrigin + performance.now();
        gpu.samples.push(frame);
      });
    }
    return result;
  };
}

async function probeOutput(captureSong) {
  const ctx = window.testDelay.context;
  await ctx.audioWorklet.addModule(
    'data:text/javascript,' +
      encodeURIComponent(`
    class Tap extends AudioWorkletProcessor {
      process([channels]) {
        const x=channels[0];
        if (x && ${!!captureSong}) {
          if (!this.block) {
            this.block=new Float32Array(2048);
            this.from=currentFrame;
            this.i=0;
          }
          this.block.set(x,this.i);
          this.i+=x.length;
          if(this.i===this.block.length){
            this.port.postMessage({from:this.from,block:this.block},[this.block.buffer]);
            this.block=null;
          }
        }
        if (x) for(let i=0;i<x.length;i++) {
          const t=(currentFrame+i)/sampleRate;
          if (Math.abs(x[i])>.016 && (!this.last || t-this.last>.32)) {
            this.last=t;
            this.port.postMessage(t);
          }
        }
        return true;
      }
    }
    registerProcessor('test-tap',Tap)`),
  );
  const probe = new AudioWorkletNode(ctx, 'test-tap');
  window.testPulses = [];
  window.testBlocks = [];
  probe.port.onmessage = (e) => {
    if (typeof e.data === 'number') window.testPulses.push(e.data);
    else window.testBlocks.push(e.data);
  };
  window.testDelay.disconnect(ctx.destination);
  window.testDelay.connect(probe);
  probe.connect(ctx.destination); // This processor emits only silence.
  window.testStamps = [];
  window.testSampler = setInterval(() => {
    const { contextTime: t, performanceTime } = ctx.getOutputTimestamp();
    const at = performance.timeOrigin + performanceTime;
    if (
      performanceTime > 0 &&
      (!testStamps.length || (at > testStamps.at(-1).at && t > testStamps.at(-1).t))
    )
      testStamps.push({ at, t });
  }, 75);
}

function quantile(arr, q) {
  const a = [...arr].sort((x, y) => x - y);
  if (!a.length) return null;
  return q === 0.5
    ? (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2
    : a[Math.max(0, Math.ceil(a.length * q) - 1)];
}

const round = (x) => Math.round(x * 100) / 100;
function summary(errors) {
  const signed = errors.filter(Number.isFinite);
  const abs = signed.map(Math.abs);
  return {
    expected: errors.length,
    matched: signed.length,
    medianSignedMs: quantile(signed, 0.5),
    medianAbsMs: quantile(abs, 0.5),
    p95AbsMs: quantile(abs, 0.95),
    maxAbsMs: quantile(abs, 1),
    errorsMs: errors,
  };
}

function measure({ samples, stamps, pulses }) {
  const scheduled = passages
    .flatMap(({ start, bpm, count }) =>
      Array.from({ length: count }, (_, i) => start + first + (i * 60) / bpm),
    )
    .concat(free);
  assert.equal(pulses.length, scheduled.length, 'Unexpected number of attacks at delayed output');
  assert(stamps.length > 2, 'Missing Web Audio output timestamps');
  assert(samples.length > 100, 'Missing submitted Score uniforms');
  const origin = pulses[0] - first;
  const kicks = pulses.map((t, i) => {
    const relative = t - origin;
    assert(Math.abs(relative - scheduled[i]) < 0.08, 'Unexpected audio attack at ' + relative);
    return relative;
  });

  // Convert the monotonic browser refresh estimate to the monitor's audio
  // clock. Exclude unbracketed endpoints rather than extrapolating them.
  let i = 1;
  const frames = samples.filter((s) => s.at >= stamps[0].at && s.at <= stamps.at(-1).at);
  for (const s of frames) {
    while (i < stamps.length - 1 && stamps[i].at < s.at) i++;
    const a = stamps[i - 1],
      b = stamps[i];
    s.t = a.t - origin + ((b.t - a.t) * (s.at - a.at)) / (b.at - a.at);
  }
  const during = (lo, hi) => frames.filter((s) => s.t >= lo && s.t < hi);
  const measured = during(0, 34.7);
  assert(
    measured.length > 100 && measured[0].t < 0.1 && measured.at(-1).t > 34.6,
    'Incomplete browser-clock coverage',
  );
  const silent = during(9.5, 10.95);
  const gaps = measured.slice(1).map((f, i) => f.at - measured[i].at);
  const count = measured.length;
  const elapsed = measured.at(-1).at - measured[0].at;

  function errorsFor(key) {
    return kicks.map((t) => {
      const nearby = during(t - 0.12, t + 0.2);
      if (!nearby.length) return null;
      const peak = nearby.reduce((a, b) => (a[key] > b[key] ? a : b));
      const lower = (s) => s[key] < peak[key] - 0.09;
      if (
        peak[key] <= 0.15 ||
        !during(peak.t - 0.16, peak.t).some(lower) ||
        !during(peak.t, peak.t + 0.19).some(lower)
      )
        return null;
      return round((peak.t - t) * 1000);
    });
  }
  const errors = errorsFor('hit');
  let index = 0;
  const sections = passages.map(({ count, bpm }) => {
    const offsets = errors.slice(index, index + count);
    index += count;
    return { bpm, ...summary(offsets) };
  });
  const unexpected = measured.filter(
    (s, i) =>
      i &&
      i < count - 1 &&
      s.hit > 0.35 &&
      s.hit >= measured[i - 1].hit &&
      s.hit > measured[i + 1].hit &&
      kicks.every((t) => Math.abs(t - s.t) > 0.195),
  );
  return {
    method:
      'Two isolated Chromium tabs. Real getDisplayMedia capture. A silent sample-level AudioWorklet taps the delayed monitor. Score hit and kick uploads are sampled at GPU queue submission and assigned the next animation refresh. Positive errors mean visuals lag. Browser-clock estimate only, excludes physical speaker, panel and compositor delays.',
    measuredFrames: count,
    gpuActiveFrames: measured.filter((f) => f.active).length,
    uniformCoverage: count / (measured.at(-1).frames - measured[0].frames + 1),
    maxUniformDisagreement: Math.max(
      ...measured.map((f) => Math.max(Math.abs(f.hit - f.statHit), Math.abs(f.kick - f.statKick))),
    ),
    fps: round(((count - 1) * 1000) / elapsed),
    intervalMs: {
      median: round(quantile(gaps, 0.5)),
      p95: round(quantile(gaps, 0.95)),
      p99: round(quantile(gaps, 0.99)),
      max: round(Math.max(...gaps)),
    },
    silentFrames: silent.length,
    silentPeak: Math.max(0, ...silent.map((f) => Math.abs(f.hit))),
    unexpectedPulseTimesSec: unexpected.map((s) => round(s.t)),
    allAttacks: summary(errors),
    kickUniform: summary(errorsFor('kick')),
    irregular: summary(errors.slice(index)),
    sections,
  };
}

// The second fixture is a real mix. Locate both choruses in the delayed
// monitor by waveform correlation, independently of the analyzer's clock.
async function matchSong(base64) {
  const rate = window.testDelay.context.sampleRate;
  const decoder = new OfflineAudioContext(2, 1, rate);
  const reference = (
    await decoder.decodeAudioData(Uint8Array.fromBase64(base64).buffer)
  ).getChannelData(0);
  const observed = new Float32Array(testBlocks.at(-1).from + 2048);
  for (const { from, block } of testBlocks) observed.set(block, from);
  return [30, 60].map((second) => {
    const center = Math.round((testPulses[0] + second) * rate);
    const at = second * rate;
    let best = -1,
      start;
    function sweep(mid, radius, step) {
      for (let j = mid - radius; j <= mid + radius; j += step) {
        let xx = 0,
          xy = 0,
          yy = 0;
        for (let k = 0; k < 0.23 * rate; k += 19) {
          const a = reference[at + k],
            b = observed[j + k];
          xx += a * a;
          xy += a * b;
          yy += b * b;
        }
        const cc = xy / Math.sqrt(xx * yy);
        if (cc > best) {
          best = cc;
          start = j;
        }
      }
    }
    // A busy capture process can drop blocks between choruses. Search
    // the longer window too if the nominal location has no clean match.
    sweep(center, Math.round(rate * 0.24), 4);
    sweep(start, 6, 1);
    if (best < 0.9) {
      sweep(center, Math.round(rate * 3), 8);
      sweep(start, 10, 1);
    }
    return { second, t: start / rate, correlation: best };
  });
}
function measureSong({ samples, stamps }, attacks) {
  let j = 1;
  const presented = samples.filter((s) => s.at >= stamps[0].at && s.at <= stamps.at(-1).at);
  const crossings = [];
  let prev;
  for (const f of presented) {
    while (j < stamps.length - 1 && stamps[j].at < f.at) j++;
    const a = stamps[j - 1],
      b = stamps[j];
    f.t = a.t + ((b.t - a.t) * (f.at - a.at)) / (b.at - a.at);
    if (prev && prev.gate !== f.gate && f.travel > prev.travel) {
      crossings.push(prev.t + ((f.t - prev.t) * prev.gateZ) / (f.travel - prev.travel));
    }
    prev = f;
  }
  const nearest = (a, t) => a.reduce((x, y) => (Math.abs(x - t) < Math.abs(y - t) ? x : y));
  return {
    method:
      'Each release located independently by cross-correlating 230 ms of the reference track with the delayed output. Crossing interpolated from adjacent camera positions at the next animation refresh. Excludes downstream speaker and display latency.',
    measuredFrames: presented.length,
    crossings,
    drops: attacks.map(({ t, second, correlation }) => {
      const peak = presented
        .filter((f) => Math.abs(f.t - t) < 0.12)
        .reduce((x, y) => (x.kick > y.kick ? x : y));
      const { place, visits, scar, growth, restored, tile } = presented.find((f) => f.t > t + 2.5);
      return {
        second,
        atOutput: t,
        correlation,
        crossingErrorMs: round((nearest(crossings, t) - t) * 1000),
        kickErrorMs: round((peak.t - t) * 1000),
        place,
        visits,
        scar,
        growth,
        restored,
        tile,
      };
    }),
  };
}

(async () => {
  const browser = await chromium.launch({
    channel: 'chromium',
    // Keep the hardware audio clock. Suppression and the silent tap mute playback.
    ignoreDefaultArgs: ['--mute-audio'],
    args: [
      '--autoplay-policy=no-user-gesture-required',
      '--auto-select-tab-capture-source-by-title=' + title,
      ...(process.platform === 'darwin' ? ['--use-angle=metal'] : []),
    ],
  });
  try {
    const viewport = {
      width: Number(process.env.WIDTH || 1920),
      height: Number(process.env.HEIGHT || 1080),
    };
    const context = await browser.newContext({ viewport, reducedMotion: 'no-preference' });
    const source = await context.newPage();
    const fixture = new URL('/__audio-fixture-' + process.pid, url).href;
    await source.route(fixture, (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><title>' + title + '</title><body></body>',
      }),
    );
    await source.goto(fixture);
    await source.evaluate(synthesize, { title, passages, first, free, music });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (err) => {
      console.error(err.message);
      errors.push(err.message);
    });
    await page.addInitScript(instrument);
    await page.goto(url);
    await page.waitForFunction(() => window.afterlight?.stats?.frames > 2);
    const adapter = await page.evaluate(() => testGpu.adapter);
    assert(
      adapter &&
        adapter.isFallbackAdapter === false &&
        !/swiftshader|llvmpipe|software/i.test(JSON.stringify(adapter)),
      'Expected hardware WebGPU',
    );
    await page.bringToFront();
    assert.equal(await source.title(), title);
    await page.waitForFunction(() => document.visibilityState === 'visible' && document.hasFocus());
    await page.locator('#share').press('Enter');
    try {
      await page.waitForFunction(
        () => window.afterlight.audio.mode === 'tab' && window.testTracks,
        null,
        { timeout: 12500 },
      );
    } catch (error) {
      console.error(
        await page.evaluate(() => ({
          mode: afterlight.audio.mode,
          body: document.body.innerText.slice(0, 500),
          tracks: window.testTracks?.map((t) => [t.kind, t.readyState]),
        })),
      );
      throw error;
    }
    const input = await page.evaluate(() => ({
      buffered: afterlight.audio.buffered,
      delayMs: Math.round(window.testDelay?.delayTime.value * 1000),
      tracks: testTracks
        .filter((t) => t.readyState === 'live')
        .map((t) => ({ kind: t.kind, suppressed: t.getSettings().suppressLocalAudioPlayback })),
    }));
    assert.deepEqual(input, {
      buffered: true,
      delayMs: 220,
      tracks: [{ kind: 'audio', suppressed: true }],
    });
    await page.evaluate(probeOutput, !!music);
    await page.evaluate(() => {
      testGpu.observing = true;
    });
    const start = await page.evaluate(() => testGpu.submits);
    await page.waitForFunction((n) => testGpu.submits >= n + 8, start, { timeout: 5000 });
    assert(await page.evaluate(() => testGpu.samples.length > 0), 'Missing Score uniform upload');
    const device = await source.evaluate(() => schedule());
    const clip = { x: 510, y: 275, width: 420, height: 350 };
    const before = await page.screenshot({ clip });
    await source.waitForFunction(() => window.finished, null, {
      polling: 150,
      timeout: music ? 78000 : 45000,
    });
    const after = await page.screenshot({ clip });
    const attacks = music ? await page.evaluate(matchSong, music) : null;
    const data = await page.evaluate(async () => {
      testGpu.observing = false;
      clearInterval(testSampler);
      await testGpu.queue.onSubmittedWorkDone();
      const canvas = document.getElementById('universe');
      return {
        samples: testGpu.samples,
        stamps: testStamps,
        pulses: testPulses,
        lastStats: { ...afterlight.stats },
        gpu: afterlight.stats.gpu,
        errors: [...testGpu.errors, ...afterlight.stats.errors],
        pixels: [canvas.width, canvas.height],
      };
    });
    if (process.env.TRACE) fs.writeFileSync(process.env.TRACE, JSON.stringify(data));
    await source.close();
    await page.waitForFunction(
      () => afterlight.audio.mode !== 'tab' && testTracks.every((t) => t.readyState === 'ended'),
      null,
      { timeout: 8000 },
    );
    const report = {
      browser: browser.version(),
      adapter,
      device,
      input,
      viewport,
      pixels: data.pixels,
      lastStats: data.lastStats,
      gpuAfterDrain: data.gpu,
      errors: [...errors, ...data.errors],
      sourceCloseReleased: true,
      sceneChanged: !before.equals(after),
      ...(music ? measureSong(data, attacks) : measure(data)),
    };
    console.log(JSON.stringify(report));
    if (process.env.REPORT)
      fs.writeFileSync(process.env.REPORT, JSON.stringify(report, null, 2) + '\n');
    assert.deepEqual(report.errors, [], 'Page or GPU errors');
    if (music) {
      assert(report.gpuAfterDrain && report.sceneChanged);
      const [a, b] = report.drops;
      assert(
        a.correlation > 0.8 && b.correlation > 0.8,
        'Clock reference was not found in delayed output',
      );
      assert.equal(a.place, b.place, 'Returning line was assigned a different site');
      assert.equal(b.visits, a.visits + 1);
      assert(
        b.restored > a.restored && a.tile === b.tile,
        'Prior physics or ecology was not recalled',
      );
      assert(b.scar > a.scar && b.growth > a.growth);
      for (const e of report.drops) {
        assert(Math.abs(e.crossingErrorMs) < 35, 'Arrival missed the measured drop');
        assert(Math.abs(e.kickErrorMs) < 35, 'Kick missed the measured drop');
      }
      console.log(
        'PASS two-tab musical return, retained damage, fluid and growth, timed crossings',
      );
      return;
    }
    assert(
      report.gpuAfterDrain && report.gpuActiveFrames === report.measuredFrames,
      'WebGPU stopped rendering',
    );
    assert(report.sceneChanged, 'Central image never changed');
    assert(Math.abs(report.uniformCoverage - 1) < 0.01, 'Uniform uploads missed rendered frames');
    assert(report.maxUniformDisagreement < 1e-5, 'Score uniforms differ from renderer stats');
    assert(report.silentFrames > 5 && report.silentPeak < 0.05, 'Visual accents during silence');
    assert.deepEqual(report.unexpectedPulseTimesSec, [], 'Spurious hit crests');
    for (const [name, metric] of [
      ['Hit', report.allAttacks],
      ['Kick', report.kickUniform],
    ]) {
      assert.equal(metric.matched, metric.expected, name + ' missed a buffered attack');
      assert(
        metric.medianAbsMs < 20 && metric.p95AbsMs < 35,
        name + ' timing exceeded 20 ms median or 35 ms p95',
      );
    }
    console.log(
      'PASS real tab capture, hardware WebGPU, attack timing, silence and source release',
    );
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
