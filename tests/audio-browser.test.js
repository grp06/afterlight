// PW=/path/to/playwright-core AFTERLIGHT_AUDIO_BROWSER=1 node --test tests/audio-browser.test.js
// A fresh Chromium profile shares only the test's own quiet audio. A second
// worklet timestamps the *output* of the delay, without using analyzer data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const enabled = process.env.AFTERLIGHT_AUDIO_BROWSER === '1';
test(
  'buffered tab and local file follow the actual output, including irregular attacks',
  { skip: !enabled },
  async () => {
    const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright-core');
    const folder = await mkdtemp(tmpdir() + '/afterlight-audio-');
    const title = 'Afterlight irregular fixture ' + process.pid;
    const script = await build({
      stdin: {
        contents: `
    import {AudioEngine} from './src/audio/index.js';
    window.audio=new AudioEngine(reason=>window.ended=reason);
    document.querySelector('button').onclick=()=>audio.tab({buffered:true}).catch(e=>window.failure=e.message);
  `,
        resolveDir: process.cwd(),
      },
      target: 'es2022',
      minify: true,
      bundle: true,
      write: false,
    });
    const path = folder + '/index.html';
    await writeFile(path, '<button>Listen</button><script>' + script.outputFiles[0].text + '</script>');
    const browser = await chromium.launch({
      channel: 'chromium',
      ignoreDefaultArgs: ['--mute-audio'],
      args: [
        '--autoplay-policy=no-user-gesture-required',
        '--auto-select-tab-capture-source-by-title=' + title,
        ...(process.platform === 'darwin' ? ['--use-angle=metal'] : []),
      ],
    });
    try {
      const context = await browser.newContext();
      const src = await context.newPage();
      await src.goto(pathToFileURL(path).href);
      await src.evaluate((title) => {
        document.title = title;
        document.body.animate([{ opacity: 0.85 }, { opacity: 1 }], {
          duration: 500,
          iterations: Infinity,
        });
      }, title);
      // Ensure the fixture actually has a composited frame before capture.
      await src.screenshot();
      const page = await context.newPage();
      await page.goto(pathToFileURL(path).href);
      await page.evaluate(() => {
        const create = AudioContext.prototype.createDelay;
        AudioContext.prototype.createDelay = function (...args) {
          return (window.delay = create.apply(this, args));
        };
      });
      await page.click('button');
      await page.waitForFunction(() => window.failure || audio.buffered);
      assert.equal(await page.evaluate(() => window.failure), undefined);
      const attacks = [0.19, 0.615, 1.2, 1.6, 2.32, 2.79, 3.16, 3.87, 4.3, 4.75];
      const music = await src.evaluate(async (hits) => {
        // Write a plain PCM WAV, so the file and tab paths get the same data.
        const ctx = new AudioContext(),
          rate = ctx.sampleRate;
        const bytes = new ArrayBuffer(44 + rate * 2 * 5.2),
          view = new DataView(bytes);
        const chars = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
        chars(0, 'RIFF');
        view.setUint32(4, bytes.byteLength - 8, true);
        chars(8, 'WAVEfmt ');
        [16, 1, 1, rate, rate * 2, 2, 16].forEach((v, i) => {
          const pos = [16, 20, 22, 24, 28, 32, 34][i];
          if (i === 0 || i === 3 || i === 4) view.setUint32(pos, v, true);
          else view.setUint16(pos, v, true);
        });
        chars(36, 'data');
        view.setUint32(40, bytes.byteLength - 44, true);
        for (const t of hits)
          for (let i = 0; i < rate * 0.16; i++) {
            const x = i / rate,
              value =
                1300 * Math.exp(-23 * x) * Math.sin(6.283 * (70 * x + 1.5 * (1 - Math.exp(-75 * x))));
            view.setInt16(44 + 2 * (Math.round(t * rate) + i), value, true);
          }
        const source = ctx.createBufferSource();
        source.buffer = await ctx.decodeAudioData(bytes.slice(0));
        source.connect(ctx.destination);
        window.play = () => source.start(ctx.currentTime + 0.15);
        return await new Promise((resolve) => {
          const r = new FileReader();
          r.onload = () => resolve(r.result);
          r.readAsDataURL(new Blob([bytes]));
        });
      }, attacks);

      await page.evaluate(async () => {
        const ctx = delay.context;
        await ctx.audioWorklet.addModule(
          'data:text/javascript,' +
            encodeURIComponent(`
        class Probe extends AudioWorkletProcessor {
          process([channels]) {
            const x=channels[0];
            if(x) for(let i=0;i<x.length;i++) if(Math.abs(x[i])>.005 && (!this.last || currentTime-this.last>.24)) {
              this.last=(currentFrame+i)/sampleRate;
              this.port.postMessage(this.last);
            }
            return true;
          }
        }
        registerProcessor('probe',Probe)`),
        );
        window.hits = [];
        const probe = new AudioWorkletNode(ctx, 'probe');
        probe.port.onmessage = (e) => hits.push(e.data);
        delay.connect(probe);
        probe.connect(ctx.destination);
        window.measure = () => {
          window.frames = [];
          let previous = null;
          function draw() {
            const stamp = audio.ctx.getOutputTimestamp();
            const t = stamp.contextTime + (performance.now() - stamp.performanceTime) / 1000;
            if (previous) frames.push([t, previous.pulse]);
            previous = audio.sample();
            window.draw = requestAnimationFrame(draw);
          }
          draw();
        };
        measure();
      });
      await src.evaluate(() => play());
      await page.waitForFunction((n) => hits.length === n, attacks.length, { timeout: 9000 });
      await page.waitForTimeout(225);
      const read = () =>
        page.evaluate(() => {
          cancelAnimationFrame(window.draw);
          return hits.map((t) => {
            const near = frames.filter(([s]) => Math.abs(t - s) < 0.12);
            const peak = near.reduce((a, b) => (a[1] > b[1] ? a : b));
            return [Math.round(1000 * (peak[0] - t)), Math.round(peak[1] * 100)];
          });
        });
      const buffered = await read();
      await page.evaluate(
        async ({ music, attacks }) => {
          await audio.file(await (await fetch(music)).blob());
          window.hits = attacks.map((t) => t + audio.start);
          measure();
        },
        { music, attacks },
      );
      await page.waitForFunction(() => window.ended === '');
      const file = await read();
      console.log({ buffered, file });
      for (const results of [buffered, file]) {
        assert.equal(results.length, attacks.length);
        assert(results.every(([error, strength]) => Math.abs(error) < 42 && strength > 18));
        const ordered = results.map(([err]) => Math.abs(err)).sort((a, b) => a - b);
        assert(ordered[Math.floor(ordered.length / 2)] < 18);
      }
      assert(
        await page.evaluate(async () => {
          audio.seek(1.1);
          await audio.resume();
          audio.pause();
          const at = audio.position;
          await new Promise((resolve) => setTimeout(resolve, 120));
          const ok = !audio.playing && audio.position === at && Math.abs(at - 1.1) < 0.05;
          audio.stop();
          return ok && audio.mode === 'idle' && audio.sample() === null;
        }),
      );
    } finally {
      await browser.close();
      await rm(folder, { recursive: true, force: true });
    }
  },
);
