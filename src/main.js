import { Cadence } from './performance.js';
import { demoSource } from './audio/demo.js';
import { AudioEngine } from './audio/index.js';
import { createEngine } from './engine.js';
import { waiting } from './flight.js';
const by = (id) => document.getElementById(id);
const stats = { frames: 0, errors: [], gpu: false, fps: 0 };
const audio = new AudioEngine((reason) => {
  if (reason) stop(reason);
  else ui();
});
const canvas = by('universe');
const app = (window.afterlight = { audio, stats });
let engine;
function fail(message) {
  const text = message?.message || String(message);
  if (stats.errors.length < 8) {
    console.error(text);
    stats.errors.push(text);
  }
  stats.gpu = false;
  by('boot').hidden = false;
  by('boottext').textContent = text.slice(0, 350);
  document.querySelector('.sun').hidden = true;
  audio.stop();
}
const cadence = new Cadence();
let prior = 0,
  ended = 0,
  first = true;
function render(now) {
  if (!stats.gpu) return;
  const dt = prior ? Math.min(0.06, Math.max(0, (now - prior) / 1000)) : 1 / 60;
  const idle = audio.mode === 'idle';
  const frame = audio.sample(performance.now()) || waiting;
  const running = idle || audio.playing;
  if (
    running &&
    !cadence.due(
      now,
      idle ? 30 : engine.opts.fps || (engine.opts.quality === 'cinematic' ? 60 : 0),
      first,
    )
  ) {
    requestAnimationFrame(render);
    return;
  }
  if (!running && !first && Math.abs(frame.t - ended) < 0.00001) {
    prior = now;
    requestAnimationFrame(render);
    return;
  }
  try {
    engine.frame(frame, audio, dt, idle);
    stats.fps += (1 / dt - stats.fps) * (stats.frames < 5 ? 1 : 0.07);
    if (first) {
      by('boot').hidden = true;
      first = false;
    }
    ended = frame.t;
    prior = now;
    tick(frame, now);
  } catch (e) {
    fail(e);
    return;
  }
  requestAnimationFrame(render);
}
async function start() {
  try {
    engine = await createEngine(canvas, stats, fail);
    app.engine = engine;
    if (stats.errors.length) return;
    bind();
    requestAnimationFrame(render);
  } catch (error) {
    fail(error);
  }
}
let ticket = 0,
  busy = false,
  noticeTimer,
  hideTimer,
  pinned = false,
  drag = null,
  hover = false,
  lastHud = 0;
let title = '',
  fileBlob;
const icons = (btn, id) =>
  by(btn)
    .querySelector('use')
    .setAttribute('href', '#i-' + id);
const pct = (el) =>
  el.style.setProperty('--pos', (100 * (+el.value - +el.min)) / (+el.max - +el.min) + '%');
const clock = (t) =>
  Math.floor(Math.max(0, t) / 60) + ':' + String(Math.floor(Math.max(0, t) % 60)).padStart(2, '0');
