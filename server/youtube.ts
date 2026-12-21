import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { probeAudioDuration } from './audio.js';

export type YoutubeErrorKind = 'invalid' | 'toolchain' | 'download';

export class YoutubeError extends Error {
  constructor(
    message: string,
    readonly kind: YoutubeErrorKind,
  ) {
    super(message);
    this.name = 'YoutubeError';
  }
}

export interface YoutubeToolchainStatus {
  available: boolean;
  ytdlp: boolean;
  ffmpeg: boolean;
  error?: string;
}

export interface DownloadYoutubeAudioOptions {
  url?: string;
  query?: string;
  startSec?: number;
  endSec?: number;
  cacheDir: string;
  outPath?: string;
}

export interface YoutubeAudioResult {
  filePath: string;
  filename: string;
  durationSec: number;
  youtubeTitle?: string;
  youtubeUrl?: string;
}

export interface YoutubeSearchResult {
  id: string;
  title: string;
  channel: string;
  durationSec?: number;
  url: string;
  thumbnailUrl: string;
}

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
]);

export function parseTimecode(input: string | number | undefined): number | undefined {
  if (typeof input === 'number') {
    return Number.isFinite(input) && input >= 0 ? input : undefined;
  }
  if (typeof input !== 'string') return undefined;
  const raw = input.trim();
  if (!raw) return undefined;

  if (/^\d+(?:\.\d+)?$/.test(raw)) {
    const seconds = Number.parseFloat(raw);
    return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
  }

  const parts = raw.split(':');
  if (parts.length < 2 || parts.length > 3) return undefined;
  if (!parts.every((part) => /^\d+(?:\.\d+)?$/.test(part))) return undefined;

  if (parts.length === 2) {
    if (!/^\d+$/.test(parts[0])) return undefined;
    const minutes = Number.parseFloat(parts[0]);
    const seconds = Number.parseFloat(parts[1]);
    if (!Number.isFinite(minutes) || !Number.isFinite(seconds)) return undefined;
    if (seconds >= 60) return undefined;
    return minutes * 60 + seconds;
  }

  if (!/^\d+$/.test(parts[0]) || !/^\d+$/.test(parts[1])) return undefined;
  const hours = Number.parseFloat(parts[0]);
  const minutes = Number.parseFloat(parts[1]);
  const seconds = Number.parseFloat(parts[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return undefined;
  }
  if (minutes >= 60 || seconds >= 60) return undefined;
  return hours * 3600 + minutes * 60 + seconds;
}

export function isValidYoutubeUrl(url: string): boolean {
  if (typeof url !== 'string' || !url.trim()) return false;
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  return YOUTUBE_HOSTS.has(parsed.hostname.toLowerCase());
}

function commandWorks(command: string, args: string[]): Promise<boolean> {
  return new Promise((resolvePromise) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolvePromise(ok);
    };
    let proc: ReturnType<typeof spawn>;
    try {
      proc = spawn(command, args, { windowsHide: true, stdio: 'ignore' });
    } catch {
      finish(false);
      return;
    }
    timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      finish(false);
    }, 5000);
    proc.on('error', () => finish(false));
    proc.on('close', (code) => finish(code === 0));
  });
}

export async function checkYoutubeToolchain(): Promise<YoutubeToolchainStatus> {
  const [ytdlp, ffmpeg] = await Promise.all([
    commandWorks('yt-dlp', ['--version']),
    commandWorks('ffmpeg', ['-version']),
  ]);
  if (ytdlp && ffmpeg) {
    return { available: true, ytdlp, ffmpeg };
  }
  const missing: string[] = [];
  if (!ytdlp) missing.push('yt-dlp');
  if (!ffmpeg) missing.push('ffmpeg');
  const error =
    missing.length === 2
      ? 'Falta instalar yt-dlp y/o ffmpeg en el PATH.'
      : `Falta instalar ${missing[0]} en el PATH.`;
  return { available: false, ytdlp, ffmpeg, error };
}

