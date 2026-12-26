import type { AspectPreset, VideoQuality } from '../types';

interface QualitySpec {
  /** Width of the video, which is also how people name it. */
  width: number;
  name: string;
  bitrate: number;
}

export const VIDEO_QUALITIES: Record<VideoQuality, QualitySpec> = {
  light: { width: 720, name: 'Ligera', bitrate: 2_800_000 },
  high: { width: 1080, name: 'Alta', bitrate: 5_500_000 },
  max: { width: 1440, name: 'Máxima', bitrate: 11_000_000 },
};

export const AUDIO_BITRATE = 192_000;

export function exportSize(aspect: AspectPreset, quality: VideoQuality): { width: number; height: number } {
  const { width } = VIDEO_QUALITIES[quality];
  if (aspect === 'story') return { width, height: Math.round((width * 16) / 9) };
  return { width, height: aspect === 'portrait' ? (width * 5) / 4 : width };
}

export function estimateSizeMb(quality: VideoQuality, durationSec: number): number {
  return ((VIDEO_QUALITIES[quality].bitrate + AUDIO_BITRATE) * durationSec) / 8 / 1024 / 1024;
}
