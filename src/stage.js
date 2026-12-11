// Four families of minerals. Harmony chooses their proportions, each site's
// fingerprint fixes its pigments, and the exposure follows the audio.
const light = [
  [1.22, 0.38, 0.052, 0.052, 0.55, 0.91],
  [1.34, 0.48, 0.113, 0.125, 0.32, 1.18],
  [1.32, 0.14, 0.078, 0.015, 0.69, 0.53],
  [0.82, 0.125, 0.94, 0.014, 0.64, 1.09],
];
const sat = (x) => Math.min(1, Math.max(0, x));
export const names = ['Sunken dunes', 'The nave', 'Bloom reef', 'Tidal rift'];
export const words = 696;
export class Stage {
  constructor() {
    this.reset();
  }
  reset() {
    this.pigment = new Float32Array(6);
    this.started = false;
  }
  pack(data, s, f, place, layer, regions, growth, dt, idle) {
    const props = (p) => [p.seed, p.kind, p.scar, p.growth];
    data.set(props(place), 300);
    data.set([place.visits, layer, Math.max(0, f.t - place.first), place.id], 304);
    data.set([f.sub || 0, f.hat || 0, f.fracture || 0, f.vocal || 0], 308);
    data.set([f.lead || 0, f.harmony || 0, f.melody ?? -1, f.interval || 0], 312);
    data.set(place.notes, 316);
    regions.forEach((p, i) => {
      data.set(props(p), 380 + i * 4);
      data[396 + i] = growth.layer(p.id);
      data.set(p.notes, 424 + i * 64);
    });
    data.set(s.waves, 400);
    data.set(s.camera, 420);
    const pigment = light[place.kind];
    const amount = this.started ? -Math.expm1(-3.8 * dt) : 1;
    for (let i = 0; i < 6; i++) {
      const value = pigment[i] * (0.86 + 0.28 * Math.sin(place.seed * 23 + i * 1.75));
      this.pigment[i] += (value - this.pigment[i]) * amount;
    }
    this.started = true;
    data.set(this.pigment.subarray(0, 3), 680);
    data[683] = idle ? 0 : 0.86;
    data.set(this.pigment.subarray(3), 684);
    data[687] = sat(place.scar * 1.3);
  }
}
