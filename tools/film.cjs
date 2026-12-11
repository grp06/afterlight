// PW=/path/to/playwright-core node tools/film.cjs /path/to/perihelion.mp4
// Optional overrides: WIDTH, HEIGHT, FPS, DURATION, CRF and REPORT (JSON path).
// Chromium must support WebGPU and H.264 WebCodecs. FFmpeg and ffprobe
// finalize and verify the movie. No screen capture or realtime clock is used.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');
const { buildSync } = require('esbuild');
const { chromium } = require(process.env.PW || 'playwright-core');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const out = path.resolve(process.argv[2] || 'evidence/Perihelion.mp4');
const mode = process.env.FILM_QUALITY || 'high';
assert(['high', 'cinematic'].includes(mode));
const fps = +(process.env.FPS || 60);
const seconds = +(process.env.DURATION || 90);
const width = +(process.env.WIDTH || 1920),
  height = +(process.env.HEIGHT || 1080);
const quality = +(process.env.CRF || 18);
assert.equal(path.extname(out).toLowerCase(), '.mp4');
const frames = Math.round(seconds * fps);
assert(Number.isInteger(fps) && fps > 0 && fps <= 60 && frames >= 1 && seconds <= 90);
assert(width > 0 && height > 0 && width % 2 === 0 && height % 2 === 0);
assert(quality >= 0 && quality <= 51);
const song = path.join(root, 'public/audio/perihelion.mp3');
const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'afterlight-'));
fs.mkdirSync(path.dirname(out), { recursive: true });
const prefix = path.join(tmp, 'take-' + process.pid);
const bitstream = prefix + '.264',
  temp = out + '.' + process.pid + '.mp4';
const hash = (data) => createHash('sha256').update(data).digest('hex');

