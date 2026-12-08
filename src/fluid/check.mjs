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
    const sampled = gpu.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const readout = gpu.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const sampler = gpu.createShaderModule({
      code:
        fluid.sampler +
        `
      @group(0) @binding(0) var<storage, read> pts: array<vec4f>;
      @group(0) @binding(1) var<storage, read_write> flow: array<vec4f>;
      @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
        if (id.x >= arrayLength(&pts)) { return; }
        let p = pts[id.x].xyz;
        flow[id.x] = vec4f(fluidVelocity(p), length(fluidVelocityFast(p)));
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
        { binding: 3, resource: { buffer: fluid.velocityGrid } },
      ],
    });
    async function read(buffer) {
      const encoder = gpu.createCommandEncoder();
      if (buffer === sampled) {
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
    async function play(loud) {
      for (let i = 0; i < 180; i++) {
        const encoder = gpu.createCommandEncoder();
        const t = i / 30;
        fluid.step(encoder, {
          time: t,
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
      effect += Math.hypot(quiet[i] - loud[i], quiet[i + 1] - loud[i + 1], quiet[i + 2] - loud[i + 2]);
      speed += Math.hypot(velocity[i], velocity[i + 1], velocity[i + 2]);
      fast += velocity[i + 3];
      radius = Math.max(radius, Math.hypot(loud[i], loud[i + 1], loud[i + 2]));
      density += loud[i + 3];
    }
    const error = (await gpu.popErrorScope())?.message;
    fluid.destroy();
    sampled.destroy();
    readout.destroy();
    gpu.destroy();
    return {
      error,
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
  assert.ok(result.radius <= 1.02 && result.radius > 0.45);
  assert.ok(result.meanDisplacement > 0.1);
  assert.ok(result.density > 0.3 && result.density < 2);
  assert.ok(result.speed > 0.02 && result.fast > 0.02);
} finally {
  await browser.close();
}
