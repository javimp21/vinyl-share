import { isAllowedRemoteUrl } from '../server/audio.js';
import { getQueryString, sendText, setCors, type ApiReq, type ApiRes } from '../server/vercelHttp.js';

export default async function handler(req: ApiReq, res: ApiRes) {
  const target = getQueryString(req, 'url');
  if (!target || !isAllowedRemoteUrl(target)) {
    sendText(res, 400, 'Invalid image URL');
    return;
  }
  try {
    const upstream = await fetch(target, {
      headers: { 'User-Agent': 'VinylShareATLP70XBT/1.0' },
    });
    if (!upstream.ok) {
      sendText(res, upstream.status, 'Image fetch failed');
      return;
    }
    const contentType = upstream.headers.get('content-type') || 'image/jpeg';
    const data = Buffer.from(await upstream.arrayBuffer());
    setCors(res);
    res.setHeader('Cache-Control', 'public, s-maxage=86400, max-age=86400');
    sendText(res, 200, data, contentType);
  } catch {
    sendText(res, 502, 'Image proxy failed');
  }
}
