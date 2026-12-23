import { searchCatalog } from '../server/search.js';
import { getQueryString, sendJson, type ApiReq, type ApiRes } from '../server/vercelHttp.js';

export default async function handler(req: ApiReq, res: ApiRes) {
  const q = getQueryString(req, 'q');
  if (!q.trim()) {
    sendJson(res, 200, { results: [], artists: [], albums: [] });
    return;
  }
  try {
    const data = await searchCatalog(q);
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
    sendJson(res, 200, data);
  } catch (err) {
    console.error('[api/search]', err);
    sendJson(res, 502, {
      results: [],
      artists: [],
      albums: [],
      error: 'No se pudo consultar iTunes/Deezer.',
    });
  }
}
