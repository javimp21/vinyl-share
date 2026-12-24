import { getQueryString, sendJson, type ApiReq, type ApiRes } from '../server/vercelHttp.js';
import { searchSongVideos } from '../server/youtube.js';

export default async function handler(req: ApiReq, res: ApiRes) {
  const q = getQueryString(req, 'q').trim();
  try {
    const videos = q ? await searchSongVideos(q) : [];
    // The free quota is 100 searches a day for the whole site, so a song is only looked up once a day
    if (videos.length) res.setHeader('Cache-Control', 'public, s-maxage=86400');
    sendJson(res, 200, { videos });
  } catch (err) {
    console.error('[api/youtube]', err);
    sendJson(res, 502, { videos: [] });
  }
}
