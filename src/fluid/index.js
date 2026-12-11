// Adapted from matsuoka-601/Splash, mls-mpm/mls-mpm.ts at 3df5d621, MIT.
// The solver and its render positions stay on the GPU throughout playback.
import bedrock from './bedrock.wgsl';
import source from './splash.wgsl';
import sample from './sample.wgsl';
import obstacles from './barrier.wgsl';

const tau = 2 * Math.PI;
const unit = (x) => Math.max(0, Math.min(1, Number.isFinite(x) ? x : 0));

// A low-discrepancy slab of water, swept into a wave. The per-particle
// volume follows the grid resolution, so density matches across budgets.
function seed(count, scale, center) {
  const particles = new Float32Array(count * 20);
  const points = new Float32Array(count * 4);
  const radius = 0.78 * scale;
  const height = count / (2.75 * Math.PI * radius ** 2);
  for (let i = 0; i < count; i++) {
    const a = tau * ((i * 0.7548776662466927) % 1);
    const r = radius * Math.sqrt((i + 0.5) / count);
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const h = ((i * 0.5698402909980532 + 0.5) % 1) - 0.5;
    const y = h * height + scale * (0.14 * Math.sin((4 * x + z) / scale) - 0.09);
    const off = i * 20,
      p = i * 4;
    particles[off] = center + x;
    particles[off + 1] = center + y;
    particles[off + 2] = center + z;
    particles[off + 3] = 0.88;
    particles[off + 4] = 0.4 + (0.46 * z) / scale;
    particles[off + 5] = 0.3 * Math.cos((4 * x + z) / scale);
    particles[off + 6] = (-0.37 * x) / scale;
    points[p] = x / scale;
    points[p + 1] = y / scale;
    points[p + 2] = z / scale;
    points[p + 3] = 0.88;
  }
  return { particles, points };
}

