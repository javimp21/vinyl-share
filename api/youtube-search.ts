import { getQueryString, sendJson, type ApiReq, type ApiRes } from '../server/vercelHttp.js';
import { searchYoutubeVideos } from '../server/youtubeSearch.js';

export default async function handler(req: ApiReq, res: ApiRes) {
  try {
    const results = await searchYoutubeVideos(getQueryString(req, 'q'), Number(getQueryString(req, 'limit')) || 5);
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
    sendJson(res, 200, { results });
  } catch (err) {
    console.error('[api/youtube-search]', err);
    sendJson(res, 502, { results: [], error: 'No se pudo buscar en YouTube.' });
  }
}
