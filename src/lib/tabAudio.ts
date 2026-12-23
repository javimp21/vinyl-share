// Records the sound of a browser tab and turns it into a WAV. Everything stays in the page.

const SILENCE = 0.003;

/** Only desktop Chromium can share the sound of a tab. */
export function canCaptureTabAudio(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getDisplayMedia === 'function' &&
    typeof MediaRecorder !== 'undefined' &&
    'CaptureController' in window
  );
}

/** Must be called straight from a click. */
export async function requestTabAudio(currentTab: boolean): Promise<MediaStream> {
  const options = {
    video: true,
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      suppressLocalAudioPlayback: false,
    },
    preferCurrentTab: currentTab,
    selfBrowserSurface: currentTab ? 'include' : 'exclude',
    systemAudio: 'exclude',
  };
  const stream = await navigator.mediaDevices.getDisplayMedia(options as DisplayMediaStreamOptions);
  if (stream.getAudioTracks().length === 0) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error('Has compartido la pestaña sin sonido. Activa «Compartir también el audio de la pestaña».');
  }
  return stream;
}

function encodeWav(channels: Float32Array[], sampleRate: number): Blob {
  const frames = channels[0].length;
  const blockAlign = channels.length * 2;
  const view = new DataView(new ArrayBuffer(44 + frames * blockAlign));
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + frames * blockAlign, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels.length, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, frames * blockAlign, true);
  let at = 44;
  for (let i = 0; i < frames; i++) {
    for (const channel of channels) {
      view.setInt16(at, Math.max(-1, Math.min(1, channel[i])) * 0x7fff, true);
      at += 2;
    }
  }
  return new Blob([view.buffer], { type: 'audio/wav' });
}

/**
 * MediaRecorder files have no duration and cannot be seeked, which the moment picker needs.
 * Decoding to WAV fixes both, and drops the silence before the music starts and after it ends.
 */
export async function recordingToWav(recording: Blob): Promise<{ blob: Blob; durationSec: number }> {
  const ctx = new OfflineAudioContext(2, 1, 44100);
  const audio = await ctx.decodeAudioData(await recording.arrayBuffer());
  const channels = Array.from({ length: Math.min(2, audio.numberOfChannels) }, (_, i) => audio.getChannelData(i));
  const loud = (i: number) => channels.some((c) => Math.abs(c[i]) > SILENCE);
  let start = 0;
  let end = audio.length;
  while (start < end && !loud(start)) start++;
  while (end > start && !loud(end - 1)) end--;
  if (end - start < audio.sampleRate) {
    throw new Error('No se ha grabado ningún sonido. Comprueba que el vídeo no esté silenciado.');
  }
  return {
    blob: encodeWav(channels.map((c) => c.subarray(start, end)), audio.sampleRate),
    durationSec: (end - start) / audio.sampleRate,
  };
}
