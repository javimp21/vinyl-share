import { fetchAllowedRemote, isAllowedRemoteUrl, RemoteFetchError } from '../server/audio.js';
import { getQueryString, sendText, setCors, type ApiReq, type ApiRes } from '../server/vercelHttp.js';

export default async function handler(req: ApiReq, res: ApiRes) {
  const target = getQueryString(req, 'url');
  if (!target || !isAllowedRemoteUrl(target, 'audio')) {
    sendText(res, 400, 'Invalid audio URL');
    return;
  }
  try {
    const range = typeof req.headers.range === 'string' && req.headers.range ? req.headers.range : undefined;
    const remote = await fetchAllowedRemote(target, 'audio', { range });
    setCors(res);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.statusCode = remote.status;
    res.setHeader('Content-Type', remote.contentType);
    if (remote.contentLength) res.setHeader('Content-Length', remote.contentLength);
    if (remote.contentRange) res.setHeader('Content-Range', remote.contentRange);
    if (remote.acceptRanges) res.setHeader('Accept-Ranges', remote.acceptRanges);
    res.end(remote.buffer);
  } catch (err) {
    if (err instanceof RemoteFetchError) {
      sendText(res, err.statusCode, err.message);
      return;
    }
    sendText(res, 502, 'Audio proxy failed');
  }
}
