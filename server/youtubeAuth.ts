import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const HEX_SHA256_RE = /^[0-9a-f]{64}$/i;
const MAX_TOKEN_TTL_MS = 60 * 60 * 1000;
export const DEFAULT_TOKEN_TTL_MS = 20 * 60 * 1000;

export function signYoutubeAudioToken(videoId: string, expMs: number, secret: string): string {
  return createHmac('sha256', secret).update(`${videoId}.${expMs}`).digest('hex');
}

export function verifyYoutubeAudioToken(
  videoId: string,
  expRaw: string,
  sigRaw: string,
  secret: string,
  nowMs = Date.now(),
): boolean {
  if (!secret || !HEX_SHA256_RE.test(sigRaw)) return false;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp <= nowMs || exp > nowMs + MAX_TOKEN_TTL_MS) return false;
  const expected = signYoutubeAudioToken(videoId, exp, secret);
  const a = Buffer.from(sigRaw, 'hex');
  const b = Buffer.from(expected, 'hex');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function verifyBearerSecret(authHeader: string | undefined, secret: string): boolean {
  if (!secret || !authHeader || !authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7).trim();
  if (!token) return false;
  const a = createHash('sha256').update(token).digest();
  const b = createHash('sha256').update(secret).digest();
  return timingSafeEqual(a, b);
}
