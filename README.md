# Afterlight Worlds

[Launch Afterlight](https://afterlight-worlds-eight.vercel.app)

![Afterlight demo](tools/cover.jpg)

Afterlight builds a persistent 3D landscape from the sound of another Chrome tab, a local file, or the included 90-second track *Perihelion*. Audio processing, synthesis, physics and rendering run locally. The hosted player downloads the demo and its analysis only when you press **Play demo**. Your own audio stays on your device.

## Play

Use desktop Chrome with hardware acceleration enabled. From a fresh checkout, run the following commands with Node.js 22 or later.

```sh
npm ci
npm run dev
```

Open [Afterlight on localhost](http://127.0.0.1:43129). The server watches the source files and rebuilds automatically. Refresh to pick up edits. Set `PORT` to use a different port. Run `npm run build` to generate a single portable `dist/index.html` with all code, music, fonts and notices embedded.

- **Share tab** opens the Chrome picker. Select the Chrome tab playing music, enable **Also share tab audio**, then share. Afterlight releases the video track immediately. Stop with the square in the player or Chrome's sharing control.
- **Open file** accepts audio that Chrome can decode. You can also drop a track anywhere. A worker analyzes the recording before playback. File size and decoded duration determine how much memory this takes.
- **Play demo** starts *Perihelion*, an original synthesized score. It uses the same analysis as an imported file. No cue list or section timestamps are supplied to the renderer.

Drag the scene to steer. Press **F** for fullscreen or **H** to hide or show the controls. Move the pointer to bring back controls that faded automatically. For a file, **Space** toggles playback and the arrow keys seek five seconds. The sliders button opens sync, response, glow, quality and frame rate settings.

For a first flight, select **Play demo**. Watch the ribs rise note by note. At 0:30 the crown splits open as you cross it. At 1:00 the melody brings you back to that site from a different angle, with the old fractures still visible. Turn on the performance meter in Settings to follow place, visits, growth and damage.

For stronger shafts of light and reflections, open **Settings → Quality → Cinematic**. Leave **Frame rate** on **Auto** for a 60 fps target. **Adaptive** is the default and follows the display refresh rate.

## Timing

**Precise** mode asks Chrome to suppress the source tab's direct sound. It plays that sound once through a 220 ms delay, allowing the detector to see short, irregular attacks before they reach the output. If Chrome cannot confirm suppression, the app asks you to use **Direct** mode to avoid a double signal. Direct mode leaves the source tab audible and predicts regular beats. Unexpected events in that mode arrive later.

The renderer samples the audio output timestamp with one estimated refresh of lead. A positive visual offset advances the visual score. Bluetooth devices, screen mirroring and other output paths can add delay. The meter in Settings reports a rolling rate and GPU timing where available. Those measurements cannot establish physical sound-to-photon latency.

## How the world works

The analyzer measures attacks, six register and timbre controls, pitch class, lead note, melodic interval and stereo energy every 10 ms. It works locally from a stereo mix. The lead and vocal signals are estimates. Instruments with sustained overtones can move the vocal veil.

| Musical evidence | Visible consequence |
| --- | --- |
| Pitch and interval | New ribs grow from the ground. The lead line sets their height and branching contour. |
| Harmony | Standing waves change symmetry. The lobes feed living deposits. |
| Bass | Incisions deepen in the riverbed. Pressure drives the sea and fountains. |
| Kick | Up to five independent fronts move outward from their positions at the measured attacks. |
| Snare | A rib cracks, the crown separates and the liquid tears along a narrow seam. |
| Hat | High-frequency transients scatter mineral fragments and drive spray on low-density surfaces. |
| Sustained harmonic voice | A translucent sheet unfurls between recent notes. |
| Break or silence | Camera motion eases. During sustained silence the simulation settles and the route stops. |

A rolling history holds up to 32 strikes with their original times and positions in the world. The shader reconstructs their age from the audio clock, so an impact is already the right age after a slow frame. Each place also remembers when each of its sixteen subdivisions first took shape. Bass, percussion, sustain and harmony gradually reshape four underlying landmark families into different combinations of organ cliffs, hanging gardens and mirror seas.

### Place memory

A four-beat fingerprint compares eight ordered half-beat slices of harmony, attack strength and timbre. Files group up to four bars per place. A release can interrupt that sequence. The first pair of bar identities distinguishes phrases with similar openings. Each visit inherits the earlier terrain, living mass and per-rib fractures. Time-indexed snapshots support seeking without showing future damage.

A live tab has no complete map. A short sample of the opening note can identify a familiar release with the 220 ms monitor active. A longer bar confirms or revises the match. When the evidence is ambiguous the renderer can take a bar to resolve it. The live archive retains up to 256 phrase keys and 64 release signatures.

The large features persist over a song and are reconstructed from the recording on replay. The GPU allocates simulation state as you visit each place. The cache holds up to 40 relief maps and eight off-camera Splash states. Devices reporting eight or fewer logical cores keep 20 and five. Devices reporting four or fewer logical cores or at most 4 GB of memory keep eight and three. The browser supplies these hints. The meter shows the allocated cache size, including the texture array. Evicted sites grow fresh fine detail from their recorded contours. Seeking rebuilds the scored landscape and restarts local GPU dynamics. Stop, replay or a new source clears the session. No track or simulation state is saved to disk.

### Rendering and physics

- **UMBRAL VX** supplies the WebGPU foundations, HDR pipeline and the algorithms behind the new fields. Each active 256 × 256 map integrates 12,288 Physarum agents, a Gray-Scott reaction-diffusion stencil, Chladni standing waves and mineral grains deposited from simulated liquid. The fields change the surface geometry, light and branch growth. The other pages sleep until revisited.
- **Splash** runs a 40,000-particle MLS-MPM solve in a local volume. Four force fields produce a suspended sea, recirculating curtains, a folded film and jets. Particles collide with the same faceted solids the camera sees. Seven surface passes run inside the projected fluid bounds and stop when the liquid is invisible. Adaptive mode can combine quiet, distant simulation steps at high refresh rates. Near the camera or on an impact, the solver updates immediately. Dormant snapshots include particle positions, affine velocity and surface state. A GPU exchange stores 76 bytes per sleeping particle, down from 96, preserving all physics values and projected positions without readback.
- **Erosion** couples the two simulations through a 64 × 64 bed under the active fluid. Moving water cuts channels, slower water deposits minerals and the living field changes the bed. The next fluid step collides with that altered surface. Each cached fluid site keeps its own bed. The distant ocean and flying chips use shader animation.
- **Light** uses scene depth to trace shafts and shadows at reduced resolution. The water reflects visible scenery and focuses light into caustics. Reflections and shafts work in screen space, so details outside the frame can disappear.
- **Geometry** includes a depth-tested riverbed, split lancets, branching coral, curling ridges and mineral deposits. The ray marcher shares the collision functions with Splash and shades the solids with a Mandelbox orbit trap. A bank of 512 streamlines integrates damped displacement from local density and velocity. A visibility pass groups lit segments into four indirect draws. Nearby streams keep full density. Distant streams use their projected size, brightness and musical accents to choose a density. Each layer fades in at a stable position, with its light normalized to the new density. Millions of tracers ride these curves.
- **Flight** uses the audio output clock. For files, a monotone cubic path maps integrated movement onto musical arrival times, with continuous velocity at joins. The live planner steers toward forecast downbeats and can hover near a threshold in a breakdown. If an unexpected release is too far away, the pressure wave still starts on the detected attack. The camera tracks new growth, skims the water and widens its view during a build. These changes affect framing without moving the scheduled crossing.

**Auto** follows the display during playback, with a 60 fps cap in Cinematic. Choose **30**, **60** or **120 fps** to cap rendering. The opening scene runs at 30 fps. The visual clock continues to sample the audio at each display refresh and skips missed frames.

**Adaptive** uses GPU timings and up to 210 ms of upcoming file or buffered tab events to leave room for kicks and drops. It adjusts the tracer budget up to eight million before changing pixel density. Direct mode only uses current evidence. **Light** uses 390,000 tracers and a lower resolution ceiling. **High** fixes the budget at four million. **Cinematic** uses 5.2 million tracers and 24 lighting steps at half resolution. **10M tracers** keeps full density on every visible segment and can miss refreshes on a slower GPU. The performance readout shows the budget and the number of tracer vertices submitted after culling when timestamp queries are available. Some submitted vertices can still be clipped. Only the Splash particles receive a full pressure solve.

## Performance check

We compared this version with `195e4c9` on the same Mac using hardware WebGPU, Apple Metal 3 and Chromium 151 at 1920 × 1080. Results are medians of three local runs per version. Adaptive followed a 120 Hz display for the first nine seconds. High and Cinematic replayed 360 frames from 0:29 to 0:35 at fixed score times.

| Measurement | Before | After |
| --- | ---: | ---: |
| Adaptive playback | 120 fps | 120 fps |
| Adaptive frame interval, 95th percentile | 9.2 ms | 9.1 ms |
| Adaptive GPU time, median | 5.83 ms | 6.03 ms |
| Adaptive GPU time, 95th percentile | 7.67 ms | 7.47 ms |
| High GPU time, median | 3.28 ms | 3.47 ms |
| Cinematic GPU time, median | n/a | 4.13 ms |
| Cinematic GPU time, 95th percentile | n/a | 5.77 ms |

The new effects cost about 0.20 ms of median GPU time in Adaptive on this machine. The fixed replays measure GPU work, excluding real-time pacing. Slower devices and longer runs may drop frames.

A separate two-tab test in Precise mode matched 62 of 62 attacks on each build, with no extra hits. Median absolute error against the browser output clock was 2.85 ms before and 2.58 ms after. The 95th percentile was 6.58 ms before and 4.12 ms after. These are single trials. The test rejects incomplete or drifting input before evaluating timing.

## Testing and rendering

Install FFmpeg to run the demo track regression. The rest of the CPU tests run without it. Keep the dev server running in another terminal for both tab checks.

```sh
npm test
npm install --no-save --package-lock=false playwright
npx playwright install chromium
AFTERLIGHT_AUDIO_BROWSER=1 npm test
npm run test:fluid
npm run test:growth
npm run test:playback
npm run test:tab
npm run test:journey
CINEMATIC=1 npm run test:performance
FILM_QUALITY=cinematic npm run film -- evidence/Afterlight.mp4
```

Use a Mac with WebGPU or an equivalent hardware-accelerated Chromium installation for the GPU checks. To reuse an existing Playwright installation, set `PW` to its absolute playwright-core module directory. The tab test also requires the dev server and an available audio output clock. It uses a fresh profile, shares a generated test tab, and taps the delayed output through a silent worklet. It measures shader uniform uploads against the output clock at the next animation refresh and checks for false triggers, GPU errors and leaked capture tracks. Set `REPORT` to a JSON path for a saved report.

For a repeatable comparison, run `URL=http://127.0.0.1:43881/ REPORT=results.json SHOTS=frames npm run test:performance` against each build. Create the optional frames directory first. The benchmark measures Adaptive playback and a fixed High replay, then saves ten lossless reference frames when requested. Set `CINEMATIC=1` to include the same fixed replay in Cinematic.

The journey test plays the first 66 seconds of the included song in a second Chrome tab. It locates the two releases by cross-correlating the captured output waveform, then checks the camera plane, kick, site, scars, fluid restoration and growth. The test knows the reference times. The renderer never receives them.

The offline film export uses the same renderer at fixed time intervals. It requires H.264 WebCodecs, FFmpeg and ffprobe. The defaults are High quality, 1920 × 1080, 60 fps and 90 seconds. Override `WIDTH`, `HEIGHT`, `FPS`, `DURATION` or `CRF` to make a shorter test. The exporter verifies the frame count, every video timestamp, audio duration and mux alignment. The original composition can be regenerated with Python, NumPy, SciPy and FFmpeg using `python3 tools/compose.py`.

## Lineage

This branch starts at [UMBRAL VX](https://github.com/HermannPR/umbral-vx/tree/9be97e24de33b104b82202084ba7968bf5c5fa8d). It retains the WebGPU bootstrap, shader utilities and HDR post-processing. The gallery and preset packs have been removed. The solver and surface paths adapt [Splash](https://github.com/matsuoka-601/Splash/tree/3df5d621e6f153d7269037cbd8606bd83796f3fd). The tab clock and analyzer build on Infinite Loom. See LICENSE and THIRD-PARTY-NOTICES.md.

## Vercel deployment

Vercel runs `npm run build:web` and serves `web/`. The MP3 and compressed analysis have versioned URLs. The first demo play downloads both, about 4.35 MB combined. Tab and file users skip that transfer. The demo falls back to the local worker if the analysis is unavailable or stale. After changing the demo or analyzer, run `npm run score` with Chromium installed and commit the updated score.

To check this build locally, run `npm run build:web`, then `python3 -m http.server 43881 --bind 127.0.0.1 --directory web`. In another terminal, run `npm run test:release` to verify deferred downloads, frame rate settings and a simulated missing score.

No credentials are required to play. Run `URL=https://afterlight-worlds-eight.vercel.app node tests/entry.cjs` with Playwright installed to check direct access, help and demo playback.
