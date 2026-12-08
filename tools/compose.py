"""Perihelion. Original, sample-free score for Afterlight.

Run with Python 3, NumPy, SciPy and ffmpeg (libmp3lame).
All musical offsets are in quarter notes except for the sixteenth-note patterns.
The renderer takes no cues from this score. It listens to the final stereo mix.
"""

from pathlib import Path
import subprocess

import numpy as np
from scipy import signal

R = 48_000
BEAT = 60 / 128
TOTAL = int(R * BEAT * 4 * 48)
rng = np.random.default_rng(211285)
pi, sin, exp = np.pi, np.sin, np.exp
TAU = 2 * pi


def times(seconds):
    return np.arange(round(seconds * R)) / R


def hz(midi):
    return 440 * 2 ** ((midi - 69) / 12)


def curve(x):
    return 0.5 - 0.5 * np.cos(pi * np.clip(x, 0, 1))


def filt(x, cutoff, kind="lowpass"):
    return signal.sosfilt(signal.butter(2, cutoff, kind, fs=R, output="sos"), x, axis=0)


def noise(t):
    return rng.standard_normal(len(t))


def bus():
    return np.zeros((TOTAL, 2), np.float32)


drums, sub, clouds, notes, solos, echo, hall, fx = [bus() for _ in range(8)]


def put(dest, beat, x, gain, pan=0, reverb=0, delay=0):
    begin = round(beat * BEAT * R)
    region = slice(max(0, begin), min(TOTAL, begin + len(x)))
    data = x[max(0, -begin):TOTAL - begin]
    if data.ndim == 1:
        data = data[:, None]
    stereo = data * (gain * np.sqrt([1 - pan, 1 + pan]))
    dest[region] += stereo
    if reverb:
        hall[region] += reverb * stereo
    if delay:
        echo[region] += delay * stereo


def softsaw(phase, brightness):
    # Sum of r**k sin(k*x)/k. A continuous envelope can open the harmonic
    # series without switching wavetables at note boundaries.
    return np.arctan2(sin(phase), 1 / brightness - np.cos(phase)) / brightness


# Skin and pitched membrane of the kick. Roll away high frequencies in the
# sub tail, so each kick can share a beat with a new bass articulation.
t = times(0.44)
p = TAU * (49 * t + 3.64 * (1 - exp(-t / .024)) + .66 * (1 - exp(-t / .003)))
body = sin(p) * exp(-t / .118)
beater = (sin(3.17 * p) + .6 * filt(noise(t), 7600)) * exp(-t / .0045)
kick = np.tanh(1.91 * body + .63 * beater + .14 * sin(2*p) * exp(-t / .053))
kick *= curve(t / .00034) * curve((.39 - t) / .16)
kick_times = []


def clap(beat, strength, snare=False):
    t = times(.35)
    slap = sum(exp(-np.maximum(0, t - d) / .006) * (t > d)
               for d in [0, .009, .015, .026])
    n = noise(t)
    room = filt(n, [740, 5700], "bandpass") * exp(-t / .077)
    hand = filt(n, [1420, 9600], "bandpass") * slap
    pulse = sin(TAU * (196 * t + .52 * (1 - exp(-t / .006)))) * exp(-t / .046)
    y = .68 * hand + 1.03 * room + (.73 if snare else .33) * pulse
    put(drums, beat, y * curve(t / .00045), strength, .08, .38)


def hat(beat, strength, length, pan):
    t = times(length * 6)
    ring = sum(sin(TAU * f * t + rng.random()) for f in (6290, 7581, 8602, 10586, 12153))
    h = filt(noise(t), [6700, 15800], "bandpass") + .051 * ring
    put(drums, beat, h * curve(t / .001) * exp(-t / length), strength, pan, .19)


def rim(beat, strength, pan):
    t = times(.12)
    r = rng.uniform(.96, 1.04)
    y = sum(sin(TAU*f*t*r) * exp(-t/d) for f, d in [(507, .026), (923, .016), (2123, .01)])
    put(drums, beat, y * curve(t / .0007), strength, pan, .45, .17)