function runYtDlp(args: string[], timeoutMs = 10 * 60 * 1000): Promise<void> {
  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      rejectPromise(err);
    };
    const succeed = () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolvePromise();
    };

    let proc: ReturnType<typeof spawn>;
    try {
      proc = spawn('yt-dlp', args, { windowsHide: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'error desconocido';
      rejectPromise(new YoutubeError(`No se pudo ejecutar yt-dlp: ${message}`, 'toolchain'));
      return;
    }

    let stderr = '';
    proc.stdout?.on('data', () => {
      // stdout is not needed; metadata is printed to temp files
    });
    proc.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });

    timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      fail(new YoutubeError('yt-dlp tardó demasiado en descargar el audio.', 'download'));
    }, timeoutMs);

    proc.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') {
        fail(new YoutubeError('Falta instalar yt-dlp en el PATH.', 'toolchain'));
        return;
      }
      fail(new YoutubeError(`No se pudo ejecutar yt-dlp: ${err.message}`, 'download'));
    });

    proc.on('close', (code) => {
      if (code === 0) {
        succeed();
        return;
      }
      const tail = stderr.trim().split(/\r?\n/).slice(-3).join(' ').slice(-400);
      const detail = tail ? `: ${tail}` : '';
      fail(new YoutubeError(`yt-dlp falló al descargar el audio (código ${code})${detail}`, 'download'));
    });
  });
}

interface StoredMeta {
  youtubeTitle?: string;
  youtubeUrl?: string;
}

async function readStoredMeta(metaPath: string): Promise<StoredMeta | null> {
  try {
    const raw = await readFile(metaPath, 'utf8');
    const parsed = JSON.parse(raw) as StoredMeta;
    const youtubeTitle =
      typeof parsed.youtubeTitle === 'string' && parsed.youtubeTitle.trim()
        ? parsed.youtubeTitle.trim()
        : undefined;
    const youtubeUrl =
      typeof parsed.youtubeUrl === 'string' && parsed.youtubeUrl.trim()
        ? parsed.youtubeUrl.trim()
        : undefined;
    return { youtubeTitle, youtubeUrl };
  } catch {
    return null;
  }
}

function firstLine(path: string): Promise<string | undefined> {
  return readFile(path, 'utf8')
    .then((raw) => {
      const line = raw
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.length > 0);
      return line;
    })
    .catch(() => undefined);
}

const inFlightDownloads = new Map<string, Promise<YoutubeAudioResult>>();

