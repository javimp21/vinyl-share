import { sendJson, type ApiReq, type ApiRes } from '../server/vercelHttp.js';

export default function handler(_req: ApiReq, res: ApiRes) {
  sendJson(res, 200, {
    ok: true,
    service: 'vinyl-share-vercel',
    mode: 'vercel',
    localExport: false,
  });
}
