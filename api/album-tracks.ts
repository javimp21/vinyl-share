import { getAlbumTracks } from '../server/search.js';
import { getQueryString, sendJson, type ApiReq, type ApiRes } from '../server/vercelHttp.js';

function parseNumericId(val: string): string | undefined {
  const trimmed = val.trim();
  return /^\d+$/.test(trimmed) ? trimmed : undefined;
}

export default async function handler(req: ApiReq, res: ApiRes) {
  const itunesId = parseNumericId(getQueryString(req, 'itunesId'));
  const deezerId = parseNumericId(getQueryString(req, 'deezerId'));
  if (!itunesId && !deezerId) {
    sendJson(res, 400, { tracks: [], error: 'Falta itunesId o deezerId válido.' });
    return;
  }
  try {
    const data = await getAlbumTracks({ itunesId, deezerId });
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
    sendJson(res, 200, data);
  } catch (err) {
    console.error('[api/album-tracks]', err);
    sendJson(res, 502, { tracks: [], error: 'No se pudieron cargar las canciones del álbum.' });
  }
}
