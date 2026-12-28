import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { mkdir, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { getPotProviderBaseUrl, waitForPotProviderReady } from './potProvider.js';

export interface SongVideo {
  id: string;
  title: string;
  channel: string;
}

export const YOUTUBE_VIDEO_ID_RE = /^[\w-]{11}$/;
const ENTITIES: Record<string, string> = {
  amp: '&',
  quot: '"',
  '#39': "'",
  '#x27': "'",
  apos: "'",
  lt: '<',
  gt: '>',
};
/** YouTube sends the titles escaped for HTML */
const unescapeHtml = (text = '') =>
  text.replace(/&(amp|quot|#39|#x27|apos|lt|gt);/gi, (_, name: string) => ENTITIES[name.toLowerCase()] ?? _);

export function normalizeYoutubeQuery(q: string): string {
  return q
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\s+/g, ' ')
    .slice(0, 200);
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 500;
const cache = new Map<string, { expiresAt: number; videos: SongVideo[] }>();

/** Videos that may be played on other sites, best match first. */
export async function searchSongVideos(query: string): Promise<SongVideo[]> {
  const normalized = normalizeYoutubeQuery(query);
  if (!normalized) return [];

  const cached = cache.get(normalized);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.videos;
  }

  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (!key) throw new Error('YOUTUBE_API_KEY is missing');
  const params = new URLSearchParams({
    part: 'snippet',
    q: normalized,
    type: 'video',
    videoEmbeddable: 'true',
    videoCategoryId: '10', // music
    regionCode: 'ES',
    maxResults: '10',
  });
  const res = await fetch(`https://www.googleapis.com/youtube/v3/search?${params}`, {
    headers: { 'X-Goog-Api-Key': key },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`YouTube answered ${res.status}`);
  const data = (await res.json()) as {
    items?: Array<{ id?: { videoId?: string }; snippet?: { title?: string; channelTitle?: string } }>;
  };
  const videos = (data.items ?? [])
    .map(({ id, snippet }) => ({
      id: id?.videoId ?? '',
      title: unescapeHtml(snippet?.title),
      channel: unescapeHtml(snippet?.channelTitle),
    }))
    .filter((video) => YOUTUBE_VIDEO_ID_RE.test(video.id));

  if (videos.length > 0) {
    if (cache.size >= CACHE_MAX) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
    cache.set(normalized, { expiresAt: Date.now() + CACHE_TTL_MS, videos });
  }
  return videos;
}

const YT_AUDIO_CACHE_MAX = 30;
const YT_AUDIO_MIN_BYTES = 4096;
const YT_AUDIO_TIMEOUT_MS = 120_000;
const MAX_CONCURRENT_DOWNLOADS = 3;

let ytDlpReady = false;
let ytDlpInFlight: Promise<boolean> | null = null;
const inFlight = new Map<string, Promise<string>>();
let activeDownloads = 0;
const downloadWaiters: Array<() => void> = [];
let cookiesInitPromise: Promise<string | null> | null = null;

function withDownloadSlot<T>(fn: () => Promise<T>): Promise<T> {
  const acquire = () =>
    new Promise<void>((resolve) => {
      if (activeDownloads < MAX_CONCURRENT_DOWNLOADS) {
        activeDownloads++;
        resolve();
        return;
      }
      downloadWaiters.push(() => {
        activeDownloads++;
        resolve();
      });
    });
  return acquire().then(async () => {
    try {
      return await fn();
    } finally {
      activeDownloads--;
      const next = downloadWaiters.shift();
      if (next) next();
    }
  });
}

async function resolveYoutubeCookiesPath(cacheDir: string): Promise<string | null> {
  const b64 = process.env.YOUTUBE_COOKIES_B64?.trim();
  if (b64) {
    if (!cookiesInitPromise) {
      cookiesInitPromise = (async () => {
        try {
          const decoded = Buffer.from(b64, 'base64');
          if (decoded.byteLength === 0) return null;
          const cookieFile = join(cacheDir, '.yt-cookies.txt');
          await writeFile(cookieFile, decoded, { mode: 0o600 });
          return cookieFile;
        } catch {
          return null;
        }
      })();
    }
    return cookiesInitPromise;
  }
  const explicitPath = process.env.YOUTUBE_COOKIES_PATH?.trim();
  if (explicitPath && existsSync(explicitPath)) {
    return explicitPath;
  }
  return null;
}

export function isYoutubeAudioCached(videoId: string, cacheDir: string): boolean {
  if (!YOUTUBE_VIDEO_ID_RE.test(videoId)) return false;
  const target = join(cacheDir, `yt-${videoId}.m4a`);
  if (!existsSync(target)) return false;
  try {
    return statSync(target).size > YT_AUDIO_MIN_BYTES;
  } catch {
    return false;
  }
}

export function isYtDlpAvailable(): Promise<boolean> {
  if (ytDlpReady) return Promise.resolve(true);
  if (ytDlpInFlight) return ytDlpInFlight;
  ytDlpInFlight = new Promise<boolean>((resolve) => {
    let settled = false;
    let stderr = '';
    const finish = (ok: boolean, reason?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (ok) {
        ytDlpReady = true;
      } else if (reason) {
        console.warn('[yt-dlp] availability check failed:', reason);
      }
      ytDlpInFlight = null;
      resolve(ok);
    };
    let proc: ReturnType<typeof spawn>;
    try {
      proc = spawn('yt-dlp', ['--version'], { windowsHide: true });
    } catch (err) {
      finish(false, err instanceof Error ? err.message : 'spawn failed');
      return;
    }
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      finish(false, 'timeout after 20000ms');
    }, 20_000);
    proc.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-400);
    });
    proc.on('error', (err) => finish(false, err.message));
    proc.on('close', (code) =>
      finish(code === 0, code === 0 ? undefined : `exit code ${code}${stderr ? `: ${stderr.trim()}` : ''}`),
    );
  });
  return ytDlpInFlight;
}

