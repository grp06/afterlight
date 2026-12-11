// Run against a release URL. Set SHOTS to an existing folder for lossless comparisons.
const { chromium } = require(process.env.PW || 'playwright-core');
const fs = require('node:fs'),
  assert = require('node:assert/strict');
const url = process.env.URL || 'http://127.0.0.1:43129/';
(async () => {
  const browser = await chromium.launch({
    channel: 'chromium',
    args: ['--mute-audio', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      window.timings = {};
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (fn) =>
        raf((t) => {
          if (window.afterlight?.stats.frames && !timings.ready) timings.ready = performance.now();
          if (!window.manual) fn(t);
        });
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        timings.start = performance.now();
        return start.apply(this, args);
      };
      document.addEventListener('click', () => (timings.click = performance.now()), true);
    });
    await page.goto(url);
    await page.waitForFunction(() => window.afterlight?.stats.frames > 3);
    await page.click('#demo');
    await page.waitForFunction(() => afterlight.audio.position > 0.1);
    const info = await page.evaluate(() => {
      const n = performance.getEntriesByType('navigation')[0],
        s = afterlight.stats;
      return {
        adapter: s.adapter,
        bytes: n.decodedBodySize,
        wire: n.encodedBodySize,
        readyMs: Math.round(timings.ready),
        demoMs: Math.round(timings.start - timings.click),
        rate: afterlight.audio.ctx.sampleRate,
        score: afterlight.audio.score.source || 'analyzed',
        width: s.width,
        height: s.height,
        cacheBytes: s.cacheBytes,
      };
    });
    assert(!info.adapter.isFallbackAdapter);
    console.log(info);
    const measure = async (mode) => {
      const result = await page.evaluate(async (mode) => {
        const { engine: e, stats: s, audio: a } = afterlight;
        const q = (v, r) =>
          +v.sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * r))]?.toFixed(3);
        const metrics = (v) => ({
          n: v.length,
          median: q(v, 0.5),
          p95: q(v, 0.95),
          p99: q(v, 0.99),
        });
        const gpu = [],
          gap = [],
          drawn = [],
          budget = [],
          areas = [];
        let prev = s.gpuSamples,
          frames = s.frames;
        function sample() {
          if (prev !== s.gpuSamples) {
            prev = s.gpuSamples;
            gpu.push(s.ms);
            drawn.push(s.drawn);
            budget.push(s.particles);
            areas.push(s.surfaceArea ?? 1);
          }
        }
        if (mode === 'adaptive') {
          const begin = performance.now();
          let last = begin;
          while (performance.now() - begin < 9000) {
            await new Promise(requestAnimationFrame);
            if (frames === s.frames) continue;
            const now = performance.now();
            gap.push(now - last);
            last = now;
            frames = s.frames;
            sample();
          }
          return {
            fps: +((gap.length * 1000) / (last - begin)).toFixed(1),
            gap: metrics(gap),
            over20: gap.filter((x) => x > 20).length,
            gpu: metrics(gpu),
            drawn: metrics(drawn),
            budget: metrics(budget),
            area: metrics(areas),
          };
        }
        // Pause the UI loop, but drive the actual renderer at 60 exact score samples per second.
        a.pause();
        window.manual = true;
        e.opts.quality = mode;
        e.resize();
        e.reset();
        const startMs = performance.now();
        let off = 0;
        for (let i = 0; i < 360; i++) {
          const t = 29 + i / 60;
          a.cursor = t;
          a.held = null;
          const f = a.sample();

          e.frame(f, a, 1 / 60, false);
          if (s.liquid <= 0.001) off++;
          if (i % 3 === 2) await e.device.queue.onSubmittedWorkDone();
          if (i >= 15) sample();
        }
        await e.device.queue.onSubmittedWorkDone();
        return {
          gpu: metrics(gpu),
          drawn: metrics(drawn),
          area: metrics(areas),
          off,
          elapsed: Math.round(performance.now() - startMs),
          cacheBytes: s.cacheBytes,
          errors: s.errors,
        };
      }, mode);
      console.log(mode, result);
      return result;
    };
    const adaptive = await measure('adaptive');
    const high = await measure('high');
    if (process.env.SHOTS) {
      await page.exposeFunction('saveFrame', (i, png) =>
        fs.writeFileSync(
          process.env.SHOTS + '/' + i + '.png',
          Buffer.from(png.split(',')[1], 'base64'),
        ),
      );
      await page.evaluate(async () => {
        const { engine: e, stats: s, audio: a } = afterlight;
        for (const start of [5, 13, 30, 40, 60]) {
          e.reset();
          for (let i = 0; i < 64; i++) {
            a.cursor = start + i / 60;
            a.held = null;
            const f = a.sample();
            e.frame(f, a, 1 / 60, false);
            if (i === 15 || i === 63)
              await window.saveFrame(
                start + '-' + i,
                document.getElementById('universe').toDataURL(),
              );
            if (i % 4 === 3) await e.device.queue.onSubmittedWorkDone();
          }
        }
      });
    }
    const cinematic = process.env.CINEMATIC === '1' ? await measure('cinematic') : undefined;
    assert.deepEqual(cinematic?.errors ?? [], []);
    assert.deepEqual(errors, []);
    assert.deepEqual(high.errors, []);
    if (process.env.REPORT)
      fs.writeFileSync(
        process.env.REPORT,
        JSON.stringify({ info, adaptive, high, cinematic }, null, 2),
      );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
