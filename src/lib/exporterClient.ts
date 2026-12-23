import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import type { AspectPreset, ExportProgress, TrackResult } from '../types';
import { renderMixedStereoAudio } from './audioExportMix';
import { getTimelineMarkers } from './timeline';

export interface StageCaptureController {
  beginExport: (width: number, height: number) => Promise<void>;
  renderFrameToCanvas: (timeSec: number) => HTMLCanvasElement;
  renderFrameToJpeg: (timeSec: number) => Promise<Blob>;
  endExport: () => void;
}

export interface RunExportOptions {
  controller: StageCaptureController;
  track: TrackResult | null;
  audioUrlOverride?: string | null;
  aspect: AspectPreset;
  playDuration: number;
  audioStartOffset: number;
  fps?: number;
  useLocalFfmpegFallback?: boolean;
  onProgress: (p: ExportProgress) => void;
  abortSignal?: AbortSignal;
}

function makeExportFilename(track: TrackResult | null): string {
  const base = track ? `${track.artist}-${track.title}` : 'vinyl-share';
  const slug = base
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${slug || 'vinyl-share'}.mp4`;
}

function hasFullWebCodecs(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof VideoEncoder !== 'undefined' &&
    typeof AudioEncoder !== 'undefined' &&
    typeof VideoFrame !== 'undefined' &&
    typeof AudioData !== 'undefined'
  );
}

async function pickSupportedVideoConfig(
  width: number,
  height: number,
  fps: number,
): Promise<VideoEncoderConfig | null> {
  const codecs = [
    'avc1.640028',
    'avc1.4d0028',
    'avc1.420028',
    'avc1.64002a',
    'avc1.4d002a',
  ];
  const hwPrefs: HardwareAcceleration[] = ['prefer-hardware', 'no-preference'];

  for (const codec of codecs) {
    for (const hardwareAcceleration of hwPrefs) {
      const cfg: VideoEncoderConfig = {
        codec,
        width,
        height,
        bitrate: 5_500_000,
        framerate: fps,
        hardwareAcceleration,
        avc: { format: 'avc' },
      };
      try {
        const res = await VideoEncoder.isConfigSupported(cfg);
        if (res.supported) return res.config ?? cfg;
      } catch {
        // try next codec
      }
    }
  }
  return null;
}

async function pickSupportedAudioConfig(sampleRate: number): Promise<AudioEncoderConfig | null> {
  const bitrates = [192_000, 128_000];
  for (const bitrate of bitrates) {
    const cfg: AudioEncoderConfig = {
      codec: 'mp4a.40.2',
      sampleRate,
      numberOfChannels: 2,
      bitrate,
    };
    try {
      const res = await AudioEncoder.isConfigSupported(cfg);
      if (res.supported) return res.config ?? cfg;
    } catch {
      // try lower bitrate
    }
  }
  return null;
}

const OPUS_CONFIG: AudioEncoderConfig = {
  codec: 'opus',
  sampleRate: 48000,
  numberOfChannels: 2,
  bitrate: 160_000,
};

async function supportsOpus(): Promise<boolean> {
  try {
    return Boolean((await AudioEncoder.isConfigSupported(OPUS_CONFIG)).supported);
  } catch {
    return false;
  }
}

/** The local server cannot read a blob URL, so audio that lives in the page is sent to it first. */
async function shareBlobWithServer(audioUrl: string | null): Promise<string | null> {
  if (!audioUrl?.startsWith('blob:')) return audioUrl;
  const blob = await (await fetch(audioUrl)).blob();
  const res = await fetch('/api/upload-audio', {
    method: 'POST',
    headers: { 'Content-Type': blob.type.startsWith('audio/') ? blob.type : 'application/octet-stream' },
    body: blob,
  });
  const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
  if (!res.ok || !data.url) throw new Error(data.error || 'No se pudo enviar el audio al servidor local.');
  return data.url;
}

async function waitQueueBelow(
  getSize: () => number,
  maxSize: number,
  abortSignal?: AbortSignal,
): Promise<void> {
  while (getSize() > maxSize) {
    if (abortSignal?.aborted) {
      throw new Error('Exportación cancelada.');
    }
    await new Promise((r) => window.setTimeout(r, 4));
  }
}

async function runBrowserWebCodecsExport(opts: RunExportOptions): Promise<void> {
  const fps = opts.fps ?? 30;
  const width = 1080;
  const height = opts.aspect === 'portrait' ? 1350 : 1080;
  const markers = getTimelineMarkers({ playDuration: opts.playDuration, fps });
  const totalFrames = Math.ceil(markers.totalDuration * fps);
  const filename = makeExportFilename(opts.track);

  opts.onProgress({
    status: 'preparing',
    message: 'Preparando codificadores...',
    frame: 0,
    totalFrames,
  });

  const videoConfig = await pickSupportedVideoConfig(width, height, fps);
  // Chromium on Linux has no AAC encoder: Opus keeps the export inside the browser
  const aacConfig = await pickSupportedAudioConfig(44100);
  const audioConfig = aacConfig ?? ((await supportsOpus()) ? OPUS_CONFIG : null);
  if (!videoConfig || !audioConfig) {
    throw new Error(
      'Tu navegador no pudo inicializar H.264/AAC con WebCodecs. Prueba en Safari (iOS 26+) o Chrome actualizado.',
    );
  }
  const sampleRate = audioConfig.sampleRate;

  let encoderError: Error | null = null;
  let videoEncoder: VideoEncoder | null = null;
  let audioEncoder: AudioEncoder | null = null;
  let beganExport = false;

  try {
    opts.onProgress({
      status: 'preparing',
      message: 'Preparando audio y foley...',
      frame: 0,
      totalFrames,
    });

    const mixedAudio = await renderMixedStereoAudio({
      audioUrl: opts.audioUrlOverride ?? opts.track?.previewUrl ?? null,
      audioStartOffset: opts.audioStartOffset,
      playDuration: opts.playDuration,
      buttonPressTime: markers.buttonPressTime,
      needleDropTime: markers.needleDropTime,
      needleLiftTime: markers.needleLiftTime,
      totalDuration: markers.totalDuration,
      sampleRate,
    });

    if (opts.abortSignal?.aborted) {
      throw new Error('Exportación cancelada.');
    }

    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: { codec: 'avc', width, height },
      audio: { codec: aacConfig ? 'aac' : 'opus', numberOfChannels: 2, sampleRate },
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });

    videoEncoder = new VideoEncoder({
      output: (chunk, meta) => {
        muxer.addVideoChunk(chunk, meta);
      },
      error: (err) => {
        encoderError = err instanceof Error ? err : new Error(String(err));
      },
    });
    videoEncoder.configure(videoConfig);

    audioEncoder = new AudioEncoder({
      output: (chunk, meta) => {
        muxer.addAudioChunk(chunk, meta);
      },
      error: (err) => {
        encoderError = err instanceof Error ? err : new Error(String(err));
      },
    });
    audioEncoder.configure(audioConfig);

    await opts.controller.beginExport(width, height);
    beganExport = true;

    const frameDurationUs = Math.round(1_000_000 / fps);
    for (let i = 0; i < totalFrames; i++) {
      if (opts.abortSignal?.aborted) {
        throw new Error('Exportación cancelada.');
      }
      if (encoderError) throw encoderError;

      const timeSec = i / fps;
      const canvas = opts.controller.renderFrameToCanvas(timeSec);
      const frame = new VideoFrame(canvas, {
        timestamp: i * frameDurationUs,
        duration: frameDurationUs,
      });
      videoEncoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();

      await waitQueueBelow(() => videoEncoder!.encodeQueueSize, 4, opts.abortSignal);

      if (i % 3 === 0 || i === totalFrames - 1) {
        opts.onProgress({
          status: 'rendering',
          message: `Renderizando frame ${i + 1} / ${totalFrames}`,
          frame: i + 1,
          totalFrames,
        });
        await new Promise((r) => window.setTimeout(r, 0));
      }
    }

    opts.onProgress({
      status: 'encoding',
      message: 'Empaquetando MP4...',
      frame: totalFrames,
      totalFrames,
    });

    const totalSamples = mixedAudio.left.length;
    const chunkFrames = 1024;
    for (let offset = 0; offset < totalSamples; offset += chunkFrames) {
      if (opts.abortSignal?.aborted) {
        throw new Error('Exportación cancelada.');
      }
      if (encoderError) throw encoderError;

      const n = Math.min(chunkFrames, totalSamples - offset);
      const planar = new Float32Array(n * 2);
      planar.set(mixedAudio.left.subarray(offset, offset + n), 0);
      planar.set(mixedAudio.right.subarray(offset, offset + n), n);

      const audioData = new AudioData({
        format: 'f32-planar',
        sampleRate,
        numberOfFrames: n,
        numberOfChannels: 2,
        timestamp: Math.round((offset / sampleRate) * 1_000_000),
        data: planar,
      });
      audioEncoder.encode(audioData);
      audioData.close();

      await waitQueueBelow(() => audioEncoder!.encodeQueueSize, 8, opts.abortSignal);
    }

    await videoEncoder.flush();
    await audioEncoder.flush();
    if (encoderError) throw encoderError;

    muxer.finalize();

    const blob = new Blob([target.buffer], { type: 'video/mp4' });
    const url = URL.createObjectURL(blob);

    opts.onProgress({
      status: 'done',
      message: 'MP4 listo para guardar o compartir en X',
      frame: totalFrames,
      totalFrames,
      url,
      blob,
      filename,
      sizeBytes: blob.size,
      note: aacConfig
        ? undefined
        : 'Este navegador no puede crear audio AAC, así que el vídeo lleva Opus y X podría no aceptarlo. Para publicarlo, créalo con Chrome o Edge en Windows o Mac.',
    });
  } finally {
    if (beganExport) {
      opts.controller.endExport();
    }
    if (videoEncoder && videoEncoder.state !== 'closed') {
      try {
        videoEncoder.close();
      } catch {
        // ignore
      }
    }
    if (audioEncoder && audioEncoder.state !== 'closed') {
      try {
        audioEncoder.close();
      } catch {
        // ignore
      }
    }
  }
}

async function runLocalFfmpegWsExport(opts: RunExportOptions): Promise<void> {
  const fps = opts.fps ?? 30;
  const width = 1080;
  const height = opts.aspect === 'portrait' ? 1350 : 1080;
  const markers = getTimelineMarkers({ playDuration: opts.playDuration, fps });
  const totalFrames = Math.ceil(markers.totalDuration * fps);

  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${proto}//${window.location.host}/ws/export`;

  opts.onProgress({
    status: 'preparing',
    message: 'Conectando con FFmpeg local...',
    frame: 0,
    totalFrames,
  });

  const audioUrl = await shareBlobWithServer(opts.audioUrlOverride ?? opts.track?.previewUrl ?? null);

  const ws = new WebSocket(wsUrl);
  ws.binaryType = 'arraybuffer';

  let pendingAckResolver: (() => void) | null = null;
  let pendingDoneResolver: ((msg: { url: string; filename: string; sizeBytes: number }) => void) | null = null;
  let pendingReject: ((err: Error) => void) | null = null;

  const waitOpen = new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error('No se pudo conectar al servidor local de export.'));
  });

  ws.onmessage = (ev) => {
    if (typeof ev.data !== 'string') return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(ev.data) as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg.type === 'status') {
      opts.onProgress({
        status: 'preparing',
        message: String(msg.message ?? 'Preparando...'),
        frame: 0,
        totalFrames,
      });
    } else if (msg.type === 'ready' || msg.type === 'ack') {
      pendingAckResolver?.();
      pendingAckResolver = null;
    } else if (msg.type === 'done') {
      pendingDoneResolver?.({
        url: String(msg.url),
        filename: String(msg.filename),
        sizeBytes: Number(msg.sizeBytes ?? 0),
      });
      pendingDoneResolver = null;
    } else if (msg.type === 'error') {
      const err = new Error(String(msg.message ?? 'Error desconocido en exportación.'));
      pendingReject?.(err);
      pendingReject = null;
    }
  };

  ws.onerror = () => {
    pendingReject?.(new Error('Error en la conexión WebSocket de exportación.'));
    pendingReject = null;
  };

  await waitOpen;

  try {
    const readyPromise = new Promise<void>((resolve, reject) => {
      pendingAckResolver = resolve;
      pendingReject = reject;
    });

    ws.send(
      JSON.stringify({
        type: 'start',
        width,
        height,
        fps,
        totalFrames,
        audioUrl,
        audioStartOffset: opts.audioStartOffset,
        playDuration: opts.playDuration,
        buttonPressTime: markers.buttonPressTime,
        needleDropTime: markers.needleDropTime,
        needleLiftTime: markers.needleLiftTime,
        totalDuration: markers.totalDuration,
        title: opts.track ? `${opts.track.artist}-${opts.track.title}` : 'vinyl-share',
      }),
    );

    await readyPromise;
    await opts.controller.beginExport(width, height);

    for (let i = 0; i < totalFrames; i++) {
      if (opts.abortSignal?.aborted) {
        throw new Error('Exportación cancelada.');
      }

      const timeSec = i / fps;
      const blob = await opts.controller.renderFrameToJpeg(timeSec);
      const buf = await blob.arrayBuffer();

      const ackPromise = new Promise<void>((resolve, reject) => {
        pendingAckResolver = resolve;
        pendingReject = reject;
      });
      ws.send(buf);
      await ackPromise;

      if (i % 3 === 0 || i === totalFrames - 1) {
        opts.onProgress({
          status: 'rendering',
          message: `Renderizando frame ${i + 1} / ${totalFrames}`,
          frame: i + 1,
          totalFrames,
        });
      }
    }

    opts.onProgress({
      status: 'encoding',
      message: 'Empaquetando MP4 H.264 + AAC para X...',
      frame: totalFrames,
      totalFrames,
    });

    const donePromise = new Promise<{ url: string; filename: string; sizeBytes: number }>(
      (resolve, reject) => {
        pendingDoneResolver = resolve;
        pendingReject = reject;
      },
    );
    ws.send(JSON.stringify({ type: 'finish' }));
    const result = await donePromise;

    opts.onProgress({
      status: 'done',
      message: 'MP4 listo para publicar en X',
      frame: totalFrames,
      totalFrames,
      url: result.url,
      filename: result.filename,
      sizeBytes: result.sizeBytes,
    });
  } finally {
    opts.controller.endExport();
    try {
      ws.close();
    } catch {
      // ignore
    }
  }
}

export async function runDeterministicMp4Export(opts: RunExportOptions): Promise<void> {
  const fps = opts.fps ?? 30;
  const markers = getTimelineMarkers({ playDuration: opts.playDuration, fps });
  const totalFrames = Math.ceil(markers.totalDuration * fps);

  try {
    const needsLocalAac =
      opts.useLocalFfmpegFallback && hasFullWebCodecs() && !(await pickSupportedAudioConfig(44100));
    if (hasFullWebCodecs() && !needsLocalAac) {
      await runBrowserWebCodecsExport(opts);
      return;
    }
    if (opts.useLocalFfmpegFallback) {
      await runLocalFfmpegWsExport(opts);
      return;
    }
    throw new Error(
      'Tu navegador no soporta exportación MP4 local (WebCodecs). Usa Safari en iOS 26+ o Chrome actualizado.',
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Fallo al exportar vídeo.';
    opts.onProgress({
      status: 'error',
      message,
      frame: 0,
      totalFrames,
    });
  }
}
