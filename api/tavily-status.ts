import { sendJson, type ApiReq, type ApiRes } from '../server/vercelHttp.js';

export default function handler(_req: ApiReq, res: ApiRes) {
  sendJson(res, 200, {
    configured: Boolean(process.env.TAVILY_API_KEY?.trim()),
    editable: false,
  });
}
