import { createHash } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

export function isAllowedRemoteUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    return false;
  }
  return true;
}

export async function downloadPreviewAudio(url: string, cacheDir: string): Promise<string> {
  if (!isAllowedRemoteUrl(url)) {
    throw new Error('URL de audio no permitida.');
  }
  await mkdir(cacheDir, { recursive: true });
  const hash = createHash('sha1').update(url).digest('hex').slice(0, 16);
  const ext = url.toLowerCase().includes('.mp3') ? '.mp3' : '.m4a';
  const target = join(cacheDir, `${hash}${ext}`);
  if (existsSync(target)) {
    return target;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'VinylShareATLP70XBT/1.0' },
    });
    if (!res.ok) {
      throw new Error(`No se pudo descargar el audio (HTTP ${res.status})`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    await writeFile(target, buf);
    return target;
  } finally {
    clearTimeout(timer);
  }
}

export interface FoleyOptions {
  totalDuration: number;
  buttonPressTime: number;
  needleDropTime: number;
  needleLiftTime: number;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

function clampSample(v: number): number {
  if (v > 0.98) return 0.98;
  if (v < -0.98) return -0.98;
  return v;
}

function addClick(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  timeSec: number,
  gain: number,
  pitchHz: number,
  rand: () => number,
) {
  const start = Math.floor(timeSec * sampleRate);
  const len = Math.floor(sampleRate * 0.045);
  for (let i = 0; i < len; i++) {
    const idx = start + i;
    if (idx < 0 || idx >= left.length) continue;
    const t = i / sampleRate;
    const env = Math.exp(-t * 145);
    const body = Math.sin(2 * Math.PI * pitchHz * t) * 0.65;
    const transient = (rand() * 2 - 1) * Math.exp(-t * 420) * 0.6;
    const sample = (body + transient) * env * gain;
    left[idx] += sample;
    right[idx] += sample * 0.96;
  }
}

export async function generateTurntableFoleyWav(
  outPath: string,
  opts: FoleyOptions,
): Promise<string> {
  const sampleRate = 44100;
  const totalSamples = Math.max(sampleRate, Math.ceil((opts.totalDuration + 0.15) * sampleRate));
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);
  const rand = seededRand(702419);

  // Subtle physical START button mechanical click
  addClick(left, right, sampleRate, opts.buttonPressTime, 0.22, 620, rand);
  addClick(left, right, sampleRate, opts.buttonPressTime + 0.065, 0.08, 420, rand);

  // Gentle soft vinyl placement brush when disc touches felt mat (~2.55s)
  if (opts.buttonPressTime > 2.8) {
    const settleStart = Math.floor(2.52 * sampleRate);
    const settleLen = Math.floor(0.11 * sampleRate);
    let lp = 0;
    for (let i = 0; i < settleLen; i++) {
      const idx = settleStart + i;
      if (idx < 0 || idx >= totalSamples) continue;
      const t = i / settleLen;
      const env = Math.sin(t * Math.PI) * 0.055;
      lp = lp * 0.85 + (rand() * 2 - 1) * 0.15;
      left[idx] += lp * env;
      right[idx] += lp * env * 0.98;
    }
  }

  // Warm stylus drop thump + micro click
  const dropStart = Math.floor(opts.needleDropTime * sampleRate);
  const dropLen = Math.floor(sampleRate * 0.22);
  for (let i = 0; i < dropLen; i++) {
    const idx = dropStart + i;
    if (idx < 0 || idx >= totalSamples) continue;
    const t = i / sampleRate;
    const thump = Math.sin(2 * Math.PI * (76 - t * 65) * t) * Math.exp(-t * 28) * 0.22;
    const tip = (rand() * 2 - 1) * Math.exp(-t * 360) * 0.14;
    left[idx] += thump + tip;
    right[idx] += thump + tip * 0.92;
  }

