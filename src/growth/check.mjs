// Run from the project root with PW pointing at playwright-core if needed.
import { build } from 'esbuild';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright-core');
const script = await build({
  entryPoints: ['src/growth/index.js'],
  write: false,
  bundle: true,
  globalName: 'Garden',
  loader: { '.wgsl': 'text' },
});
const browser = await chromium.launch({
  channel: 'chromium',
  args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
});
try {
  const page = await browser.newPage();
  page.on('console', (message) => console.log(message.text()));
  await page.route('http://localhost/**', (route) =>
    route.fulfill({ body: '<!doctype html><title>Garden test</title>', contentType: 'text/html' }),
  );
  await page.goto('http://localhost/');
  await page.addScriptTag({ content: script.outputFiles[0].text });
  const result = await page.evaluate(async (preview) => {
    const adapter = await navigator.gpu.requestAdapter();
    const device = await adapter.requestDevice();
    device.pushErrorScope('validation');
    const garden = await Garden.createGrowth(device);
    const n = garden.size;
    const count = 40009;
    const positions = device.createBuffer({
      size: count * 16,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    // Leave the right half of the plane completely dry.
    const water = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      water[i * 4] = -0.8 + (0.68 * ((i * 31) % 211)) / 211;
      water[i * 4 + 1] = -0.52 + (0.95 * ((i * 13) % 317)) / 317;
      water[i * 4 + 3] = 0.9;
    }
    device.queue.writeBuffer(positions, 0, water);
    const readout = device.createBuffer({
      size: n * n * 4,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    async function read(id) {
      const enc = device.createCommandEncoder();
      enc.copyTextureToBuffer(
        { texture: garden.texture, origin: [0, 0, garden.layer(id)] },
        { buffer: readout, bytesPerRow: n * 4 },
        [n, n, 1],
      );
      device.queue.submit([enc.finish()]);
      await readout.mapAsync(GPUMapMode.READ);
      const bytes = new Uint8Array(readout.getMappedRange()).slice();
      readout.unmap();
      return bytes;
    }
    function play(id, frames, dt = 1 / 60, melody = 67, notes) {
      const place = {
        id,
        seed: (id * 0.3471) % 1,
        kind: id % 4,
        growth: 0.36,
        scar: 0.15,
        visits: 1,
        notes,
      };
      const f = {
        melody,
        lead: 0.74,
        harmony: 0.61,
        hat: 0.58,
        energy: 0.71,
        sub: 0.65,
        vocal: 0.29,
      };
      for (let i = 0; i < frames; i++) {
        const enc = device.createCommandEncoder();
        garden.step(enc, { ...f, fracture: i % 13 === 0 ? 0.8 : 0 }, place, dt, {
          positions,
          count,
        });
        device.queue.submit([enc.finish()]);
      }
    }
    function channelMean(a, b) {
      const c = [0, 0, 0, 0];
      for (let i = 0; i < a.length; i++) c[i % 4] += Math.abs(a[i] - (b ? b[i] : 0));
      return c.map((v) => +((v * 4) / a.length / 255).toFixed(5));
    }
    const base = garden.cacheBytes;
    play(1, 1);
    const single = garden.cacheBytes;
    const seed = await read(1);
    play(1, 120);
    const grown = await read(1);
    let outside = 0;
    for (let i = 0; i < n * n; i++) if (i % n >= n / 2) outside += grown[i * 4 + 3];
    play(2, 30);
    const neighbor = await read(2);
    play(1, 1, 0);
    const retained = await read(1);
    play(1, 30);
    const revisit = await read(1);
    for (let i = 3; i <= garden.capacity + 1; i++) play(i, 1);
    const saturated = garden.cacheBytes;
    const eviction = garden.layer(1) >= 0 && garden.layer(2) === -1;
    garden.reset();
    const cleared =
      garden.layer(1) === -1 &&
      garden.cacheBytes === base &&
      single > base &&
      saturated === base + garden.capacity * (single - base);
    play(1, 1);
    const reset = await read(1);
    garden.reset();
    play(1, 1, 1 / 60, 71);
    const note = await read(1);
    garden.reset();
    const history = Float32Array.from({ length: 64 }, (_, i) => Math.cos(i * 0.53) ** 2);
    play(1, 1, 1 / 60, 67, history);
    const restored = await read(1);
    const error = (await device.popErrorScope())?.message;
    const r = {
      error,
      gpu: adapter.info.architecture,
      outside,
      eviction,
      cleared,
      first: channelMean(seed),
      grown: channelMean(grown),
      evolution: channelMean(grown, seed),
      paused: channelMean(grown, retained),
      reset: channelMean(reset, seed),
      different: channelMean(grown, neighbor),
      revisit: channelMean(grown, revisit),
      melody: channelMean(seed, note),
      history: channelMean(seed, restored),
    };
    if (preview) {
      const sheet = document.createElement('canvas');
      sheet.width = n * 4;
      sheet.height = n * 3;
      const ctx = sheet.getContext('2d');
      for (const [row, bytes] of [seed, grown, neighbor].entries()) {
        for (let ch = 0; ch < 4; ch++) {
          const image = ctx.createImageData(n, n);
          for (let j = 0; j < n * n; j++) {
            const v = bytes[j * 4 + ch];
            image.data.set([v, v, v, 255], j * 4);
          }
          ctx.putImageData(image, n * ch, n * row);
        }
      }
      r.preview = sheet.toDataURL().split(',')[1];
    }
    readout.destroy();
    garden.destroy();
    positions.destroy();
    device.destroy();
    return r;
  }, Boolean(process.env.GROWTH_PREVIEW));
  if (result.preview) {
    await writeFile(process.env.GROWTH_PREVIEW, Buffer.from(result.preview, 'base64'));
    delete result.preview;
  }
  console.log(result);
  assert.equal(result.error, undefined);
  assert.equal(result.outside, 0);
  assert(result.eviction && result.cleared);
  assert(result.grown.every((x) => x > 0.005 && x < 0.95));
  assert(result.evolution[0] > 0.03 && result.evolution[1] > 0.02);
  assert(result.paused.every((v) => v === 0) && result.reset.every((v) => v === 0));
  assert(
    result.different[2] > 0.05 &&
      result.revisit[0] > 0.01 &&
      result.melody[2] > 0.02 &&
      result.history[2] > 0.02,
  );
} finally {
  await browser.close();
}