export async function createFluid(device, count = 40000, limit = 8, atlas) {
  if (!Number.isInteger(count) || count < 1 || count > 250000)
    throw new RangeError('Splash expects 1 to 250000 particles.');
  const side = Math.max(24, 4 * Math.round(14 * Math.cbrt(count / 40000)));
  const scale = side / 2 - 3;
  const buffer = (label, size, flags) =>
    device.createBuffer({
      label: 'Splash ' + label,
      size,
      usage: flags | GPUBufferUsage.COPY_DST,
    });
  const { STORAGE, UNIFORM, COPY_SRC, VERTEX } = GPUBufferUsage;
  const particles = buffer('affine particles', 80 * count, STORAGE | COPY_SRC);
  const cells = buffer('mass and momentum', 16 * side ** 3, STORAGE | COPY_SRC);
  const positions = buffer('surface', 16 * count, STORAGE | VERTEX | COPY_SRC);
  const bytes = count * 76;
  const cacheCapacity = Math.max(1, Math.min(limit, Math.floor((32 * 1024 * 1024) / bytes)));
  const layouts = device.createBindGroupLayout({
    entries: [1, 3, 4].map((binding) => ({
      binding,
      visibility: GPUShaderStage.COMPUTE,
      buffer: { type: 'storage' },
    })),
  });
  const exchangeLayout = device.createPipelineLayout({ bindGroupLayouts: [layouts] });
  function allocate() {
    const data = buffer('dormant place', bytes, STORAGE);
    const bindings = device.createBindGroup({
      layout: layouts,
      entries: [particles, positions, data].map((buffer, i) => ({
        binding: [1, 3, 4][i],
        resource: { buffer },
      })),
    });
    return { data, bindings };
  }
  const sleeping = new Map();
  function release() {
    for (const { slot } of sleeping.values()) slot.data.destroy();
    sleeping.clear();
  }
  let activePlace = 0,
    cacheHits = 0;
  const bankBytes = 4096 * 16;
  const beds = buffer('Eroding shores', bankBytes * (1 + cacheCapacity), STORAGE | COPY_SRC);
  const impacts = buffer('Sediment flux', 4096 * 4, STORAGE);
  const banks = new Map();
  let bed = 0;
  const fallback = atlas
    ? null
    : device.createTexture({
        size: [1, 1, 1],
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING,
      });
  const colonies = atlas || fallback.createView({ dimension: '2d-array' });
  const uniforms = buffer('score', 112, UNIFORM);
  const data = new Float32Array(28);
  const module = device.createShaderModule({
    label: 'Splash MLS-MPM',
    code: obstacles + bedrock + source,
  });
  const layout = device.createBindGroupLayout({
    label: 'Splash buffers',
    entries: [
      ...[uniforms, particles, cells, positions, beds, impacts].map((_, i) => ({
        binding: [0, 1, 2, 3, 5, 6][i],
        visibility: GPUShaderStage.COMPUTE,
        buffer: { type: i ? 'storage' : 'uniform' },
      })),
      { binding: 7, visibility: GPUShaderStage.COMPUTE, texture: { viewDimension: '2d-array' } },
    ],
  });
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const group = device.createBindGroup({
    layout,
    entries: [
      ...[uniforms, particles, cells, positions, beds, impacts].map((buffer, i) => ({
        binding: [0, 1, 2, 3, 5, 6][i],
        resource: { buffer },
      })),
      { binding: 7, resource: colonies },
    ],
  });
  function destroy() {
    release();
    fallback?.destroy();
    for (const b of [uniforms, particles, cells, positions, beds, impacts]) b.destroy();
  }
  const [save, swap, ...stages] = await Promise.all([
    ...[false, true].map((restore) =>
      device.createComputePipelineAsync({
        label: restore ? 'Restore Splash' : 'Store Splash',
        layout: exchangeLayout,
        compute: { module, entryPoint: 'exchange', constants: { RESTORE: restore ? 1 : 0 } },
      }),
    ),
    ...['p2g', 'pressure', 'advect', 'g2p', 'erode'].map((entryPoint) =>
      device.createComputePipelineAsync({
        label: 'Splash ' + entryPoint,
        layout: pipelineLayout,
        compute: { module, entryPoint, constants: { SIDE: side } },
      }),
    ),
  ]).catch((error) => {
    destroy();
    throw error;
  });

  const initial = seed(count, scale, side * 0.5);
  let pitchPhase,
    pitchX,
    pitchY,
    advanced = false;
  function reset() {
    activePlace = cacheHits = bed = 0;
    banks.clear();
    release();
    pitchPhase = 0;
    pitchX = 1;
    pitchY = 0;
    device.queue.writeBuffer(particles, 0, initial.particles);
    device.queue.writeBuffer(positions, 0, initial.points);
    if (advanced) {
      const encoder = device.createCommandEncoder({ label: 'Splash reset' });
      encoder.clearBuffer(cells);
      device.queue.submit([encoder.finish()]);
      advanced = false;
    }
  }
  reset();
  function visit(encoder, id) {
    const previous = activePlace;
    if (id === previous) return false;
    activePlace = id;
    const incoming = sleeping.get(id);
    if (!previous && !incoming) return false;
    let slot;
    if (incoming) {
      slot = incoming.slot;
      sleeping.delete(id);
      cacheHits++;
    } else if (sleeping.size < cacheCapacity) {
      slot = allocate();
    } else {
      const oldest = sleeping.keys().next().value;
      slot = sleeping.get(oldest).slot;
      sleeping.delete(oldest);
    }
    if (previous) sleeping.set(previous, { slot, pitchPhase, pitchX, pitchY });

    if (incoming) ({ pitchPhase, pitchX, pitchY } = incoming);
    const pass = encoder.beginComputePass({ label: 'Visit Splash cache' });
    pass.setPipeline(incoming ? swap : save);
    pass.setBindGroup(0, slot.bindings);
    pass.dispatchWorkgroups(Math.ceil(count / 128));
    pass.end();
    return !!incoming;
  }
  function step(encoder, frame) {
    const id = frame.idle ? 0 : frame.place?.id || 0;
    const restored = visit(encoder, id);
    const enabled = !!(frame.landscape && id);
    if (enabled) {
      if (banks.has(id)) {
        bed = banks.get(id);
        banks.delete(id);
      } else {
        if (banks.size <= cacheCapacity) bed = banks.size;
        else {
          const first = banks.keys().next().value;
          bed = banks.get(first);
          banks.delete(first);
        }
        encoder.clearBuffer(beds, bed * bankBytes, bankBytes);
      }
      banks.set(id, bed);
    }
    if (!(frame.dt > 0)) {
      if (restored) encoder.clearBuffer(cells);
      return;
    }
    advanced = true;
    // Keep the same simulation rate at 24, 30, 60 and 120 Hz. At most two
    // bounded CFL steps, even after the tab has been asleep for a long time.
    const dt = Math.min(0.042, frame.dt);
    const substeps = dt > 0.021 ? 2 : 1;
    const t = Number.isFinite(frame.time) ? frame.time : 0;
    if (frame.pitch >= 0 && frame.pitch < 12) {
      const phase = (frame.pitch * tau) / 12,
        f = 1 - Math.exp(-dt * 5);
      pitchX += (Math.cos(phase) - pitchX) * f;
      pitchY += (Math.sin(phase) - pitchY) * f;
      if (pitchX ** 2 + pitchY ** 2 > 0.04) pitchPhase = Math.atan2(pitchY, pitchX);
    }
    const bass = unit(frame.bass),
      energy = unit(frame.energy);
    const hit = Math.max(unit(frame.kick), unit(frame.hit) * 0.7);
    const drop = unit(frame.drop),
      build = unit(frame.build);
    const place = frame.place;
    const note = Number.isFinite(frame.melody) && frame.melody >= 0 ? frame.melody : 60;
    const interval = Math.max(-12, Math.min(12, frame.interval || 0));
    data[0] = (dt * 10) / substeps;
    data[1] = bass;
    data[2] = energy;
    data[3] = hit;
    data[4] = unit(frame.air);
    data[5] = drop;
    data[6] = build;
    data[7] = t;
    data[8] = unit(place?.seed ?? 0.5);
    data[9] = Math.min(3, Math.max(0, Math.round(place?.kind || 0)));
    data[10] = unit(place?.scar);
    data[11] = unit(place?.growth);
    data[12] = unit(frame.sub);
    data[13] = unit(frame.fracture);
    data[14] = unit(frame.vocal);
    data[15] = unit(frame.hat);
    data[16] = unit(frame.lead);
    data[17] = unit(frame.harmony);
    data[18] = unit((note - 36) / 48);
    data[19] = interval / 12;
    data[20] = Math.cos(pitchPhase);
    data[21] = Math.sin(pitchPhase);
    data[22] = Math.cos(1.53 * t + pitchPhase);
    data[23] = Math.sin(1.53 * t + pitchPhase);
    data.set([bed, frame.colony ?? -1, frame.collapse ?? -1, enabled ? 1 : 0], 24);
    device.queue.writeBuffer(uniforms, 0, data);
    for (let substep = 0; substep < substeps; substep++) {
      encoder.clearBuffer(cells);
      const pass = encoder.beginComputePass({ label: 'Splash free surface' });
      pass.setBindGroup(0, group);
      for (let i = 0; i < stages.length; i++) {
        if (i === 4 && !enabled) break;
        pass.setPipeline(stages[i]);
        pass.dispatchWorkgroups(Math.ceil((i === 4 ? 4096 : i === 2 ? side ** 3 : count) / 64));
      }
      pass.end();
    }
  }
  return {
    count,
    cacheCapacity,
    beds,
    bedrock,
    get bed() {
      return bed;
    },
    get bedBytes() {
      return beds.size + impacts.size;
    },
    get cacheBytes() {
      return sleeping.size * bytes;
    },
    get cacheHits() {
      return cacheHits;
    },
    positions,
    radius: 0.62 / scale,
    step,
    reset,
    destroy,
    side,
    velocityGrid: cells,
    obstacles,
    sampler: sample.replace('SPLASH_SIDE_VALUE', String(side)),
  };
}