  // Cozy low-level vinyl surface warmth & sparse dust crackles while stylus rides groove
  const crackleStart = Math.floor((opts.needleDropTime - 0.05) * sampleRate);
  const crackleEnd = Math.min(totalSamples, Math.floor((opts.needleLiftTime + 0.25) * sampleRate));
  let lpL = 0;
  let lpR = 0;
  for (let i = Math.max(0, crackleStart); i < crackleEnd; i++) {
    const t = i / sampleRate;
    let fade = 1;
    if (t < opts.needleDropTime + 0.18) {
      fade = Math.max(0, (t - (opts.needleDropTime - 0.05)) / 0.23);
    } else if (t > opts.needleLiftTime) {
      fade = Math.max(0, 1 - (t - opts.needleLiftTime) / 0.25);
    }
    const nL = rand() * 2 - 1;
    const nR = rand() * 2 - 1;
    lpL = lpL * 0.88 + nL * 0.12;
    lpR = lpR * 0.88 + nR * 0.12;
    const warmth = 0.018 * fade;
    left[i] += lpL * warmth;
    right[i] += lpR * warmth;

    // Sparse gentle dust pops
    if (rand() < 0.00028) {
      const popAmp = (0.045 + rand() * 0.075) * fade;
      const pan = 0.35 + rand() * 0.65;
      const popLen = Math.floor(14 + rand() * 28);
      for (let k = 0; k < popLen && i + k < crackleEnd; k++) {
        const e = Math.exp(-k / 7);
        const s = (k === 0 ? 1 : rand() * 2 - 1) * e * popAmp;
        left[i + k] += s * pan;
        right[i + k] += s * (1.2 - pan);
      }
    }
  }

  // Soft mechanical arm lift + return click
  addClick(left, right, sampleRate, opts.needleLiftTime, 0.11, 240, rand);
  addClick(left, right, sampleRate, opts.needleLiftTime + 1.95, 0.09, 340, rand);

