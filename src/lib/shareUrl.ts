import type { CenterLabelMode, EnvironmentStyle, SceneConfig, TrackResult, VinylConfig, VinylPattern } from '../types';

export interface SharePayload {
  query: string;
  trackId?: string;
  videoId?: string;
  title?: string;
  artist?: string;
  vinyl?: Partial<VinylConfig>;
  discogsId?: string;
  environment?: EnvironmentStyle;
  roomPick?: string;
  centerLabelMode?: CenterLabelMode;
  showSleeve?: boolean;
  dustCoverOpen?: boolean;
  mode: 'play' | 'edit';
}

const PATTERNS = new Set<VinylPattern>(['photo', 'black', 'solid', 'translucent', 'splatter', 'marble', 'split', 'swirl']);
const ENVS = new Set<EnvironmentStyle>(['color', 'desk', 'studio']);
const LABELS = new Set<CenterLabelMode>(['real', 'cover', 'black', 'white']);
const VIDEO_ID_RE = /^[\w-]{11}$/;
const HEX_RE = /^[0-9a-f]{6}$/i;

function extractDiscogsReleaseId(url?: string): string | null {
  if (!url) return null;
  const match = /discogs\.com\/(?:[a-z]{2}\/)?release\/(\d+)/i.exec(url);
  return match?.[1] ?? null;
}

export function buildShareUrl(opts: {
  track: TrackResult;
  vinylConfig: VinylConfig;
  sceneConfig: SceneConfig;
  roomPick: string | null;
  mode: 'play' | 'edit';
}): string {
  const { track, vinylConfig, sceneConfig, roomPick, mode } = opts;
  const params = new URLSearchParams();
  const q = `${track.artist} ${track.title}`.trim();
  if (q) params.set('q', q);
  if (track.id && !track.id.startsWith('local-')) params.set('tid', track.id);
  if (track.videoId) {
    params.set('yt', track.videoId);
    if (track.source === 'youtube') {
      params.set('t', track.title);
      if (track.artist) params.set('a', track.artist);
    }
  }

  const pattern = vinylConfig.pattern === 'photo' ? 'solid' : vinylConfig.pattern;
  const hex = (c: string) => c.replace('#', '').slice(0, 6);
  params.set(
    'v',
    [
      pattern,
      hex(vinylConfig.primaryColor),
      hex(vinylConfig.secondaryColor),
      hex(vinylConfig.accentColor),
      vinylConfig.translucent ? '1' : '0',
      String(vinylConfig.seed),
    ].join(','),
  );

  const dl = extractDiscogsReleaseId(vinylConfig.releaseUrl);
  if (dl) params.set('dl', dl);
  if (sceneConfig.environment !== 'color') params.set('e', sceneConfig.environment);
  if (roomPick && HEX_RE.test(roomPick.replace('#', ''))) params.set('r', roomPick.replace('#', ''));
  if (sceneConfig.centerLabelMode !== 'real') params.set('l', sceneConfig.centerLabelMode);
  if (!sceneConfig.showSleeve) params.set('sl', '0');
  if (sceneConfig.dustCoverOpen) params.set('dc', '1');
  if (mode === 'edit') params.set('m', 'edit');

  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}?${params.toString()}`;
}

export function parseShareUrl(search: string): SharePayload | null {
  const params = new URLSearchParams(search);
  // Skip Spotify OAuth callbacks
  if (params.has('code') && params.has('state')) return null;

  const q = params.get('q')?.trim() ?? '';
  const videoId = params.get('yt')?.trim();
  const validVideoId = videoId && VIDEO_ID_RE.test(videoId) ? videoId : undefined;
  if (!q && !validVideoId) return null;

  let vinyl: Partial<VinylConfig> | undefined;
  const vRaw = params.get('v');
  if (vRaw) {
    const [rawPattern, c1, c2, c3, tr, seedRaw] = vRaw.split(',');
    if (PATTERNS.has(rawPattern as VinylPattern) && HEX_RE.test(c1 ?? '') && HEX_RE.test(c2 ?? '') && HEX_RE.test(c3 ?? '')) {
      const seed = Number.parseInt(seedRaw ?? '', 10);
      vinyl = {
        pattern: rawPattern as VinylPattern,
        primaryColor: `#${c1}`,
        secondaryColor: `#${c2}`,
        accentColor: `#${c3}`,
        translucent: tr === '1',
        seed: Number.isFinite(seed) ? Math.abs(seed) : 2026,
        source: 'manual',
      };
    }
  }

  const dlRaw = params.get('dl')?.trim();
  const discogsId = dlRaw && /^\d+$/.test(dlRaw) ? dlRaw : undefined;
  const eRaw = params.get('e') as EnvironmentStyle | null;
  const rRaw = params.get('r')?.trim();
  const lRaw = params.get('l') as CenterLabelMode | null;

  return {
    query: q,
    trackId: params.get('tid')?.trim() || undefined,
    videoId: validVideoId,
    title: params.get('t')?.trim() || undefined,
    artist: params.get('a')?.trim() || undefined,
    vinyl,
    discogsId,
    environment: eRaw && ENVS.has(eRaw) ? eRaw : undefined,
    roomPick: rRaw && HEX_RE.test(rRaw) ? `#${rRaw}` : undefined,
    centerLabelMode: lRaw && LABELS.has(lRaw) ? lRaw : undefined,
    showSleeve: params.get('sl') === '0' ? false : undefined,
    dustCoverOpen: params.get('dc') === '1' ? true : undefined,
    mode: params.get('m') === 'edit' ? 'edit' : 'play',
  };
}
