import { Muxer, StreamTarget } from 'mp4-muxer';
import type { AspectPreset, ExportProgress, TrackResult, VideoQuality } from '../types';
import { renderMixedStereoAudio } from './audioExportMix';
import { getTimelineMarkers } from './timeline';
import { AUDIO_BITRATE, exportSize, VIDEO_QUALITIES } from './videoQuality';

export interface StageCaptureController {
  beginExport: (width: number, height: number) => Promise<void>;
  renderFrameToCanvas: (timeSec: number) => HTMLCanvasElement;
  renderFrameToJpeg: (timeSec: number) => Promise<Blob>;
  endExport: () => void;
  resetOrbit: (immediate?: boolean) => void;
}

export interface RunExportOptions {
  controller: StageCaptureController;
  track: TrackResult | null;
  audioUrlOverride?: string | null;
  aspect: AspectPreset;
  quality: VideoQuality;
  playDuration: number;
  audioStartOffset: number;
  fastIntro?: boolean;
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
  bitrate: number,
): Promise<VideoEncoderConfig | null> {
  // 1440x1800 and 1440x2560 exceed level 4 / 5.0
  const codecs =
    width > 1080 || height > 1920
      ? ['avc1.640033', 'avc1.640034', 'avc1.640032', 'avc1.4d0032']
      : ['avc1.640028', 'avc1.4d0028', 'avc1.420028', 'avc1.64002a', 'avc1.4d002a'];
  const hwPrefs: HardwareAcceleration[] = ['prefer-hardware', 'no-preference'];

  for (const codec of codecs) {
    for (const hardwareAcceleration of hwPrefs) {
      const cfg: VideoEncoderConfig = {
        codec,
        width,
        height,
        bitrate,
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
  const bitrates = [AUDIO_BITRATE, 128_000];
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

const SAMPLE_RATE = 44100;
// AudioSpecificConfig of the only thing encoded here: AAC LC, 44.1 kHz, stereo
const AAC_SPECIFIC_CONFIG = new Uint8Array([0x12, 0x10]);
const AAC_PACKET_US = (1024 / SAMPLE_RATE) * 1_000_000;

/**
 * Safari hands over a whole ES descriptor where the AudioSpecificConfig should go (WebKit bug 302253,
 * still there in Safari 27.0). Muxed as is, the MP4 has an audio track that no player can decode.
 * Object type 0 does not exist, so it gives the bad ones away.
 */
function fixAacMetadata(meta?: EncodedAudioChunkMetadata): EncodedAudioChunkMetadata | undefined {
  if (!meta?.decoderConfig) return meta;
  const raw = meta.decoderConfig.description;
  if (raw) {
    const bytes = ArrayBuffer.isView(raw)
      ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
      : new Uint8Array(raw);
    if (bytes.length >= 2 && bytes[0] >> 3 !== 0) return meta;
  }
  return { ...meta, decoderConfig: { ...meta.decoderConfig, description: AAC_SPECIFIC_CONFIG } };
}

/** Lets the page breathe. Hidden tabs only get one timer per second, which would stall a long video */
function pause(ms: number): Promise<void> {
  if (!document.hidden) return new Promise((r) => window.setTimeout(r, ms));
  return new Promise((r) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      r();
    };
    port2.postMessage(null);
  });
}

const HEAD_BYTES = 4 * 1024 * 1024;

/**
 * Collects the MP4 as it is written. A whole song takes hundreds of MB, so everything but the start
 * goes into blobs, which the browser can keep out of the memory of the page. The start stays at hand
 * because the muxer comes back at the end to write the index there.
 */
class Mp4Sink {
  private head = new Uint8Array(HEAD_BYTES);
  private tail: Blob[] = [];
  private end = 0;

  write = (data: Uint8Array, position: number): void => {
    const inHead = Math.max(0, Math.min(data.byteLength, HEAD_BYTES - position));
    if (inHead > 0) this.head.set(data.subarray(0, inHead), position);
    if (inHead < data.byteLength) {
      if (position + inHead !== Math.max(HEAD_BYTES, this.end)) throw new Error('El MP4 ha quedado incompleto.');
      this.tail.push(new Blob([data.subarray(inHead)]));
    }
    this.end = Math.max(this.end, position + data.byteLength);
  };

  toBlob(): Blob {
    return new Blob([this.head.subarray(0, Math.min(this.end, HEAD_BYTES)), ...this.tail], { type: 'video/mp4' });
  }
}

async function waitQueueBelow(
  getSize: () => number,
  maxSize: number,
  abortSignal?: AbortSignal,
  getError?: () => Error | null,
  isClosed?: () => boolean,
): Promise<void> {
  while (getSize() > maxSize) {
    if (abortSignal?.aborted) {
      throw new Error('Exportación cancelada.');
    }
    const err = getError?.();
    if (err) throw err;
    if (isClosed?.()) break;
    await pause(4);
  }
}

async function runBrowserWebCodecsExport(opts: RunExportOptions): Promise<void> {
  const fps = opts.fps ?? 30;
  const { width, height } = exportSize(opts.aspect, opts.quality);
  const sampleRate = SAMPLE_RATE;
  const markers = getTimelineMarkers({ playDuration: opts.playDuration, fps, fastIntro: opts.fastIntro });
  const totalFrames = Math.ceil(markers.totalDuration * fps);
  const filename = makeExportFilename(opts.track);

  opts.onProgress({
    status: 'preparing',
    message: 'Preparando codificador H.264 + AAC...',
    frame: 0,
    totalFrames,
  });

  const videoConfig = await pickSupportedVideoConfig(width, height, fps, VIDEO_QUALITIES[opts.quality].bitrate);
  const audioConfig = await pickSupportedAudioConfig(sampleRate);
  if (!videoConfig && opts.quality === 'max') {
    throw new Error('Este dispositivo no puede crear vídeos a 1440p. Elige 1080p en la pestaña Vídeo.');
  }
  if (!videoConfig || !audioConfig) {
    throw new Error(
      'Tu navegador no pudo inicializar H.264/AAC con WebCodecs. Prueba en Safari (iOS 26+) o Chrome actualizado.',
    );
  }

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

    const sink = new Mp4Sink();
    const chunkFrames = 1024;
    const totalSamples = mixedAudio.left.length;
    const muxer = new Muxer({
      target: new StreamTarget({ onData: sink.write, chunked: true, chunkSize: HEAD_BYTES }),
      video: { codec: 'avc', width, height },
      audio: { codec: 'aac', numberOfChannels: 2, sampleRate },
      // The index goes first, so it plays while it downloads. The spare packets are for the encoder's own padding
      fastStart: { expectedVideoChunks: totalFrames, expectedAudioChunks: Math.ceil(totalSamples / chunkFrames) + 16 },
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

    let audioPackets = 0;
    audioEncoder = new AudioEncoder({
      output: (chunk, meta) => {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        // The duration is optional in WebCodecs, but the muxer rejects packets that come without it
        muxer.addAudioChunkRaw(data, chunk.type, chunk.timestamp, AAC_PACKET_US, fixAacMetadata(meta));
        audioPackets++;
      },
      error: (err) => {
        encoderError = err instanceof Error ? err : new Error(String(err));
      },
    });
    audioEncoder.configure(audioConfig);

    await opts.controller.beginExport(width, height);
    beganExport = true;

    // The sound goes in step with the picture: the muxer holds back whichever track is ahead
    let audioOffset = 0;
    const encodeAudioUntil = async (endSample: number) => {
      while (audioOffset < endSample) {
        if (opts.abortSignal?.aborted) {
          throw new Error('Exportación cancelada.');
        }
        if (encoderError) throw encoderError;

        const n = Math.min(chunkFrames, totalSamples - audioOffset);
        const planar = new Float32Array(n * 2);
        planar.set(mixedAudio.left.subarray(audioOffset, audioOffset + n), 0);
        planar.set(mixedAudio.right.subarray(audioOffset, audioOffset + n), n);

        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate,
          numberOfFrames: n,
          numberOfChannels: 2,
          timestamp: Math.round((audioOffset / sampleRate) * 1_000_000),
          data: planar,
        });
        audioEncoder!.encode(audioData);
        audioData.close();
        audioOffset += n;

        await waitQueueBelow(
          () => audioEncoder!.encodeQueueSize,
          8,
          opts.abortSignal,
          () => encoderError,
          () => !audioEncoder || audioEncoder.state === 'closed',
        );
      }
    };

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

      await waitQueueBelow(
        () => videoEncoder!.encodeQueueSize,
        4,
        opts.abortSignal,
        () => encoderError,
        () => !videoEncoder || videoEncoder.state === 'closed',
      );
      await encodeAudioUntil(Math.min(totalSamples, Math.ceil(((i + 1) / fps) * sampleRate)));

      if (i % 3 === 0 || i === totalFrames - 1) {
        opts.onProgress({
          status: 'rendering',
          message: `Renderizando frame ${i + 1} / ${totalFrames}`,
          frame: i + 1,
          totalFrames,
        });
        await pause(0);
      }
    }

    opts.onProgress({
      status: 'encoding',
      message: 'Empaquetando MP4 H.264 + AAC...',
      frame: totalFrames,
      totalFrames,
    });

    await encodeAudioUntil(totalSamples);
    await videoEncoder.flush();
    await audioEncoder.flush();
    if (encoderError) throw encoderError;
    if (audioPackets === 0) {
      throw new Error('Tu navegador no ha podido codificar el sonido, así que el vídeo saldría mudo. Prueba otra vez.');
    }

    muxer.finalize();

    const blob = sink.toBlob();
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
  const { width, height } = exportSize(opts.aspect, opts.quality);
  const markers = getTimelineMarkers({ playDuration: opts.playDuration, fps, fastIntro: opts.fastIntro });
  const totalFrames = Math.ceil(markers.totalDuration * fps);

  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${proto}//${window.location.host}/ws/export`;

  opts.onProgress({
    status: 'preparing',
    message: 'Conectando con FFmpeg local...',
    frame: 0,
    totalFrames,
  });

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
        audioUrl: opts.audioUrlOverride ?? opts.track?.previewUrl ?? null,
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
  const markers = getTimelineMarkers({ playDuration: opts.playDuration, fps, fastIntro: opts.fastIntro });
  const totalFrames = Math.ceil(markers.totalDuration * fps);

  try {
    if (hasFullWebCodecs()) {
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
