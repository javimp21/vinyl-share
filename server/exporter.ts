import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { WebSocket } from 'ws';
import {
  buildMasterAudio,
  downloadPreviewAudio,
  generateTurntableFoleyWav,
} from './audio.js';
import { downloadYoutubeAudio, YOUTUBE_VIDEO_ID_RE } from './youtube.js';

interface StartPayload {
  type: 'start';
  width: number;
  height: number;
  fps: number;
  totalFrames: number;
  audioUrl?: string | null;
  audioStartOffset?: number;
  playDuration: number;
  buttonPressTime: number;
  needleDropTime: number;
  needleLiftTime: number;
  totalDuration: number;
  title?: string;
}

interface FinishPayload {
  type: 'finish';
}

function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function attachExportWebSocket(
  ws: WebSocket,
  exportsDir: string,
  cacheDir: string,
) {
  let ffmpeg: ChildProcessWithoutNullStreams | null = null;
  let frameIndex = 0;
  let outputPath = '';
  let filename = '';
  let tempDir = '';
  let stderrTail = '';
  let closed = false;
  let writeChain = Promise.resolve();

  const cleanupTemp = async () => {
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true }).catch(() => {});
      tempDir = '';
    }
  };

  const abortProcess = () => {
    if (ffmpeg && !ffmpeg.killed) {
      ffmpeg.kill('SIGKILL');
      ffmpeg = null;
    }
  };

  ws.on('close', () => {
    closed = true;
    abortProcess();
    void cleanupTemp();
  });

  ws.on('message', async (rawData, isBinary) => {
    if (closed) return;

    if (isBinary) {
      const buf = Buffer.isBuffer(rawData)
        ? rawData
        : Array.isArray(rawData)
          ? Buffer.concat(rawData)
          : Buffer.from(rawData as ArrayBuffer);

      writeChain = writeChain.then(async () => {
        if (!ffmpeg || closed || !ffmpeg.stdin.writable) return;
        const currentFrame = frameIndex++;
        const ok = ffmpeg.stdin.write(buf);
        if (!ok) {
          await new Promise<void>((resolve) => {
            ffmpeg?.stdin.once('drain', () => resolve());
            ffmpeg?.once('close', () => resolve());
          });
        }
        sendJson(ws, { type: 'ack', frame: currentFrame });
      });
      return;
    }

    let msg: StartPayload | FinishPayload;
    try {
      msg = JSON.parse(rawData.toString()) as StartPayload | FinishPayload;
    } catch {
      sendJson(ws, { type: 'error', message: 'Mensaje JSON inválido en export.' });
      return;
    }

    if (msg.type === 'start') {
      try {
        await mkdir(exportsDir, { recursive: true });
        await mkdir(cacheDir, { recursive: true });

        const stamp = Date.now();
        const slug = slugify(msg.title || 'vinyl-share') || 'vinyl-share';
        filename = `${slug}-${stamp}.mp4`;
        outputPath = join(exportsDir, filename);
        tempDir = join(exportsDir, `.tmp-${stamp}`);
        await mkdir(tempDir, { recursive: true });

        sendJson(ws, { type: 'status', message: 'Preparando audio y sonido de vinilo...' });

        let previewPath: string | null = null;
        if (msg.audioUrl) {
          if (msg.audioUrl.startsWith('/api/local-audio/')) {
            const safeName = basename(decodeURIComponent(msg.audioUrl.slice('/api/local-audio/'.length)));
            const localPath = join(cacheDir, safeName);
            if (safeName.startsWith('local-') && existsSync(localPath)) {
              previewPath = localPath;
            }
          } else if (msg.audioUrl.startsWith('/api/youtube-audio')) {
            const parsed = new URL(msg.audioUrl, 'http://localhost');
            const videoId = parsed.searchParams.get('v')?.trim() ?? '';
            if (YOUTUBE_VIDEO_ID_RE.test(videoId)) {
              try {
                previewPath = await downloadYoutubeAudio(videoId, cacheDir);
              } catch (err) {
                console.warn('[export] Could not download YouTube audio, continuing with foley only:', err);
              }
            }
          } else {
            try {
              previewPath = await downloadPreviewAudio(msg.audioUrl, cacheDir);
            } catch (err) {
              console.warn('[export] Could not download preview audio, continuing with foley only:', err);
            }
          }
        }

        const foleyPath = join(tempDir, 'foley.wav');
        await generateTurntableFoleyWav(foleyPath, {
          totalDuration: msg.totalDuration,
          buttonPressTime: msg.buttonPressTime,
          needleDropTime: msg.needleDropTime,
          needleLiftTime: msg.needleLiftTime,
        });

        const masterPath = join(tempDir, 'master.wav');
        const audioInput = await buildMasterAudio({
          previewPath,
          foleyPath,
          outPath: masterPath,
          audioStartOffset: msg.audioStartOffset ?? 0,
          playDuration: msg.playDuration,
          needleDropTime: msg.needleDropTime,
          totalDuration: msg.totalDuration,
        });

        const fps = Math.max(15, Math.min(60, Math.round(msg.fps || 30)));
        stderrTail = '';
        frameIndex = 0;

        ffmpeg = spawn(
          'ffmpeg',
          [
            '-y',
            '-f',
            'image2pipe',
            '-vcodec',
            'mjpeg',
            '-framerate',
            String(fps),
            '-i',
            'pipe:0',
            '-i',
            audioInput,
            '-map',
            '0:v:0',
            '-map',
            '1:a:0',
            '-vf',
            'scale=in_range=pc:out_range=tv,format=yuv420p',
            '-c:v',
            'libx264',
            '-preset',
            'fast',
            '-crf',
            '18',
            '-pix_fmt',
            'yuv420p',
            '-color_range',
            'tv',
            '-c:a',
            'aac',
            '-b:a',
            '192k',
            '-movflags',
            '+faststart',
            '-shortest',
            outputPath,
          ],
          { windowsHide: true },
        );

        ffmpeg.stderr.on('data', (chunk: Buffer) => {
          stderrTail = (stderrTail + chunk.toString()).slice(-1500);
        });

        ffmpeg.on('error', (err) => {
          sendJson(ws, { type: 'error', message: `Error al lanzar FFmpeg: ${err.message}` });
        });

        sendJson(ws, { type: 'ready' });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Error preparando exportación.';
        sendJson(ws, { type: 'error', message });
        await cleanupTemp();
      }
      return;
    }

    if (msg.type === 'finish') {
      await writeChain;
      const proc = ffmpeg;
      if (!proc) {
        sendJson(ws, { type: 'error', message: 'No hay ningún proceso de render activo.' });
        return;
      }

      try {
        await new Promise<void>((resolve, reject) => {
          proc.once('close', (code) => {
            if (code === 0) resolve();
            else reject(new Error(`FFmpeg salió con código ${code}: ${stderrTail.slice(-400)}`));
          });
          if (proc.stdin.writable) {
            proc.stdin.end();
          }
        });
        ffmpeg = null;
        const info = await stat(outputPath);
        sendJson(ws, {
          type: 'done',
          url: `/api/exports/${encodeURIComponent(filename)}`,
          filename,
          sizeBytes: info.size,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Fallo al finalizar el MP4.';
        sendJson(ws, { type: 'error', message });
      } finally {
        await cleanupTemp();
      }
    }
  });
}
