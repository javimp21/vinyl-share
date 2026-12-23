import { isAllowedRemoteUrl } from '../server/audio.js';
import { getQueryString, sendText, setCors, type ApiReq, type ApiRes } from '../server/vercelHttp.js';

export default async function handler(req: ApiReq, res: ApiRes) {
  const target = getQueryString(req, 'url');
  if (!target || !isAllowedRemoteUrl(target)) {
    sendText(res, 400, 'Invalid audio URL');
    return;
  }
  try {
    const headers: Record<string, string> = {
      'User-Agent': 'VinylShareATLP70XBT/1.0',
    };
    const range = req.headers.range;
    if (typeof range === 'string' && range) {
      headers.Range = range;
    }
    const upstream = await fetch(target, { headers });
    if (!upstream.ok && upstream.status !== 206) {
      sendText(res, upstream.status, 'Audio fetch failed');
      return;
    }
    setCors(res);
    res.statusCode = upstream.status;
    for (const key of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const val = upstream.headers.get(key);
      if (val) res.setHeader(key, val);
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.end(buf);
  } catch {
    sendText(res, 502, 'Audio proxy failed');
  }
}
