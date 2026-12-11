// Typed views preserve every float from the full analysis, including sub-frame attacks.
export function unpackScore(buffer) {
  const size = new DataView(buffer).getUint32(0, true);
  const { fields, map } = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, size)));
  let start = (size + 7) & ~3;
  for (const [key, length, width] of fields) {
    if (width !== 4 && width !== 1) throw Error('Invalid score field');
    const Type = width === 4 ? Float32Array : Uint8Array;
    map[key] = new Type(buffer, start, length);
    start += (length * width + 3) & ~3;
  }
  if (
    start !== buffer.byteLength ||
    !map.events?.length ||
    map.level.length !== map.frameCount ||
    map.chroma.length !== 12 * map.frameCount ||
    map.noteMemory.length !== 12 * map.frameCount ||
    !map.beats?.length
  )
    throw Error('Invalid score');
  map.source = 'precomputed';
  return map;
}

async function fetchDemo(url, signal) {
  const response = await fetch(url, { signal, cache: 'force-cache' });
  if (!response.ok) throw Error('Demo unavailable. Check your connection and try again.');
  return response;
}

export function demoSource(tag) {
  if (!tag.dataset.audio) {
    const text = tag.textContent;
    const bytes = Uint8Array.fromBase64
      ? Uint8Array.fromBase64(text)
      : Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
    return new Blob([bytes], { type: 'audio/mpeg' });
  }
  const { audio, score } = tag.dataset;
  return {
    async bytes(signal) {
      return (await fetchDemo(audio, signal)).arrayBuffer();
    },
    async score(signal) {
      if (!score || !globalThis.DecompressionStream) return null;
      const response = await fetchDemo(score, signal);
      const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
      return unpackScore(await new Response(stream).arrayBuffer());
    },
  };
}
