import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { WebSocketServer } from 'ws';
import {
  getAlbumTracks,
  getArtistReleases,
  identifyTrackFromAudio,
  searchCatalog,
  type TrackResult,
} from './search.js';
import { clearTavilyCache, lookupDiscogsReleaseById, lookupVinylPressing } from './discogs.js';
import { extractEmbeddedCover, isAllowedRemoteUrl, probeAudioMetadata } from './audio.js';
import { attachExportWebSocket } from './exporter.js';
import {
  checkYoutubeToolchain,
  downloadYoutubeAudio,
  parseTimecode,
  YoutubeError,
} from './youtube.js';
import { searchYoutubeVideos } from './youtubeSearch.js';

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
app.use(cors());
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'vinyl-share-server', mode: 'local', localExport: true });
});

app.get('/api/youtube-status', async (_req, res) => {
  try {
    const status = await checkYoutubeToolchain();
    res.json(status);
  } catch {
    res.json({
      available: false,
      ytdlp: false,
      ffmpeg: false,
      error: 'No se pudo comprobar yt-dlp/ffmpeg.',
    });
  }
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
  if (!target || !isAllowedRemoteUrl(target)) {
    res.status(400).send('Invalid image URL');
    return;
  }
  try {
    const upstream = await fetch(target, {
      headers: { 'User-Agent': 'VinylShareATLP70XBT/1.0' },
    });
    if (!upstream.ok) {
      res.status(upstream.status).send('Image fetch failed');
      return;
    }
    const contentType = upstream.headers.get('content-type') || 'image/jpeg';
    const data = Buffer.from(await upstream.arrayBuffer());
    res.setHeader('Content-Type', contentType);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(data);
  } catch {
    res.status(502).send('Image proxy failed');
  }
});

