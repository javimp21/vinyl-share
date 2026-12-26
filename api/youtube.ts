import { getQueryString, type ApiReq, type ApiRes } from '../server/vercelHttp.js';
import { normalizeYoutubeQuery, searchSongVideos } from '../server/youtube.js';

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
    writeJson(res, 403, { videos: [], error: 'Forbidden origin' });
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
