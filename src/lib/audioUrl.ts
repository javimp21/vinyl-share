const PROXIED_AUDIO_HOST_SUFFIXES = ['mzstatic.com', 'itunes.apple.com', 'dzcdn.net'];

export function resolveClientAudioUrl(url: string): string {
  if (!url || url.startsWith('/') || url.startsWith('blob:') || url.startsWith('data:')) {
    return url;
  }
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const shouldProxy = PROXIED_AUDIO_HOST_SUFFIXES.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`),
    );
    return shouldProxy ? `/api/audio?url=${encodeURIComponent(url)}` : url;
  } catch {
    return url;
  }
}
