// Client-side stereo turntable foley + music mixer mirroring server/audio.ts.
// Produces normalized Float32Array stereo channels ready for WebCodecs AudioEncoder.
import { getDecodedAudioBuffer } from './audioDecodeCache';

export interface ClientMixOptions {
  audioUrl: string | null;
  audioStartOffset: number;
  playDuration: number;
  buttonPressTime: number;
  needleDropTime: number;
  needleLiftTime: number;
  totalDuration: number;
  sampleRate?: number;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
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

function generateFoleyChannels(
  totalSamples: number,
  sampleRate: number,
  opts: { buttonPressTime: number; needleDropTime: number; needleLiftTime: number },
): { foleyL: Float32Array; foleyR: Float32Array } {
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);
  const rand = seededRand(702419);

  // Subtle physical START button mechanical click
  if (opts.buttonPressTime >= 0) {
    addClick(left, right, sampleRate, opts.buttonPressTime, 0.22, 620, rand);
    addClick(left, right, sampleRate, opts.buttonPressTime + 0.065, 0.08, 420, rand);
  }

  // Gentle soft vinyl placement brush when disc touches felt mat (1.33s before START)
  if (opts.buttonPressTime > 2.8) {
    const settleStart = Math.floor((opts.buttonPressTime - 1.33) * sampleRate);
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

  return { foleyL: left, foleyR: right };
}

function softLimit(v: number): number {
  if (v > 0.95) return 0.95;
  if (v < -0.95) return -0.95;
  return v;
}

export async function renderMixedStereoAudio(
  opts: ClientMixOptions,
): Promise<{ left: Float32Array; right: Float32Array; sampleRate: number }> {
  const sampleRate = opts.sampleRate ?? 44100;
  const totalSamples = Math.max(sampleRate, Math.ceil(opts.totalDuration * sampleRate));
  const { foleyL, foleyR } = generateFoleyChannels(totalSamples, sampleRate, opts);

  const outL = new Float32Array(totalSamples);
  const outR = new Float32Array(totalSamples);

  for (let i = 0; i < totalSamples; i++) {
    outL[i] = softLimit(foleyL[i] * 0.9);
    outR[i] = softLimit(foleyR[i] * 0.9);
  }

  if (!opts.audioUrl) {
    return { left: outL, right: outR, sampleRate };
  }

  const decoded = await getDecodedAudioBuffer(opts.audioUrl);

  const realDur = decoded.duration;
  const startSec = Math.min(Math.max(0, opts.audioStartOffset), Math.max(0, realDur - 1.0));
  const effectivePlayDur = Math.min(opts.playDuration, Math.max(0.5, realDur - startSec));
  const fadeInDur = Math.min(0.35, effectivePlayDur * 0.25);
  const fadeOutDur = Math.min(1.35, effectivePlayDur * 0.5);
  const fadeOutStart = Math.max(fadeInDur, effectivePlayDur - fadeOutDur);

  // Fast path: when decoded sampleRate already matches target, mix directly without OfflineAudioContext
  if (decoded.sampleRate === sampleRate) {
    const srcL = decoded.getChannelData(0);
    const srcR = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : srcL;
    const dstStart = Math.max(0, Math.floor(opts.needleDropTime * sampleRate));
    const srcStart = Math.max(0, Math.floor(startSec * sampleRate));
    const copyLen = Math.min(
      Math.floor(effectivePlayDur * sampleRate),
      totalSamples - dstStart,
      srcL.length - srcStart,
    );
    const fadeInSamples = Math.max(1, fadeInDur * sampleRate);
    const fadeOutStartSample = fadeOutStart * sampleRate;
    const fadeOutSamples = Math.max(1, fadeOutDur * sampleRate);

    for (let i = 0; i < copyLen; i++) {
      let env = 0.88;
      if (i < fadeInSamples) {
        env = 0.88 * (i / fadeInSamples);
      } else if (i >= fadeOutStartSample) {
        env = 0.88 * Math.max(0, 1 - (i - fadeOutStartSample) / fadeOutSamples);
      }
      const di = dstStart + i;
      const si = srcStart + i;
      outL[di] = softLimit(srcL[si] * env + foleyL[di] * 0.9);
      outR[di] = softLimit(srcR[si] * env + foleyR[di] * 0.9);
    }

    return { left: outL, right: outR, sampleRate };
  }

  // Fallback: resample/render music segment cleanly to target sampleRate via OfflineAudioContext
  const OfflineAC =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  const musicRenderCtx = new OfflineAC(2, totalSamples, sampleRate);
  const src = musicRenderCtx.createBufferSource();
  src.buffer = decoded;
  const gain = musicRenderCtx.createGain();

  gain.gain.setValueAtTime(0, opts.needleDropTime);
  gain.gain.linearRampToValueAtTime(0.88, opts.needleDropTime + fadeInDur);
  gain.gain.setValueAtTime(0.88, opts.needleDropTime + fadeOutStart);
  gain.gain.linearRampToValueAtTime(0, opts.needleDropTime + effectivePlayDur);

  src.connect(gain).connect(musicRenderCtx.destination);
  src.start(opts.needleDropTime, startSec, effectivePlayDur);

  const renderedMusic = await musicRenderCtx.startRendering();
  const musicL = renderedMusic.getChannelData(0);
  const musicR = renderedMusic.numberOfChannels > 1 ? renderedMusic.getChannelData(1) : musicL;

  for (let i = 0; i < totalSamples; i++) {
    outL[i] = softLimit(musicL[i] + foleyL[i] * 0.9);
    outR[i] = softLimit(musicR[i] + foleyR[i] * 0.9);
  }

  return { left: outL, right: outR, sampleRate };
}
