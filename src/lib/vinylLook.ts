import type { TrackResult, VinylConfig, VinylSuggestion } from '../types';
import type { CoverPalette } from './palette';

export const seedFor = (id: string) =>
  Math.abs(id.split('').reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) | 0, 7));

export async function fetchVinylSuggestion(
  track: Pick<TrackResult, 'artist' | 'album' | 'title'>,
): Promise<VinylSuggestion | null> {
  const params = new URLSearchParams({ artist: track.artist, album: track.album, title: track.title });
  const res = await fetch(`/api/vinyl-info?${params}`);
  return res.ok ? ((await res.json()) as VinylSuggestion) : null;
}

/** The record as it was really pressed, or null if the lookup does not say enough to paint it. */
export function vinylFromSuggestion(
  suggestion: VinylSuggestion | null,
  palette: CoverPalette | null,
  seed: number,
): VinylConfig | null {
  if (!suggestion?.foundRealVinyl || !suggestion.pattern || !suggestion.colors?.length) return null;
  const [c1, c2, c3] = suggestion.colors;
  return {
    pattern: suggestion.pattern,
    primaryColor: c1,
    secondaryColor: c2 || palette?.secondary || '#1f2228',
    accentColor: c3 || palette?.accent || '#f0ebe2',
    translucent: Boolean(suggestion.translucent || suggestion.pattern === 'translucent'),
    seed,
    source: suggestion.source,
    pressingNote: suggestion.pressingNote,
    releaseUrl: suggestion.releaseUrl,
    fullPhotoUrl: suggestion.fullPhotoUrl,
    discCrop: suggestion.discCrop,
    labelCrop: suggestion.labelCrop,
    photoKind: suggestion.photoKind,
  };
}