def wash(beat, seconds, strength, rise=False):
    t = times(seconds)
    out = []
    for _ in range(2):
        n = noise(t)
        y = filt(n, [2950, 12500], "bandpass") + .43*filt(n, [740, 3900], "bandpass")
        y *= (1 - t/seconds)**2.2 * curve(t / .014)
        out.append(y)
    x = np.column_stack(out)
    put(fx, beat - seconds/BEAT if rise else beat, x[::-1] if rise else x,
        strength, reverb=.45)


for bar in range(48):
    q = 4 * bar
    active = bar < 12 or 16 <= bar < 24 or 32 <= bar < 44
    chorus = 16 <= bar < 24 or 32 <= bar < 40
    if active:
        for j in range(4):
            if (bar == 43 and j >= 2) or (bar in (7, 23, 39) and j == 3):
                continue
            if bar < 2 and j % 2:
                continue
            kick_times.append(q+j)
            put(drums, q+j, kick, (.7 if chorus else .65) * (1 if j == 0 else .95))
            if j % 2 == 1 and bar >= 2:
                clap(q+j+.007, .237 if chorus else .203)
            hat(q+j+.504, rng.uniform(.112, .157) if bar >= 4 else .078,
                .089 if chorus else .058, -.24 if j%2 else .28)
            if bar >= 4:
                hat(q+j+.268, .052, .021, -.56)
                hat(q+j+.779, .088 if j%2 else .058, .026, .57)
                if j == 0 or j == 2:
                    rim(q+j+(.766 if j==0 else .266), .069, -.34 if j==0 else .42)
            if chorus and j in (1, 3):
                hat(q+j+.004, .071, .049, .56)
        if bar in (3, 7, 11, 19, 23, 35, 39):
            for k in range(3):
                rim(q+3+k/3, .046+k*.023, -.48+.46*k)
    if 12 <= bar < 16 or 28 <= bar < 32:
        ix = bar % 4
        n = [4, 8, 12, 16][ix]
        for k in range(n):
            if ix == 3 and k >= 12:
                continue
            clap(q+4*k/n, (.059 + .151*((ix+k/n)/4)**2) * (.82 if k%2 else 1), True)

for beat in (0, 16, 32, 64, 80, 96, 128, 144, 160, 176):
    wash(beat, 3.34, .134 if beat in (64, 128) else .075)
for beat in (16, 32, 48, 63, 96, 112, 127, 160, 176):
    wash(beat, 5.6 if beat in (63, 127) else 1.6, .143 if beat in (63, 127) else .068, True)

# G# minor. Upper voices move by a step or hold while the floor changes.
# A brighter bridge climbs through the relative major before returning home.
G = (32, [51, 56, 59, 63, 70])     # G#m9
E = (28, [52, 56, 59, 63, 66])     # Emaj9
B = (35, [51, 54, 59, 61, 66])     # Badd9
F = (30, [49, 54, 58, 63, 68])     # F#6/9
C = (37, [52, 56, 59, 63, 68])     # C#m9
D = (39, [51, 55, 58, 61, 68])     # D#7(add 11)
phrase = [G, E, B, F, G, E, C, F]
changes = (
    [G, E, B, F] + phrase + [E, C, F, D] + phrase
    + [E, E, B, B, C, E, F, D] + phrase + [E, C, F, G] + [E, F, G, G]
)


def pad(beat, voicing, gain, width=.8):
    t = times(4*BEAT+.74)
    shape = curve(t/.46) * curve((t[-1]-t)/.94)
    x = np.zeros((len(t), 2))
    for i, midi in enumerate(voicing):
        f = hz(midi)
        for side in (-1, 1):
            drift = .069*sin(TAU*t*(.176+.021*i) + rng.uniform(0, TAU))
            p = TAU*(f * (1+.0024*side)*t + rng.random() + drift)
            bright = .56+.26*sin(1.62*t+i*.7+side*.54)
            voice = softsaw(p, bright) + .19*sin(2.004*p)
            x += voice[:,None] * np.sqrt([1-side*width, 1+side*width])
    put(clouds, beat-.48, x*shape[:,None], gain, reverb=.48)