// The same renderer, solver, analysis and flight path run in an isolated page.
// Frame index determines simulated time, regardless of encoder or GPU speed.
async function capture({ fps, frames, width, height, audio, mode }) {
  const config = {
    codec: 'avc1.64002A',
    width,
    height,
    framerate: fps,
    bitrate: Math.min(60000000, Math.max(5000000, Math.round(width * height * fps * 0.5))),
    latencyMode: 'realtime',
    avc: { format: 'annexb' },
    hardwareAcceleration: 'prefer-hardware',
  };
  if (!(await VideoEncoder.isConfigSupported(config)).supported)
    config.hardwareAcceleration = 'no-preference';
  if (!(await VideoEncoder.isConfigSupported(config)).supported)
    throw Error('H.264 WebCodecs encoder unavailable');
  const ctx = new OfflineAudioContext(2, 1, 48000);
  const pcm = await ctx.decodeAudioData(Uint8Array.fromBase64(audio).buffer);
  const map = analyzeMusic([pcm.getChannelData(0), pcm.getChannelData(1)], pcm.sampleRate);
  await prepareFlight(map);
  const player = { mode: 'file', score: map };
  const canvas = document.querySelector('canvas');
  const stats = { frames: 0, errors: [], gpu: false };
  const engine = await createEngine(canvas, stats, (error) => stats.errors.push(String(error)));
  const { device } = engine;
  const check = () => {
    if (stats.errors.length) throw Error(stats.errors.join('\n'));
    if (!stats.gpu || stats.adapter.isFallbackAdapter)
      throw Error('A hardware WebGPU adapter is required');
  };
  check();
  device.pushErrorScope('validation');
  engine.opts.quality = mode;
  engine.resize();
  if (canvas.width !== width || canvas.height !== height)
    throw Error('Viewport exceeds the renderer’s fixed high-quality pixel budget');
  let fault,
    saved = 0,
    queued = [],
    writes = Promise.resolve(),
    bytes = 0;
  function send() {
    if (!queued.length) return;
    const raw = new Uint8Array(bytes);
    let off = 0;
    for (const b of queued) {
      raw.set(b, off);
      off += b.length;
    }
    queued = [];
    bytes = 0;
    const data = raw.toBase64();
    writes = writes.then(() => window.appendData(data));
  }
  const enc = new VideoEncoder({
    output(chunk) {
      if (chunk.timestamp !== Math.round((saved * 1e6) / fps))
        fault = Error('Reordered or dropped presentation timestamp at ' + saved);
      const bytesOut = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytesOut);
      queued.push(bytesOut);
      bytes += bytesOut.length;
      saved++;
      if (bytes >= 480000) send();
    },
    error(e) {
      fault = e;
    },
  });
  enc.configure(config);
  const sections = [],
    motifs = [],
    places = [],
    crossings = [],
    pressure = [],
    hits = new Float32Array(frames);
  let previous;
  const started = performance.now();
  for (let i = 0; i < frames; i++) {
    const t = i / fps;
    const score = fileScore(map, t);
    engine.frame(score, player, 1 / fps, false);
    hits[i] = stats.kick;
    // Measure the crossing from the actual drawn positions on either side
    // of the plane. This is independent of the planner's prediction.
    if (previous && previous.gate !== stats.gate) {
      const fraction = previous.z / Math.max(1e-9, stats.travel - previous.travel);
      const time = (i - 1 + fraction) / fps;
      crossings.push({
        time,
        target: stats.lastCrossing,
        errorMs: (time - stats.lastCrossing) * 1000,
      });
    }
    previous = { gate: stats.gate, z: stats.gateZ, travel: stats.travel };
    if (stats.pressureAge >= 0 && stats.pressureAge < 1 / fps) pressure.push(t - stats.pressureAge);
    if (stats.place && stats.place !== places.at(-1)?.id) {
      places.push({
        id: stats.place,
        name: stats.landmark,
        visit: stats.visits,
        time: t,
        tile: stats.tile,
        restored: stats.restored,
        startScar: stats.scar,
        startGrowth: stats.growth,
      });
    }
    if (places.length)
      Object.assign(places.at(-1), { endScar: stats.scar, endGrowth: stats.growth });
    if (stats.motif !== motifs.at(-1)?.motif) motifs.push({ motif: stats.motif, frame: i, t });
    if (score.section !== sections.at(-1)?.name)
      sections.push({ name: score.section, frame: i, t });
    // Snapshot the swapchain before yielding to Chromium's compositor.
    const frame = new VideoFrame(canvas, {
      timestamp: Math.round(1e6 * t),
      duration: Math.round(((i + 1) * 1e6) / fps) - Math.round(1e6 * t),
    });
    enc.encode(frame, { keyFrame: i % (fps * 2) === 0 });
    frame.close();
    if (fault) throw fault;
    while (enc.encodeQueueSize > 5 && !fault) await new Promise((r) => setTimeout(r, 2));
    if (fault) throw fault;
    if (i % (fps * 4) === 0 || i === frames - 1) {
      await device.queue.onSubmittedWorkDone();
      const problem = await device.popErrorScope();
      if (problem) throw Error(problem.message);
      check();
      if (i < frames - 1) device.pushErrorScope('validation');
      console.log(
        'Frame ' +
          (i + 1) +
          '/' +
          frames +
          ' · ' +
          score.section +
          ' · ' +
          ((performance.now() - started) / 1000).toFixed(1) +
          ' s',
      );
      await writes;
    }
  }
  await enc.flush();
  enc.close();
  send();
  await writes;
  if (fault) throw fault;
  if (saved !== frames) throw Error('Missing video frames');
  check();
  if (stats.frames !== frames) throw Error('Missed GPU frames');
  // Compare the kick envelope sent to the shader against the scored audio
  // events. This metric describes the movie timeline, not display latency.
  const kicks = map.events.filter((e) => e.kick > 0.5 && Math.round(e.time * fps) < frames);
  const errors = kicks.map(({ time }) => {
    const center = Math.round(time * fps);
    let peak = center;
    for (let k = Math.max(0, center - 2); k <= Math.min(frames - 1, center + 2); k++)
      if (hits[k] > hits[peak]) peak = k;
    return Math.abs(peak / fps - time) * 1000;
  });
  const drops = map.events
    .filter((e) => e.drop > 0.45 && e.time < (frames - 1) / fps)
    .map((e) => {
      const c = crossings.reduce(
        (x, y) => (!x || Math.abs(y.time - e.time) < Math.abs(x.time - e.time) ? y : x),
        null,
      );
      return { event: e.time, crossed: c?.time, deltaMs: c ? (c.time - e.time) * 1000 : null };
    });
  return {
    adapter: stats.adapter,
    width,
    height,
    fps,
    frames,
    sampleRate: pcm.sampleRate,
    particles: stats.particles,
    fluid: stats.fluid,
    travel: stats.travel,
    kickTiming: {
      scoredKicks: kicks.length,
      nearestFrame: errors.filter((e) => e <= 500 / fps + 1e-6).length,
      maxErrorMs: +Math.max(0, ...errors).toFixed(3),
    },
    pressureMatches: kicks.filter((e) => pressure.some((t) => Math.abs(t - e.time) < 1e-5)).length,
    drops,
    crossings,
    places,
    sections,
    motifs,
    mode,
    renderSeconds: (performance.now() - started) / 1000,
  };
}

