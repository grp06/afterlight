// Generate once, using the same decoder and analyzer as the browser player.
// The web build only needs the resulting score. It does not install Chromium.
import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { scoreKey } from './score-key.mjs';
const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright-core');
const bundle = await build({
  entryPoints: ['src/audio/file.js'],
  bundle: true,
  globalName: 'Scorer',
  write: false,
  minify: true,
});
const browser = await chromium.launch({ channel: 'chromium' });
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const encoded = await page.evaluate(
    async (str) => {
      const ctx = new OfflineAudioContext(2, 1, 48000);
      const pcm = await ctx.decodeAudioData(Uint8Array.fromBase64(str).buffer);
      const map = Scorer.analyzeMusic([pcm.getChannelData(0), pcm.getChannelData(1)], 48000);
      const arrays = [],
        fields = [];
      for (const [key, value] of Object.entries(map)) {
        if (!ArrayBuffer.isView(value)) continue;
        fields.push([key, value.length, value.BYTES_PER_ELEMENT]);
        arrays.push(new Uint8Array(value.buffer));
        delete map[key];
      }
      const header = new TextEncoder().encode(JSON.stringify({ map, fields }));
      const base = (header.length + 7) & ~3;
      const data = new Uint8Array(arrays.reduce((s, v) => s + ((v.length + 3) & ~3), base));
      new DataView(data.buffer).setUint32(0, header.length, true);
      data.set(header, 4);
      let start = base;
      for (const a of arrays) {
        data.set(a, start);
        start += (a.length + 3) & ~3;
      }
      return data.toBase64();
    },
    await readFile('public/audio/perihelion.mp3', 'base64'),
  );
  const path = 'public/audio/' + (await scoreKey()) + '.score';
  const gzip = gzipSync(Buffer.from(encoded, 'base64'), { level: 9 });
  await writeFile(path, gzip);
  console.log(path, gzip.length);
} finally {
  await browser.close();
}