const labels = {
  quality: 'auto',
  fps: '0',
  bloom: '64',
  intensity: '100',
  buffer: 'yes',
  offset: '0',
};
const params = new URLSearchParams(location.search);
function message(text = '', ms = 4500) {
  clearTimeout(noticeTimer);
  by('message').textContent = text;
  by('message').hidden = !text;
  if (text && ms > 0) noticeTimer = setTimeout(() => message(), ms);
}
function wake() {
  clearTimeout(hideTimer);
  if (!pinned) document.body.classList.remove('quiet');
  if (audio.playing && !by('guide').open && by('settings').hidden && !drag)
    hideTimer = setTimeout(() => document.body.classList.add('quiet'), hover ? 4700 : 2600);
}
function panel(visible) {
  by('settings').hidden = !visible;
  document.body.classList.toggle('adjusting', visible);
  by('prefs').setAttribute('aria-expanded', String(visible));
  wake();
}
function ui() {
  const live = audio.mode === 'tab',
    idle = audio.mode === 'idle';
  by('sources').hidden = !idle;
  by('welcome').hidden = !idle || busy;
  by('player').hidden = idle;
  by('play').hidden = live;
  by('live').hidden = !live;
  by('timeline').hidden = live;
  by('trackname').textContent = live ? 'Chrome tab' : title;
  by('live').textContent = audio.buffered ? 'Live · precise sync' : 'Live · direct';
  by('buffer').disabled = live;
  updateSyncNote();
  for (const id of ['share', 'open', 'demo']) by(id).disabled = busy;
  const atEnd = !audio.playing && audio.position >= audio.duration;
  icons('play', audio.playing ? 'pause' : atEnd ? 'back' : 'play');
  const label = audio.playing ? 'Pause' : atEnd ? 'Replay' : 'Play';
  by('play').title = label;
  by('play').setAttribute('aria-label', label);
  if (!idle && !live) {
    by('seek').max = String(audio.duration);
    timeline();
  }
  if (idle || !audio.playing) pinned = false;
  wake();
}
function timeline() {
  if (audio.mode !== 'file') return;
  const t = audio.position;
  if (!by('seek').matches(':active')) by('seek').value = String(t);
  pct(by('seek'));
  by('elapsed').textContent = clock(t) + ' / ' + clock(audio.duration);
}
function tick(f, now) {
  if (now - lastHud < 55) return;
  lastHud = now;
  if (!by('diagnostics').hidden) {
    const timing = stats.gpuMs ? stats.gpuMs.toFixed(1) + ' ms GPU' : 'WebGPU';
    by('diagnostics').textContent = [
      Math.round(stats.fps) + ' fps   ' + timing,
      stats.width + ' × ' + stats.height + '   ' + (stats.particles / 1e6).toFixed(2) + 'M budget',
      stats.drawn != null ? (stats.drawn / 1e6).toFixed(2) + 'M submitted' : '',
      (stats.fluid / 1000).toFixed(0) + 'k fluid particles',
      stats.place ? stats.strokes + ' sounding ribs' + (stats.iris ? '   ·   release' : '') : '',
      (stats.cacheBytes / 1048576).toFixed(1) + ' MiB world cache',
      stats.place ? stats.landmark + '  ' + stats.place + '  /  Visit ' + stats.visits : '',
      stats.place
        ? Math.round(100 * stats.growth) +
          '% grown   ' +
          Math.round(100 * stats.scar) +
          '% fractured'
        : '',
      (f.bpm ? Math.round(f.bpm) + ' BPM   ' : '') +
        (stats.motif ? 'Motif ' + stats.motif + (stats.echo > 0.12 ? ' ↺' : '') : ''),
    ]
      .filter(Boolean)
      .join('\n');
  }
  if (audio.mode === 'idle' || document.body.classList.contains('quiet')) return;
  timeline();
  const ctx = by('meter').getContext('2d');
  ctx.clearRect(0, 0, 112, 52);
  ctx.fillStyle = '#e2e1de';
  for (let i = 0; i < 12; i++) {
    const h = Math.min(
      50,
      2 + 28 * (f.chroma[i] || 0) + 16 * [f.bass, f.mid, f.high][Math.floor(i / 4)] + 4 * f.hit,
    );
    ctx.fillRect(i * 9, 26 - h * 0.5, 4, h);
  }
}
function demo() {
  fileBlob ??= demoSource(by('song'));
  return load('file', fileBlob, 'Perihelion');
}
async function load(kind, file, name) {
  const id = ++ticket;
  panel(false);
  busy = true;
  audio.stop();
  engine.reset();
  ui();
  title = name?.replace(/\.[^.]+$/, '') || 'Audio';
  message(
    kind === 'tab'
      ? 'Choose a Chrome tab and turn on “Also share tab audio”.'
      : 'Listening to ' + title + '…',
    0,
  );
  try {
    if (kind === 'tab') await audio.tab({ buffered: by('buffer').value === 'yes' });
    else await audio.file(file);
    if (ticket !== id) return;
    message();
    try {
      if (!localStorage.getItem('afterlight.toured')) {
        message('Drag to steer. Tap ? for controls and tab sharing.', 4400);
        localStorage.setItem('afterlight.toured', 'yes');
      }
    } catch {}
    engine.reset();
    first = true;
  } catch (e) {
    if (id !== ticket) return;
    audio.stop();
    message(e.message, 6800);
  } finally {
    if (id === ticket) {
      busy = false;
      ui();
    }
  }
}
function stop(reason = '') {
  ++ticket;
  busy = false;
  audio.stop();
  engine.reset();
  first = true;
  ui();
  message(reason);
}
async function pause() {
  if (audio.mode === 'idle') {
    if (!busy) await demo();
    return;
  }
  if (audio.mode === 'tab') return;
  if (audio.playing) audio.pause();
  else {
    if (audio.position >= audio.duration) engine.reset();
    await audio.resume();
  }
  first = true;
  ui();
}
function seek(value) {
  if (audio.mode !== 'file') return;
  if (Math.abs(value - audio.position) > 0.25) engine.reset();
  audio.seek(+value);
  first = true;
  timeline();
  wake();
}
function updateSyncNote() {
  by('syncnote').textContent =
    audio.mode === 'tab'
      ? 'Stop sharing before changing sync mode.'
      : by('buffer').value === 'yes'
        ? 'Audio plays through Afterlight with a 220 ms delay to catch sudden hits.'
        : 'Your tab plays normally. Afterlight predicts regular beats and follows new hits as they arrive.';
}
function apply(save = true) {
  const prefs = Object.fromEntries(Object.keys(labels).map((k) => [k, by(k).value]));
  if (save) {
    try {
      localStorage.setItem('afterlight.presentation', JSON.stringify(prefs));
    } catch {}
  }
  audio.offset = Number(prefs.offset);
  const opts = engine.opts;
  opts.fps = Number(prefs.fps);
  opts.intensity = prefs.intensity / 100;
  opts.bloom = prefs.bloom / 100;
  if (opts.quality !== prefs.quality) {
    opts.quality = prefs.quality;
    engine.resize();
  }
  by('intamount').textContent = prefs.intensity + '%';
  by('blamount').textContent = prefs.bloom + '%';
  by('offamount').textContent = (audio.offset > 0 ? '+' : '') + prefs.offset + ' ms';
  updateSyncNote();
  for (const id of ['intensity', 'offset', 'bloom']) pct(by(id));
  first = true;
}
async function full() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    message('Fullscreen is unavailable in this window.');
  }
}
function bind() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem('afterlight.presentation') || '{}') || {};
  } catch {}
  if (params.get('buffered') === '0') saved.buffer = 'no';
  for (const [k, v] of Object.entries(labels)) {
    by(k).value = saved[k] ?? v;
    if (!by(k).value) by(k).value = v;
    by(k).addEventListener('input', () => apply());
  }
  by('restore').onclick = () => {
    for (const [k, v] of Object.entries(labels)) if (!by(k).disabled) by(k).value = v;
    apply();
  };
  apply(false);
  by('instruments').onchange = () => {
    by('diagnostics').hidden = !by('instruments').checked;
    first = true;
  };
  if (!navigator.mediaDevices?.getDisplayMedia || !window.AudioWorkletNode) {
    by('share').hidden = true;
    by('hint').textContent =
      'Play the 90-second demo or open an audio file. Tab sharing works in desktop Chrome.';
  }
  by('learn').onclick = () => {
    panel(false);
    clearTimeout(hideTimer);
    by('guide').showModal();
  };
  by('close-guide').onclick = () => by('guide').close();
  by('guide').onclose = wake;
  by('demo').onclick = demo;
  by('share').onclick = () => load('tab');
  by('open').onclick = () => by('file').click();
  by('file').onchange = (e) => {
    const file = e.target.files[0];
    if (file) load('file', file, file.name);
    e.target.value = '';
  };
  by('stop').onclick = () => stop();
  by('play').onclick = pause;
  by('seek').oninput = (e) => seek(+e.target.value);
  by('prefs').onclick = () => panel(by('settings').hidden);
  by('done').onclick = () => panel(false);
  by('expand').onclick = full;
  document.addEventListener('fullscreenchange', () => {
    const active = !!document.fullscreenElement;
    icons('expand', active ? 'min' : 'max');
    by('expand').title = active ? 'Exit fullscreen  F' : 'Fullscreen  F';
    by('expand').setAttribute('aria-label', by('expand').title);
  });
  window.addEventListener('resize', () => {
    engine.resize();
    first = true;
  });
  document.addEventListener('visibilitychange', () => {
    prior = 0;
    first = true;
  });
  document.addEventListener('keydown', (e) => {
    if (by('guide').open || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'Escape') {
      if (!by('settings').hidden) panel(false);
      else if (pinned) {
        pinned = false;
        wake();
      } else if (busy) stop();
      return;
    }
    if (e.key === 'Tab') {
      pinned = false;
      wake();
      return;
    }
    if (e.target.matches('input,select') || e.repeat) return;
    if (e.code === 'KeyF') full();
    if (e.code === 'KeyH') {
      pinned = !document.body.classList.contains('quiet');
      panel(false);
      document.body.classList.toggle('quiet', pinned);
    }
    if (e.code === 'Space' && !(e.target.matches('button') && e.target.matches(':focus-visible'))) {
      e.preventDefault();
      pause();
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      seek(audio.position + (e.key === 'ArrowLeft' ? -5 : 5));
    }
  });
  let depth = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    if (++depth > 0) by('dropzone').hidden = false;
  });
  window.addEventListener('dragleave', () => {
    if (--depth <= 0) {
      depth = 0;
      by('dropzone').hidden = true;
    }
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    depth = 0;
    by('dropzone').hidden = true;
    const file = e.dataTransfer.files[0];
    if (file) load('file', file, file.name);
  });
  for (const el of document.querySelectorAll('#sources,#player,.tools')) {
    el.onpointerenter = () => {
      hover = true;
      wake();
    };
    el.onpointerleave = () => {
      hover = false;
      wake();
    };
  }
  document.addEventListener('pointermove', wake);
  canvas.onpointerdown = (e) => {
    pinned = false;
    panel(false);
    drag = [e.clientX, e.clientY];
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (!drag) return;
    const x = (e.clientX - drag[0]) / innerWidth,
      y = (e.clientY - drag[1]) / innerHeight;
    engine.aim[0] = 0.55 * x;
    engine.aim[1] = -0.45 * y;
    engine.aim[2] = -0.62 * x;
    first = true;
  };
  canvas.onlostpointercapture = () => {
    drag = null;
    engine.aim.fill(0);
    wake();
  };
  window.addEventListener('pagehide', () => audio.stop());
}
start();
