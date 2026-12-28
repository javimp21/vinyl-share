import { sendJson, type ApiReq, type ApiRes } from '../server/vercelHttp.js';

export default function handler(_req: ApiReq, res: ApiRes) {
  const workerUrl = process.env.YOUTUBE_AUDIO_WORKER_URL?.trim().replace(/\/+$/, '');
  const youtubeAudio = Boolean(workerUrl && process.env.YOUTUBE_AUDIO_SECRET?.trim());
  sendJson(res, 200, {
    ok: true,
    service: 'vinyl-share-vercel',
    mode: 'vercel',
    localExport: false,
    youtubeAudio,
    ...(youtubeAudio && workerUrl ? { workerHealthUrl: `${workerUrl}/api/health` } : {}),
  });
}
