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
// Keep the original Score prefix stable for the audio timing probe.
export const words = 696 + 16 + 64 + 8 + 32 * 16 + 4;
export class Stage {
  constructor() {
    this.reset();
  }
  reset() {
    this.biome = new Float32Array(4);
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
    regions.forEach((p, i) => {
      data.set(p.climate, 696 + i * 4);
      data.set(p.births, 712 + i * 16);
    });
    data.set(place.climate, 776);
    data.set([s.lift, 0, 0, 0], 780);
    data.set(s.strokes, 784);
    data[781] = s.strokes.length / 16;
    data[782] = -1;
    for (let i = 0; i < data[781]; i++)
      if (s.strokes[i * 16 + 12] > 0.45) {
        data[782] = i;
        break;
      }
    const [sea, metal, song, choir] = place.climate;
    const rise = this.started ? -Math.expm1(-1.16 * dt) : 1;
    const shape = [
      sat((sea - 0.42) * 1.4 + 0.25 - 0.49 * metal + 0.36 * (1 - place.seed)),
      sat(1.8 * metal + 0.39 * place.seed - 0.6 * song - 0.35),
      sat(2.15 * song + 0.68 * choir - 0.55 * metal - 0.9),
      sat(1.8 * choir - 0.75 * metal + 0.37 * place.seed - 0.53),
    ];
    for (let i = 0; i < 4; i++) this.biome[i] += rise * (shape[i] - this.biome[i]);
    data.set(this.biome, 1296);
    const pigment = light[place.kind];
    const amount = this.started ? -Math.expm1(-3.8 * dt) : 1;
    for (let i = 0; i < 6; i++) {
      const tide =
        light[0][i] * sea + light[1][i] * metal + light[2][i] * song + light[3][i] * choir;
      const weighted = tide / Math.max(0.01, sea + metal + song + choir);
      const mineral = [0.96, 0.46, 0.12, 0.015, 0.59, 0.84];
      const pearl = [0.54, 0.32, 1, 0.22, 1.08, 0.77];
      const density = this.biome[2] * 0.71;
      const ocean = this.biome[0] * 0.54;
      const tone = (1 - ocean) * (0.86 * pigment[i] + 0.14 * weighted) + ocean * mineral[i];
      const value =
        (idle ? pigment[i] : (1 - density) * tone + density * pearl[i]) *
        (0.83 + 0.35 * Math.sin(place.seed * 23 + i * 1.75));
      this.pigment[i] += (value - this.pigment[i]) * amount;
    }
    this.started = true;
    data.set(this.pigment.subarray(0, 3), 680);
    data[683] = idle ? 0 : 0.86;
    data.set(this.pigment.subarray(3), 684);
    data[687] = sat(place.scar * 1.3);
  }
}
