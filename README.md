# Afterlight

Afterlight is a WebGPU music visualizer. Fly through a landscape formed by the sound from another Chrome tab, a local file, or the included 90-second track *Perihelion*. Audio processing, synthesis, physics and rendering run locally. The page has no external asset requests.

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

Drag the scene to steer. Press **F** for fullscreen or **H** to hide or show the controls. Move the pointer to bring back controls that faded automatically. For a file, **Space** toggles playback and the arrow keys seek five seconds. The sliders button opens sync, response, glow and quality settings.

## Timing

**Precise** mode asks Chrome to suppress the source tab's direct sound. It plays that sound once through a 220 ms delay, allowing the detector to see short, irregular attacks before they reach the output. If Chrome cannot confirm suppression, the app asks you to use **Direct** mode to avoid a double signal. Direct mode leaves the source tab audible and predicts regular beats. Unexpected events in that mode arrive later.

The renderer samples the audio output timestamp with one estimated refresh of lead. A positive visual offset advances the visual score. Bluetooth devices, screen mirroring and other output paths can add delay. The meter in Settings reports a rolling rate and GPU timing where available. Those measurements cannot establish physical sound-to-photon latency.

## How a song makes space

1. A live AudioWorklet or local analysis worker extracts pitch classes, transients, low-frequency attacks, stereo balance, energy and rhythmic confidence. The conductor distinguishes sustained passages, breaks, rises and releases.
2. A four-beat fingerprint compares eight ordered half-beat slices of harmony, attack strength and timbre. Returning phrases reuse a shape seed. In live mode the first two beats can suggest a match, and the full bar confirms it. Ambiguous music can produce missed or extra matches.
3. Travel speed integrates the musical evidence. Half-beats create ribs at a world-space distance and the twelve note lanes deform the ribbons. The camera flies past the material left along the route. Long silences slow the flight to a halt. On files, small checkpoints restore the same landmarks after seeking. The fluid is stateful and restarts locally on a seek.
4. A 40,000-particle Splash MLS-MPM solve transfers mass and momentum to a 3D grid, computes pressure and returns motion to particles. Twisting forces, bass, pressure impulses and the evolving pitch distribution shape the liquid. Nearby luminous filaments sample its velocity field. A separate screen-space depth pass reconstructs and shades the liquid surface.
5. UMBRAL VX's Ensamble concept is rebuilt in 3D. A compute pass generates a field of 512 streamlines. A second pass compacts their visible segments into an indirect draw. Millions of procedural tracers ride those curves. A ray-marched chamber uses a Mandelbox fold for relief. Refraction, gravitational lens distortion, HDR bloom, vignette and tone mapping finish the image. The lens is an artistic approximation.

**Adaptive** adjusts the tracer budget up to eight million and can reduce pixel density on a slow GPU. **Light** uses 390,000 tracers and a lower resolution ceiling. **High** fixes the budget at four million. **10M tracers** sets the highest budget and can miss refreshes on a slower GPU. The performance readout shows the budget and the number of tracer vertices submitted after culling when timestamp queries are available. Some submitted vertices can still be clipped. Only the Splash particles receive a full pressure solve.

## Testing and rendering

```sh
npm test
npm install --no-save --package-lock=false playwright
npx playwright install chromium
AFTERLIGHT_AUDIO_BROWSER=1 npm test
npm run test:fluid
npm run test:playback
npm run test:tab
npm run film -- evidence/Afterlight.mp4
```

Use a Mac with WebGPU or an equivalent hardware-accelerated Chromium installation for the GPU checks. To reuse an existing Playwright installation, set `PW` to its absolute playwright-core module directory. The tab test also requires the dev server and an available audio output clock. It uses a fresh profile, shares a generated test tab, and taps the delayed output through a silent worklet. It measures shader uniform uploads against the output clock at the next animation refresh and checks for false triggers, GPU errors and leaked capture tracks. Set `REPORT` to a JSON path for a saved report.

The offline film export uses the same renderer at fixed time intervals. It requires H.264 WebCodecs, FFmpeg and ffprobe. The defaults are 1920 × 1080, 60 fps and 90 seconds. Override `WIDTH`, `HEIGHT`, `FPS`, `DURATION` or `CRF` to make a shorter test. The exporter verifies the frame count, every video timestamp, audio duration and mux alignment. The original composition can be regenerated with Python, NumPy, SciPy and FFmpeg using `python3 tools/compose.py`.

## Lineage

This branch starts at [UMBRAL VX](https://github.com/HermannPR/umbral-vx/tree/9be97e24de33b104b82202084ba7968bf5c5fa8d). It retains the WebGPU bootstrap, shader utilities, quality governor and HDR post-processing. The gallery and preset packs have been removed. The solver and surface paths adapt [Splash](https://github.com/matsuoka-601/Splash/tree/3df5d621e6f153d7269037cbd8606bd83796f3fd). The tab clock and analyzer build on Infinite Loom. See LICENSE and THIRD-PARTY-NOTICES.md.