function formatYtDlpError(stderr: string, code: number | null): string {
  const lower = stderr.toLowerCase();
  if (lower.includes('age') || lower.includes('sign in') || lower.includes('login')) {
    return 'YouTube pide iniciar sesión o verificar la edad para descargar este vídeo.';
  }
  if (lower.includes('private')) {
    return 'Este vídeo de YouTube es privado y no se puede descargar.';
  }
  if (lower.includes('unavailable') || lower.includes('not available')) {
    return 'Este vídeo de YouTube no está disponible para descarga.';
  }
  if (lower.includes('blocked') || lower.includes('copyright')) {
    return 'YouTube bloquea la descarga de audio de este vídeo.';
  }
  return `No se pudo descargar el audio de YouTube (código ${code ?? 'desconocido'}).`;
}

async function pruneYoutubeAudioCache(cacheDir: string, keepPath: string): Promise<void> {
  try {
    const names = await readdir(cacheDir);
    const keepName = basename(keepPath);
    const entries: Array<{ fullPath: string; mtimeMs: number }> = [];
    for (const name of names) {
      if (!name.startsWith('yt-') || !name.endsWith('.m4a') || name.includes('.tmp-')) continue;
      if (name === keepName) continue;
      const fullPath = join(cacheDir, name);
      try {
        const info = await stat(fullPath);
        entries.push({ fullPath, mtimeMs: info.mtimeMs });
      } catch {
        // ignore vanished file
      }
    }
    // Keep at most YT_AUDIO_CACHE_MAX files total including keepPath
    const maxOthers = YT_AUDIO_CACHE_MAX - 1;
    if (entries.length <= maxOthers) return;
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
    const toDelete = entries.slice(0, entries.length - maxOthers);
    await Promise.all(toDelete.map((e) => unlink(e.fullPath).catch(() => {})));
  } catch {
    // non-fatal cache prune failure
  }
}

