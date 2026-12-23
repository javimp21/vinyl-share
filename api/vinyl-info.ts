import { lookupVinylPressing } from '../server/discogs.js';
import { getQueryString, sendJson, type ApiReq, type ApiRes } from '../server/vercelHttp.js';

export default async function handler(req: ApiReq, res: ApiRes) {
  const artist = getQueryString(req, 'artist');
  const album = getQueryString(req, 'album');
  const title = getQueryString(req, 'title') || undefined;
  const suggestion = await lookupVinylPressing(artist, album, title);
  res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=1200');
  sendJson(res, 200, suggestion);
}
