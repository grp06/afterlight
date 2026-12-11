import { prepareWorld } from '../world.js';
import { prepareFlight } from '../flight.js';
import { analyzeBuffer } from './file.js';
import { captureTab, MONITOR_DELAY } from './capture.js';
import { LiveScore, clamp, fileScore } from './score.js';

// Interpolate the hardware-output clock at the instant of drawing. The
// context's render head can be considerably ahead on Bluetooth devices.
export function outputTime(ctx, now = performance.now()) {
  const stamp = ctx.getOutputTimestamp?.();
  if (
    stamp?.performanceTime > 0 &&
    Math.abs(now - stamp.performanceTime) < 250 &&
    ctx.state === 'running'
  )
    return Math.min(ctx.currentTime, stamp.contextTime + (now - stamp.performanceTime) / 1000);
  return ctx.currentTime - (ctx.baseLatency || 0) - (ctx.outputLatency || 0);
}

export class AudioEngine {
  constructor(onEnded = () => {}) {
    this.onEnded = onEnded;
    this.offset = 0;
    this.lead = null; // override the measured refresh interval, in milliseconds
    this.interval = 1000 / 60;
    this.lastFrame = null;
    this.stop();
  }

  get duration() {
    return this.buffer?.duration || 0;
  }
  get position() {
    return this.elapsed(performance.now());
  }
  elapsed(now) {
    if (this.mode === 'tab') {
      const f = this.score.latest;
      if (!f) return 0;
      return this.buffered
        ? Math.max(0, outputTime(this.ctx, now) - f.origin - MONITOR_DELAY)
        : f.t;
    }
    if (!this.node) return this.cursor;
    return clamp(this.cursor + outputTime(this.ctx, now) - this.start, this.cursor, this.duration);
  }

  stop() {
    this.request?.abort();
    this.request = null;
    this.detach();
    if (this.mode === 'file') this.ctx?.close().catch(() => {});
    this.mode = 'idle';
    this.playing = false;
    this.buffered = false;
    this.ctx = this.buffer = this.score = this.held = null;
    this.cursor = 0;
    this.presented = -Infinity;
  }

  async tab({ buffered = true } = {}) {
    this.stop();
    const request = (this.request = new AbortController());
    const score = new LiveScore();
    const ended = (reason) => {
      if (this.request !== request) return;
      this.stop();
      this.onEnded(reason);
    };
    try {
      const ctx = await captureTab(request.signal, buffered, (f) => score.push(f), ended);
      request.signal.throwIfAborted();
      Object.assign(this, { ctx, score, buffered, mode: 'tab', playing: true });
    } catch (e) {
      if (this.request === request) this.stop();
      throw e;
    }
  }

  async file(blob) {
    this.stop();
    const request = (this.request = new AbortController());
    const { signal } = request;
    let ctx;
    try {
      ctx = new AudioContext({ latencyHint: 'interactive' });
      signal.addEventListener(
        'abort',
        () => {
          if (this.ctx !== ctx) ctx.close().catch(() => {});
        },
        { once: true },
      );
      // Unlock on the initial gesture, before any file reads or decoding.
      const ready = ctx.resume();
      const reference = blob.score?.(signal).catch(() => null);
      const [bytes] = await Promise.all([
        blob.score ? blob.bytes(signal) : blob.arrayBuffer(),
        ready,
      ]);
      signal.throwIfAborted();
      const buffer = await ctx.decodeAudioData(bytes);
      signal.throwIfAborted();
      // A stalled optional download must not block the local worker.
      const cached =
        reference &&
        (await Promise.race([reference, new Promise((resolve) => setTimeout(resolve, 180, null))]));
      signal.throwIfAborted();
      const score =
        cached && Math.abs(cached.duration - buffer.duration) < 0.005
          ? cached
          : await analyzeBuffer(buffer, signal);
      await prepareFlight(score, signal);
      prepareWorld(score);
      signal.throwIfAborted();
      Object.assign(this, { ctx, buffer, score, mode: 'file' });
      this.startAt(0);
    } catch (e) {
      if (this.request === request) this.stop();
      if (e.name === 'EncodingError')
        throw Error('Couldn’t decode this audio. Try an MP3, WAV or AAC file.');
      throw e;
    }
  }

  detach() {
    if (this.node) {
      this.node.onended = null;
      this.node.stop();
      this.node.disconnect();
      this.node = null;
    }
    clearTimeout(this.finishTimer);
  }

  startAt(at) {
    this.detach();
    const node = (this.node = this.ctx.createBufferSource());
    node.buffer = this.buffer;
    node.connect(this.ctx.destination);
    this.cursor = at;
    this.start = this.ctx.currentTime;
    node.onended = () => {
      if (this.node !== node) return;
      // AudioBufferSourceNode ends at the render head, before the device
      // finishes playing the tail. Leave the final animation on that clock.
      const remaining = (this.duration - this.position) * 1000;
      this.finishTimer = setTimeout(() => {
        if (this.node !== node) return;
        this.detach();
        this.cursor = this.duration;
        this.playing = false;
        this.onEnded('');
      }, remaining);
    };
    node.start(this.start, at);
    this.playing = true;
    this.held = null;
  }

  pause() {
    if (!this.playing) return;
    this.held = this.sample();
    if (this.mode === 'file') {
      this.cursor = this.position;
      this.detach();
      this.ctx.suspend().catch(() => {});
    }
    this.playing = false;
  }

  async resume() {
    if (this.mode === 'idle' || this.playing) return;
    const ctx = this.ctx;
    await ctx.resume();
    if (this.ctx !== ctx || this.playing) return;
    this.held = null;
    if (this.mode === 'file') this.startAt(this.cursor >= this.duration ? 0 : this.cursor);
    else this.playing = true;
  }

  seek(seconds) {
    if (this.mode !== 'file' || !Number.isFinite(seconds)) return;
    const at = clamp(seconds, 0, this.duration);
    if (this.playing) this.startAt(at);
    else {
      this.cursor = at;
      this.held = null;
    }
  }

  sample(now = performance.now()) {
    if (this.mode === 'idle') return null;
    if (!this.playing && this.held) return this.held;
    if (this.lastFrame != null) {
      const dt = now - this.lastFrame;
      if (dt > 4 && dt < 64) this.interval += 0.12 * (clamp(dt, 6.9, 40) - this.interval);
    }
    this.lastFrame = now;
    const lead = this.playing ? (this.lead ?? this.interval) / 1000 : 0;
    const offset = clamp(Number(this.offset) || 0, -500, 500) / 1000;
    if (this.mode === 'file') return fileScore(this.score, this.elapsed(now) + lead + offset);
    const f = this.score.latest;
    if (!f) return null;
    // A late getOutputTimestamp update or a smaller presentation lead can
    // move the estimate across a previous 30 Hz tick. A live capture cannot
    // seek. Hold that instant until the monitor catches up, preserving the
    // flight and the identity of every gate already crossed.
    if (this.buffered) {
      const t = outputTime(this.ctx, now) - f.origin - MONITOR_DELAY;
      this.presented = Math.max(this.presented, Math.min(f.t, t + lead + offset));
      return this.score.sample(this.presented);
    }
    // A shared tab is audible before its samples reach us. The last full
    // analyzer frame additionally trails the input by part of a 10ms bin.
    // Only predictable beats can be advanced in this mode.
    const age = clamp(this.ctx.currentTime - f.origin - f.t, 0, 0.04);
    this.presented = Math.max(this.presented, f.t + Math.min(0, offset));
    return this.score.sample(this.presented, f.t + age + 0.029 + lead + offset);
  }
}
