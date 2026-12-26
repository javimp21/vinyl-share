import { buildIdentifiedTrackResponse } from '../server/search.js';
import { readJsonBody, sendJson, setCors, type ApiReq, type ApiRes } from '../server/vercelHttp.js';

export default async function handler(req: ApiReq, res: ApiRes) {
  if (req.method === 'OPTIONS') {
    setCors(res);
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const body = await readJsonBody(req);
  try {
    sendJson(res, 200, await buildIdentifiedTrackResponse(body));
  } catch {
    sendJson(res, 200, { detectedTrack: null });
  }
}
