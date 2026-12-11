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

For a first flight, select **Play demo** and let the track run continuously. Watch the next structure grow during the build before 30 seconds, then look for the same arches and their fractured crowns when the line comes back around 60 seconds. Turn on the performance meter in Settings to see the place number, visit count, growth and damage. The demo has no hand-authored visual cues.

## Timing

**Precise** mode asks Chrome to suppress the source tab's direct sound. It plays that sound once through a 220 ms delay, allowing the detector to see short, irregular attacks before they reach the output. If Chrome cannot confirm suppression, the app asks you to use **Direct** mode to avoid a double signal. Direct mode leaves the source tab audible and predicts regular beats. Unexpected events in that mode arrive later.

The renderer samples the audio output timestamp with one estimated refresh of lead. A positive visual offset advances the visual score. Bluetooth devices, screen mirroring and other output paths can add delay. The meter in Settings reports a rolling rate and GPU timing where available. Those measurements cannot establish physical sound-to-photon latency.

## How the world works

The analyzer measures attacks, six register and timbre controls, pitch class, lead note, melodic interval and stereo energy every 10 ms. It works locally from a stereo mix. The lead and vocal signals are estimates. Instruments with sustained overtones can move the vocal veil.

| Musical evidence | Visible consequence |
| --- | --- |
| Pitch and interval | The sixteen subdivisions of a phrase acquire different elevations and branching contours. |
| Harmony | Standing waves change symmetry. The lobes feed living deposits. |
| Bass | Incisions deepen in the riverbed. Pressure drives the sea and fountains. |
| Kick | Up to five independent fronts move outward from their positions at the measured attacks. |
| Snare | A rib cracks, the crown separates and the liquid tears along a narrow seam. |
| Hat | High-frequency transients scatter light and drive spray on low-density surfaces. |
| Sustained harmonic voice | A fine translucent membrane follows the history of the pitched line. |
| Break or silence | Camera motion eases. During sustained silence the simulation settles and the route stops. |

### Place memory

A four-beat fingerprint compares eight ordered half-beat slices of harmony, attack strength and timbre. Files group up to four bars per place. A release can interrupt that sequence. The first pair of bar identities distinguishes phrases with similar openings. Each visit inherits the earlier terrain, living mass and per-rib fractures. Time-indexed snapshots support seeking without showing future damage.

A live tab has no complete map. A short sample of the opening note can identify a familiar release with the 220 ms monitor active. A longer bar confirms or revises the match. When the evidence is ambiguous the renderer can take a bar to resolve it. The live archive retains up to 256 phrase keys and 64 release signatures.

The large features persist over a song and are reconstructed from the recording on replay. The GPU allocates simulation state as you visit each place. The cache holds up to 40 relief maps and eight off-camera Splash states. Devices reporting eight or fewer logical cores keep 20 and five. Devices reporting four or fewer logical cores or at most 4 GB of memory keep eight and three. The browser supplies these hints. The meter shows the allocated cache size, including the texture array. Evicted sites grow fresh fine detail from their recorded contours. Seeking rebuilds the scored landscape and restarts local GPU dynamics. Stop, replay or a new source clears the session. No track or simulation state is saved to disk.

### Rendering and physics

- **UMBRAL VX** supplies the WebGPU foundations, HDR pipeline and the algorithms behind the new fields. Each active 256 × 256 map integrates 12,288 Physarum agents, a Gray-Scott reaction-diffusion stencil, Chladni standing waves and mineral grains deposited from simulated liquid. The fields change the surface geometry, light and branch growth. The other pages sleep until revisited.
- **Splash** runs a 40,000-particle MLS-MPM solve in a local volume. Four force fields produce a suspended sea, recirculating curtains, a folded film and jets. Particles collide with the same faceted solids the camera sees. Seven surface passes run inside the projected fluid bounds and stop when the liquid is invisible. Adaptive mode can combine quiet, distant simulation steps at high refresh rates. Near the camera or on an impact, the solver updates immediately. Dormant snapshots include particle positions, affine velocity and surface state. A GPU exchange stores 76 bytes per sleeping particle, down from 96, preserving all physics values and projected positions without readback.
- **Geometry** includes a depth-tested riverbed, split lancets, branching coral, curling ridges and mineral deposits. The ray marcher shares the collision functions with Splash and shades the solids with a Mandelbox orbit trap. A bank of 512 streamlines integrates damped displacement from local density and velocity. A visibility pass groups lit segments into four indirect draws. Nearby streams keep full density. Distant streams use their projected size, brightness and musical accents to choose a density. Each layer fades in at a stable position, with its light normalized to the new density. Millions of tracers ride these curves.
- **Flight** uses the audio output clock. For files, a monotone cubic path maps integrated movement onto musical arrival times, with continuous velocity at joins. The live planner steers toward forecast downbeats and can hover near a threshold in a breakdown. If an unexpected release is too far away, the pressure wave still starts on the detected attack. The camera does not teleport.

**Auto** follows the display during playback. Choose **30**, **60** or **120 fps** to cap rendering. The opening scene runs at 30 fps. The visual clock continues to sample the audio at each display refresh and skips missed frames.

