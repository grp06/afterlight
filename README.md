# Afterlight Worlds

Afterlight builds a persistent 3D landscape from the sound of another Chrome tab, a local file, or the included 90-second track *Perihelion*. Audio processing, synthesis, physics and rendering run locally. The page has no external asset requests.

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

The large features persist over a song and are reconstructed from the recording on replay. The GPU keeps fine detail for 40 recent sites and full Splash particle state for eight off-camera sites at the default budget. Evicted sites grow fresh fine detail from their recorded contours. Seeking rebuilds the scored landscape and restarts local GPU dynamics. Stop, replay or a new source clears the session. No track or simulation state is saved to disk.

### Rendering and physics

- **UMBRAL VX** supplies the WebGPU foundations, HDR pipeline and the algorithms behind the new fields. Each active 256 × 256 map integrates 12,288 Physarum agents, a Gray-Scott reaction-diffusion stencil, Chladni standing waves and mineral grains deposited from simulated liquid. The fields change the surface geometry, light and branch growth. The other pages sleep until revisited.
- **Splash** runs a 40,000-particle MLS-MPM solve in a local volume. Four force fields produce a suspended sea, recirculating curtains, a folded film and jets. Particles collide with the same faceted solids the camera sees. A screen-space depth pass reconstructs the liquid. Dormant snapshots include particle positions, affine velocity and surface state. No particle readback is needed during playback.
- **Geometry** includes a depth-tested riverbed, split lancets, branching coral, curling ridges and mineral deposits. The ray marcher shares the collision functions with Splash and shades the solids with a Mandelbox orbit trap. A bank of 512 streamlines integrates damped displacement from local density and velocity. A visibility pass compacts the lit segments for indirect drawing. Millions of tracers ride these curves.
- **Flight** uses the audio output clock. For files, a monotone cubic path maps integrated movement onto musical arrival times, with continuous velocity at joins. The live planner steers toward forecast downbeats and can hover near a threshold in a breakdown. If an unexpected release is too far away, the pressure wave still starts on the detected attack. The camera does not teleport.

**Adaptive** adjusts the tracer budget up to eight million and can reduce pixel density on a slow GPU. **Light** uses 390,000 tracers and a lower resolution ceiling. **High** fixes the budget at four million. **10M tracers** sets the highest budget and can miss refreshes on a slower GPU. The performance readout shows the budget and the number of tracer vertices submitted after culling when timestamp queries are available. Some submitted vertices can still be clipped. Only the Splash particles receive a full pressure solve.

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
npm run film -- evidence/Afterlight.mp4
```

Use a Mac with WebGPU or an equivalent hardware-accelerated Chromium installation for the GPU checks. To reuse an existing Playwright installation, set `PW` to its absolute playwright-core module directory. The tab test also requires the dev server and an available audio output clock. It uses a fresh profile, shares a generated test tab, and taps the delayed output through a silent worklet. It measures shader uniform uploads against the output clock at the next animation refresh and checks for false triggers, GPU errors and leaked capture tracks. Set `REPORT` to a JSON path for a saved report.

The journey test plays the first 66 seconds of the included song in a second Chrome tab. It locates the two releases by cross-correlating the captured output waveform, then checks the camera plane, kick, site, scars, fluid restoration and growth. The test knows the reference times. The renderer never receives them.

The offline film export uses the same renderer at fixed time intervals. It requires H.264 WebCodecs, FFmpeg and ffprobe. The defaults are 1920 × 1080, 60 fps and 90 seconds. Override `WIDTH`, `HEIGHT`, `FPS`, `DURATION` or `CRF` to make a shorter test. The exporter verifies the frame count, every video timestamp, audio duration and mux alignment. The original composition can be regenerated with Python, NumPy, SciPy and FFmpeg using `python3 tools/compose.py`.

## Lineage

This branch starts at [UMBRAL VX](https://github.com/HermannPR/umbral-vx/tree/9be97e24de33b104b82202084ba7968bf5c5fa8d). It retains the WebGPU bootstrap, shader utilities, quality governor and HDR post-processing. The gallery and preset packs have been removed. The solver and surface paths adapt [Splash](https://github.com/matsuoka-601/Splash/tree/3df5d621e6f153d7269037cbd8606bd83796f3fd). The tab clock and analyzer build on Infinite Loom. See LICENSE and THIRD-PARTY-NOTICES.md.

## Password-protected deployment

Vercel runs `node tools/publish.mjs` and serves only the `protected` directory. Set `AFTERLIGHT_PASSWORD` as a sensitive environment variable before deploying. The build fails if it is missing. The cover image is a frame from Perihelion. The browser downloads the encrypted visualizer on submit and decrypts it locally with PBKDF2 and AES-GCM. Reloading requires the password again.

This is a lightweight shared password. The encrypted file is public and allows offline guessing. Use server-side access controls for confidential material. Local development and the standalone HTML build run without this gate.

To test a deployment, set `URL` to its origin and supply the same password through the environment. Run `node tests/entry.cjs` with Playwright installed.