export async function downloadYoutubeAudio(
  opts: DownloadYoutubeAudioOptions,
): Promise<YoutubeAudioResult> {
  const rawUrl = typeof opts.url === 'string' ? opts.url.trim() : '';
  const rawQuery = typeof opts.query === 'string' ? opts.query.trim() : '';

  if (!rawUrl && !rawQuery) {
    throw new YoutubeError('Falta la URL o el texto de búsqueda de YouTube.', 'invalid');
  }
  if (rawUrl && !isValidYoutubeUrl(rawUrl)) {
    throw new YoutubeError('URL de YouTube inválida.', 'invalid');
  }

  const startSec = opts.startSec;
  const endSec = opts.endSec;
  if (startSec !== undefined && (!Number.isFinite(startSec) || startSec < 0)) {
    throw new YoutubeError('El inicio del fragmento debe ser un tiempo válido (>= 0).', 'invalid');
  }
  if (endSec !== undefined && (!Number.isFinite(endSec) || endSec <= 0)) {
    throw new YoutubeError('El final del fragmento debe ser un tiempo válido (> 0).', 'invalid');
  }
  if (startSec !== undefined && endSec !== undefined && endSec <= startSec) {
    throw new YoutubeError('El final del fragmento debe ser mayor que el inicio.', 'invalid');
  }

  const toolchain = await checkYoutubeToolchain();
  if (!toolchain.available) {
    throw new YoutubeError(
      toolchain.error || 'Falta instalar yt-dlp y/o ffmpeg en el PATH.',
      'toolchain',
    );
  }

  const isSearch = !rawUrl;
  const normalizedQuery = rawQuery.replace(/\s+/g, ' ');
  const target = rawUrl || `ytsearch1:${normalizedQuery}`;
  const keySource = `${target}|${startSec ?? ''}|${endSec ?? ''}`;
  const hash = createHash('sha1').update(keySource).digest('hex').slice(0, 16);

  const cacheDir = resolve(opts.cacheDir);
  await mkdir(cacheDir, { recursive: true });

  const defaultCachePath = join(cacheDir, `local-yt-${hash}.m4a`);
  const requestedPath = opts.outPath ? resolve(opts.outPath) : defaultCachePath;
  const requestedExt = extname(requestedPath);
  const basePath = requestedPath.slice(0, requestedPath.length - requestedExt.length);
  const finalPath = `${basePath}.m4a`;
  const metaPath = join(cacheDir, `local-yt-${hash}.meta.json`);

  if (existsSync(finalPath) && statSync(finalPath).size > 512) {
    const stored = await readStoredMeta(metaPath);
    const durationSec = await probeAudioDuration(finalPath);
    return {
      filePath: finalPath,
      filename: basename(finalPath),
      durationSec,
      youtubeTitle: stored?.youtubeTitle,
      youtubeUrl: stored?.youtubeUrl ?? (rawUrl || undefined),
    };
  }

  const inFlightKey = finalPath;
  const existing = inFlightDownloads.get(inFlightKey);
  if (existing) return existing;

  const job = (async (): Promise<YoutubeAudioResult> => {
    await mkdir(dirname(finalPath), { recursive: true });

    const titleTmp = `${metaPath}.title.tmp`;
    const urlTmp = `${metaPath}.url.tmp`;
    await rm(titleTmp, { force: true }).catch(() => {});
    await rm(urlTmp, { force: true }).catch(() => {});

    const args: string[] = [
      '--js-runtimes',
      `node:${process.execPath}`,
      '--abort-on-error',
      '--no-playlist',
      '--no-progress',
      '--no-warnings',
      '--force-overwrites',
      '--no-simulate',
      '-x',
      '--audio-format',
      'm4a',
      '--audio-quality',
      '0',
      '-o',
      `${basePath}.%(ext)s`,
      '--print-to-file',
      '%(title)s',
      titleTmp,
      '--print-to-file',
      '%(webpage_url)s',
      urlTmp,
    ];

    if (startSec !== undefined || endSec !== undefined) {
      const rangeStart = startSec !== undefined ? String(startSec) : '0';
      const rangeEnd = endSec !== undefined ? String(endSec) : 'inf';
      args.push('--download-sections', `*${rangeStart}-${rangeEnd}`, '--force-keyframes-at-cuts');
    }
    if (isSearch) {
      args.push('--match-filter', 'duration < 900');
    }
    args.push('--', target);

    try {
      await runYtDlp(args);

      if (!existsSync(finalPath) || statSync(finalPath).size <= 512) {
        throw new YoutubeError('yt-dlp no generó el archivo de audio esperado.', 'download');
      }

      const [extractedTitle, extractedUrl] = await Promise.all([
        firstLine(titleTmp),
        firstLine(urlTmp),
      ]);
      const youtubeTitle = extractedTitle;
      const youtubeUrl = extractedUrl || (rawUrl || undefined);

      if (youtubeTitle || youtubeUrl) {
        const stored: StoredMeta = { youtubeTitle, youtubeUrl };
        await writeFile(metaPath, JSON.stringify(stored), 'utf8').catch(() => {});
      }

      const durationSec = await probeAudioDuration(finalPath);
      return {
        filePath: finalPath,
        filename: basename(finalPath),
        durationSec,
        youtubeTitle,
        youtubeUrl,
      };
    } finally {
      await rm(titleTmp, { force: true }).catch(() => {});
      await rm(urlTmp, { force: true }).catch(() => {});
    }
  })();

  inFlightDownloads.set(inFlightKey, job);
  try {
    return await job;
  } finally {
    inFlightDownloads.delete(inFlightKey);
  }
}

