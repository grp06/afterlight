// This closure also runs in the local-file worker. Every decision is made
// once per 10 ms of audio, independent of playback, seeks and display rate.
export function createConductor() {
  const sat = (x) => Math.max(0, Math.min(1, x));
  const fields = [
    'level',
    'bass',
    'mid',
    'high',
    'energy',
    'drive',
    'brightness',
    'onset',
    'momentum',
    'breakdown',
    'build',
    'snare',
    'air',
    'pan',
    'tone',
    'hue',
    'beatPosition',
    'melody',
    'interval',
    'lead',
    'vocal',
    'harmony',
    'sub',
    'hat',
    'fracture',
  ];
  const sections = ['silence', 'intro', 'groove', 'breakdown', 'build', 'drop'];
  let ref = 0,
    weight = 0,
    drum = 0,
    sparkle = 0,
    wash = 0,
    floor = 0;
  let air = 0,
    hat = 0,
    fracture = 0,
    snare = 0,
    momentum = 0,
    breakdown = 0,
    build = 0;
  let last = -Infinity,
    drop = -Infinity,
    count = 0,
    period = 0.5,
    position = 0;
  let sawRhythm = false,
    quiet = 0,
    event = null,
    anchor = null,
    locked = false;
  function step(f) {
    const { t, rms, lowRise, airRise, beatTime } = f;
    quiet = rms < 0.000045 ? quiet + 0.01 : 0;
    if (quiet > 2) {
      count = 0;
      sawRhythm = locked = false;
      anchor = null;
      ref = 0;
      last = -Infinity;
      position = 0;
      drum = build = breakdown = 0;
    }

    // Keep a much longer reference than the display's band AGC. Also track
    // high-frequency density across two timescales for drum rolls and risers.
    ref = Math.max(ref * 0.9997, rms, 0.0005);
    weight += 0.028 * (sat((1.64 * rms) / ref) - weight);
    air = Math.max(air * 0.865, airRise);
    // A narrow presence transient with some air can share a kick. A
    // high-only hat or the low drum alone should not light the snare.
    const snap = sat(1.95 * f.snapRise) * sat(1.7 * (f.snapPower / (0.0001 + f.treblePower) - 0.8));
    snare = Math.max(snare * 0.887, snap * sat((16 * f.treblePower) / ref));
    // Separate short metallic attacks from the broader presence-band crack.
    // Use a much shorter release here than in the continuous air/snare layers.
    const hiss = sat((f.hissPower / (0.0001 + f.treblePower) - 0.25) * 2.35);
    const crack =
      sat(1.85 * f.snapRise) * sat(2.1 * (f.snapPower / (0.0001 + f.treblePower) - 0.46));
    const burst = sat(f.hissRise * 1.65 + 0.32 * airRise) * hiss * sat((17 * f.hissPower) / ref);
    hat = Math.max(0.64 * hat, burst * (1 - 0.75 * crack));
    const broadband = sat((f.hissPower / ref - 0.018) * 11) * sat(airRise * 2 + 0.34);
    fracture = Math.max(0.72 * fracture, crack * broadband * (1 - 0.36 * burst));
    f.hat = hat;
    f.fracture = fracture;
    sparkle += 0.035 * (sat((f.treblePower / ref) * 4 + airRise) - sparkle);
    wash += 0.003 * (sparkle - wash);
    if (f.confidence > 0.45) {
      period = 60 / f.bpm;
      if (!locked && anchor != null) {
        position = (t - 0.01 - anchor) / period;
        locked = true;
      }
    }
    if (anchor != null) position += 0.01 / period;
    drum *= Math.exp(-0.01 / (1.75 * period));

    // A beat-grid match alone never earns a kick. Refine the same event
    // through the detector's attack window, keeping the original timestamp.
    if (beatTime != null && t - beatTime < 0.09) {
      if (event?.time !== beatTime) event = { time: beatTime, weight: 0, kick: 0, period, drop: 0 };
      const age = t - beatTime;
      if (anchor == null) {
        // A backbeat can establish meter even when the song has no bass drum.
        anchor = beatTime;
        position = age / period;
      }
      if (age < 0.055) {
        const kick = sat((lowRise - 0.1) * 2.4) * sat((f.lowPower / ref) * 2.9);
        event.kick = Math.max(event.kick, kick);
        event.weight = Math.max(event.weight, f.strength * (0.16 + 0.84 * event.kick));
      }
      if (event.kick >= 0.43 && beatTime > last + 0.14) {
        const gap = beatTime - last;
        const returned = sawRhythm && gap > Math.max(1.7, period * 4) && breakdown > 0.53;
        if (returned) {
          event.drop = sat(0.74 + 0.18 * build + 0.16 * event.kick);
          drop = beatTime;
          momentum = Math.max(momentum, event.drop);
          breakdown = build = 0;
        }
        if (!count && !locked) {
          position = age / period;
          anchor = beatTime;
        } else {
          const n = position - age / period;
          if (returned || Math.abs(n - Math.round(n)) < 0.2)
            position = (returned ? 4 * Math.round(n / 4) : Math.round(n)) + age / period;
        }
        count++;
        sawRhythm ||= count >= 4 && gap < period * 2.1;
        last = beatTime;
      }
      if (beatTime === last) drum = Math.max(drum, event.kick);
      f.event = event;
    }
    const missing = sawRhythm ? sat(((t - last) / period - 1.65) / 1.55) : 0;
    breakdown += (missing - breakdown) * (missing > breakdown ? 0.038 : 0.13);
    if (breakdown < 0.25) floor = wash;
    else floor = Math.min(floor, wash);
    const rising = sat(4.6 * (sparkle - floor) + 1.8 * (sparkle - wash) - 0.13);
    const target = rising * breakdown;
    build += (target - build) * (target > build ? 0.029 : 0.006);
    const speed = sat(
      (0.58 * weight + 0.48 * drum + 0.12 * sparkle) * (1 - 0.59 * breakdown) + 0.22 * build,
    );
    momentum += (speed - momentum) * (speed > momentum ? 0.075 : 0.028);
    if (quiet > 0.45) momentum *= 0.91;
    const section =
      quiet > 0.35 || !f.level
        ? 0
        : t - drop < 1.7
          ? 5
          : breakdown > 0.5
            ? build > 0.33
              ? 4
              : 3
            : sawRhythm || locked
              ? 2
              : 1;
    f.sectionId = section;
    f.beatPosition = position;
    f.momentum = momentum;
    f.build = build;
    f.breakdown = breakdown;
    f.snare = snare;
    f.air = air;
    return f;
  }
  return { fields, sections, step };
}
