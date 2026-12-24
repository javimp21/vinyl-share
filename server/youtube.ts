export interface SongVideo {
  id: string;
  title: string;
  channel: string;
}

const VIDEO_ID = /^[\w-]{11}$/;
const ENTITIES: Record<string, string> = { amp: '&', quot: '"', '#39': "'", lt: '<', gt: '>' };
/** YouTube sends the titles escaped for HTML */
const unescapeHtml = (text = '') => text.replace(/&(amp|quot|#39|lt|gt);/g, (_, name: string) => ENTITIES[name]);

/** Videos that may be played on other sites, best match first. */
export async function searchSongVideos(query: string): Promise<SongVideo[]> {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (!key) throw new Error('YOUTUBE_API_KEY is missing');
  const params = new URLSearchParams({
    part: 'snippet',
    q: query.slice(0, 200),
    type: 'video',
    videoEmbeddable: 'true',
    videoSyndicated: 'true',
    videoCategoryId: '10', // music
    maxResults: '10',
  });
  const res = await fetch(`https://www.googleapis.com/youtube/v3/search?${params}`, {
    headers: { 'X-Goog-Api-Key': key },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`YouTube answered ${res.status}`);
  const data = (await res.json()) as {
    items?: Array<{ id?: { videoId?: string }; snippet?: { title?: string; channelTitle?: string } }>;
  };
  return (data.items ?? [])
    .map(({ id, snippet }) => ({
      id: id?.videoId ?? '',
      title: unescapeHtml(snippet?.title),
      channel: unescapeHtml(snippet?.channelTitle),
    }))
    .filter((video) => VIDEO_ID.test(video.id));
}
