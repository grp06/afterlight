// A bounded collection of living relief maps. Only the place under the
// camera consumes compute time. Its agents and chemistry survive departure.
import source from './garden.wgsl';

const size = 256;
const capacity = 40;
const agents = 12288;
const cells = size * size;
const unit = (v) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

export async function createGrowth(device) {
  const texture = device.createTexture({
    label: 'Trail, coral, standing wave, mineral',
    size: [size, size, capacity],
    format: 'rgba8unorm',
    usage:
      GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
  });
  const view = texture.createView({ dimension: '2d-array' });
  const store = (label, bytes, usage = GPUBufferUsage.STORAGE) =>
    device.createBuffer({ label, size: bytes, usage });
  const buffers = [
    store('Growth conductor', 336, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST),
    store('Dormant colonies', capacity * cells * 8),
    store('Diffusion scratch', cells * 8),
    store('Foragers', agents * capacity * 16),
    store('Scent and mineral grains', cells * 4),
    store('Resonating plate', cells * 4),
  ];
  const layout = device.createBindGroupLayout({
    entries: [
      ...buffers.map((_, binding) => ({
        binding,
        visibility: GPUShaderStage.COMPUTE,
        buffer: { type: binding ? 'storage' : 'uniform' },
      })),
      { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
      {
        binding: 7,
        visibility: GPUShaderStage.COMPUTE,
        storageTexture: { format: 'rgba8unorm', viewDimension: '2d-array', access: 'write-only' },
      },
    ],
  });
  const module = device.createShaderModule({ label: 'UMBRAL VX • colonies', code: source });
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const [plant, plate, forage, mineral, diffuse, finish] = await Promise.all(
    ['plant', 'plate', 'forage', 'mineral', 'diffuse', 'finish'].map((entryPoint) =>
      device.createComputePipelineAsync({
        label: 'Colony ' + entryPoint,
        layout: pipelineLayout,
        compute: { module, entryPoint, constants: { FLOCK: agents } },
      }),
    ),
  );

  let group, bound;
  const book = new Map();
  const data = new Float32Array(84);
  const index = new Uint32Array(data.buffer);
  function step(enc, f, place, dt, sim) {
    if (bound !== sim.positions) {
      bound = sim.positions;
      group = device.createBindGroup({
        layout,
        entries: [
          ...[...buffers, bound].map((buffer, binding) => ({ binding, resource: { buffer } })),
          { binding: 7, resource: view },
        ],
      });
    }
    const known = book.get(place.id);
    let page = known;
    if (!known) {
      let slot = book.size;
      if (slot === capacity) {
        const eldest = book.keys().next().value;
        slot = book.get(eldest).slot;
        book.delete(eldest);
      }
      page = { slot, tick: 0, phase: 0, note: -1 };
    } else book.delete(place.id);
    book.set(place.id, page);
    // Integrate at 60 Hz regardless of the display. Skip dormant pages and
    // clamp catch-up work after wake. A newly allocated slice is always seeded.
    page.phase += Math.min(3, Math.max(0, dt * 60));
    const steps = Math.floor(page.phase + 1e-6);
    page.phase -= steps;
    if (!steps && known) return page.slot;
    if (f.melody >= 0 && f.lead > 0.04) page.note = Math.round(f.melody);
    index.set([page.slot, page.tick, known ? 0 : 1, sim.count]);
    data.set([place.seed, place.kind, unit(place.scar), unit(place.growth)], 4);
    data.set(
      [page.note, Math.max(-24, Math.min(24, f.interval || 0)), unit(f.harmony), unit(f.lead)],
      8,
    );
    data.set([unit(f.sub), unit(f.hat), unit(f.fracture), unit(f.vocal)], 12);
    data.set([unit(f.kick), unit(f.energy), unit(f.drop), Math.min(8, place.visits)], 16);
    if (place.notes) data.set(place.notes, 20);
    else data.fill(0, 20);
    device.queue.writeBuffer(buffers[0], 0, data);
    const pass = enc.beginComputePass({ label: 'Grow active relief' });
    pass.setBindGroup(0, group);
    function run(pipeline, x = size / 16, y = size / 16) {
      pass.setPipeline(pipeline);
      pass.dispatchWorkgroups(x, y);
    }
    if (!known) run(plant, agents / 128, 1);
    run(plate);
    const count = Math.max(1, steps);
    for (let i = 0; i < count; i++) {
      run(forage, agents / 128, 1);
      run(mineral, Math.ceil(sim.count / (8 * 128)), 1);
      run(diffuse);
      run(finish);
    }
    pass.end();
    page.tick += count;
    return page.slot;
  }

  return {
    step,
    view,
    texture,
    size,
    capacity,
    layer: (id) => book.get(id)?.slot ?? -1,
    // Freshly allocated slots overwrite all agents, chemistry and texture
    // pixels on first use, so a reset costs no synchronous GPU clear.
    reset: () => book.clear(),
    destroy() {
      texture.destroy();
      for (const buffer of buffers) buffer.destroy();
      book.clear();
    },
  };
}
