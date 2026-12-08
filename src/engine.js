import { initWebGPU, makeShader, U, BLEND_ADD } from '../js/gpu.js';
import { HASH, FS_VERT, Governor } from '../js/util.js';
import { Post } from '../js/post.js';
import { createFluid } from './fluid/index.js';
import { createMercury } from './mercury/index.js';
import score from './shaders/score.wgsl';
import visibility from './shaders/visibility.wgsl';
import current from './shaders/current.wgsl';
import glints from './shaders/glints.wgsl';
import vault from './shaders/vault.wgsl';
import sky from './shaders/sky.wgsl';
import composite from './shaders/composite.wgsl';
import { Flight } from './flight.js';

const levels = { auto: 0, light: 390000, high: 4000000, ultra: 10000000 };
const format = 'rgba16float';
const asBuffer = (buffer) => ({ buffer });
const entries = (...resources) => resources.map((resource, binding) => ({ resource, binding }));
const group = (device, pipeline, ...resources) =>
  device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: entries(...resources) });

// Timestamp actual passes. Reading back one tiny sample every five frames
// never synchronously waits for the GPU or copies any particle positions.
function profiler(device, stats) {
  if (!device.features.has('timestamp-query')) return null;
  const querySet = device.createQuerySet({ type: 'timestamp', count: 6 });
  const resolve = device.createBuffer({
    size: 256,
    usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
  });
  const staging = device.createBuffer({
    size: 56,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  let pending = false,
    active = false,
    index = null;
  function stamp(desc) {
    if (index == null) return desc;
    const i = index;
    index = null;
    return { ...desc, timestampWrites: { querySet, beginningOfPassWriteIndex: i } };
  }
  return {
    wrap(enc, post) {
      active = !pending && stats.frames % 5 === 0;
      post.rpass = null;
      if (!active) return enc;
      post.rpass = (e, d) =>
        e.beginRenderPass(
          d.colorAttachments[0].view === this.out
            ? { ...d, timestampWrites: { querySet, endOfPassWriteIndex: 5 } }
            : d,
        );
      return {
        beginRenderPass(desc) {
          return enc.beginRenderPass(stamp(desc));
        },
        beginComputePass(desc = {}) {
          return enc.beginComputePass(stamp(desc));
        },
        clearBuffer: (...args) => enc.clearBuffer(...args),
        finish: () => enc.finish(),
      };
    },
    mark(i) {
      if (active) index = i;
    },
    finish(enc, indirect) {
      if (!active) return;
      enc.resolveQuerySet(querySet, 0, 6, resolve, 0);
      enc.copyBufferToBuffer(resolve, 0, staging, 0, 48);
      enc.copyBufferToBuffer(indirect, 0, staging, 48, 4);
    },
    read() {
      if (!active) return;
      pending = true;
      staging
        .mapAsync(GPUMapMode.READ)
        .then(() => {
          const bytes = staging.getMappedRange();
          const t = new BigUint64Array(bytes, 0, 6);
          stats.drawn = new Uint32Array(bytes, 48, 1)[0];

          const begin = t
            .slice(0, 5)
            .filter((v) => v > 0n)
            .reduce((a, b) => (a < b ? a : b), t[5]);
          const ms = Number(t[5] - begin) * 1e-6;
          if (ms > 0 && ms < 500) {
            stats.ms = ms;
            stats.gpuMs = stats.gpuMs ? stats.gpuMs * 0.79 + ms * 0.21 : ms;
            // Tiled GPUs overlap stages, so adjacent timestamp differences are not individual pass costs.
            stats.gpuSamples = (stats.gpuSamples || 0) + 1;
          }
          staging.unmap();
        })
        .catch(() => {})
        .finally(() => (pending = false));
    },
  };
}

export async function createEngine(canvas, stats, report) {
  const context = canvas.getContext('webgpu');
  const gpu = await initWebGPU(report);
  if (!context || !gpu)
    throw Error('Afterlight needs WebGPU. Try a recent desktop Chrome with hardware acceleration on.');
  const { device, info } = gpu;
  stats.timeQueries = device.features.has('timestamp-query');
  stats.adapter = info;
  const output = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format: output, alphaMode: 'opaque' });
  device.pushErrorScope('validation');
  const flight = new Flight(),
    timer = profiler(device, stats);
  const uniforms = device.createBuffer({
    label: 'Score',
    size: 1200,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const nodes = U.storage(device, 4 * 128 * 384 * 32);
  const segments = U.storage(device, 4 * 128 * 384 * 4);
  const indirect = U.storage(device, 16, GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_SRC);
  const sim = await createFluid(device, 40000);
  const mercury = await createMercury(device, sim);
  const module = (text, name) => makeShader(device, text, name, report);
  const glint = module(score + HASH + glints, 'Charged dust');
  const render = (label, m, vs, fs, topology = 'triangle-list', blend) =>
    device.createRenderPipelineAsync({
      label,
      layout: 'auto',
      vertex: { module: m, entryPoint: vs },
      fragment: { module: m, entryPoint: fs, targets: [{ format, blend }] },
      primitive: { topology },
    });
  const [field, stars, silk, motes, gas, glass, geode, ribs, compact] = await Promise.all([
    device.createComputePipelineAsync({
      label: 'Ensamble • currents',
      layout: 'auto',
      compute: { module: module(score + sim.sampler + current, 'Current lattice'), entryPoint: 'flow' },
    }),
    render('Tracers', glint, 'stars', 'point', 'point-list', BLEND_ADD),
    render('Threads', glint, 'silk', 'gloss', 'triangle-strip', BLEND_ADD),
    render('Suspended dust', glint, 'motes', 'sparkle', 'triangle-strip', BLEND_ADD),
    render('Deep field', module(score + FS_VERT + sky, 'Nebula'), 'vs', 'fs'),
    render('Reflection', module(score + FS_VERT + composite, 'Event horizon'), 'vs', 'fs'),
    render('Mandelbox', module(score + FS_VERT + vault, 'Vault'), 'vs', 'fs'),
    render('Half-beat relief', glint, 'ribs', 'glassRib', 'triangle-strip', BLEND_ADD),
    device.createComputePipelineAsync({
      label: 'Visibility',
      layout: 'auto',
      compute: { module: module(score + visibility, 'Cull and compact'), entryPoint: 'compact' },
    }),
  ]);
  const noise = device.createTexture({
    size: [256, 256],
    format: 'r8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  let seed = 183137;
  const pixels = Uint8Array.from(
    { length: 65536 },
    () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 24,
  );
  device.queue.writeTexture({ texture: noise }, pixels, { bytesPerRow: 256 }, [256, 256]);
  const repeat = device.createSampler({
    minFilter: 'linear',
    magFilter: 'linear',
    addressModeU: 'repeat',
    addressModeV: 'repeat',
  });
  const ub = asBuffer(uniforms);
  const chamberBG = group(device, geode, ub);
  const skyBG = group(device, gas, ub, noise.createView(), repeat);
  const fieldBG = group(
    device,
    field,
    ub,
    asBuffer(nodes),
    asBuffer(sim.positions),
    asBuffer(sim.velocityGrid),
  );
  const streamBG = group(device, silk, ub, asBuffer(nodes));
  const glowBG = group(device, stars, ub, asBuffer(nodes), asBuffer(segments));
  const cullBG = group(device, compact, ub, asBuffer(nodes), asBuffer(segments), asBuffer(indirect));
  const ribsBG = group(device, ribs, ub);
  const motesBG = group(device, motes, ub);
  let post,
    background,
    view,
    bg,
    phase = 0,
    rock,
    rockView;
  const uniformData = new Float32Array(300);
  let chamber = 0,
    tone = 0,
    depth = 0;
  const opts = { quality: 'auto', intensity: 1, bloom: 0.64 };
  const governor = new Governor({
    min: 300000,
    max: 8000000,
    value: 2500000,
    stepUp: (v) => v + 500000,
    stepDown: (v) => Math.floor(v * 0.73),
    lowMs: 9.6,
    highMs: 13.65,
    every: 0.7,
  });
  let autoScale = 1,
    slow = 0,
    faster = 0;
  function resize() {
    const area = innerWidth * innerHeight;
    const target = { light: 950000, auto: 2240000, high: 3150000, ultra: 4200000 }[opts.quality];
    const zoom =
      Math.min(
        devicePixelRatio,
        Math.sqrt(target / area),
        device.limits.maxTextureDimension2D / Math.max(innerHeight, innerWidth),
      ) * (opts.quality === 'auto' ? autoScale : 1);
    const w = Math.max(4, Math.floor(innerWidth * zoom)),
      h = Math.max(4, Math.floor(innerHeight * zoom));
    if (post && w === canvas.width && h === canvas.height) return;
    canvas.width = w;
    canvas.height = h;
    post?.destroy();
    background?.destroy();
    post = new Post(device, output, w, h);
    background = device.createTexture({
      label: 'Star field',
      size: [w, h],
      format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    view = background.createView();
    mercury.resize(w * 0.62, h * 0.62);
    rock?.destroy();
    rock = device.createTexture({
      label: 'Vault',
      size: [Math.ceil(w * 0.48), Math.ceil(h * 0.48)],
      format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    rockView = rock.createView();
    bg = group(device, glass, ub, view, mercury.view, post.sampler, rockView);
    stats.width = w;
    stats.height = h;
  }
  resize();
  const setup = await device.popErrorScope();
  if (setup) throw Error(setup.message);
  stats.gpu = true;
  const look = [0, 0, 0],
    aim = [0, 0, 0];
  const draw = (pass, pipe, bindings, n = 3, i = 1) => {
    pass.setPipeline(pipe);
    pass.setBindGroup(0, bindings);
    pass.draw(n, i);
  };
  const pass = (encoder, attachment) =>
    encoder.beginRenderPass({
      colorAttachments: [
        { view: attachment, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] },
      ],
    });
  function frame(f, audio, dt, idle) {
    if (idle) phase += dt;
    else flight.update(f, audio);
    for (let i = 0; i < 3; i++) look[i] += (aim[i] - look[i]) * (1 - Math.exp(-dt * 5.25));
    if (opts.quality === 'auto') {
      const ms = stats.gpuMs || dt * 1000 * 0.72;
      governor.update(dt, ms);
      slow = ms > 15.3 && governor.value < 610000 ? slow + dt : 0;
      faster = ms < 9.2 && autoScale < 1 ? faster + dt : 0;
      if (slow > 1.4 || faster > 3.8) {
        autoScale = Math.min(1, Math.max(0.57, autoScale + (slow > 1.4 ? -0.1 : 0.07)));
        slow = faster = 0;
        resize();
      }
    }
    const amount = levels[opts.quality] || governor.value;
    const dust = opts.quality === 'light' ? 21000 : 56000;
    const s = flight.pack(
      f,
      canvas.width / canvas.height,
      dt,
      idle,
      phase,
      opts.intensity,
      dust,
      amount,
      look,
    );
    const data = uniformData;
    data.set(s.data);
    const smooth = (x, y, rate) => x + (y - x) * (1 - Math.exp(-dt * rate));
    const gate = s.shape.seed;
    const shape = flight.dna;
    const lift = Math.min(1, Math.max(0, (s.heroZ - 1.3) / 4), Math.max(0, (26 - s.heroZ) / 5.6));
    const active = idle ? 1 : s.release;
    // The title view is an instrument preview. During playback, the first
    // audible phrase grows from the dark and rests settle back into it.
    const born = idle ? 1 : Math.max(Math.min(1, data[2] * 0.79) * active, Math.sqrt(data[4]) * 0.68);
    data[30] = born;
    // A spectral fingerprint selects the material. The mechanical envelope is
    // continuous across portals, even when a motif returns in a new register.
    const growth = Math.min(
      1,
      Math.max(
        0,
        Math.sin(shape.seed * 25.4 + shape.twist * 0.47) * 0.62 + 0.29 + 0.65 * f.build + 0.38 * f.drop,
      ),
    );
    chamber = smooth(chamber, idle ? 0 : growth * active, 1.6);
    const opacity = idle
      ? 0.94
      : Math.min(
          1,
          Math.max(
            0.025,
            0.4 +
              0.76 * Math.cos(gate * 18.1) +
              0.38 * flight.power +
              0.18 * f.drop -
              0.34 * f.breakdown,
          ),
        );
    const amountOfGlass = opacity * (1 - 0.77 * chamber);
    // Some themes carry a dark horizon. Others open all the way through.
    data[35] = idle
      ? 1
      : Math.min(
          1,
          Math.max(0.015, 0.31 - 0.83 * Math.cos(gate * 14.8 + 1.9) + 0.68 * f.build + 0.26 * f.drop),
        ) *
        (1 - 0.74 * chamber);
    const radius = idle ? 0.84 : 0.74 + 0.14 * Math.sin(gate * 13) + 0.05 * flight.power;
    s.fluid.scale *= radius;
    data[23] = s.fluid.scale;
    data[27] = lift * amountOfGlass * born;
    tone = smooth(tone, idle ? 0 : Math.sin(shape.seed * 22.32), 1.25);
    depth = smooth(depth, idle ? 0.72 : 0.27 + 0.68 * shape.complexity, 1.65);
    data.set([chamber, tone, depth, shape.twist], 296);
    stats.vault = chamber;
    stats.liquid = data[27];
    Object.assign(stats, {
      t: f.t,
      hit: data[4],
      kick: data[5],
      motif: s.motif,
      seed: s.shape.seed,
      travel: s.travel,
      particles: amount,
      fluid: sim.count,
      bpm: f.bpm || 0,
      section: f.section || 'idle',
      echo: flight.dna.returnStrength,
    });
    device.queue.writeBuffer(uniforms, 0, data);
    const raw = device.createCommandEncoder({ label: 'Afterlight' });
    const enc = timer?.wrap(raw, post) || raw;
    timer?.mark(0);
    sim.step(enc, {
      ...f,
      dt: dt * (idle ? 0.4 : s.release),
      time: data[2],
      hit: data[4],
      kick: data[5],
    });
    timer?.mark(1);
    mercury.render(enc, s.fluid);
    timer?.mark(2);
    enc.clearBuffer(indirect);
    const cp = enc.beginComputePass();
    cp.setPipeline(field);
    cp.setBindGroup(0, fieldBG);
    cp.dispatchWorkgroups((4 * 128 * 384) / 128);
    cp.setPipeline(compact);
    cp.setBindGroup(0, cullBG);
    cp.dispatchWorkgroups((4 * 128 * 384) / 128);
    cp.end();
    timer?.mark(3);
    const cavern = pass(enc, rockView);
    if (chamber > 0.008) draw(cavern, geode, chamberBG);
    cavern.end();
    const light = pass(enc, view);
    draw(light, gas, skyBG);
    draw(light, silk, streamBG, 768, 512);
    if (!idle) draw(light, ribs, ribsBG, 320, 192);
    light.setPipeline(stars);
    light.setBindGroup(0, glowBG);
    light.drawIndirect(indirect, 0);
    draw(light, motes, motesBG, 4, dust);
    light.end();
    timer?.mark(4);
    const optical = pass(enc, post.hdrView);
    draw(optical, glass, bg);
    optical.end();
    const out = context.getCurrentTexture().createView();
    if (timer) timer.out = out;
    post.run(
      enc,
      out,
      {
        exposure: 0.88 + 0.105 * data[4] + 0.09 * f.drop,
        bloom: opts.bloom + 0.1 * f.air,
        vignette: 0.73,
        lift: [0.004, 0.006, 0.016],
        grain: 0.016,
      },
      data[2],
    );
    timer?.finish(raw, indirect);
    device.queue.submit([enc.finish()]);
    timer?.read();
    stats.frames++;
  }
  return {
    frame,
    device,
    opts,
    flight,
    resize,
    aim,
    reset() {
      flight.reset();
      sim.reset();
      chamber = tone = depth = 0;
    },
  };
}