interface RawYtEntry {
  id?: string;
  title?: string;
  channel?: string;
  uploader?: string;
  duration?: number;
  url?: string;
  webpage_url?: string;
  thumbnails?: Array<{ url?: string; width?: number }>;
}

const searchCache = new Map<string, { ts: number; results: YoutubeSearchResult[] }>();
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;

export async function searchYoutubeVideos(
  query: string,
  limit = 5,
): Promise<YoutubeSearchResult[]> {
  const normalized = query.trim().replace(/\s+/g, ' ');
  if (!normalized) return [];
  const safeLimit = Math.max(1, Math.min(8, Math.round(limit)));
  const cacheKey = `${safeLimit}|${normalized.toLowerCase()}`;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < SEARCH_CACHE_TTL_MS) {
    return cached.results;
  }

  const ytdlpOk = await commandWorks('yt-dlp', ['--version']);
  if (!ytdlpOk) {
    throw new YoutubeError('Falta instalar yt-dlp en el PATH.', 'toolchain');
  }

  const stdout = await new Promise<string>((resolvePromise, rejectPromise) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      rejectPromise(err);
    };
    const finishOk = (out: string) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolvePromise(out);
    };

    const proc = spawn(
      'yt-dlp',
      [
        '--flat-playlist',
        '--dump-single-json',
        '--no-warnings',
        '--js-runtimes',
        `node:${process.execPath}`,
        '--',
        `ytsearch${safeLimit}:${normalized}`,
      ],
      { windowsHide: true },
    );

    let out = '';
    let err = '';
    proc.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString();
    });
    proc.stderr?.on('data', (chunk: Buffer) => {
      err = (err + chunk.toString()).slice(-2000);
    });

    timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      finishErr(new YoutubeError('La búsqueda en YouTube tardó demasiado.', 'download'));
    }, 20_000);

    proc.on('error', (e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') {
        finishErr(new YoutubeError('Falta instalar yt-dlp en el PATH.', 'toolchain'));
        return;
      }
      finishErr(new YoutubeError(`Error ejecutando yt-dlp: ${e.message}`, 'download'));
    });

    proc.on('close', (code) => {
      if (code === 0 && out.trim()) {
        finishOk(out);
        return;
      }
      const tail = err.trim().split(/\r?\n/).slice(-2).join(' ').slice(-300);
      finishErr(
        new YoutubeError(
          `No se pudo buscar en YouTube${tail ? `: ${tail}` : '.'}`,
          'download',
        ),
      );
    });
  });

  let parsed: { entries?: RawYtEntry[] };
  try {
    parsed = JSON.parse(stdout) as { entries?: RawYtEntry[] };
  } catch {
    throw new YoutubeError('Respuesta inválida al buscar en YouTube.', 'download');
  }

  const results: YoutubeSearchResult[] = [];
  for (const entry of parsed.entries ?? []) {
    if (!entry?.id || !entry?.title) continue;
    const url =
      entry.webpage_url ||
      (entry.url?.startsWith('http') ? entry.url : `https://www.youtube.com/watch?v=${entry.id}`);
    const thumb =
      entry.thumbnails?.find((t) => t.url)?.url ||
      `https://i.ytimg.com/vi/${entry.id}/hqdefault.jpg`;
    const dur =
      typeof entry.duration === 'number' && Number.isFinite(entry.duration) && entry.duration > 0
        ? Math.round(entry.duration)
        : undefined;
    results.push({
      id: entry.id,
      title: entry.title,
      channel: entry.channel || entry.uploader || 'YouTube',
      durationSec: dur,
      url,
      thumbnailUrl: thumb,
    });
    if (results.length >= safeLimit) break;
  }

  searchCache.set(cacheKey, { ts: Date.now(), results });
  return results;
}
