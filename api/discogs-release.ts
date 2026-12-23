import { lookupDiscogsReleaseById } from '../server/discogs.js';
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
  const input = typeof body.url === 'string' ? body.url : '';
  if (!input.trim()) {
    sendJson(res, 400, { error: 'Falta URL o ID de Discogs.' });
    return;
  }
  const suggestion = await lookupDiscogsReleaseById(input, true);
  sendJson(res, 200, suggestion);
}