app.get('/api/audio', async (req, res) => {
  const target = typeof req.query.url === 'string' ? req.query.url : '';
  if (!target || !isAllowedRemoteUrl(target)) {
    res.status(400).send('Invalid audio URL');
    return;
  }
  try {
    const headers: Record<string, string> = {
      'User-Agent': 'VinylShareATLP70XBT/1.0',
    };
    if (req.headers.range) {
      headers.Range = req.headers.range;
    }
    const upstream = await fetch(target, { headers });
    if (!upstream.ok && upstream.status !== 206) {
      res.status(upstream.status).send('Audio fetch failed');
      return;
    }
    res.status(upstream.status);
    res.setHeader('Access-Control-Allow-Origin', '*');
    for (const key of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const val = upstream.headers.get(key);
      if (val) res.setHeader(key, val);
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.send(buf);
  } catch {
    res.status(502).send('Audio proxy failed');
  }
});

const ALLOWED_AUDIO_EXTS = new Set(['.mp3', '.m4a', '.wav', '.flac', '.ogg', '.aac']);

app.post(
  '/api/upload-audio',
  express.raw({ type: ['audio/*', 'application/octet-stream'], limit: '64mb' }),
  async (req, res) => {
    const body = req.body as Buffer | undefined;
    if (!body || !Buffer.isBuffer(body) || body.length < 128) {
      res.status(400).json({ error: 'Archivo de audio vacío o inválido.' });
      return;
    }
    const rawHeader = typeof req.headers['x-file-name'] === 'string' ? req.headers['x-file-name'] : '';
    const decodedName = (() => {
      try {
        return decodeURIComponent(rawHeader);
      } catch {
        return rawHeader;
      }
    })();
    const rawExt = extname(basename(decodedName)).toLowerCase();
    const ext = ALLOWED_AUDIO_EXTS.has(rawExt) ? rawExt : '.mp3';
    const hash = createHash('sha1').update(body).digest('hex').slice(0, 16);
    const filename = `local-${hash}${ext}`;
    const filePath = join(CACHE_DIR, filename);

    try {
      await writeFile(filePath, body);
      const localAudioUrl = `/api/local-audio/${encodeURIComponent(filename)}`;
      const meta = await probeAudioMetadata(filePath);
      const identified = await identifyTrackFromAudio({
        filename: decodedName,
        tags: meta,
        durationSec: meta.durationSec,
      });

      const genericNameRe =
        /^(nota\s*de\s*voz|voice|recording|audio|track|pista|grabacion|grabaci[oó]n|untitled|sin\s*titulo|clip|test|tmp|file)[\s_-]*\d*$/i;

      let detectedTrack: (Omit<TrackResult, 'source'> & { source: 'itunes' | 'deezer' | 'local' }) | null =
        identified.track;

      if (
        !detectedTrack &&
        identified.hintTitle &&
        (Boolean(meta.title) || Boolean(identified.hintArtist) || !genericNameRe.test(identified.hintTitle))
      ) {
        let coverUrl = '';
        if (meta.hasEmbeddedCover) {
          const coverName = `cover-${hash}.jpg`;
          const coverPath = join(CACHE_DIR, coverName);
          if (await extractEmbeddedCover(filePath, coverPath)) {
            coverUrl = `/api/local-cover/${encodeURIComponent(coverName)}`;
          }
        }
        detectedTrack = {
          id: `local-${hash}`,
          title: identified.hintTitle,
          artist: identified.hintArtist || '',
          album: identified.hintAlbum || identified.hintTitle,
          coverUrl,
          previewUrl: localAudioUrl,
          releaseYear: meta.year,
          durationMs: Math.round(meta.durationSec * 1000),
          source: 'local',
        };
      }

      res.json({
        url: localAudioUrl,
        filename,
        durationSec: meta.durationSec,
        detectedTrack,
      });
    } catch {
      res.status(500).json({ error: 'No se pudo guardar el audio local.' });
    }
  },
);

app.post('/api/identify-audio', async (req, res) => {
  const filename = typeof req.body?.filename === 'string' ? req.body.filename : '';
  const durationSec =
    typeof req.body?.durationSec === 'number' && Number.isFinite(req.body.durationSec)
      ? req.body.durationSec
      : undefined;
  const rawTags = req.body?.tags && typeof req.body.tags === 'object' ? req.body.tags : {};
  const tags = {
    title: typeof rawTags.title === 'string' ? rawTags.title : undefined,
    artist: typeof rawTags.artist === 'string' ? rawTags.artist : undefined,
    album: typeof rawTags.album === 'string' ? rawTags.album : undefined,
    year:
      typeof rawTags.year === 'number' && Number.isFinite(rawTags.year)
        ? rawTags.year
        : undefined,
  };

  if (!filename.trim() && !tags.title) {
    res.json({ detectedTrack: null });
    return;
  }

  try {
    const identified = await identifyTrackFromAudio({ filename, tags, durationSec });
    const genericNameRe =
      /^(nota\s*de\s*voz|voice|recording|audio|track|pista|grabacion|grabaci[oó]n|untitled|sin\s*titulo|clip|test|tmp|file)[\s_-]*\d*$/i;

    let detectedTrack: (Omit<TrackResult, 'source'> & { source: 'itunes' | 'deezer' | 'local' }) | null =
      identified.track;

    if (
      !detectedTrack &&
      identified.hintTitle &&
      (Boolean(tags.title) || Boolean(identified.hintArtist) || !genericNameRe.test(identified.hintTitle))
    ) {
      const idHash = createHash('sha1')
        .update(`${filename}|${identified.hintArtist || ''}|${identified.hintTitle}`)
        .digest('hex')
        .slice(0, 12);
      detectedTrack = {
        id: `local-${idHash}`,
        title: identified.hintTitle,
        artist: identified.hintArtist || '',
        album: identified.hintAlbum || identified.hintTitle,
        coverUrl: '',
        previewUrl: '',
        releaseYear: tags.year,
        durationMs: durationSec ? Math.round(durationSec * 1000) : undefined,
        source: 'local',
      };
    }

    res.json({ detectedTrack });
  } catch {
    res.json({ detectedTrack: null });
  }
});

function parseBodyTimecode(val: unknown): { provided: boolean; value?: number; valid: boolean } {
  if (val === undefined || val === null) return { provided: false, valid: true };
  if (typeof val === 'string' && !val.trim()) return { provided: false, valid: true };
  if (typeof val !== 'string' && typeof val !== 'number') {
    return { provided: true, valid: false };
  }
  const parsed = parseTimecode(val);
  if (parsed === undefined) return { provided: true, valid: false };
  return { provided: true, value: parsed, valid: true };
}

app.get('/api/youtube-search', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const limitRaw = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 5;
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(8, limitRaw)) : 5;
  if (!q) {
    res.json({ results: [] });
    return;
  }
  try {
    const results = await searchYoutubeVideos(q, limit);
    res.json({ results });
  } catch (err) {
    console.error('[api/youtube-search]', err);
    res.status(502).json({ results: [], error: 'No se pudo buscar en YouTube.' });
  }
});

