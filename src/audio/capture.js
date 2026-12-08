import { createLiveAnalyzer } from './analyzer.js';

// The video request opens Chrome's tab picker. Video is stopped immediately.
// In direct mode the worklet has a silent output. In buffered mode only the
// delayed stream is audible and only if Chrome confirms source suppression.
export const MONITOR_DELAY = 0.22;

export async function captureTab(signal, buffered, onFrame, onEnd) {
  if (!navigator.mediaDevices?.getDisplayMedia || !window.AudioWorkletNode)
    throw Error('Use desktop Chrome on localhost or HTTPS to share music from another tab.');
  let stream, ctx, source, listener, delay;
  const release = () => {
    for (const t of stream?.getTracks() || []) t.stop();
    source?.disconnect();
    if (listener) {
      listener.disconnect();
      listener.port.close();
    }
    delay?.disconnect();
    ctx?.close().catch(() => {});
  };
  signal.addEventListener('abort', release, { once: true });
  const controller = window.CaptureController ? new CaptureController() : undefined;
  controller?.setFocusBehavior?.('no-focus-change');
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      controller,
      video: { displaySurface: 'browser', width: 160, height: 90, frameRate: 1 },
      audio: {
        suppressLocalAudioPlayback: buffered,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 2,
      },
      selfBrowserSurface: 'exclude',
      systemAudio: 'exclude',
      monitorTypeSurfaces: 'exclude',
      surfaceSwitching: 'exclude',
    });
  } catch (error) {
    if (error.name === 'NotAllowedError') throw Error('Tab sharing was cancelled or blocked.');
    if (error.name === 'InvalidStateError') throw Error('Bring this tab to the front and try again.');
    throw error;
  }
  // A user may have switched sources while the browser picker was open.
  if (signal.aborted) {
    release();
    signal.throwIfAborted();
  }
  const [video] = stream.getVideoTracks(),
    [audio] = stream.getAudioTracks();
  const surface = video?.getSettings().displaySurface;
  video?.stop();
  if (!video || (surface && surface !== 'browser') || !audio)
    throw Error('Choose a Chrome tab and turn on “Also share tab audio”.');
  if (audio.readyState === 'ended') throw Error('Sharing ended. Select your music tab again.');
  if (buffered && audio.getSettings().suppressLocalAudioPlayback !== true)
    throw Error(
      'This browser can’t isolate the original sound. Switch to direct tab audio and share again.',
    );
  audio.addEventListener('ended', () => onEnd('Tab sharing ended.'), { signal });
  ctx = new AudioContext({ latencyHint: 'interactive' });
  const program = `
    const analyze=${createLiveAnalyzer};
    class Listener extends AudioWorkletProcessor {
      constructor(){
        super();
        this.analysis=analyze(sampleRate,f=>this.port.postMessage({...f,origin:this.origin}));
      }
      process(inputs,outputs) {
        this.origin??=currentFrame/sampleRate;
        // Output is always silent. On gaps advance the same audio clock.
        this.analysis.push(inputs[0].length?inputs[0]:outputs[0]);
        return true;
      }
    }
    registerProcessor('afterlight-audio',Listener);`;
  const url = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(program);
  await Promise.all([ctx.resume(), ctx.audioWorklet.addModule(url)]);
  signal.throwIfAborted();
  source = ctx.createMediaStreamSource(new MediaStream([audio]));
  listener = new AudioWorkletNode(ctx, 'afterlight-audio', { outputChannelCount: [1] });
  listener.onprocessorerror = () => onEnd('The audio processor stopped. Please share the tab again.');
  listener.port.onmessage = (e) => {
    if (!signal.aborted) onFrame(e.data);
  };
  source.connect(listener);
  listener.connect(ctx.destination);
  if (buffered) {
    delay = ctx.createDelay(1);
    delay.delayTime.value = MONITOR_DELAY;
    source.connect(delay);
    delay.connect(ctx.destination);
  }
  return ctx;
}
