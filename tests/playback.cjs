// Exercise the standalone page using an isolated profile. No network services.
const { chromium } = require(process.env.PW || 'playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const url = process.env.URL || pathToFileURL(path.resolve('dist/index.html')).href;
(async () => {
  const browser = await chromium.launch({
    channel: 'chromium',
    args: ['--mute-audio', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])],
  });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.setDefaultTimeout(10000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url);
    await page.waitForFunction(() => afterlight.stats.frames > 2);
    await page.locator('#prefs').click();
    await page.selectOption('#quality', 'ultra');
    await page.check('#instruments');
    await page.locator('#done').click();
    await page.locator('#demo').click();
    await page.waitForFunction(() => afterlight.audio.position > 0.4);
    await page.mouse.move(300, 310);
    const measure = await page.evaluate(
      async (duration) => {
        const app = window.afterlight,
          s = app.stats;
        const intervals = [],
          counts = [],
          times = [],
          start = performance.now();
        let last = start,
          seen = 0;
        await new Promise((resolve) => {
          function callback() {
            const t = performance.now();
            intervals.push(t - last);
            last = t;
            if (s.gpuSamples !== seen) {
              times.push(s.ms);
              counts.push(s.drawn);
              seen = s.gpuSamples;
            }
            if (t - start >= duration) resolve();
            else requestAnimationFrame(callback);
          }
          requestAnimationFrame(callback);
        });
        const quant = (a) => {
          a.sort((x, y) => x - y);
          return {
            min: a[0],
            median: a[Math.floor(a.length / 2)],
            p95: a[Math.floor(a.length * 0.95)],
            max: a.at(-1),
          };
        };
        await app.engine.device.queue.onSubmittedWorkDone();
        return {
          version: navigator.userAgent,
          adapter: s.adapter,
          width: s.width,
          height: s.height,
          budget: s.particles,
          fluid: s.fluid,
          submitted: quant(counts),
          gpuMs: quant(times),
          samples: intervals.length,
          interval: quant(intervals),
          durationMs: last - start,
          fps: (intervals.length * 1000) / (last - start),
          errors: s.errors,
        };
      },
      Number(process.env.MEASURE || 20000),
    );
    console.log(JSON.stringify(measure));
    if (process.env.REPORT)
      fs.writeFileSync(process.env.REPORT, JSON.stringify(measure, null, 2) + '\n');
    assert.equal(measure.budget, 10000000);
    assert(!measure.adapter.isFallbackAdapter);
    assert.deepEqual(measure.errors, []);
    if (measure.submitted.max) assert(measure.submitted.min > 0 && measure.submitted.max < 10100000);
    await page.mouse.move(340, 338);
    await page.locator('#play').click();
    const a = await page.evaluate(() => afterlight.audio.position);
    await page.waitForTimeout(140);
    assert.equal(await page.evaluate(() => afterlight.audio.position), a);
    await page.evaluate(() => {
      const seek = document.querySelector('#seek');
      seek.value = '60.2';
      seek.dispatchEvent(new Event('input'));
    });
    await page.waitForFunction(() => Math.abs(afterlight.stats.t - 60.2) < 0.01);
    await page.locator('#play').click();
    await page.waitForFunction(() => afterlight.audio.position > 60.6);
    await page.locator('#stop').click();
    await page.setInputFiles('#file', 'public/audio/perihelion.mp3');
    await page.waitForFunction(
      () => afterlight.audio.mode === 'file' && afterlight.audio.position > 0.15,
    );
    await page.locator('#stop').click();
    await page.setViewportSize({ width: 393, height: 852 });
    await page.waitForFunction(() => document.querySelector('#universe').width === 393);
    const bounds = await page.locator('#sources').boundingBox();
    assert(bounds.x >= 0 && bounds.x + bounds.width <= 393);
    await page.locator('#prefs').click();
    await page.locator('#restore').click();
    await page.locator('#done').click();
    const result = await page.evaluate(async () => {
      await afterlight.engine.device.queue.onSubmittedWorkDone();
      return [
        afterlight.stats.gpu,
        afterlight.stats.errors,
        afterlight.audio.mode,
        afterlight.engine.opts.quality,
      ];
    });
    assert.deepEqual(result, [true, [], 'idle', 'auto']);
    assert.deepEqual(errors, []);
    console.log(
      'PASS standalone playback, pause, seek, resume, stop, file import, GPU and narrow viewport',
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
