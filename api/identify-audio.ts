import { createHash } from 'node:crypto';
import { identifyTrackFromAudio, type TrackResult } from '../server/search.js';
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
  const filename = typeof body.filename === 'string' ? body.filename : '';
  const durationSec =
    typeof body.durationSec === 'number' && Number.isFinite(body.durationSec)
      ? body.durationSec
      : undefined;
  const rawTags = body.tags && typeof body.tags === 'object' ? (body.tags as Record<string, unknown>) : {};
  const tags = {
    title: typeof rawTags.title === 'string' ? rawTags.title : undefined,
    artist: typeof rawTags.artist === 'string' ? rawTags.artist : undefined,
    album: typeof rawTags.album === 'string' ? rawTags.album : undefined,
    year:
      typeof rawTags.year === 'number' && Number.isFinite(rawTags.year)
        ? rawTags.year
        : undefined,
  };

  if (!filename.trim() && !tags.title) {
    sendJson(res, 200, { detectedTrack: null });
    return;
  }

  try {
    const identified = await identifyTrackFromAudio({ filename, tags, durationSec });
    const genericNameRe =
      /^(nota\s*de\s*voz|voice|recording|audio|track|pista|grabacion|grabaci[oó]n|untitled|sin\s*titulo|clip|test|tmp|file)[\s_-]*\d*$/i;

    let detectedTrack: (Omit<TrackResult, 'source'> & { source: 'itunes' | 'deezer' | 'local' }) | null =
      identified.track;

    if (
      !detectedTrack &&
      identified.hintTitle &&
      (Boolean(tags.title) || Boolean(identified.hintArtist) || !genericNameRe.test(identified.hintTitle))
    ) {
      const idHash = createHash('sha1')
        .update(`${filename}|${identified.hintArtist || ''}|${identified.hintTitle}`)
        .digest('hex')
        .slice(0, 12);
      detectedTrack = {
        id: `local-${idHash}`,
        title: identified.hintTitle,
        artist: identified.hintArtist || '',
        album: identified.hintAlbum || identified.hintTitle,
        coverUrl: '',
        previewUrl: '',
        releaseYear: tags.year,
        durationMs: durationSec ? Math.round(durationSec * 1000) : undefined,
        source: 'local',
      };
    }

    sendJson(res, 200, { detectedTrack });
  } catch {
    sendJson(res, 200, { detectedTrack: null });
  }
}
