import { getQueryString, type ApiReq, type ApiRes } from '../server/vercelHttp.js';
import { normalizeYoutubeQuery, searchSongVideos, YOUTUBE_VIDEO_ID_RE } from '../server/youtube.js';
import { DEFAULT_TOKEN_TTL_MS, signYoutubeAudioToken } from '../server/youtubeAuth.js';

function isAllowedOrigin(req: ApiReq): boolean {
  const origin = req.headers.origin;
  if (!origin || typeof origin !== 'string') return true;
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1') return true;
    const reqHost = typeof req.headers.host === 'string' ? req.headers.host.toLowerCase() : '';
    return Boolean(reqHost && parsed.host.toLowerCase() === reqHost);
  } catch {
    return false;
  }
}

function writeJson(res: ApiRes, statusCode: number, data: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

export default async function handler(req: ApiReq, res: ApiRes) {
  if (!isAllowedOrigin(req)) {
    writeJson(res, 403, { videos: [], ok: false, error: 'Forbidden origin' });
    return;
  }

  const rawV = getQueryString(req, 'v').trim();
  const isAudio =
    getQueryString(req, 'audio') === '1' ||
    Boolean(rawV) ||
    (req.url ?? '').startsWith('/api/youtube-audio');

  if (isAudio) {
    if (!YOUTUBE_VIDEO_ID_RE.test(rawV)) {
      writeJson(res, 400, { ok: false, error: 'ID de vídeo inválido.' });
      return;
    }

    const workerUrl = process.env.YOUTUBE_AUDIO_WORKER_URL?.trim().replace(/\/+$/, '');
    const workerSecret = process.env.YOUTUBE_AUDIO_SECRET?.trim();
    if (!workerUrl || !workerSecret) {
      writeJson(res, 501, { ok: false, error: 'El servidor de audio de YouTube no está configurado.' });
      return;
    }

    try {
      const upstream = await fetch(`${workerUrl}/api/youtube-audio?v=${encodeURIComponent(rawV)}&prepare=1`, {
        headers: { Authorization: `Bearer ${workerSecret}` },
        signal: AbortSignal.timeout(28_000),
      });
      const data = (await upstream.json().catch(() => null)) as {
        ok?: boolean;
        durationSec?: number;
        error?: string;
      } | null;

      if (!upstream.ok || !data?.ok || !Number.isFinite(data.durationSec)) {
        writeJson(res, 502, {
          ok: false,
          error: data?.error || 'No se pudo obtener el audio de YouTube.',
        });
        return;
      }

      const exp = Date.now() + DEFAULT_TOKEN_TTL_MS;
      const sig = signYoutubeAudioToken(rawV, exp, workerSecret);
      const directUrl = `${workerUrl}/api/youtube-audio?v=${encodeURIComponent(rawV)}&exp=${exp}&sig=${sig}`;

      res.setHeader('Cache-Control', 'no-store');
      writeJson(res, 200, {
        ok: true,
        videoId: rawV,
        url: directUrl,
        durationSec: data.durationSec,
      });
    } catch (err) {
      console.error('[api/youtube-audio]', err);
      writeJson(res, 502, { ok: false, error: 'No se pudo conectar con el servidor de audio de YouTube.' });
    }
    return;
  }

  const q = normalizeYoutubeQuery(getQueryString(req, 'q'));
  try {
    const videos = q ? await searchSongVideos(q) : [];
    // The free quota is 100 searches a day for the whole site, so cache in both browser (24h)
    // and CDN (30 days, the longest that YouTube allows)
    if (videos.length) res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=2592000');
    writeJson(res, 200, { videos });
  } catch (err) {
    console.error('[api/youtube]', err);
    writeJson(res, 502, { videos: [] });
  }
}
