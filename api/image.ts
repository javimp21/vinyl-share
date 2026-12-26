import { fetchAllowedRemote, isAllowedRemoteUrl, RemoteFetchError } from '../server/audio.js';
import { getQueryString, sendText, setCors, type ApiReq, type ApiRes } from '../server/vercelHttp.js';

export default async function handler(req: ApiReq, res: ApiRes) {
  const target = getQueryString(req, 'url');
  if (!target || !isAllowedRemoteUrl(target, 'image')) {
    sendText(res, 400, 'Invalid image URL');
    return;
  }
  try {
    const remote = await fetchAllowedRemote(target, 'image');
    setCors(res);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.setHeader('Cache-Control', 'public, s-maxage=86400, max-age=86400');
    sendText(res, 200, remote.buffer, remote.contentType);
  } catch (err) {
    if (err instanceof RemoteFetchError) {
      sendText(res, err.statusCode, err.message);
      return;
    }
    sendText(res, 502, 'Image proxy failed');
  }
}