app.post('/api/youtube-audio', async (req, res) => {
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  const rawQuery = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
  const startParsed = parseBodyTimecode(req.body?.startSec);
  const endParsed = parseBodyTimecode(req.body?.endSec);

  if (!startParsed.valid) {
    res.status(400).json({ error: 'Inicio de fragmento inválido.' });
    return;
  }
  if (!endParsed.valid) {
    res.status(400).json({ error: 'Final de fragmento inválido.' });
    return;
  }
  if (
    startParsed.provided &&
    endParsed.provided &&
    startParsed.value !== undefined &&
    endParsed.value !== undefined &&
    endParsed.value <= startParsed.value
  ) {
    res.status(400).json({ error: 'El final del fragmento debe ser mayor que el inicio.' });
    return;
  }
  if (!rawUrl && !rawQuery) {
    res.status(400).json({ error: 'Falta la URL o el texto de búsqueda de YouTube.' });
    return;
  }

  try {
    const result = await downloadYoutubeAudio({
      url: rawUrl || undefined,
      query: rawQuery || undefined,
      startSec: startParsed.value,
      endSec: endParsed.value,
      cacheDir: CACHE_DIR,
    });

    const localAudioUrl = `/api/local-audio/${encodeURIComponent(result.filename)}`;
    const meta = await probeAudioMetadata(result.filePath);
    const identified = await identifyTrackFromAudio({
      filename: result.youtubeTitle || result.filename,
      tags: meta,
      durationSec: meta.durationSec,
    });

    const bodyArtist = typeof req.body?.artist === 'string' ? req.body.artist.trim() : '';
    const bodyTitle = typeof req.body?.title === 'string' ? req.body.title.trim() : '';

    let detectedTrack: (Omit<TrackResult, 'source'> & { source: 'itunes' | 'deezer' | 'local' }) | null =
      identified.track;

    if (!detectedTrack) {
      const fallbackTitle =
        bodyTitle || identified.hintTitle || result.youtubeTitle || result.filename;
      const fallbackArtist = bodyArtist || identified.hintArtist || '';
      detectedTrack = {
        id: `local-${createHash('sha1').update(result.filename).digest('hex').slice(0, 16)}`,
        title: fallbackTitle,
        artist: fallbackArtist,
        album: identified.hintAlbum || fallbackTitle,
        coverUrl: '',
        previewUrl: localAudioUrl,
        durationMs: Math.round(meta.durationSec * 1000),
        source: 'local',
      };
    }

    res.json({
      url: localAudioUrl,
      filename: result.filename,
      durationSec: meta.durationSec,
      youtubeTitle: result.youtubeTitle,
      youtubeUrl: result.youtubeUrl,
      detectedTrack,
    });
  } catch (err) {
    if (err instanceof YoutubeError) {
      const status = err.kind === 'invalid' ? 400 : err.kind === 'toolchain' ? 503 : 502;
      res.status(status).json({ error: err.message });
      return;
    }
    console.error('[api/youtube-audio]', err);
    res.status(502).json({ error: 'No se pudo extraer el audio de YouTube.' });
  }
});

app.get('/api/local-cover/:filename', (req, res) => {
  const safeName = basename(req.params.filename);
  if (!safeName.startsWith('cover-') || extname(safeName).toLowerCase() !== '.jpg') {
    res.status(400).send('Invalid cover file');
    return;
  }
  const filePath = join(CACHE_DIR, safeName);
  if (!existsSync(filePath)) {
    res.status(404).send('Cover not found');
    return;
  }
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(filePath);
});

app.get('/api/local-audio/:filename', (req, res) => {
  const safeName = basename(req.params.filename);
  if (!safeName.startsWith('local-') || !ALLOWED_AUDIO_EXTS.has(extname(safeName).toLowerCase())) {
    res.status(400).send('Invalid audio file');
    return;
  }
  const filePath = join(CACHE_DIR, safeName);
  if (!existsSync(filePath)) {
    res.status(404).send('Local audio not found');
    return;
  }
  res.sendFile(filePath);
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

const HOST = process.env.HOST || '127.0.0.1';
server.listen(PORT, HOST, () => {
  console.log(`[vinyl-share] Server listening on http://${HOST}:${PORT}`);
});