function isRetryableBotOrFormatError(stderr: string): boolean {
  const lower = stderr.toLowerCase();
  return (
    lower.includes('sign in') ||
    lower.includes('not a bot') ||
    lower.includes('login') ||
    lower.includes('cookies') ||
    lower.includes('age') ||
    lower.includes('requested format is not available') ||
    lower.includes('only images are available')
  );
}

async function cleanupTmpFiles(cacheDir: string, tmpPrefix: string): Promise<void> {
  try {
    const names = await readdir(cacheDir);
    await Promise.all(
      names
        .filter((name) => name.startsWith(tmpPrefix))
        .map((name) => unlink(join(cacheDir, name)).catch(() => {})),
    );
  } catch {
    // ignore cleanup errors
  }
}

async function runYtDlpDownload(videoId: string, cacheDir: string, target: string): Promise<string> {
  const tmpPrefix = `yt-${videoId}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const tmpBase = join(cacheDir, tmpPrefix);
  const tmpOut = `${tmpBase}.m4a`;

  try {
    const cookiesPath = await resolveYoutubeCookiesPath(cacheDir);
    const proxyUrl = process.env.YOUTUBE_PROXY_URL?.trim();
    const explicitExtractorArgs = process.env.YTDLP_EXTRACTOR_ARGS?.trim();
    const preferCookies = process.env.YOUTUBE_PREFER_COOKIES === '1';
    const potReady = await waitForPotProviderReady(8_000);
    const potBaseUrl = getPotProviderBaseUrl();
    const potUrlArg =
      potReady && potBaseUrl !== 'http://127.0.0.1:4416'
        ? `youtubepot-bgutilhttp:base_url=${potBaseUrl}`
        : undefined;

    const attempts: Array<{ label: string; useCookies: boolean; extractorArgs?: string }> = [];
    if (potReady && !preferCookies) {
      attempts.push({ label: 'anon+pot:default', useCookies: false, extractorArgs: explicitExtractorArgs });
      if (!explicitExtractorArgs) {
        attempts.push({
          label: 'anon+pot:mweb',
          useCookies: false,
          extractorArgs: 'youtube:player-client=mweb,tv,web_safari;fetch_pot=always',
        });
      }
      if (cookiesPath) {
        attempts.push({ label: 'cookies+pot', useCookies: true, extractorArgs: explicitExtractorArgs });
      }
    } else {
      attempts.push({
        label: cookiesPath ? 'cookies' : 'anon',
        useCookies: Boolean(cookiesPath),
        extractorArgs: explicitExtractorArgs,
      });
      if (cookiesPath) {
        attempts.push({ label: 'anon-fallback', useCookies: false, extractorArgs: explicitExtractorArgs });
      }
    }

    const deadline = Date.now() + YT_AUDIO_TIMEOUT_MS;
    let lastError: Error | null = null;

    for (let i = 0; i < attempts.length; i++) {
      const attempt = attempts[i];
      const remainingMs = deadline - Date.now();
      if (i > 0) {
        if (remainingMs < 15_000) break;
        await cleanupTmpFiles(cacheDir, tmpPrefix);
      }

      const startedAt = Date.now();
      const result = await new Promise<{ ok: true } | { ok: false; timedOut: boolean; stderr: string; error: Error }>(
        (resolve) => {
          let stderr = '';
          let timedOut = false;
          const args = [
            '--no-playlist',
            '--no-part',
            '--no-warnings',
            '--no-update',
            '--no-check-formats',
            '--socket-timeout', '15',
            '--quiet',
            '--js-runtimes', 'node',
            '--concurrent-fragments', '4',
            '--max-filesize', '30M',
            '--match-filter', 'duration <= 900',
            '-f', 'bestaudio[ext=m4a]/bestaudio[acodec^=mp4a]/bestaudio',
            '-x',
            '--audio-format', 'm4a',
            '--audio-quality', '128K',
          ];
          if (attempt.useCookies && cookiesPath) args.push('--cookies', cookiesPath);
          if (proxyUrl) args.push('--proxy', proxyUrl);
          if (potUrlArg) args.push('--extractor-args', potUrlArg);
          if (attempt.extractorArgs) args.push('--extractor-args', attempt.extractorArgs);
          args.push('-o', `${tmpBase}.%(ext)s`, `https://www.youtube.com/watch?v=${videoId}`);

          const proc = spawn('yt-dlp', args, { windowsHide: true });
          const timer = setTimeout(() => {
            timedOut = true;
            try {
              proc.kill('SIGKILL');
            } catch {
              // ignore
            }
            console.warn(
              '[yt-dlp] attempt failed',
              videoId,
              `(${attempt.label})`,
              'timeout',
              `${((Date.now() - startedAt) / 1000).toFixed(2)}s`,
            );
            resolve({
              ok: false,
              timedOut: true,
              stderr,
              error: new Error('Tiempo agotado descargando el audio de YouTube.'),
            });
          }, Math.max(1_000, remainingMs));

          proc.stderr.on('data', (chunk: Buffer) => {
            stderr = (stderr + chunk.toString()).slice(-1000);
          });
          proc.on('error', (err) => {
            clearTimeout(timer);
            console.warn('[yt-dlp] attempt failed', videoId, `(${attempt.label})`, 'spawn-error', err.message);
            resolve({
              ok: false,
              timedOut: false,
              stderr,
              error: new Error('No se pudo ejecutar yt-dlp en el servidor local.'),
            });
          });
          proc.on('close', (code) => {
            clearTimeout(timer);
            if (timedOut) return;
            const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
            if (code === 0) {
              console.log('[yt-dlp] downloaded', videoId, `(${attempt.label})`, `${elapsedSec}s`);
              resolve({ ok: true });
            } else {
              console.warn(
                '[yt-dlp] attempt failed',
                videoId,
                `(${attempt.label})`,
                code,
                `${elapsedSec}s`,
                stderr.trim(),
              );
              resolve({
                ok: false,
                timedOut: false,
                stderr,
                error: new Error(formatYtDlpError(stderr, code)),
              });
            }
          });
        },
      );

      if (result.ok) {
        lastError = null;
        break;
      }
      lastError = result.error;
      if (result.timedOut || !isRetryableBotOrFormatError(result.stderr)) {
        throw result.error;
      }
    }

    if (lastError) {
      throw lastError;
    }

    if (!existsSync(tmpOut) || statSync(tmpOut).size <= YT_AUDIO_MIN_BYTES) {
      throw new Error('El vídeo supera los 15 minutos o no tiene audio descargable.');
    }

    await rename(tmpOut, target);
    void pruneYoutubeAudioCache(cacheDir, target);
    return target;
  } finally {
    await cleanupTmpFiles(cacheDir, tmpPrefix);
  }
}

export async function downloadYoutubeAudio(videoId: string, cacheDir: string): Promise<string> {
  if (!YOUTUBE_VIDEO_ID_RE.test(videoId)) {
    throw new Error('ID de vídeo de YouTube inválido.');
  }
  await mkdir(cacheDir, { recursive: true });
  const target = join(cacheDir, `yt-${videoId}.m4a`);
  if (existsSync(target)) {
    try {
      if (statSync(target).size > YT_AUDIO_MIN_BYTES) {
        return target;
      }
    } catch {
      // proceed to re-download
    }
  }

  const pending = inFlight.get(videoId);
  if (pending) return pending;

  const task = withDownloadSlot(() => runYtDlpDownload(videoId, cacheDir, target)).finally(() => {
    inFlight.delete(videoId);
  });
  inFlight.set(videoId, task);
  return task;
}