def bass(beat, midi, duration, gain, slow=False):
    t = times(duration)
    p = TAU*(hz(midi)*t+.062*(1-exp(-t/.013)))
    pluck = exp(-t/.066) if not slow else .12
    y = sin(p) + (.36+.3*pluck)*sin(2*p) + (.134+.44*pluck)*sin(3*p) + .15*pluck*sin(5*p)
    gate = curve(t/(.056 if slow else .007))*curve((duration-t)/min(.056, duration*.4))
    put(sub, beat, np.tanh(1.23*y)*gate*(.79+.21*pluck), gain)


def glass(beat, midi, gain, decay, pan):
    t = times(decay*5.6)
    p = TAU*hz(midi)*t
    index = 1.3*exp(-t/.029)+.35*exp(-t/.138)
    y = .6*sin(p+index*sin(1.998*p))+.37*sin(p*.9991)+.16*sin(2.001*p)
    y += .138*sin(3.011*p)*exp(-t/.118) + .096*sin(5.07*p)*exp(-t/.043)
    y += .083 * filt(noise(t), 6100) * exp(-t/.011)
    put(notes, beat, y*curve(t/.0038)*exp(-t/decay), gain, pan, .56, .58)


def flare(beat, midi, duration, gain, scoop=0):
    # Widen the plucked saw with two offset voices. The center stays stable
    # while a gentle vibrato blooms into the sustained end of longer notes.
    t = times(duration+.32)
    f = hz(midi)
    bend = scoop * exp(-t/.037) + .0035*curve(t/.24)*sin(TAU*t*5.31)
    p = TAU*f*np.cumsum(1+bend)/R
    bright = .64+.29*exp(-t/.13)
    x = np.zeros((len(t),2))
    for side in (-1, 1, 0):
        phase = p*(1+side*.0032) + side*.28 + .06*sin(4*t+side*.6)
        y = softsaw(phase, bright) + .23*sin(.5*phase)
        x += y[:,None]*np.sqrt([1-.85*side, 1+.85*side])
    env = curve(t/.012)*curve((duration+.32-t)/.39)*(.74+.26*exp(-t/.12))
    put(solos, beat, x*env[:,None], gain/2.54, reverb=.57, delay=.55)


# The two-bar question (up a minor third, up a fifth, suspended ninth)
# resolves differently at bars four and eight. A dotted echo fills the rests.
hook = [
    [(0, 68, 3), (3, 71, 2), (6, 75, 4), (12, 73, 2), (14, 71, 2)],
    [(1, 68, 5), (7, 66, 2), (10, 63, 4)],
    [(0, 66, 3), (3, 71, 2), (6, 73, 4), (12, 71, 2), (14, 66, 2)],
    [(1, 68, 4), (7, 66, 2), (10, 70, 2), (12, 63, 3)],
    [(0, 68, 3), (3, 71, 2), (6, 75, 4), (11, 78, 2), (14, 75, 2)],
    [(1, 71, 5), (7, 68, 2), (10, 66, 4)],
    [(0, 64, 3), (3, 68, 2), (6, 71, 4), (12, 73, 2), (14, 71, 2)],
    [(1, 70, 3), (6, 66, 3), (10, 63, 3), (14, 66, 2)],
]