  // Encode 16-bit PCM stereo WAV
  const numChannels = 2;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = totalSamples * blockAlign;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(byteRate, 28);
  buffer.writeUInt16LE(blockAlign, 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  let offset = 44;
  for (let i = 0; i < totalSamples; i++) {
    const sL = Math.round(clampSample(left[i]) * 32767);
    const sR = Math.round(clampSample(right[i]) * 32767);
    buffer.writeInt16LE(sL, offset);
    buffer.writeInt16LE(sR, offset + 2);
    offset += 4;
  }

  await writeFile(outPath, buffer);
  return outPath;
}

export interface MixOptions {
  previewPath: string | null;
  foleyPath: string;
  outPath: string;
  audioStartOffset: number;
  playDuration: number;
  needleDropTime: number;
  totalDuration: number;
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn('ffmpeg', args, { windowsHide: true });
    let stderr = '';
    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    proc.on('error', (err) => reject(err));
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg audio mix failed (code ${code}): ${stderr.slice(-500)}`));
    });
  });
}

export interface AudioMetadata {
  durationSec: number;
  title?: string;
  artist?: string;
  album?: string;
  year?: number;
  hasEmbeddedCover: boolean;
}

export function probeAudioMetadata(filePath: string): Promise<AudioMetadata> {
  return new Promise((resolve) => {
    const proc = spawn(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration:format_tags:stream=codec_type:stream_disposition=attached_pic:stream_tags',
        '-of',
        'json',
        filePath,
      ],
      { windowsHide: true },
    );
    let out = '';
    proc.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
    });
    proc.on('error', () => resolve({ durationSec: 29.5, hasEmbeddedCover: false }));
    proc.on('close', (code) => {
      if (code !== 0 || !out.trim()) {
        resolve({ durationSec: 29.5, hasEmbeddedCover: false });
        return;
      }
      try {
        const parsed = JSON.parse(out) as {
          format?: { duration?: string; tags?: Record<string, string> };
          streams?: Array<{
            codec_type?: string;
            disposition?: { attached_pic?: number };
            tags?: Record<string, string>;
          }>;
        };
        const rawDur = Number.parseFloat(parsed.format?.duration ?? '');
        const durationSec = Number.isFinite(rawDur) && rawDur > 0.5 ? rawDur : 29.5;
        const streams = parsed.streams ?? [];
        const hasEmbeddedCover = streams.some((s) => s.disposition?.attached_pic === 1);
        const audioStream = streams.find((s) => s.codec_type === 'audio');

        const mergedTags: Record<string, string> = {};
        const addTags = (tags?: Record<string, string>) => {
          if (!tags) return;
          for (const [k, v] of Object.entries(tags)) {
            const lk = k.toLowerCase();
            if (typeof v === 'string' && v.trim() && !mergedTags[lk]) {
              mergedTags[lk] = v.trim();
            }
          }
        };
        addTags(parsed.format?.tags);
        addTags(audioStream?.tags);

        const rawYear = mergedTags.date || mergedTags.year || mergedTags.tyer || '';
        const yearMatch = rawYear.match(/\b(19|20)\d{2}\b/);
        const year = yearMatch ? Number(yearMatch[0]) : undefined;

        resolve({
          durationSec,
          title: mergedTags.title || undefined,
          artist: mergedTags.artist || mergedTags.album_artist || mergedTags.albumartist || undefined,
          album: mergedTags.album || undefined,
          year: year && year > 1900 ? year : undefined,
          hasEmbeddedCover,
        });
      } catch {
        resolve({ durationSec: 29.5, hasEmbeddedCover: false });
      }
    });
  });
}

export function extractEmbeddedCover(audioPath: string, outPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const proc = spawn(
      'ffmpeg',
      ['-y', '-v', 'error', '-i', audioPath, '-map', '0:v:0', '-frames:v', '1', '-q:v', '3', outPath],
      { windowsHide: true },
    );
    proc.on('error', () => resolve(false));
    proc.on('close', (code) => {
      if (code !== 0 || !existsSync(outPath)) {
        resolve(false);
        return;
      }
      try {
        resolve(statSync(outPath).size > 100);
      } catch {
        resolve(false);
      }
    });
  });
}

export function probeAudioDuration(filePath: string): Promise<number> {
  return new Promise((resolve) => {
    const proc = spawn(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        filePath,
      ],
      { windowsHide: true },
    );
    let out = '';
    proc.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
    });
    proc.on('error', () => resolve(29.5));
    proc.on('close', (code) => {
      const parsed = Number.parseFloat(out.trim());
      if (code === 0 && Number.isFinite(parsed) && parsed > 0.5) {
        resolve(parsed);
      } else {
        resolve(29.5);
      }
    });
  });
}

export async function buildMasterAudio(opts: MixOptions): Promise<string> {
  if (!opts.previewPath) {
    return opts.foleyPath;
  }

  const realDur = await probeAudioDuration(opts.previewPath);
  const startSec = Math.min(Math.max(0, opts.audioStartOffset), Math.max(0, realDur - 1.0));
  const effectivePlayDur = Math.min(opts.playDuration, Math.max(0.5, realDur - startSec));
  const delayMs = Math.max(0, Math.round(opts.needleDropTime * 1000));
  const fadeOutStart = Math.max(0.25, effectivePlayDur - 1.35);
  const filterComplex = [
    `[0:a]atrim=start=${startSec.toFixed(3)}:duration=${effectivePlayDur.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.35,afade=t=out:st=${fadeOutStart.toFixed(3)}:d=1.35,volume=0.88,adelay=${delayMs}|${delayMs},apad=whole_dur=${opts.totalDuration.toFixed(3)}[music]`,
    `[1:a]atrim=start=0:duration=${opts.totalDuration.toFixed(3)},asetpts=PTS-STARTPTS,volume=0.90[foley]`,
    `[music][foley]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[out]`,
  ].join(';');

  await runFfmpeg([
    '-y',
    '-i',
    opts.previewPath,
    '-i',
    opts.foleyPath,
    '-filter_complex',
    filterComplex,
    '-map',
    '[out]',
    '-ar',
    '44100',
    '-ac',
    '2',
    '-c:a',
    'pcm_s16le',
    opts.outPath,
  ]);

  return opts.outPath;
}
