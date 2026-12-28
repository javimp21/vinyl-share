import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { WebSocketServer } from 'ws';
import {
  buildIdentifiedTrackResponse,
  getAlbumTracks,
  getArtistReleases,
  searchCatalog,
} from './search.js';
import { clearTavilyCache, lookupDiscogsReleaseById, lookupVinylPressing } from './discogs.js';
import { fetchAllowedRemote, isAllowedRemoteUrl, probeAudioDuration, RemoteFetchError } from './audio.js';
import { attachExportWebSocket } from './exporter.js';
import {
  downloadYoutubeAudio,
  isYoutubeAudioCached,
  isYtDlpAvailable,
  normalizeYoutubeQuery,
  searchSongVideos,
  YOUTUBE_VIDEO_ID_RE,
} from './youtube.js';
import { verifyBearerSecret, verifyYoutubeAudioToken } from './youtubeAuth.js';
import { isPotProviderReady, startPotProvider, stopPotProvider } from './potProvider.js';

const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST?.trim() || '127.0.0.1';
const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = join(ROOT_DIR, 'dist');
const ENV_PATH = join(ROOT_DIR, '.env');
const EXPORTS_DIR = join(ROOT_DIR, 'exports');
const CACHE_DIR = join(ROOT_DIR, '.cache-audio');

// Load local .env without extra dependencies (never logs values)
if (existsSync(ENV_PATH)) {
  try {
    const raw = readFileSync(ENV_PATH, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      if (key && !(key in process.env)) {
        process.env[key] = val;
      }
    }
  } catch {
    // ignore malformed .env
  }
}

const IS_PROD = process.env.NODE_ENV === 'production' || HOST === '0.0.0.0';
const ALLOW_LOCAL_TOKEN_EDIT = !IS_PROD;
const LOCAL_EXPORT_ENABLED = !IS_PROD || process.env.LOCAL_EXPORT === '1';
const WORKER_ONLY = process.env.WORKER_ONLY === '1';
const YOUTUBE_AUDIO_SECRET = process.env.YOUTUBE_AUDIO_SECRET?.trim() || '';
const EXTRA_CORS_ORIGINS = new Set(
  (process.env.CORS_ORIGIN || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);

function isAllowedCorsOrigin(origin?: string): boolean {
  if (!origin) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;
  return EXTRA_CORS_ORIGINS.has(origin);
}

const YT_RATE_WINDOW_MS = 10 * 60 * 1000;
const YT_RATE_MAX_DOWNLOADS = 30;
const ytRateBuckets = new Map<string, { count: number; resetAt: number }>();
const ytDurationCache = new Map<string, number>();
const YT_DURATION_CACHE_MAX = 100;

function consumeYoutubeDownloadQuota(ip: string): boolean {
  const now = Date.now();
  if (ytRateBuckets.size > 200) {
    for (const [k, entry] of ytRateBuckets.entries()) {
      if (entry.resetAt <= now) ytRateBuckets.delete(k);
    }
  }
  const existing = ytRateBuckets.get(ip);
  if (!existing || existing.resetAt <= now) {
    ytRateBuckets.set(ip, { count: 1, resetAt: now + YT_RATE_WINDOW_MS });
    return true;
  }
  if (existing.count >= YT_RATE_MAX_DOWNLOADS) {
    return false;
  }
  existing.count++;
  return true;
}

await mkdir(EXPORTS_DIR, { recursive: true });
await mkdir(CACHE_DIR, { recursive: true });
void isYtDlpAvailable();
startPotProvider();

const app = express();
if (IS_PROD) {
  app.set('trust proxy', 1);
}
app.use(
  cors({
    origin: (origin, cb) => cb(null, isAllowedCorsOrigin(origin)),
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Range', 'Authorization'],
    exposedHeaders: ['Content-Length', 'Content-Range', 'Accept-Ranges'],
  }),
);
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', async (_req, res) => {
  const [youtubeAudio, potProvider] = await Promise.all([
    isYtDlpAvailable(),
    isPotProviderReady(),
  ]);
  res.json({
    ok: true,
    service: 'vinyl-share-server',
    mode: IS_PROD ? 'production' : 'local',
    localExport: LOCAL_EXPORT_ENABLED,
    youtubeAudio,
    potProvider,
  });
});