for bar, (root, voices) in enumerate(changes):
    q = bar * 4
    chorus = 16 <= bar < 24 or 32 <= bar < 40
    interlude = 24 <= bar < 28 or bar >= 44
    build = 12 <= bar < 16 or 28 <= bar < 32
    pad(q, voices, .023 if interlude else .027)
    if bar < 12 or 16 <= bar < 24 or 32 <= bar < 44:
        for j in range(4):
            if (bar == 43 and j >= 2) or (bar in (7, 23, 39) and j == 3):
                continue
            if bar < 2 and j%2:
                bass(q+j, root, .398, .203, True)
            else:
                bass(q+j+.215, root, .32 if j%2 else .343, .399 if chorus else .36)
                if j in (1, 3) and bar >= 4:
                    bass(q+j+.775, root+12, .107, .191)
    elif bar not in (15, 31, 47):
        bass(q, root, 1.82, .11 if interlude else .138, True)

    if chorus or 4 <= bar < 12:
        which = bar % 8 if chorus else (bar-4)%8
        for k, (step, midi, hold) in enumerate(hook[which]):
            at = q+step/4
            if chorus:
                flare(at, midi, hold*BEAT/4, .148 if k in (0,2) else .125, -.028 if k==2 else 0)
                glass(at, midi+12 if k in (0,2) else midi, .088, .143, .28*sin(at))
                if bar >= 32 and k in (0,2):
                    flare(at, midi-12, hold*BEAT/4, .077)
            else:
                glass(at, midi, .239 if k in (0,2) else .191, .286, .29*sin(at))

    if bar < 4 or interlude or (40 <= bar < 44):
        for k, step in enumerate([0, 3, 6, 12]):
            midi = voices[[1, 2, 3, 4][k]]
            if bar >= 47 or (bar == 46 and k > 1):
                continue
            glass(q+step/4, midi + (12 if k != 3 else 0), (.184 if k==0 else .137)*(.77 if interlude else 1),
                  .436 if interlude else .329, .42*sin(k*1.62+q))
        if interlude and bar < 46:
            flare(q+.18, voices[3], 1.35, .066)
    if chorus or build or 8 <= bar < 12 or 40 <= bar < 44:
        path = [0, 2, 3, 2, 1, 3, 4, 1, 2, 3, 0, 2, 4, 2, 1, 3]
        for step, k in enumerate(path):
            if bar in (15, 31) and step >= 12:
                continue
            if not chorus and not build and step % 2:
                continue
            amp = .081 if step % 2 == 0 else .055
            if build:
                amp *= .55 + .92 * ((bar%4 + step/16)/4)
            glass(q+step*.25+.008*(step%2), voices[k]+12, amp, .088,
                  .66*sin(step*1.37 + .36*q))

# Pull all wet tails down into the short breath before each arrival.
# Sidechain and a dark, cross-fed dotted eighth leave room for the lead.
duck = np.ones(TOTAL, np.float32)
t = times(.412)
shape = 1-.81*curve(t/.004)*exp(-np.maximum(t-.085, 0)/.085)
for beat in kick_times:
    start = round(beat*BEAT*R)
    duck[start:start+len(t)] = shape

echo = filt(echo, [350, 6100], "bandpass").astype(np.float32)
returns = bus()
for i in range(1, 5):
    lag = round(.75*BEAT*i*R)
    returns[lag:] += echo[:-lag, ::-1 if i%2 else 1] * (.59**i)
hall += .62*returns
t = times(3.86)
for side in (0, 1):
    ir = sum(filt(noise(t), band, "bandpass")*exp(-t/rt)*g
             for band, rt, g in [([220, 1050], .734, 1.3),
                                 ([960, 4300], .57, 1.), ([3900, 9300], .29, .53)])
    ir *= curve((t-.028)/.067)
    ir /= np.linalg.norm(ir)
    dry = .77*hall[:, side]+.23*hall[:, 1-side]
    returns[:, side] += .75*signal.oaconvolve(dry, ir.astype("f"))[:TOTAL]

mix = drums + sub*duck[:,None] + fx
mix += (clouds + notes + .96*solos + returns) * (.50+.50*duck[:,None])
for beat in (63, 127):
    s = round((beat-.29)*R*BEAT)
    e = round((beat+1)*R*BEAT)
    mix[s:e] *= (1-.947*curve(times((e-s)/R)/(.56*BEAT)))[:,None]
tail = times(3.48)
mix[-len(tail):] *= curve(1-tail[:,None]/3.48)
mix = filt(mix, 25, "highpass").astype("f")
mix = .915*np.tanh(mix*1.08)

output = Path(__file__).resolve().parents[1]/"public"/"audio"/"perihelion.mp3"
output.parent.mkdir(parents=True, exist_ok=True)
subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "f32le", "-ar", str(R),
                "-ac", "2", "-i", "-", "-codec:a", "libmp3lame", "-b:a", "256k",
                "-metadata", "title=Perihelion", "-metadata", "artist=Afterlight", "-metadata", "TBPM=128",
                "-write_xing", "1", str(output)], input=mix.astype("<f4").tobytes(), check=True)
print(f"{output.name}  {TOTAL/R:.2f} s  peak {np.max(abs(mix)):.3f}")
for b in range(0,48,4):
    chunk = mix[round(b*4*BEAT*R):round((b+4)*4*BEAT*R)]
    print(f"{b*4*BEAT:5.1f} s  {10*np.log10((chunk**2).mean()):.1f} dBFS")
