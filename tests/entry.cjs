const { chromium } = require(process.env.PW || 'playwright-core');
const assert = require('node:assert/strict');
(async () => {
  const url = process.env.URL || 'http://127.0.0.1:43951/';
  const password = process.env.AFTERLIGHT_PASSWORD;
  assert(password);
  const browser = await chromium.launch({ channel: 'chromium', args: ['--mute-audio'] });
  try {
    const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    p.setDefaultTimeout(16000);
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    for (const width of [1280, 360]) {
      await p.setViewportSize({ width, height: 800 });
      await p.goto(url);
      const snap = async (name) => {
        if (process.env.SHOTS)
          await p.screenshot({ path: process.env.SHOTS + '/' + name + width + '.jpg' });
      };
      await snap('gate');
      await p.fill('#password', password + '-incorrect');
      await p.click('button');
      await p.waitForSelector('output:text("Incorrect password")');
      assert.equal(await p.locator('canvas').count(), 0);
      await p.fill('#password', password);
      await p.press('#password', 'Enter');
      await p.waitForFunction(() => window.afterlight?.stats.frames > 3);
      await snap('intro');
      const bounds = await p.locator('#sources').boundingBox();
      assert(bounds.x >= 0 && bounds.x + bounds.width <= width);
      await p.click('#learn');
      await p.waitForSelector('dialog[open]');
      await snap('help');
      await p.keyboard.press('Escape');
      await p.waitForSelector('dialog', { state: 'hidden' });
      await p.click('#demo');
      await p.waitForFunction(() => afterlight.audio.position > 0.6);
      assert(await p.isHidden('#welcome'));
      await p.click('#stop');
      await p.waitForSelector('#welcome');
      console.log('Passed', width, 'px, password, GPU, help, playback and stop');
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