app.get('/api/discogs-status', (_req, res) => {
  res.json({
    configured: Boolean(process.env.DISCOGS_TOKEN?.trim()),
    editable: ALLOW_LOCAL_TOKEN_EDIT,
  });
});

app.post('/api/discogs-token', async (req, res) => {
  if (!ALLOW_LOCAL_TOKEN_EDIT) {
    res.status(403).json({ ok: false, error: 'Edición de tokens deshabilitada en producción.' });
    return;
  }
  const raw = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  if (!raw || /[\r\n\s]/.test(raw) || raw.length < 16) {
    res.status(400).json({ ok: false, error: 'Token de Discogs inválido.' });
    return;
  }
  try {
    const existing = existsSync(ENV_PATH) ? readFileSync(ENV_PATH, 'utf8') : '';
    const lines = existing
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '' && !line.trim().startsWith('DISCOGS_TOKEN='));
    lines.push(`DISCOGS_TOKEN=${raw}`);
    await writeFile(ENV_PATH, lines.join('\n') + '\n', 'utf8');
    process.env.DISCOGS_TOKEN = raw;
    res.json({ ok: true, configured: true });
  } catch {
    res.status(500).json({ ok: false, error: 'No se pudo guardar el token local.' });
  }
});

app.get('/api/tavily-status', (_req, res) => {
  res.json({
    configured: Boolean(process.env.TAVILY_API_KEY?.trim()),
    editable: ALLOW_LOCAL_TOKEN_EDIT,
  });
});

app.post('/api/tavily-token', async (req, res) => {
  if (!ALLOW_LOCAL_TOKEN_EDIT) {
    res.status(403).json({ ok: false, error: 'Edición de tokens deshabilitada en producción.' });
    return;
  }
  const raw = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  if (!raw || /[\r\n\s]/.test(raw) || raw.length < 16) {
    res.status(400).json({ ok: false, error: 'API key de Tavily inválida.' });
    return;
  }
  try {
    const existing = existsSync(ENV_PATH) ? readFileSync(ENV_PATH, 'utf8') : '';
    const lines = existing
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '' && !line.trim().startsWith('TAVILY_API_KEY='));
    lines.push(`TAVILY_API_KEY=${raw}`);
    await writeFile(ENV_PATH, lines.join('\n') + '\n', 'utf8');
    process.env.TAVILY_API_KEY = raw;
    clearTavilyCache();
    res.json({ ok: true, configured: true });
  } catch {
    res.status(500).json({ ok: false, error: 'No se pudo guardar la API key local.' });
  }
});

app.get('/api/search', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  if (!q.trim()) {
    res.json({ results: [], artists: [], albums: [] });
    return;
  }
  try {
    const data = await searchCatalog(q);
    res.json(data);
  } catch (err) {
    console.error('[api/search]', err);
    res.status(502).json({
      results: [],
      artists: [],
      albums: [],
      error: 'No se pudo consultar iTunes/Deezer.',
    });
  }
});

app.get('/api/youtube', async (req, res) => {
  const q = normalizeYoutubeQuery(typeof req.query.q === 'string' ? req.query.q : '');
  try {
    res.json({ videos: q ? await searchSongVideos(q) : [] });
  } catch (err) {
    console.error('[api/youtube]', err);
    res.status(502).json({ videos: [] });
  }
});

