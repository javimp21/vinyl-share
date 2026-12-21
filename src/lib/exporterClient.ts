import type { AspectPreset, ExportProgress, TrackResult } from '../types';
import { getTimelineMarkers } from './timeline';

export interface StageCaptureController {
  beginExport: (width: number, height: number) => Promise<void>;
  renderFrameToJpeg: (timeSec: number, caption?: { title: string; artist: string } | null) => Promise<Blob>;
  endExport: () => void;
}

export interface RunExportOptions {
  controller: StageCaptureController;
  track: TrackResult | null;
  audioUrlOverride?: string | null;
  aspect: AspectPreset;
  playDuration: number;
  audioStartOffset: number;
  showCaption: boolean;
  fps?: number;
  onProgress: (p: ExportProgress) => void;
  abortSignal?: AbortSignal;
}

export async function runDeterministicMp4Export(opts: RunExportOptions): Promise<void> {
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
    } else if (msg.type === 'ready') {
      pendingAckResolver?.();
      pendingAckResolver = null;
    } else if (msg.type === 'ack') {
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

    const caption =
      opts.showCaption && opts.track
        ? { title: opts.track.title, artist: opts.track.artist }
        : null;

    for (let i = 0; i < totalFrames; i++) {
      if (opts.abortSignal?.aborted) {
        throw new Error('Exportación cancelada.');
      }

      const timeSec = i / fps;
      const blob = await opts.controller.renderFrameToJpeg(timeSec, caption);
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
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Fallo al exportar vídeo.';
    opts.onProgress({
      status: 'error',
      message,
      frame: 0,
      totalFrames,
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
