// Adapted from matsuoka-601/Splash, mls-mpm/mls-mpm.ts at 3df5d621, MIT.
// The solver and its render positions stay on the GPU throughout playback.
import source from './splash.wgsl';
import sample from './sample.wgsl';

const tau = 2 * Math.PI;
const unit = (x) => Math.max(0, Math.min(1, Number.isFinite(x) ? x : 0));

// Low-discrepancy volume samples in a twisted annulus. Correct the cross-section
// radius for the Jacobian so the first scatter doesn't detonate the inner rim.
function seed(count, scale, center) {
  const particles = new Float32Array(count * 20);
  const points = new Float32Array(count * 4);
  const ring = 0.54 * scale;
  const tube = Math.sqrt(count / (2 * Math.PI ** 2 * ring * 2.65));
  for (let i = 0; i < count; i++) {
    const a = ((i + 0.5) * tau) / count,
      cs = Math.cos(a),
      sn = Math.sin(a);
    const b = tau * ((i * 0.7548776662466927) % 1);
    const r = tube * Math.sqrt((i * 0.5698402909980532 + 0.5) % 1);
    const bend = ring + scale * (0.06 * Math.cos(3 * a + 0.7) + 0.028 * Math.sin(5 * a));
    const x = r * Math.cos(b);
    const radius = bend + x + (tube * tube - r * r) / (2 * bend);
    const z = r * Math.sin(b) + scale * 0.15 * Math.sin(2 * a + 0.4);
    const off = i * 20,
      p = i * 4;
    particles[off] = center + radius * cs;
    particles[off + 1] = center + radius * sn;
    particles[off + 2] = center + z;
    particles[off + 4] = -0.72 * sn;
    particles[off + 5] = 0.72 * cs;
    particles[off + 6] = 0.21 * Math.cos(2 * a);
    points[p] = (radius * cs) / scale;
    points[p + 1] = (radius * sn) / scale;
    points[p + 2] = z / scale;
    points[p + 3] = 0.88;
  }
  return { particles, points };
}

export async function createFluid(device, count = 40000) {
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
  const particles = buffer('affine particles', 80 * count, STORAGE);
  const cells = buffer('mass and momentum', 16 * side ** 3, STORAGE);
  const positions = buffer('surface', 16 * count, STORAGE | VERTEX | COPY_SRC);
  const uniforms = buffer('score', 64, UNIFORM);
  const data = new Float32Array(16);
  const module = device.createShaderModule({ label: 'Splash MLS-MPM', code: source });
  const layout = device.createBindGroupLayout({
    label: 'Splash buffers',
    entries: [uniforms, particles, cells, positions].map((_, binding) => ({
      binding,
      visibility: GPUShaderStage.COMPUTE,
      buffer: { type: binding ? 'storage' : 'uniform' },
    })),
  });
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const group = device.createBindGroup({
    layout,
    entries: [uniforms, particles, cells, positions].map((buffer, binding) => ({
      binding,
      resource: { buffer },
    })),
  });
  function destroy() {
    for (const b of [uniforms, particles, cells, positions]) b.destroy();
  }
  const stages = await Promise.all(
    ['p2g', 'pressure', 'advect', 'g2p'].map((entryPoint) =>
      device.createComputePipelineAsync({
        label: 'Splash ' + entryPoint,
        layout: pipelineLayout,
        compute: { module, entryPoint, constants: { SIDE: side } },
      }),
    ),
  ).catch((error) => {
    destroy();
    throw error;
  });

  const initial = seed(count, scale, side * 0.5);
  let pitchPhase,
    pitchX,
    pitchY,
    advanced = false;
  function reset() {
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
  function step(encoder, frame) {
    if (!(frame.dt > 0)) return;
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
    const twist = 0.4 * t + 0.52 * Math.sin(0.31 * t + pitchPhase);
    const tilt = 0.53 * Math.sin(t * 0.66) + 0.26 * Math.cos(t * 0.41 - pitchPhase);
    data[0] = (dt * 10) / substeps;
    data[1] = bass;
    data[2] = energy;
    data[3] = hit;
    data[4] = unit(frame.air);
    data[5] = drop;
    data[6] = build;
    data[7] = 0.54 + 0.075 * Math.sin(t * 0.86 + pitchPhase) - 0.32 * build;
    data[8] = Math.sin(tilt) * Math.cos(twist);
    data[9] = Math.sin(tilt) * Math.sin(twist);
    data[10] = Math.cos(tilt);
    data[11] = 0.74 + 0.26 * Math.cos(t * 1.21);
    data[12] = Math.cos(t * 0.76 + pitchPhase);
    data[13] = Math.sin(t * 0.76 + pitchPhase);
    data[14] = Math.cos(t * 1.46 - pitchPhase);
    data[15] = Math.sin(t * 1.46 - pitchPhase);
    device.queue.writeBuffer(uniforms, 0, data);
    for (let substep = 0; substep < substeps; substep++) {
      encoder.clearBuffer(cells);
      const pass = encoder.beginComputePass({ label: 'Splash free surface' });
      pass.setBindGroup(0, group);
      for (let i = 0; i < stages.length; i++) {
        pass.setPipeline(stages[i]);
        pass.dispatchWorkgroups(Math.ceil((i === 2 ? side ** 3 : count) / 64));
      }
      pass.end();
    }
  }
  return {
    count,
    positions,
    radius: 0.62 / scale,
    step,
    reset,
    destroy,
    side,
    velocityGrid: cells,
    sampler: sample.replace('SPLASH_SIDE_VALUE', String(side)),
  };
}