**Adaptive** uses GPU timings and up to 210 ms of upcoming file or buffered tab events to leave room for kicks and drops. It adjusts the tracer budget up to eight million before changing pixel density. Direct mode only uses current evidence. **Light** uses 390,000 tracers and a lower resolution ceiling. **High** fixes the budget at four million. **10M tracers** keeps full density on every visible segment and can miss refreshes on a slower GPU. The performance readout shows the budget and the number of tracer vertices submitted after culling when timestamp queries are available. Some submitted vertices can still be clipped. Only the Splash particles receive a full pressure solve.

## Performance check

Three alternating runs per build on the same Mac with Apple Metal 3, hardware WebGPU and Chromium 151 at 1920 × 1080. The table shows medians across runs against commit `4db593f`. Both versions ran on localhost. Hardware, background load and network conditions affect results.

| Measurement | Before | After |
| --- | ---: | ---: |
| Adaptive playback over the first nine seconds | 102.8 fps | 120.1 fps |
| 95th percentile frame interval | 19.3 ms | 9.3 ms |
| Frames over 20 ms in nine seconds | 41 | 0 |
| Median GPU time in Adaptive | 7.80 ms | 4.98 ms |
| Median GPU time in High | 5.83 ms | 4.33 ms |
| Time to render 360 frames in High | 2.54 s | 1.99 s |
| Demo click to audio scheduling, local server | 1.77 s | 0.55 s |
| World cache at the first site, largest tier | 66.8 MiB | 10.7 MiB |

High replays the same 360 samples from 29 to 35 seconds with the same four-million tracer budget. Ten 1080p frames captured around 5, 13, 30, 40 and 60 seconds scored 0.9948 to 0.9990 in RGB structural similarity. Changes to distant particles mean the images differ slightly. Cache figures count allocated buffers and textures for remembered sites, excluding other GPU resources.

In a separate real tab capture, both builds matched all 62 attacks with no false hits. Median absolute error went from 3.23 to 1.07 ms and the 95th percentile went from 6.77 to 5.33 ms. These are single complete trials against the browser output clock. Some earlier attempts failed the source audio integrity checks. The test rejects incomplete or drifting input before evaluating visual timing.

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
npm run test:performance
npm run film -- evidence/Afterlight.mp4
```

Use a Mac with WebGPU or an equivalent hardware-accelerated Chromium installation for the GPU checks. To reuse an existing Playwright installation, set `PW` to its absolute playwright-core module directory. The tab test also requires the dev server and an available audio output clock. It uses a fresh profile, shares a generated test tab, and taps the delayed output through a silent worklet. It measures shader uniform uploads against the output clock at the next animation refresh and checks for false triggers, GPU errors and leaked capture tracks. Set `REPORT` to a JSON path for a saved report.

For a repeatable comparison, run `URL=http://127.0.0.1:43881/ REPORT=results.json SHOTS=frames npm run test:performance` against each build. Create the optional frames directory first. The benchmark measures Adaptive playback and a fixed High replay, then saves ten lossless reference frames when requested. Compare each pair with FFmpeg's SSIM filter in planar RGB.

The journey test plays the first 66 seconds of the included song in a second Chrome tab. It locates the two releases by cross-correlating the captured output waveform, then checks the camera plane, kick, site, scars, fluid restoration and growth. The test knows the reference times. The renderer never receives them.

The offline film export uses the same renderer at fixed time intervals. It requires H.264 WebCodecs, FFmpeg and ffprobe. The defaults are 1920 × 1080, 60 fps and 90 seconds. Override `WIDTH`, `HEIGHT`, `FPS`, `DURATION` or `CRF` to make a shorter test. The exporter verifies the frame count, every video timestamp, audio duration and mux alignment. The original composition can be regenerated with Python, NumPy, SciPy and FFmpeg using `python3 tools/compose.py`.

## Lineage

This branch starts at [UMBRAL VX](https://github.com/HermannPR/umbral-vx/tree/9be97e24de33b104b82202084ba7968bf5c5fa8d). It retains the WebGPU bootstrap, shader utilities and HDR post-processing. The gallery and preset packs have been removed. The solver and surface paths adapt [Splash](https://github.com/matsuoka-601/Splash/tree/3df5d621e6f153d7269037cbd8606bd83796f3fd). The tab clock and analyzer build on Infinite Loom. See LICENSE and THIRD-PARTY-NOTICES.md.

## Vercel deployment

Vercel runs `npm run build:web` and serves `web/`. The MP3 and compressed analysis have versioned URLs. The first demo play downloads both, about 4.35 MB combined. Tab and file users skip that transfer. The demo falls back to the local worker if the analysis is unavailable or stale. After changing the demo or analyzer, run `npm run score` with Chromium installed and commit the updated score.

To check this build locally, run `npm run build:web`, then `python3 -m http.server 43881 --bind 127.0.0.1 --directory web`. In another terminal, run `npm run test:release` to verify deferred downloads, frame rate settings and a simulated missing score.

No credentials are required to play. Run `URL=https://afterlight-worlds-eight.vercel.app node tests/entry.cjs` with Playwright installed to check direct access, help and demo playback.
