import { initWebGPU, makeShader, U, BLEND_ADD } from '../js/gpu.js';
import { HASH, FS_VERT } from '../js/util.js';
import { Budget, FluidClock, memoryTier, upcomingImpact } from './performance.js';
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
import { World } from './world.js';
import { Stage, names, words } from './stage.js';
import { createGrowth } from './growth/index.js';
import atmosphere from './shaders/atmosphere.wgsl';
import shores from './shaders/basin.wgsl';
import forge from './shaders/forge.wgsl';
import land from './shaders/land.wgsl';

const levels = { auto: 0, light: 390000, high: 4000000, cinematic: 5200000, ultra: 10000000 };
const format = 'rgba16float';
const asBuffer = (buffer) => ({ buffer });
const entries = (...resources) => resources.map((resource, binding) => ({ resource, binding }));
const group = (device, pipeline, ...resources) =>
  device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: entries(...resources),
  });

// Timestamp actual passes. Reading back one tiny sample every five frames
// never synchronously waits for the GPU or copies any particle positions.
function profiler(device, stats) {
  if (!device.features.has('timestamp-query')) return null;
  const querySet = device.createQuerySet({ type: 'timestamp', count: 2 });
  const resolve = device.createBuffer({
    size: 256,
    usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
  });
  const staging = device.createBuffer({
    size: 80,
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
            ? { ...d, timestampWrites: { querySet, endOfPassWriteIndex: 1 } }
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
        copyBufferToBuffer: (...args) => enc.copyBufferToBuffer(...args),
        finish: () => enc.finish(),
      };
    },
    mark(i) {
      if (active) index = i;
    },
    finish(enc, indirect) {
      if (!active) return;
      enc.resolveQuerySet(querySet, 0, 2, resolve, 0);
      enc.copyBufferToBuffer(resolve, 0, staging, 0, 16);
      enc.copyBufferToBuffer(indirect, 0, staging, 16, 64);
    },
    read() {
      if (!active) return;
      pending = true;
      staging
        .mapAsync(GPUMapMode.READ)
        .then(() => {
          const bytes = staging.getMappedRange();
          const t = new BigUint64Array(bytes, 0, 2);
          const commands = new Uint32Array(bytes, 16, 16);
          stats.drawn = commands[0] + commands[4] + commands[8] + commands[12];
          const ms = Number(t[1] - t[0]) * 1e-6;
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
    throw Error(
      'Afterlight needs WebGPU. Try a recent desktop Chrome with hardware acceleration on.',
    );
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
    size: words * 4,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const nodes = U.storage(device, 4 * 128 * 384 * 32);
  const history = U.storage(device, 4 * 128 * 384 * 32);
  const segments = U.storage(device, 4 * 128 * 384 * 4 * 4);
  const indirect = U.storage(device, 64, GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_SRC);
  const tier = memoryTier(navigator);
  const growth = await createGrowth(device, tier.tiles);
  const sim = await createFluid(device, 40000, tier.water, growth.view);
  const world = new World(),
    stage = new Stage();
  const mercury = await createMercury(device, sim);
  const module = (text, name) => makeShader(device, text, name, report);
  const basin = module(score + HASH + sim.bedrock + shores, 'Sediment');
  const foundry = module(score + HASH + forge, 'Music construction');
  const glint = module(score + HASH + glints, 'Charged dust');
  const terrain = module(score + HASH + land, 'Lithosphere');
  const render = (label, m, vs, fs, topology = 'triangle-list', blend, depthWrite = false) =>
    device.createRenderPipelineAsync({
      label,
      layout: 'auto',
      vertex: { module: m, entryPoint: vs },
      fragment: {
        module: m,
        entryPoint: fs,
        targets: [
          {
            format,
            blend: blend
              ? { ...blend, alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' } }
              : undefined,
          },
        ],
      },
      primitive: { topology },
      depthStencil:
        m === glint || m === basin || m === foundry || m === terrain || label === 'Deep field'
          ? {
              format: 'depth32float',
              depthWriteEnabled: depthWrite,
              depthCompare: label === 'Deep field' ? 'always' : 'less-equal',
            }
          : undefined,
    });
  const [
    field,
    stars,
    silk,
    motes,
    gas,
    glass,
    geode,
    compact,
    floor,
    forest,
    mineral,
    aurora,
    arch,
    iris,
    choir,
    shatter,
    shoal,
    salt,
    fall,
    islands,
    scatter,
  ] = await Promise.all([
    device.createComputePipelineAsync({
      label: 'Ensamble • currents',
      layout: 'auto',
      compute: {
        module: module(score + sim.sampler + current, 'Current lattice'),
        entryPoint: 'flow',
      },
    }),
    render('Tracers', glint, 'stars', 'point', 'point-list', BLEND_ADD),
    render('Threads', glint, 'silk', 'gloss', 'triangle-strip', BLEND_ADD),
    render('Suspended dust', glint, 'motes', 'sparkle', 'triangle-strip', BLEND_ADD),
    render('Deep field', module(score + FS_VERT + sky, 'Nebula'), 'vs', 'fs'),
    render('Reflection', module(score + FS_VERT + composite, 'Event horizon'), 'vs', 'fs'),
    render('Mandelbox', module(score + FS_VERT + sim.obstacles + vault, 'Vault'), 'vs', 'fs'),
    device.createComputePipelineAsync({
      label: 'Visibility',
      layout: 'auto',
      compute: { module: module(score + visibility, 'Cull and compact'), entryPoint: 'compact' },
    }),
    render('Melodic terrain', terrain, 'bed', 'stone', 'triangle-strip', undefined, true),
    render('Arches and spires', terrain, 'spine', 'stone', 'triangle-strip', undefined, true),
    render('Frozen spray', terrain, 'crystal', 'stone', 'triangle-strip', undefined, true),
    render('Voice membrane', glint, 'veil', 'velvet', 'triangle-strip', BLEND_ADD),
    render('Melodic ribs', foundry, 'arch', 'alloy', 'triangle-strip', undefined, true),
    render('Harmonic iris', foundry, 'iris', 'alloy', 'triangle-strip', undefined, true),
    render('Harmonic fabric', foundry, 'choir', 'film', 'triangle-strip', BLEND_ADD),
    render('Splinters', foundry, 'shatter', 'alloy', 'triangle-strip', undefined, true),
    render('Waterline', basin, 'shoal', 'slate', 'triangle-strip', undefined, true),
    render('Salt crystals', basin, 'salt', 'slate', 'triangle-strip', undefined, true),
    render('Broken spire', basin, 'fall', 'slate', 'triangle-strip', undefined, true),
    render('Floating shelves', terrain, 'island', 'stone', 'triangle-strip', undefined, true),
    render(
      'Light transport',
      module(score + FS_VERT + atmosphere, 'Light transport'),
      'vs',
      'scatter',
    ),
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
  const shoalBG = group(device, shoal, ub, asBuffer(sim.beds));
  const saltBG = group(device, salt, ub, asBuffer(sim.beds));
  const fallBG = group(device, fall, ub);
  const [archBG, irisBG, choirBG, chipBG] = [arch, iris, choir, shatter].map((p) =>
    group(device, p, ub),
  );
  const chamberBG = group(device, geode, ub, growth.view, repeat);
  const [bedBG, spineBG, mineralBG] = [floor, forest, mineral].map((p) =>
    group(device, p, ub, growth.view, repeat),
  );
  const islandBG = group(device, islands, ub, growth.view, repeat);
  const skyBG = group(device, gas, ub, noise.createView(), repeat);
  const fieldBG = group(
    device,
    field,
    ub,
    asBuffer(nodes),
    asBuffer(history),
    asBuffer(sim.velocityGrid),
    growth.view,
    repeat,
  );
  const streamBG = group(device, silk, ub, asBuffer(nodes));
  const glowBG = group(device, stars, ub, asBuffer(nodes), asBuffer(segments));
  const cullBG = group(
    device,
    compact,
    ub,
    asBuffer(nodes),
    asBuffer(segments),
    asBuffer(indirect),
  );
  const motesBG = group(device, motes, ub);
  const veilBG = group(device, aurora, ub);
  let post,
    background,
    view,
    bg,
    phase = 0,
    rock,
    rockView,
    opaque,
    opaqueView,
    shafts,
    shaftView,
    scatterBG;
  const uniformData = new Float32Array(words);
  let chamber = 0,
    tone = 0,
    depth = 0;
  const opts = { quality: 'auto', fps: 0, intensity: 1, bloom: 0.64 };
  const governor = new Budget();
  let fluidClock = new FluidClock();
  let previousScale = 0;
  function resize() {
    const area = innerWidth * innerHeight;
    const target = {
      light: 950000,
      auto: 2240000,
      high: 3150000,
      cinematic: 3150000,
      ultra: 4200000,
    }[opts.quality];
    const zoom =
      Math.min(
        devicePixelRatio,
        Math.sqrt(target / area),
        device.limits.maxTextureDimension2D / Math.max(innerHeight, innerWidth),
      ) * (opts.quality === 'auto' ? governor.scale : 1);
    const w = Math.max(4, Math.floor(innerWidth * zoom)),
      h = Math.max(4, Math.floor(innerHeight * zoom));
    const scatterScale =
      opts.quality === 'cinematic' || opts.quality === 'ultra'
        ? 0.5
        : opts.quality === 'light'
          ? 0.04
          : 0.295;
    if (post && w === canvas.width && h === canvas.height && scatterScale === previousScale) return;
    previousScale = scatterScale;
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
    opaque?.destroy();
    opaque = device.createTexture({
      label: 'Landscape depth',
      size: [w, h],
      format: 'depth32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    opaqueView = opaque.createView();
    shafts?.destroy();
    shafts = device.createTexture({
      label: 'Atmosphere',
      size: [Math.ceil(w * scatterScale), Math.ceil(h * scatterScale)],
      format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    shaftView = shafts.createView();
    scatterBG = group(device, scatter, ub, opaqueView, mercury.view, post.sampler);
    bg = group(
      device,
      glass,
      ub,
      view,
      mercury.view,
      post.sampler,
      rockView,
      opaqueView,
      shaftView,
    );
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
  const pass = (encoder, attachment, depthView) =>
    encoder.beginRenderPass({
      colorAttachments: [
        { view: attachment, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] },
      ],
      depthStencilAttachment: depthView
        ? { view: depthView, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' }
        : undefined,
    });
  function frame(f, audio, dt, idle) {
    if (idle) phase += dt;
    else flight.update(f, audio);
    for (let i = 0; i < 3; i++) look[i] += (aim[i] - look[i]) * (1 - Math.exp(-dt * 5.25));
    const adaptive = opts.quality === 'auto' && !idle;
    if (adaptive) {
      const scale = governor.scale;
      governor.update(dt, stats, opts.fps, upcomingImpact(audio, f.t));
      if (governor.scale !== scale) resize();
    }
    const amount = levels[opts.quality] || (idle ? 2500000 : governor.count);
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
    const place = world.sample(f, audio, flight.dna);
    const regions = s.gateTimes.map((t) => world.region(audio, t, f.t, place));
    const active = idle ? 1 : s.release;
    const born = idle
      ? 1
      : Math.max(Math.min(1, data[2] * 1.7 + active * 0.3), Math.sqrt(data[4]) * 0.72);
    data[30] = born;
    // Reserve the eclipse for the title. While flying, the local fluid and
    // its three solid obstructions occupy the very same rotated coordinates.
    const near = Math.min(1, Math.max(0, (s.heroZ - 2.4) / 6.4));
    const far = Math.min(1, Math.max(0, (26 - s.heroZ) / 4.3));
    const glassWeight = idle ? 0.92 : near * near * (3 - 2 * near) * far * born;
    data[35] = idle ? 0.92 : 0;
    if (!idle) {
      const directions = [-0.06, 0.08, -0.08, 0.14];
      const bank = data[19];
      const lean = s.shape.seed > 0.5 ? 1 : -1;
      const x = (place.seed - 0.5) * 1.65 + lean * [0.28, 5.15, 4.4, 3.48][place.kind];
      const y = [-3.15, -0.34, -1.24, -2.5][place.kind];
      const d = s.fluid;
      d.scale = (5.4 + 0.78 * place.growth) * (1 + 0.048 * data[5] + 0.075 * f.drop);
      d.stretch = [
        [1.88, 0.6, 1.66],
        [0.7, 1.72, 1.02],
        [0.84, 1.17, 1.16],
        [1.07, 1.22, 1.07],
      ][place.kind];
      d.center[0] += Math.cos(bank) * x - Math.sin(bank) * y;
      d.center[1] += Math.sin(bank) * x + Math.cos(bank) * y;
      d.yaw = (place.seed - 0.5) * 0.92 + 0.11 * Math.sin(data[3] * 0.71);
      d.pitch = directions[place.kind] + 0.11 * Math.sin(data[3] * 0.44);
      d.roll = bank + lean * 0.18 * Math.cos(place.seed * 31);
      data.set([d.center[0], d.center[1], s.heroZ, d.scale, d.yaw, d.pitch, d.roll], 20);
    }
    data.set(s.fluid.stretch || [1, 1, 1], 688);
    data[27] = glassWeight;
    chamber = idle ? 0 : glassWeight;
    tone = smooth(tone, idle ? 0 : Math.sin(place.seed * 25.4), 2.25);
    depth = smooth(depth, idle ? 0.72 : 0.27 + 0.68 * flight.dna.complexity, 1.65);
    data.set([chamber, tone, depth, flight.dna.twist], 296);
    const raw = device.createCommandEncoder({ label: 'Afterlight' });
    const enc = timer?.wrap(raw, post) || raw;
    timer?.mark(0);
    const advance = dt * (idle ? 0.4 : active);
    let collapse = -1;
    for (let j = 0; j < s.strokes.length; j += 16) {
      const age = s.strokes[j + 3];
      if (age > 0.78) break;
      if (s.strokes[j + 8] > 0.19) {
        collapse = age;
        break;
      }
    }
    const event = {
      ...f,
      landscape: !idle,
      colony: growth.layer(place.id),
      collapse,
      dt: advance,
      time: data[2],
      hit: data[4],
      kick: data[5],
      place,
      idle,
    };
    // Only coalesce quiet, distant steps at high refresh. The audio clock,
    // terrain and hit response continue sampling every presented frame.
    const distant = glassWeight <= 0.001 || s.heroZ > 17;
    const quiet =
      adaptive &&
      distant &&
      dt < 0.015 &&
      f.drop < 0.04 &&
      data[4] < 0.19 &&
      data[5] < 0.2 &&
      f.fracture < 0.2 &&
      governor.reserve < 0.28;
    const simDt = fluidClock.step(advance, place.id, quiet);
    if (simDt !== null) sim.step(enc, { ...event, dt: simDt });
    const layer = growth.step(enc, event, place, advance, sim);
    stage.pack(data, s, f, place, layer, regions, growth, dt, idle);
    data[783] = collapse;
    data[694] = sim.bed;
    data[692] = canvas.height;
    data[695] =
      opts.quality === 'cinematic' || opts.quality === 'ultra'
        ? 2
        : opts.quality === 'light'
          ? 0
          : 1;
    data[693] = opts.quality === 'ultra' ? 1 : 0;
    Object.assign(stats, {
      strokes: data[781],
      iris: data[782] >= 0,
      lift: s.lift,
      cacheBytes: sim.cacheBytes + growth.cacheBytes + sim.bedBytes,
      bed: sim.bed,
      collapse,
      simStepped: simDt !== null,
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
      vault: chamber,
      liquid: glassWeight,
      restored: sim.cacheHits,
      place: place.id,
      kind: place.kind,
      landmark:
        data[1298] > 0.62
          ? 'Hanging gardens'
          : data[1297] > 0.7
            ? 'Organ cliffs'
            : data[1296] > 0.62
              ? 'Mirror sea'
              : names[place.kind],
      visits: place.visits,
      scar: place.scar,
      growth: place.growth,
      tile: layer,
      nextCrossing: s.crossingTime,
      lastCrossing: s.lastCrossing,
      gate: s.idx,
      gateZ: s.heroZ,
      pressureAge: s.age,
    });
    stats.surfaceArea = glassWeight > 0.001 ? mercury.render(enc, s.fluid) : 0;
    if (!stats.surfaceArea) data[27] = 0;
    device.queue.writeBuffer(uniforms, 0, data);
    enc.clearBuffer(indirect);
    const cp = enc.beginComputePass();
    cp.setPipeline(field);
    cp.setBindGroup(0, fieldBG);
    cp.dispatchWorkgroups((4 * 128 * 384) / 128);
    cp.setPipeline(compact);
    cp.setBindGroup(0, cullBG);
    cp.dispatchWorkgroups((4 * 128 * 384) / 128);
    cp.end();
    const cavern = pass(enc, rockView);
    if (chamber > 0.008) draw(cavern, geode, chamberBG);
    cavern.end();
    const light = pass(enc, view, opaqueView);
    draw(light, gas, skyBG);
    if (!idle) {
      draw(light, floor, bedBG, 386, 256);
      draw(light, forest, spineBG, 98, 4 * 112 * 7);
      if (data[1298] + data[1297] > 0.04) draw(light, islands, islandBG, 34, 4 * 12 * 24);
      if (glassWeight > 0.015) {
        draw(light, shoal, shoalBG, 128, 63);
        draw(light, salt, saltBG, 12, 4096);
        if (collapse >= 0 && collapse < 0.56) draw(light, fall, fallBG, 10, 84);
        draw(light, mineral, mineralBG, 14, 96 * 96);
      }
      if (data[781]) {
        draw(light, arch, archBG, 90, 48 * data[781]);
        if (data[782] >= 0) draw(light, iris, irisBG, 94, 36 * 2 * 6);
        draw(light, shatter, chipBG, 8, 256 * data[781]);
        if (data[781] > 1) draw(light, choir, choirBG, 74, 24 * (data[781] - 1));
      }
    }
    if (!idle) draw(light, aurora, veilBG, 384, 64);
    draw(light, silk, streamBG, 768, 512);

    light.setPipeline(stars);
    light.setBindGroup(0, glowBG);
    for (let i = 0; i < 4; i++) light.drawIndirect(indirect, i * 16);
    draw(light, motes, motesBG, 4, dust);
    light.end();
    if (!idle && data[695] > 0.5) {
      const atmospherePass = pass(enc, shaftView);
      draw(atmospherePass, scatter, scatterBG);
      atmospherePass.end();
    }
    const optical = pass(enc, post.hdrView);
    draw(optical, glass, bg);
    optical.end();
    const out = context.getCurrentTexture().createView();
    if (timer) timer.out = out;
    post.run(
      enc,
      out,
      {
        exposure: (idle ? 0.88 : 0.81) + 0.14 * data[4] + 0.04 * f.drop,
        bloom: opts.bloom * (idle ? 1 : 0.72) + 0.075 * f.air,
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
    world,
    growth,
    resize,
    aim,
    reset() {
      fluidClock = new FluidClock();
      flight.reset();
      sim.reset();
      world.reset();
      stage.reset();
      growth.reset();
      const encoder = device.createCommandEncoder();
      encoder.clearBuffer(history);
      device.queue.submit([encoder.finish()]);
      chamber = tone = depth = 0;
    },
  };
}
