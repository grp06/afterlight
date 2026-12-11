// Run from the project root with PW pointing at playwright-core if needed.
// This probes the actual GPU buffers, including transfer to the tracer field.
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright-core');
const script = await build({
  entryPoints: ['src/fluid/index.js'],
  write: false,
  bundle: true,
  globalName: 'Splash',
  loader: { '.wgsl': 'text' },
});
const browser = await chromium.launch({
  channel: 'chromium',
  args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
});
try {
  const page = await browser.newPage();
  await page.route('http://localhost/**', (route) =>
    route.fulfill({ body: '<!doctype html><title>Splash test</title>', contentType: 'text/html' }),
  );
  await page.goto('http://localhost/');
  await page.addScriptTag({ content: script.outputFiles[0].text });
  const result = await page.evaluate(async () => {
    const adapter = await navigator.gpu.requestAdapter();
    const gpu = await adapter.requestDevice();
    gpu.pushErrorScope('validation');
    // Leave the last workgroup incomplete to exercise all shader bounds.
    const fluid = await Splash.createFluid(gpu, 40009);
    const size = fluid.count * 16;
    const sampled = gpu.createBuffer({
      size,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    const contacts = gpu.createBuffer({
      size,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    const place = gpu.createBuffer({
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const readout = gpu.createBuffer({
      size,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    const sampler = gpu.createShaderModule({
      code:
        fluid.sampler +
        fluid.obstacles +
        `
      @group(0) @binding(0) var<storage, read> pts: array<vec4f>;
      @group(0) @binding(1) var<storage, read_write> flow: array<vec4f>;
      @group(0) @binding(2) var<storage, read_write> contact: array<vec4f>;
      @group(0) @binding(4) var<uniform> place: vec4f;
      @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
        if (id.x >= arrayLength(&pts)) { return; }
        let p = pts[id.x].xyz;
        flow[id.x] = vec4f(fluidVelocity(p), length(fluidVelocityFast(p)));
        contact[id.x] = vec4f(fluidDensity(p), barrier(p,place.x,place.y,place.z),0.,0.);
      }`,
    });
    const probe = await gpu.createComputePipelineAsync({
      layout: 'auto',
      compute: { module: sampler, entryPoint: 'main' },
    });
    const group = gpu.createBindGroup({
      layout: probe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: fluid.positions } },
        { binding: 1, resource: { buffer: sampled } },
        { binding: 2, resource: { buffer: contacts } },
        { binding: 3, resource: { buffer: fluid.velocityGrid } },
        { binding: 4, resource: { buffer: place } },
      ],
    });
    async function read(buffer) {
      const encoder = gpu.createCommandEncoder();
      if (buffer === sampled || buffer === contacts) {
        const pass = encoder.beginComputePass();
        pass.setPipeline(probe);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(Math.ceil(fluid.count / 64));
        pass.end();
      }
      encoder.copyBufferToBuffer(buffer, 0, readout, 0, size);
      gpu.queue.submit([encoder.finish()]);
      await readout.mapAsync(GPUMapMode.READ);
      const values = new Float32Array(readout.getMappedRange()).slice();
      readout.unmap();
      if (!values.every(Number.isFinite)) throw Error('Non-finite Splash sample');
      return values;
    }
    async function play(loud, kind = 0, frames = 180, voices = loud) {
      const site = { kind, seed: 0.59, scar: 0.23, growth: 0.76 };
      gpu.queue.writeBuffer(
        place,
        0,
        Float32Array.of(site.seed, site.kind, site.scar, site.growth),
      );
      for (let i = 0; i < frames; i++) {
        const encoder = gpu.createCommandEncoder();
        const t = i / 30;
        fluid.step(encoder, {
          place: site,
          time: t,
          sub: voices * 0.48,
          fracture: voices * Math.exp(-((i + 7) % 15) / 1.7),
          hat: voices * Math.exp(-(i % 5) / 1.2),
          lead: voices * 0.73,
          vocal: voices * 0.41,
          harmony: voices * 0.32,
          melody: 52 + ((i >> 3) % 4) * 5,
          interval: voices * 5,
          dt: 1 / 30,
          energy: loud * 0.78,
          air: loud * 0.44,
          bass: loud * 0.74,
          pitch: loud * (Math.floor(t * 2) % 12),
          hit: loud * Math.exp(-(i % 15) / 2),
          build: loud * (t > 2 && t < 4 ? 0.5 * (t - 2) : 0),
          drop: loud * (t >= 4 ? Math.exp(4 - t) : 0),
        });
        gpu.queue.submit([encoder.finish()]);
        if ((i + 1) % 24 === 0) await gpu.queue.onSubmittedWorkDone();
      }
      return read(fluid.positions);
    }
    const start = await read(fluid.positions);
    const quiet = await play(0);
    fluid.reset();
    const reset = await read(fluid.positions);
    const silent = await read(sampled);
    const loud = await play(1);
    const velocity = await read(sampled);
    let effect = 0,
      speed = 0,
      fast = 0,
      radius = 0,
      density = 0;
    for (let i = 0; i < loud.length; i += 4) {
      effect += Math.hypot(
        quiet[i] - loud[i],
        quiet[i + 1] - loud[i + 1],
        quiet[i + 2] - loud[i + 2],
      );
      speed += Math.hypot(velocity[i], velocity[i + 1], velocity[i + 2]);
      fast += velocity[i + 3];
      radius = Math.max(radius, Math.hypot(loud[i], loud[i + 1], loud[i + 2]));
      density += loud[i + 3];
    }
    // Exercise the same four fields, contacts and density lookup used by
    // the renderer. A sparse particle or a half-empty workgroup cannot hide
    // behind the global average. Test a live handoff with no reset as well.
    const modes = [];
    let transition = 0;
    for (let kind = 0; kind < 4; kind++) {
      if (kind === 1) {
        const next = await play(1, kind, 1);
        for (let i = 0; i < next.length; i += 4)
          transition = Math.max(
            transition,
            Math.hypot(next[i] - loud[i], next[i + 1] - loud[i + 1], next[i + 2] - loud[i + 2]),
          );
      }
      if (kind) fluid.reset();
      const points = kind ? await play(1, kind) : loud;
      const surface = await read(contacts);
      let near = 0,
        minimum = Infinity,
        mean = 0,
        maxRadius = 0;
      let y = 0,
        z = 0,
        yy = 0,
        zz = 0;
      for (let i = 0; i < points.length; i += 4) {
        near += surface[i + 1] < 0.075;
        minimum = Math.min(minimum, surface[i + 1]);
        mean += surface[i];
        y += points[i + 1];
        z += points[i + 2];
        yy += points[i + 1] ** 2;
        zz += points[i + 2] ** 2;
        maxRadius = Math.max(maxRadius, Math.hypot(points[i], points[i + 1], points[i + 2]));
      }
      const n = fluid.count;
      modes.push({
        kind,
        near,
        minimum,
        maxRadius,
        mean: mean / n,
        spreadY: Math.sqrt(yy / n - (y / n) ** 2),
        spreadZ: Math.sqrt(zz / n - (z / n) ** 2),
      });
    }
    fluid.reset();
    const noVoices = await play(1, 0, 180, 0);
    let voiceEffect = 0;
    for (let i = 0; i < loud.length; i += 4) {
      voiceEffect += Math.hypot(
        loud[i] - noVoices[i],
        loud[i + 1] - noVoices[i + 1],
        loud[i + 2] - noVoices[i + 2],
      );
    }
    // Fill all dormant slots, restore the oldest and compare the following
    // step with uninterrupted motion. This catches a cache of just splats.
    const visit = (id, dt = 1 / 60) => {
      const encoder = gpu.createCommandEncoder();
      fluid.step(encoder, {
        place: { id, kind: id % 4, seed: 0.38, scar: 0.3 },
        pitch: id % 12,
        hit: 0.6,
        time: id * 0.2,
        dt,
      });
      gpu.queue.submit([encoder.finish()]);
    };
    const matches = async (expected) =>
      (await read(fluid.positions)).every((x, i) => x === expected[i]);
    fluid.reset();
    visit(1);
    const initialBytes = fluid.cacheBytes;
    const first = await read(fluid.positions);
    visit(1);
    const continued = await read(fluid.positions);
    fluid.reset();
    const k = fluid.cacheCapacity;
    for (let i = 1; i <= k + 1; i++) visit(i);
    const fullBytes = fluid.cacheBytes;
    visit(1, 0);
    const restored = await matches(first);
    visit(1);
    const resumed = await matches(continued);
    visit(k + 2);
    const mostRecent = await read(fluid.positions);
    visit(2, 0);
    const evicted = await matches(mostRecent);
    const cacheHits = fluid.cacheHits;
    fluid.reset();
    visit(1, 0);
    const empty = (await matches(start)) && fluid.cacheHits === 0 && fluid.cacheBytes === 0;
    // A readback is only used by this test. Compare identical pressure
    // inputs with and without the evolving bed, then revisit its GPU page.
    const shore = (id, dt, landscape = true) => {
      const enc = gpu.createCommandEncoder();
      fluid.step(enc, {
        dt,
        place: { id, kind: 0, seed: 0.63, scar: 0.3 },
        sub: 0.8,
        hat: 0.6,
        bass: 0.7,
        energy: 0.8,
        landscape,
      });
      gpu.queue.submit([enc.finish()]);
    };
    async function sampleBed() {
      const encoder = gpu.createCommandEncoder();
      const bytes = 4096 * 16;
      encoder.copyBufferToBuffer(fluid.beds, fluid.bed * bytes, readout, 0, bytes);
      gpu.queue.submit([encoder.finish()]);
      await readout.mapAsync(GPUMapMode.READ);
      const row = new Float32Array(readout.getMappedRange(), 0, 4096 * 4).slice();
      readout.unmap();
      if (!row.every(Number.isFinite)) throw Error('Non-finite shore');
      return row;
    }
    fluid.reset();
    for (let i = 0; i < 90; i++) shore(1, 1 / 60, false);
    const control = await read(fluid.positions);
    fluid.reset();
    for (let i = 0; i < 90; i++) shore(1, 1 / 60);
    const stream = await read(fluid.positions);
    const bed = await sampleBed();
    const height = bed.filter((_, i) => i % 4 === 0);
    const deposited = bed.filter((v, i) => i % 4 === 1 && v > 0.005).length;
    const wet = bed.filter((v, i) => i % 4 === 2 && v > 0.01).length;
    const altered = stream.filter((v, i) => i % 4 !== 3 && Math.abs(v - control[i]) > 0.001).length;
    shore(2, 0);
    const clean = (await sampleBed()).every((x) => x === 0);
    shore(1, 0);
    const recalled = (await sampleBed()).every((x, i) => x === bed[i]);
    fluid.reset();
    shore(1, 0);
    const drained = (await sampleBed()).every((x) => x === 0);
    const basin = {
      min: Math.min(...height),
      max: Math.max(...height),
      deposited,
      wet,
      altered,
      clean,
      recalled,
      drained,
    };
    const error = (await gpu.popErrorScope())?.message;
    contacts.destroy();
    place.destroy();
    fluid.destroy();
    sampled.destroy();
    readout.destroy();
    gpu.destroy();
    return {
      error,
      modes,
      basin,
      cache: { initialBytes, fullBytes, capacity: k, cacheHits, restored, resumed, evicted, empty },
      transition,
      voiceEffect: voiceEffect / fluid.count,
      gpu: adapter.info.architecture,
      count: fluid.count,
      radius,
      reset: start.every((x, i) => x === reset[i]) && silent.every((x) => x === 0),
      meanDisplacement: effect / fluid.count,
      speed: speed / fluid.count,
      fast: fast / fluid.count,
      density: density / fluid.count,
    };
  });
  console.log(result);
  assert.equal(result.error, undefined);
  assert.equal(result.reset, true);
  const b = result.basin;
  assert(b.min < -0.01 && b.max > 0 && b.wet > 20 && b.deposited > 10);
  assert(b.altered > 100 && b.clean && b.recalled && b.drained);
  assert.deepEqual(result.cache, {
    initialBytes: 0,
    fullBytes: 8 * result.count * 76,
    capacity: 8,
    cacheHits: 1,
    restored: true,
    resumed: true,
    evicted: true,
    empty: true,
  });
  assert.ok(result.transition < 0.16, 'no instantaneous reseeding at a change of place');
  assert.ok(result.voiceEffect > 0.03, 'changing the voice tracks must alter the fluid');
  for (const mode of result.modes) {
    assert.ok(mode.mean > 0.25 && mode.mean < 2, 'sampled grid density');
    assert.ok(mode.minimum >= -0.001, 'water has entered a solid crystal');
    assert.ok(mode.near > 10, 'fluid is missing the columns');
    assert.ok(mode.maxRadius < 1.001, 'escaped the simulation region');
  }
  const [sea, falls, film] = result.modes;
  assert.ok(sea.spreadZ > sea.spreadY * 1.2, 'the sea should be broad and shallow');
  assert.ok(falls.spreadY > sea.spreadY * 1.2, 'the waterfall should turn the current upright');
  assert.ok(film.spreadY > film.spreadZ * 1.5, 'the folded film should be depth-compressed');
  assert.ok(result.radius <= 1.02 && result.radius > 0.45);
  assert.ok(result.meanDisplacement > 0.1);
  assert.ok(result.density > 0.3 && result.density < 2);
  assert.ok(result.speed > 0.02 && result.fast > 0.02);
} finally {
  await browser.close();
}
