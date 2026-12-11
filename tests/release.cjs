// Exercise the split web build over HTTP, including a missing optional score.
const { chromium } = require(process.env.PW || 'playwright-core');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({ channel: 'chromium', args: ['--mute-audio'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [],
      music = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => {
      if (/\.(mp3|score)$/.test(r.url())) music.push(r.url());
    });
    const url = process.env.URL || 'http://127.0.0.1:43881/';
    await page.goto(url);
    await page.waitForFunction(() => window.afterlight?.stats.frames >= 4);
    assert.deepEqual(music, []);
    await page.click('#demo');
    await page.waitForFunction(() => afterlight.audio.position > 0.15);
    assert.equal(await page.evaluate(() => afterlight.audio.score.source), 'precomputed');
    assert.equal(music.length, 2);
    const read = () =>
      page.evaluate(() => ({
        frames: afterlight.stats.frames,
        at: performance.now(),
        time: afterlight.audio.position,
        score: afterlight.stats.t,
        rate: afterlight.engine.opts.fps,
      }));
    await page.click('#prefs');
    for (const rate of [30, 60, 120, 0]) {
      await page.selectOption('#fps', String(rate));
      await page.waitForTimeout(120);
      const a = await read();
      await page.waitForTimeout(1000);
      const b = await read();
      const fps = ((b.frames - a.frames) * 1000) / (b.at - a.at);
      console.log('target', rate || 'Auto', 'observed', fps.toFixed(1), 'fps');
      assert.equal(b.rate, rate);
      assert(fps > 0 && (!rate || fps < rate + 3));
      assert(b.time > a.time + 0.8);
      assert(Math.abs(b.score - b.time) < 0.09, 'displayed score diverged from playback');
    }
    await page.selectOption('#quality', 'cinematic');
    await page.waitForFunction(() => afterlight.stats.particles === 5200000);
    const start = await read();
    await page.waitForTimeout(1000);
    const end = await read();
    const observed = ((end.frames - start.frames) * 1000) / (end.at - start.at);
    console.log('Cinematic Auto', observed.toFixed(1), 'fps');
    assert.equal(end.rate, 0);
    assert(observed > 0 && observed < 63);
    assert(Math.abs(end.score - end.time) < 0.09);
    assert.deepEqual(await page.evaluate(() => afterlight.stats.errors), []);
    await page.selectOption('#quality', 'auto');
    await page.click('#done');
    await page.click('#stop');
    await page.route('**/*.score', (route) =>
      route.fulfill({ status: 404, body: 'Missing score' }),
    );
    await page.reload();
    await page.waitForFunction(() => window.afterlight?.stats.frames >= 4);
    await page.click('#demo');
    await page.waitForFunction(() => afterlight.audio.position > 0.15);
    assert.equal(await page.evaluate(() => afterlight.audio.score.source), undefined);
    assert.deepEqual(await page.evaluate(() => afterlight.stats.errors), []);
    assert.deepEqual(errors, []);
    console.log('PASS lazy assets, score, frame caps, audio clock, worker fallback');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
