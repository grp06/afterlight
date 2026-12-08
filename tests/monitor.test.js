import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { captureTab, MONITOR_DELAY } from '../src/audio/capture.js';

// Execute the worklet code that is actually installed by captureTab. A gap
// after the first quantum used to move all downstream attacks by the gap.
test('tab monitoring tracks audio frame gaps, preserves stereo and silences direct output', async () => {
  let worklet, graph, listener, delay;
  const rate = 48000,
    count = 128;
  const sent = [];
  const sandbox = vm.createContext({
    sampleRate: rate,
    currentFrame: 0,
    AudioWorkletProcessor: class {
      port = { postMessage: (f) => sent.push(f) };
    },
    registerProcessor(_, Processor) {
      worklet = new Processor();
    },
  });
  class Port {
    connect(dst) {
      this.next = dst;
    }
    disconnect() {
      this.next = null;
    }
  }
  const globals = {
    window: globalThis,
    MediaStream: class {},
    AudioContext: class {
      destination = {};
      audioWorklet = {
        addModule: async (url) =>
          vm.runInContext('{' + decodeURIComponent(url.split(',')[1]) + '}', sandbox),
      };
      async resume() {}
      async close() {}
      createMediaStreamSource() {
        return (graph = new Port());
      }
      createDelay() {
        delay = new Port();
        delay.delayTime = {};
        return delay;
      }
    },
    AudioWorkletNode: class extends Port {
      port = { close() {} };
      constructor() {
        super();
        listener = this;
      }
    },
    navigator: {
      mediaDevices: {
        getDisplayMedia: async () => ({
          getVideoTracks: () => [{ getSettings: () => ({ displaySurface: 'browser' }), stop() {} }],
          getAudioTracks: () => [
            { getSettings: () => ({ suppressLocalAudioPlayback: true }), addEventListener() {} },
          ],
          getTracks: () => [],
        }),
      },
    },
  };
  const restore = Object.entries(globals).map(([key, value]) => {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    return () => (old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  });
  try {
    for (const buffered of [true, false]) {
      const controller = new AbortController();
      const ctx = await captureTab(
        controller.signal,
        buffered,
        () => {},
        () => {},
      );
      assert.equal(graph.next, listener);
      assert.equal(listener.next, buffered ? delay : ctx.destination);
      if (buffered) {
        assert.equal(delay.next, ctx.destination);
        assert.equal(delay.delayTime.value, MONITOR_DELAY);
      }
      const left = new Float32Array(count).fill(0.3),
        right = new Float32Array(count).fill(-0.1);
      sent.length = 0;
      for (let i = 0; i < 12; i++) {
        sandbox.currentFrame = count * (i + (i >= 2 ? 10 : 0));
        const out = [new Float32Array(count), new Float32Array(count)];
        const input = i === 7 ? [left] : [left, right];
        worklet.process([input], [out]);
        assert.deepEqual(out[0], buffered ? left : new Float32Array(count));
        assert.deepEqual(out[1], buffered ? input[1] || left : new Float32Array(count));
      }
      assert(sent.length > 1);
      for (const f of sent) assert.equal(f.origin, (10 * count) / rate);
      controller.abort();
      assert.equal(graph.next, null);
      assert.equal(listener.next, null);
    }
  } finally {
    for (const reset of restore) reset();
  }
});

test('tab presentation never rewinds when the hardware timestamp crosses an earlier integration tick', async () => {
  const { AudioEngine } = await import('../src/audio/index.js');
  const player = new AudioEngine();
  let estimate = 41.004;
  const output = {
    state: 'running',
    currentTime: 45,
    getOutputTimestamp: () => ({
      contextTime: estimate + MONITOR_DELAY,
      performanceTime: 12000,
    }),
  };
  const begin = () =>
    Object.assign(player, {
      mode: 'tab',
      buffered: true,
      playing: true,
      lead: 0,
      ctx: output,
      score: { latest: { t: 43, origin: 0 }, sample: (t) => t },
    });
  begin();
  const now = player.sample(12000);
  estimate -= 0.02145;
  assert.equal(player.sample(12000), now);
  estimate += 0.028;
  assert(player.sample(12000) > now);
  player.stop();
  begin();
  estimate = 1;
  assert(Math.abs(player.sample(12000) - 1) < 1e-6);
});
