// Inicialización WebGPU + captura de errores de shaders.
export async function initWebGPU(report) {
  if (!navigator.gpu) return null;
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return null;
  const want = ['timestamp-query'];
  const requiredFeatures = want.filter((f) => adapter.features.has(f));
  const device = await adapter.requestDevice({ requiredFeatures });
  device.addEventListener('uncapturederror', (e) => report('GPU: ' + e.error.message));
  device.lost.then((info) => report('GPU device lost. Reload the page. ' + info.message));
  const i0 = adapter.info || {};
  const info = {
    vendor: i0.vendor || '',
    architecture: i0.architecture || '',
    device: i0.device || '',
    description: i0.description || '',
    isFallbackAdapter: !!(i0.isFallbackAdapter || adapter.isFallbackAdapter),
  };
  return { adapter, device, features: requiredFeatures, info };
}

export function makeShader(device, code, label, report) {
  const m = device.createShaderModule({ code, label });
  m.getCompilationInfo().then((ci) => {
    for (const msg of ci.messages) {
      if (msg.type === 'error') report(`WGSL ${label}:${msg.lineNum}:${msg.linePos} ${msg.message}`);
    }
  });
  return m;
}

export const U = {
  storage(device, size, extra = 0) {
    return device.createBuffer({
      size,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | extra,
    });
  },
};

export const BLEND_ADD = {
  color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
};
