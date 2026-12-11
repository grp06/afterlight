import { surfaceRect } from '../performance.js';
import source from './surface.wgsl';

// Splash screen-space fluid rendering, reduced to the geometry pass. The
// composite shader sees the same light field and camera as the other layers.
export async function createMercury(device, fluid) {
  const data = new Float32Array(24);
  const uniforms = device.createBuffer({
    label: 'Mercury lens',
    size: data.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const module = device.createShaderModule({ label: 'Mercury surface', code: source });
  const pipeline = (entryPoint, particles = false, color = false) =>
    device.createRenderPipelineAsync({
      label: 'Mercury ' + entryPoint,
      layout: 'auto',
      vertex: { module, entryPoint: particles ? 'particle' : 'screen' },
      fragment: { module, entryPoint, targets: color ? [{ format: 'rgba16float' }] : [] },
      primitive: { topology: particles ? 'triangle-strip' : 'triangle-list' },
      depthStencil: color
        ? undefined
        : {
            format: 'depth32float',
            depthWriteEnabled: true,
            depthCompare: particles ? 'less' : 'always',
          },
    });
  const [front, x, y, polish, surface] = await Promise.all([
    pipeline('front', true),
    pipeline('horizontal'),
    pipeline('vertical'),
    pipeline('polish'),
    pipeline('normals', false, true),
  ]).catch((error) => {
    uniforms.destroy();
    throw error;
  });
  const group = (pass, binding, resource) =>
    device.createBindGroup({
      layout: pass.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: uniforms } },
        { binding, resource },
      ],
    });
  const splats = group(front, 1, { buffer: fluid.positions });
  let width = 0,
    height = 0,
    view,
    passes;
  const textures = [];
  function release() {
    for (const tex of textures) tex.destroy();
    textures.length = 0;
    width = height = 0;
    view = passes = null;
  }
  function texture(label, format) {
    const tex = device.createTexture({
      label: 'Mercury ' + label,
      size: [width, height],
      format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    textures.push(tex);
    return tex.createView();
  }
  function resize(w, h) {
    w = Math.max(1, Math.floor(w));
    h = Math.max(1, Math.floor(h));
    if (width === w && height === h) return;
    release();
    width = w;
    height = h;
    const a = texture('surface depth', 'depth32float');
    const b = texture('filter depth', 'depth32float');
    view = texture('normals and eye depth', 'rgba16float');
    const depthPass = (pipeline, bindings, target) => [
      pipeline,
      bindings,
      {
        label: pipeline.label,
        colorAttachments: [],
        depthStencilAttachment: {
          view: target,
          depthClearValue: 1,
          depthLoadOp: 'clear',
          depthStoreOp: 'store',
        },
      },
    ];
    const horizontal = depthPass(x, group(x, 2, a), b);
    const vertical = depthPass(y, group(y, 2, b), a);
    // A second pass damps the lines from overlapping partial sprays.
    passes = [
      depthPass(front, splats, a),
      horizontal,
      vertical,
      horizontal,
      vertical,
      depthPass(polish, group(polish, 2, a), b),
      [
        surface,
        group(surface, 2, b),
        {
          label: surface.label,
          colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }],
        },
      ],
    ];
  }
  function render(
    encoder,
    { center, scale, yaw = 0, pitch = 0, roll = 0, stretch, fov, aspect = width / height },
  ) {
    const cy = Math.cos(yaw),
      sy = Math.sin(yaw);
    const cx = Math.cos(pitch),
      sx = Math.sin(pitch);
    const cz = Math.cos(roll),
      sz = Math.sin(roll);
    const radius = Math.max(0.00001, Math.abs(scale) * (fluid.radius || 0.024));
    const tan = Math.tan(fov * 0.5);
    // Rows of Rz * Rx * Ry. The solver remains in its own inertial frame.
    data.set(center);
    data[3] = radius;
    data[4] = (cz * cy - sz * sx * sy) * scale;
    data[5] = -sz * cx * scale;
    data[6] = (cz * sy + sz * sx * cy) * scale;
    data[8] = (sz * cy + cz * sx * sy) * scale;
    data[9] = cz * cx * scale;
    data[10] = (sz * sy - cz * sx * cy) * scale;
    data[12] = -cx * sy * scale;
    data[13] = sx * scale;
    data[14] = cx * cy * scale;
    // Project the active fluid tile into the proportions of its channel.
    // Ray marching and contact queries use the corresponding inverse map.
    if (stretch) {
      for (let row = 4; row < 16; row += 4) for (let j = 0; j < 3; j++) data[row + j] *= stretch[j];
      data[3] *= Math.cbrt(stretch[0] * stretch[1] * stretch[2]);
    }
    data[16] = tan * aspect;
    data[17] = tan;
    data[18] = 1 / width;
    data[19] = 1 / height;
    data[20] = Math.max(
      1,
      2.2 * Math.abs(scale) * (stretch ? Math.max(...stretch) : 1) - center[2],
    );
    data[21] = (data[3] * height) / (2 * tan);
    const rect = surfaceRect(data, width, height);
    if (!rect) return 0;
    device.queue.writeBuffer(uniforms, 0, data);
    for (const [pipeline, bindings, descriptor] of passes) {
      const pass = encoder.beginRenderPass(descriptor);
      pass.setScissorRect(...rect);
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindings);
      if (pipeline === front) pass.draw(4, fluid.count);
      else pass.draw(3);
      pass.end();
    }
    return (rect[2] * rect[3]) / (width * height);
  }
  return {
    resize,
    render,
    get view() {
      return view;
    },
    destroy() {
      release();
      uniforms.destroy();
    },
  };
}