async function render() {
  const markup =
    '<!doctype html><meta charset="utf-8"><style>*{margin:0}canvas{display:block;width:100vw;height:100vh}</style><canvas></canvas><script src="' +
    path.basename(prefix) +
    '.js"></script>';
  fs.writeFileSync(prefix + '.html', markup);
  const source = [
    "import {createEngine} from './src/engine.js'",
    "import {prepareFlight} from './src/flight.js'",
    "import {analyzeMusic} from './src/audio/file.js'",
    "import {fileScore} from './src/audio/score.js'",
    'window.renderFilm=' + capture.toString(),
  ].join(';\n');
  buildSync({
    stdin: { resolveDir: root, contents: source },
    loader: { '.wgsl': 'text' },
    bundle: true,
    format: 'iife',
    target: 'es2022',
    outfile: prefix + '.js',
  });
  const browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || 'chromium',
    args:
      process.platform === 'darwin'
        ? ['--use-angle=metal', '--ignore-gpu-blocklist']
        : ['--ignore-gpu-blocklist'],
  });
  try {
    const fd = fs.openSync(bitstream, 'wx');
    try {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 }),
        errors = [];
      page.on('console', (m) => {
        if (m.type() === 'error') {
          errors.push(m.text());
          console.error(m.text().slice(0, 800));
        } else if (m.type() === 'log') console.log(m.text());
      });
      page.on('pageerror', (e) => errors.push(e.message));
      await page.exposeFunction('appendData', (data) => {
        const b = Buffer.from(data, 'base64');
        assert.equal(fs.writeSync(fd, b), b.length);
      });
      await page.goto(pathToFileURL(prefix + '.html').href);
      const report = await page.evaluate((options) => window.renderFilm(options), {
        fps,
        frames,
        width,
        height,
        mode,
        audio: fs.readFileSync(song, 'base64'),
      });
      assert.deepEqual(errors, []);
      assert(report.particles > 0 && report.fluid > 0, 'Missing GPU simulation');
      return report;
    } finally {
      fs.closeSync(fd);
    }
  } finally {
    await browser.close();
  }
}

