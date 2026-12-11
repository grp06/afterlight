// Cadence follows the display clock. Dropped frames never queue a burst of old work.
export class Cadence {
  next = 0;
  rate = 0;
  due(now, rate, force = false) {
    if (!rate || force || rate !== this.rate || now - this.next > 80) {
      this.rate = rate;
      this.next = rate ? now + 1000 / rate : 0;
      return true;
    }
    if (now + 1 < this.next) return false;
    const period = 1000 / rate;
    this.next += Math.max(1, Math.floor((now + 1 - this.next) / period) + 1) * period;
    return true;
  }
}
export function memoryTier({ deviceMemory, hardwareConcurrency } = {}) {
  if (deviceMemory <= 4 || hardwareConcurrency <= 4) return { tiles: 8, water: 3 };
  if (hardwareConcurrency <= 8) return { tiles: 20, water: 5 };
  return { tiles: 40, water: 8 };
}

// Use only evidence already in the audio buffer. Never move the visual clock.
export function upcomingImpact(audio, t) {
  if (audio.mode !== 'file' && !audio.buffered) return 0;
  const events = audio.score?.events;
  if (!events) return 0;
  let l = 0,
    r = events.length;
  while (l < r) {
    const m = (l + r) >>> 1;
    if (events[m].time < t - 0.06) l = m + 1;
    else r = m;
  }
  let peak = 0;
  for (let j = l; j < events.length && events[j].time < t + 0.21; j++) {
    const e = events[j],
      dt = e.time - t;
    const strength = Math.max(e.drop || 0, 0.42 * (e.kick || 0));
    peak = Math.max(peak, strength * Math.min(1, (0.21 - dt) / 0.09, (dt + 0.06) / 0.06));
  }
  return peak;
}
export class Budget {
  count = 4000000;
  scale = 1;
  cost = 0;
  reserve = 0;
  elapsed = 0;
  slow = 0;
  fast = 0;
  update(dt, stats, fps, peak) {
    // A single delayed readback should not pull quality down for the entire phrase.
    const ms = stats.timeQueries ? stats.ms : dt * 720;
    this.reserve += (peak - this.reserve) * (1 - Math.exp(-dt * (peak > this.reserve ? 24 : 6)));
    if (ms > 0 && (!stats.timeQueries || stats.gpuSamples !== this.sample)) {
      this.sample = stats.gpuSamples;
      this.cost = this.cost ? this.cost + 0.24 * (Math.min(ms, 2 * this.cost) - this.cost) : ms;
    }
    if (!this.cost) return;
    // Without GPU timestamps a smooth 60 Hz display must never be mistaken
    // for a missed 120 Hz deadline. Use a conservative 60 Hz target there.
    const target = 1000 / (stats.timeQueries ? fps || 100 : Math.min(fps || 60, 60));
    const ratio = this.cost / (target * (0.85 - 0.1 * this.reserve));
    this.elapsed += dt;
    if (this.elapsed >= (ratio > 1.18 ? 0.1 : 0.26)) {
      this.elapsed = 0;
      if (ratio > 1.04)
        this.count = Math.max(450000, Math.round(this.count * Math.max(0.72, 1 / ratio)));
      else if (ratio < 0.81 && this.reserve < 0.22 && this.scale === 1)
        this.count = Math.min(8000000, this.count + 280000);
    }
    // Pixel density changes are a last resort. Wait for stable evidence,
    // restore native pixels before increasing the number of points again.
    this.slow = ratio > 1.14 && this.count < 900000 ? this.slow + dt : 0;
    this.fast = ratio < 0.76 && this.scale < 1 ? this.fast + dt : 0;
    if (this.slow > 0.75 || this.fast > 2.2) {
      this.scale = Math.min(1, Math.max(0.57, this.scale + (this.slow > 0.75 ? -0.085 : 0.055)));
      this.fast = this.slow = 0;
    }
  }
}

// The solver confines particle centres to a unit ball. Each transformed row's
// norm bounds one axis, even when the channel is rotated and non-uniform.
// Expand by the largest sphere and the polish/normal filter footprint.
export function surfaceRect(data, width, height) {
  const radius = data[3] * 1.13;
  const extent = (i) => Math.hypot(data[i], data[i + 1], data[i + 2]) + radius;
  const z = -data[2],
    hz = extent(12),
    near = z - hz,
    far = z + hz;
  if (far <= 0) return null;
  if (near < 0.0001) return [0, 0, width, height];
  function bounds(c, h, tan, size) {
    const a = c - h,
      b = c + h;
    const lo = (1 + a / (a < 0 ? near : far) / tan) * size * 0.5;
    const hi = (1 + b / (b > 0 ? near : far) / tan) * size * 0.5;
    return [Math.max(0, Math.floor(lo) - 6), Math.min(size, Math.ceil(hi) + 6)];
  }
  const [x, right] = bounds(data[0], extent(4), data[16], width);
  const [y, bottom] = bounds(-data[1], extent(8), data[17], height);
  if (right <= x || bottom <= y) return null;
  return [x, y, right - x, bottom - y];
}

export class FluidClock {
  pending = 0;
  site = null;
  step(dt, site, quiet) {
    if (this.site !== site) {
      this.site = site;
      this.pending = 0;
      return dt;
    }
    this.pending += dt;
    if (quiet && dt > 0 && this.pending < 0.015 && this.pending + dt <= 0.021) return null;
    const elapsed = this.pending;
    this.pending = 0;
    return elapsed;
  }
}