app.get('/api/youtube-audio', async (req, res) => {
  const v = typeof req.query.v === 'string' ? req.query.v.trim() : '';
  if (!YOUTUBE_VIDEO_ID_RE.test(v)) {
    res.status(400).json({ ok: false, error: 'ID de vídeo inválido.' });
    return;
  }
  if (!(await isYtDlpAvailable())) {
    res.status(501).json({ ok: false, error: 'yt-dlp no está instalado en el servidor local.' });
    return;
  }

  const isPrepare = req.query.prepare === '1';
  if (YOUTUBE_AUDIO_SECRET) {
    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined;
    const hasBearer = verifyBearerSecret(authHeader, YOUTUBE_AUDIO_SECRET);
    const exp = typeof req.query.exp === 'string' ? req.query.exp : '';
    const sig = typeof req.query.sig === 'string' ? req.query.sig : '';
    const hasSignedToken = verifyYoutubeAudioToken(v, exp, sig, YOUTUBE_AUDIO_SECRET);
    if (!hasBearer && !hasSignedToken) {
      res.status(403).json({
        ok: false,
        error: isPrepare ? 'No autorizado.' : 'Enlace caducado o no autorizado.',
      });
      return;
    }
  } else if (IS_PROD) {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    if (origin) {
      let allowed = isAllowedCorsOrigin(origin);
      if (!allowed) {
        try {
          const reqHost = typeof req.headers.host === 'string' ? req.headers.host.toLowerCase() : '';
          allowed = Boolean(reqHost && new URL(origin).host.toLowerCase() === reqHost);
        } catch {
          allowed = false;
        }
      }
      if (!allowed) {
        res.status(403).json({ ok: false, error: 'Origen no permitido.' });
        return;
      }
    }
  }

  if (!isYoutubeAudioCached(v, CACHE_DIR)) {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (!consumeYoutubeDownloadQuota(ip)) {
      res.status(429).json({
        ok: false,
        error: 'Demasiadas descargas seguidas. Espera unos minutos.',
      });
      return;
    }
  }

  try {
    const filePath = await downloadYoutubeAudio(v, CACHE_DIR);
    if (isPrepare) {
      let durationSec = ytDurationCache.get(v);
      if (durationSec === undefined) {
        durationSec = await probeAudioDuration(filePath);
        if (ytDurationCache.size >= YT_DURATION_CACHE_MAX) {
          const oldest = ytDurationCache.keys().next().value;
          if (oldest !== undefined) ytDurationCache.delete(oldest);
        }
        ytDurationCache.set(v, durationSec);
      }
      res.json({
        ok: true,
        videoId: v,
        url: `/api/youtube-audio?v=${v}`,
        durationSec,
      });
      return;
    }
    res.setHeader('Content-Type', 'audio/mp4');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.sendFile(filePath);
  } catch (err) {
    console.error('[api/youtube-audio]', err);
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : 'No se pudo obtener el audio de YouTube.',
    });
  }
});

function parseNumericQueryId(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  return /^\d+$/.test(trimmed) ? trimmed : undefined;
}

app.get('/api/artist-releases', async (req, res) => {
  const itunesId = parseNumericQueryId(req.query.itunesId);
  const deezerId = parseNumericQueryId(req.query.deezerId);
  if (!itunesId && !deezerId) {
    res.status(400).json({ albums: [], singles: [], error: 'Falta itunesId o deezerId válido.' });
    return;
  }
  try {
    const data = await getArtistReleases({ itunesId, deezerId });
    res.json(data);
  } catch (err) {
    console.error('[api/artist-releases]', err);
    res.status(502).json({ albums: [], singles: [], error: 'No se pudo cargar la discografía.' });
  }
});

app.get('/api/album-tracks', async (req, res) => {
  const itunesId = parseNumericQueryId(req.query.itunesId);
  const deezerId = parseNumericQueryId(req.query.deezerId);
  if (!itunesId && !deezerId) {
    res.status(400).json({ tracks: [], error: 'Falta itunesId o deezerId válido.' });
    return;
  }
  try {
    const data = await getAlbumTracks({ itunesId, deezerId });
    res.json(data);
  } catch (err) {
    console.error('[api/album-tracks]', err);
    res.status(502).json({ tracks: [], error: 'No se pudieron cargar las canciones del álbum.' });
  }
});