// Check the released container at multiple positions, independently of
// the video encoder. Estimate any mux shift by normalized cross-correlation.
function audioAlignment() {
  const pcm = (file) => {
    const bytes = execFileSync(
      'ffmpeg',
      [
        '-loglevel',
        'error',
        '-i',
        file,
        '-map',
        '0:a',
        '-ac',
        '1',
        '-ar',
        '48000',
        '-f',
        'f32le',
        '-',
      ],
      { maxBuffer: 32e6 },
    );
    return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
  };
  const src = pcm(song),
    mux = pcm(temp),
    checks = [];
  for (let at = 4800; at < Math.min(src.length, mux.length) - 50400; at += 48000 * 8) {
    let best = -1,
      offset = 0;
    for (let lag = -2400; lag <= 2400; lag++) {
      let xx = 0,
        xy = 0,
        yy = 0;
      for (let k = at; k < at + 48000; k += 31) {
        const x = src[k],
          y = mux[k + lag];
        xx += x * x;
        yy += y * y;
        xy += x * y;
      }
      const cc = xy / Math.sqrt(xx * yy);
      if (cc > best) {
        best = cc;
        offset = lag;
      }
    }
    checks.push({ second: at / 48000, lagSamples: offset, correlation: +best.toFixed(6) });
    assert(
      Math.abs(offset) <= 48 && best > 0.96,
      'Audio alignment drift exceeds 1 ms or waveform mismatch',
    );
  }
  return checks;
}

function finish(report) {
  execFileSync(
    'ffmpeg',
    [
      '-nostdin',
      '-hide_banner',
      '-loglevel',
      'error',
      '-r',
      String(fps),
      '-f',
      'h264',
      '-i',
      bitstream,
      '-i',
      song,
      '-map',
      '0:v:0',
      '-map',
      '1:a:0',
      '-c:v',
      'libx264',
      '-crf',
      String(quality),
      '-pix_fmt',
      'yuv420p',
      '-preset',
      'medium',
      '-tune',
      'film',
      '-c:a',
      'aac',
      '-b:a',
      '224k',
      '-ar',
      '48000',
      '-t',
      String(frames / fps),
      '-movflags',
      '+faststart',
      '-metadata',
      'title=Afterlight · Perihelion',
      temp,
    ],
    { stdio: 'inherit' },
  );
  const probe = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', temp]),
  );
  const [v, a] = probe.streams;
  assert.equal(v.codec_name, 'h264');
  assert.equal(a.codec_name, 'aac');
  assert.equal(v.width, width);
  assert.equal(v.height, height);
  assert.equal(+v.nb_frames, frames);
  assert.equal(v.avg_frame_rate, fps + '/1');
  assert.equal(+a.channels, 2);
  // H.264 B-frames appear in decode order. Check every presentation
  // timestamp in display order to catch a skipped or repeated frame.
  const packets = JSON.parse(
    execFileSync('ffprobe', [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_packets',
      '-show_entries',
      'packet=pts_time',
      '-of',
      'json',
      temp,
    ]),
  ).packets;
  assert.equal(packets.length, frames);
  const pts = packets.map((p) => +p.pts_time).sort((x, y) => x - y);
  const maxFrameErrorUs = Math.max(...pts.map((t, i) => Math.abs(t - i / fps))) * 1e6;
  assert(maxFrameErrorUs < 1, 'Unexpected presentation timestamp in final movie');
  for (const track of [v, a])
    assert(Math.abs(+track.duration - frames / fps) < 0.025 && Math.abs(+track.start_time) < 0.001);
  Object.assign(report, {
    fileBytes: +probe.format.size,
    videoSeconds: +v.duration,
    audioSeconds: +a.duration,
    videoBitrate: +v.bit_rate,
    maxFrameErrorUs: +maxFrameErrorUs.toFixed(3),
    crf: quality,
    rendererSHA256: hash(fs.readFileSync(prefix + '.js')),
    scoreSHA256: hash(fs.readFileSync(song)),
    audioAlignment: audioAlignment(),
  });
  fs.renameSync(temp, out);
  if (process.env.REPORT)
    fs.writeFileSync(process.env.REPORT, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}
(async () => {
  try {
    const report = await render();
    finish(report);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(temp, { force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
