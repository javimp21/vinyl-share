import { resolveClientAudioUrl } from './audioUrl';

const MAX_CACHE_ENTRIES = 2;
const decodedCache = new Map<string, AudioBuffer>();
const inFlightDecode = new Map<string, Promise<AudioBuffer>>();

function withAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(new DOMException('The operation was aborted.', 'AbortError'));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(new DOMException('The operation was aborted.', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

function cacheBuffer(key: string, buffer: AudioBuffer): void {
  if (decodedCache.has(key)) {
    decodedCache.delete(key);
  } else if (decodedCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = decodedCache.keys().next().value;
    if (oldest !== undefined) decodedCache.delete(oldest);
  }
  decodedCache.set(key, buffer);
}

export function getDecodedAudioBuffer(audioUrl: string, signal?: AbortSignal): Promise<AudioBuffer> {
  const resolved = resolveClientAudioUrl(audioUrl);
  const cached = decodedCache.get(resolved);
  if (cached) {
    // Refresh LRU position
    decodedCache.delete(resolved);
    decodedCache.set(resolved, cached);
    return withAbort(Promise.resolve(cached), signal);
  }

  let shared = inFlightDecode.get(resolved);
  if (!shared) {
    shared = (async () => {
      const res = await fetch(resolved);
      if (!res.ok) {
        throw new Error(`No se pudo cargar el audio para exportar (HTTP ${res.status}).`);
      }
      const arrayBuf = await res.arrayBuffer();
      const OfflineAC =
        window.OfflineAudioContext ||
        (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
          .webkitOfflineAudioContext;
      const decodeCtx = new OfflineAC(2, 1, 44100);
      const decoded = await decodeCtx.decodeAudioData(arrayBuf);
      cacheBuffer(resolved, decoded);
      return decoded;
    })().finally(() => {
      inFlightDecode.delete(resolved);
    });
    inFlightDecode.set(resolved, shared);
  }

  return withAbort(shared, signal);
}
