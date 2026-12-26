// Lightweight Web Audio mechanical SFX for live turntable playback (no external assets).

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
    null
  );
}

class TurntableFoley {
  private ctx: AudioContext | null = null;

  private ensureContext(): AudioContext | null {
    const Ctor = getAudioContextCtor();
    if (!Ctor) return null;
    if (!this.ctx) {
      try {
        this.ctx = new Ctor();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public unlock(): void {
    this.ensureContext();
  }

  private playNoiseBurst(
    ctx: AudioContext,
    startTime: number,
    durationSec: number,
    freqHz: number,
    q: number,
    gainPeak: number,
    type: BiquadFilterType = 'bandpass',
  ): void {
    const samples = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buf = ctx.createBuffer(1, samples, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < samples; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freqHz, startTime);
    filter.Q.setValueAtTime(q, startTime);

    const g = ctx.createGain();
    g.gain.setValueAtTime(gainPeak, startTime);
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    src.connect(filter).connect(g).connect(ctx.destination);
    src.start(startTime);
    src.stop(startTime + durationSec + 0.01);
  }

  /** Two-part mechanical AT-LP70XBT START button click + subtle spring release. */
  public playButtonClick(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;

      // Downstroke transient + plastic/switch body
      this.playNoiseBurst(ctx, now, 0.022, 1800, 2.2, 0.16, 'bandpass');
      const downOsc = ctx.createOscillator();
      const downGain = ctx.createGain();
      downOsc.type = 'triangle';
      downOsc.frequency.setValueAtTime(540, now);
      downOsc.frequency.exponentialRampToValueAtTime(190, now + 0.04);
      downGain.gain.setValueAtTime(0.14, now);
      downGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
      downOsc.connect(downGain).connect(ctx.destination);
      downOsc.start(now);
      downOsc.stop(now + 0.05);

      // Subtle spring release clack
      const rel = now + 0.08;
      this.playNoiseBurst(ctx, rel, 0.016, 1500, 2.4, 0.07, 'bandpass');
      const relOsc = ctx.createOscillator();
      const relGain = ctx.createGain();
      relOsc.type = 'triangle';
      relOsc.frequency.setValueAtTime(380, rel);
      relOsc.frequency.exponentialRampToValueAtTime(160, rel + 0.03);
      relGain.gain.setValueAtTime(0.065, rel);
      relGain.gain.exponentialRampToValueAtTime(0.0001, rel + 0.035);
      relOsc.connect(relGain).connect(ctx.destination);
      relOsc.start(rel);
      relOsc.stop(rel + 0.04);
    } catch {
      // ignore audio failures silently
    }
  }

  /** Stylus landing thump + contact tick, plus warm lead-in vinyl crackle on initial drop. */
  public playNeedleDrop(withLeadIn = true): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;

      // Cartridge body thump
      const thump = ctx.createOscillator();
      const thumpGain = ctx.createGain();
      thump.type = 'sine';
      thump.frequency.setValueAtTime(86, now);
      thump.frequency.exponentialRampToValueAtTime(36, now + 0.19);
      thumpGain.gain.setValueAtTime(withLeadIn ? 0.26 : 0.13, now);
      thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.21);
      thump.connect(thumpGain).connect(ctx.destination);
      thump.start(now);
      thump.stop(now + 0.22);

      // Diamond tip contact tick
      this.playNoiseBurst(ctx, now, 0.028, 2400, 1.8, withLeadIn ? 0.11 : 0.05, 'bandpass');

      if (!withLeadIn) return;

      // Warm ~0.95s lead-in groove hiss + sparse dust pops fading out as the track starts
      const dur = 0.95;
      const len = Math.floor(ctx.sampleRate * dur);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      let lp = 0;
      const popCount = 3 + Math.floor(Math.random() * 3);
      const popPositions = new Set<number>();
      for (let p = 0; p < popCount; p++) {
        popPositions.add(Math.floor(ctx.sampleRate * (0.09 + Math.random() * 0.62)));
      }
      for (let i = 0; i < len; i++) {
        const n = Math.random() * 2 - 1;
        lp = lp * 0.88 + n * 0.12;
        data[i] = lp * 0.18;
      }
      for (const pos of popPositions) {
        const popAmp = 0.14 + Math.random() * 0.16;
        const popLen = 18 + Math.floor(Math.random() * 24);
        for (let k = 0; k < popLen && pos + k < len; k++) {
          data[pos + k] += (k === 0 ? 1 : Math.random() * 2 - 1) * Math.exp(-k / 6) * popAmp;
        }
      }

      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.55, now + 0.06);
      gain.gain.setValueAtTime(0.55, now + 0.56);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      src.connect(gain).connect(ctx.destination);
      src.start(now);
      src.stop(now + dur + 0.02);
    } catch {
      // ignore audio failures silently
    }
  }

  /** Gentle mechanical lift tick when the tonearm raises off the groove. */
  public playNeedleLift(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(290, now);
      osc.frequency.exponentialRampToValueAtTime(140, now + 0.05);
      g.gain.setValueAtTime(0.06, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
      osc.connect(g).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.06);
      this.playNoiseBurst(ctx, now, 0.03, 3200, 1.2, 0.03, 'highpass');
    } catch {
      // ignore audio failures silently
    }
  }
}

export const turntableFoley = new TurntableFoley();