app.get('/api/vinyl-info', async (req, res) => {
  const artist = typeof req.query.artist === 'string' ? req.query.artist : '';
  const album = typeof req.query.album === 'string' ? req.query.album : '';
  const title = typeof req.query.title === 'string' ? req.query.title : undefined;
  const suggestion = await lookupVinylPressing(artist, album, title);
  res.json(suggestion);
});

app.post('/api/discogs-release', async (req, res) => {
  const input = typeof req.body?.url === 'string' ? req.body.url : '';
  if (!input.trim()) {
    res.status(400).json({ error: 'Falta URL o ID de Discogs.' });
    return;
  }
  const suggestion = await lookupDiscogsReleaseById(input, true);
  res.json(suggestion);
});

app.get('/api/image', async (req, res) => {
  const target = typeof req.query.url === 'string' ? req.query.url : '';
  if (!target || !isAllowedRemoteUrl(target, 'image')) {
    res.status(400).send('Invalid image URL');
    return;
  }
  try {
    const remote = await fetchAllowedRemote(target, 'image');
    res.setHeader('Content-Type', remote.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(remote.buffer);
  } catch (err) {
    if (err instanceof RemoteFetchError) {
      res.status(err.statusCode).send(err.message);
      return;
    }
    res.status(502).send('Image proxy failed');
  }
});

app.get('/api/audio', async (req, res) => {
  const target = typeof req.query.url === 'string' ? req.query.url : '';
  if (!target || !isAllowedRemoteUrl(target, 'audio')) {
    res.status(400).send('Invalid audio URL');
    return;
  }
  try {
    const range = typeof req.headers.range === 'string' && req.headers.range ? req.headers.range : undefined;
    const remote = await fetchAllowedRemote(target, 'audio', { range });
    res.status(remote.status);
    res.setHeader('Content-Type', remote.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    if (remote.contentLength) res.setHeader('Content-Length', remote.contentLength);
    if (remote.contentRange) res.setHeader('Content-Range', remote.contentRange);
    if (remote.acceptRanges) res.setHeader('Accept-Ranges', remote.acceptRanges);
    res.send(remote.buffer);
  } catch (err) {
    if (err instanceof RemoteFetchError) {
      res.status(err.statusCode).send(err.message);
      return;
    }
    res.status(502).send('Audio proxy failed');
  }
});

app.post('/api/identify-audio', async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    res.json(await buildIdentifiedTrackResponse(body));
  } catch {
    res.json({ detectedTrack: null });
  }
});

app.get('/api/exports/:filename', (req, res) => {
  const safeName = basename(req.params.filename);
  if (!safeName.endsWith('.mp4')) {
    res.status(400).send('Invalid file');
    return;
  }
  const filePath = join(EXPORTS_DIR, safeName);
  if (!existsSync(filePath)) {
    res.status(404).send('Export not found');
    return;
  }
  res.setHeader('Content-Type', 'video/mp4');
  if (req.query.download === '1') {
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  }
  res.sendFile(filePath);
});

if (!WORKER_ONLY && existsSync(join(DIST_DIR, 'index.html'))) {
  app.use(express.static(DIST_DIR));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/') || req.path.startsWith('/ws/')) {
      next();
      return;
    }
    res.sendFile(join(DIST_DIR, 'index.html'));
  });
}

const server = createServer(app);
const wss = new WebSocketServer({ server, path: '/ws/export' });

wss.on('connection', (ws) => {
  if (!LOCAL_EXPORT_ENABLED) {
    ws.close(1008, 'Local FFmpeg export disabled');
    return;
  }
  attachExportWebSocket(ws, EXPORTS_DIR, CACHE_DIR);
});

server.listen(PORT, HOST, () => {
  console.log(`[vinyl-share] Server listening on http://${HOST}:${PORT}`);
});

function shutdown(): void {
  stopPotProvider();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
