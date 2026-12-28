import { sendJson, type ApiReq, type ApiRes } from '../server/vercelHttp.js';

export default function handler(_req: ApiReq, res: ApiRes) {
  const youtubeAudio = Boolean(
    process.env.YOUTUBE_AUDIO_WORKER_URL?.trim() && process.env.YOUTUBE_AUDIO_SECRET?.trim(),
  );
  sendJson(res, 200, {
    ok: true,
    service: 'vinyl-share-vercel',
    mode: 'vercel',
    localExport: false,
    youtubeAudio,
  });
}
