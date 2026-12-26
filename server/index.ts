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
import { fetchAllowedRemote, isAllowedRemoteUrl, RemoteFetchError } from './audio.js';
import { attachExportWebSocket } from './exporter.js';
import { normalizeYoutubeQuery, searchSongVideos } from './youtube.js';

const PORT = Number(process.env.PORT || 3001);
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

await mkdir(EXPORTS_DIR, { recursive: true });
await mkdir(CACHE_DIR, { recursive: true });

const app = express();
app.use(cors({ origin: /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/ }));
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'vinyl-share-server', mode: 'local', localExport: true });
});

app.get('/api/discogs-status', (_req, res) => {
  res.json({ configured: Boolean(process.env.DISCOGS_TOKEN?.trim()), editable: true });
});

app.post('/api/discogs-token', async (req, res) => {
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
  res.json({ configured: Boolean(process.env.TAVILY_API_KEY?.trim()), editable: true });
});

app.post('/api/tavily-token', async (req, res) => {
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

if (existsSync(join(DIST_DIR, 'index.html'))) {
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
  attachExportWebSocket(ws, EXPORTS_DIR, CACHE_DIR);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[vinyl-share] Server listening on http://127.0.0.1:${PORT}`);
});
