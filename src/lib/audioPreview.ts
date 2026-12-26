// Lightweight Web Audio preview engine synced to timeline playback.
// Adds soft button click + needle drop thump + warm subtle vinyl crackle.

export class LiveAudioController {
  private ctx: AudioContext | null = null;
  private musicEl: HTMLAudioElement | null = null;
  private musicSource: MediaElementAudioSourceNode | null = null;
  private musicGain: GainNode | null = null;
  private crackleSource: AudioBufferSourceNode | null = null;
  private crackleGain: GainNode | null = null;
  private currentUrl = '';
  private muted = false;
  private audioDuration = 29.5;
  private onDurationChange?: (durationSec: number) => void;
  private lastButtonFired = false;
  private lastDropFired = false;
  private lastLiftFired = false;

  public setOnDurationChange(cb?: (durationSec: number) => void) {
    this.onDurationChange = cb;
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public setMuted(m: boolean) {
    this.muted = m;
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.setTargetAtTime(m ? 0 : 0.85, this.ctx.currentTime, 0.04);
    }
    if (this.crackleGain && this.ctx) {
      this.crackleGain.gain.setTargetAtTime(m ? 0 : 0.06, this.ctx.currentTime, 0.04);
    }
  }

  public unlock() {
    this.ensureContext();
  }

  private releaseMusicElement() {
    if (this.musicSource) {
      try {
        this.musicSource.disconnect();
      } catch {
        // ignore
      }
      this.musicSource = null;
    }
    if (this.musicGain) {
      try {
        this.musicGain.disconnect();
      } catch {
        // ignore
      }
      this.musicGain = null;
    }
    if (this.musicEl) {
      this.musicEl.pause();
      this.musicEl.removeAttribute('src');
      this.musicEl.load();
      this.musicEl = null;
    }
  }

  public loadTrack(previewUrl: string) {
    if (previewUrl === this.currentUrl) return;
    this.currentUrl = previewUrl;
    this.audioDuration = 29.5;
    this.stopMusic();
    this.releaseMusicElement();

    if (!previewUrl) return;
    const proxied =
      previewUrl.startsWith('/') ||
      previewUrl.startsWith('data:') ||
      previewUrl.startsWith('blob:')
        ? previewUrl
        : `/api/audio?url=${encodeURIComponent(previewUrl)}`;

    const el = new Audio(proxied);
    el.crossOrigin = 'anonymous';
    el.preload = 'metadata';
    el.volume = 1;
    el.setAttribute('playsinline', '');
    el.addEventListener('loadedmetadata', () => {
      if (el === this.musicEl && Number.isFinite(el.duration) && el.duration > 1) {
        this.audioDuration = el.duration;
        this.onDurationChange?.(el.duration);
      }
    });
    this.musicEl = el;
  }

  private ensureMusicNodes() {
    const ctx = this.ensureContext();
    if (!ctx || !this.musicEl || this.musicSource) return;
    try {
      this.musicSource = ctx.createMediaElementSource(this.musicEl);
      this.musicGain = ctx.createGain();
      this.musicGain.gain.value = this.muted ? 0 : 0;
      this.musicSource.connect(this.musicGain).connect(ctx.destination);
    } catch {
      // Fallback: leave element disconnected if already created
    }
  }

  private triggerClick(pitchHz: number, gainPeak: number) {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(pitchHz, now);
    osc.frequency.exponentialRampToValueAtTime(pitchHz * 0.35, now + 0.04);
    g.gain.setValueAtTime(gainPeak, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  private triggerNeedleDrop() {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(84, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  private startCrackle() {
    if (this.crackleSource) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const len = ctx.sampleRate * 3;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const n = Math.random() * 2 - 1;
      lp = lp * 0.88 + n * 0.12;
      let v = lp * 0.12;
      if (Math.random() < 0.00045) {
        v += (Math.random() * 2 - 1) * 0.65;
      }
      data[i] = v;
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = this.muted ? 0 : 0.07;
    src.connect(gain).connect(ctx.destination);
    src.start();
    this.crackleSource = src;
    this.crackleGain = gain;
  }

  private stopCrackle() {
    if (this.crackleSource) {
      try {
        this.crackleSource.stop();
        this.crackleSource.disconnect();
      } catch {
        // ignore
      }
      this.crackleSource = null;
      this.crackleGain = null;
    }
  }

  public stopMusic() {
    this.stopCrackle();
    if (this.musicEl) {
      this.musicEl.pause();
    }
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
    }
  }

  public resetTriggers() {
    this.lastButtonFired = false;
    this.lastDropFired = false;
    this.lastLiftFired = false;
  }

  public sync(
    t: number,
    isPlaying: boolean,
    opts: {
      buttonPressTime: number;
      needleDropTime: number;
      needleLiftTime: number;
      audioStartOffset: number;
    },
  ) {
    if (!isPlaying) {
      this.stopMusic();
      return;
    }

    this.ensureContext();

    const resetThreshold = Math.max(
      0.1,
      opts.buttonPressTime >= 0 ? opts.buttonPressTime - 0.1 : opts.needleDropTime - 0.1,
    );
    if (t < resetThreshold) {
      this.lastButtonFired = false;
      this.lastDropFired = false;
      this.lastLiftFired = false;
    }

    if (
      opts.buttonPressTime >= 0 &&
      !this.lastButtonFired &&
      t >= opts.buttonPressTime &&
      t < opts.buttonPressTime + 0.25
    ) {
      this.lastButtonFired = true;
      this.triggerClick(620, 0.14);
    }

    if (!this.lastDropFired && t >= opts.needleDropTime && t < opts.needleDropTime + 0.3) {
      this.lastDropFired = true;
      this.triggerNeedleDrop();
    }

    if (!this.lastLiftFired && t >= opts.needleLiftTime && t < opts.needleLiftTime + 0.3) {
      this.lastLiftFired = true;
      this.triggerClick(260, 0.08);
    }

    const inGroove = t >= opts.needleDropTime && t < opts.needleLiftTime;
    if (inGroove) {
      this.startCrackle();
      if (this.musicEl) {
        this.ensureMusicNodes();
        const safeEnd = Math.max(0.5, this.audioDuration - 0.15);
        const desiredAudioTime = Math.max(0, opts.audioStartOffset + (t - opts.needleDropTime));
        const reachedEof = desiredAudioTime >= safeEnd || this.musicEl.ended;

        if (reachedEof) {
          if (this.musicGain && this.ctx) {
            this.musicGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
          }
          if (!this.musicEl.paused) {
            this.musicEl.pause();
          }
        } else {
          if (this.musicEl.paused) {
            this.musicEl.currentTime = desiredAudioTime;
            void this.musicEl.play().catch(() => {});
          } else if (Math.abs(this.musicEl.currentTime - desiredAudioTime) > 0.38) {
            this.musicEl.currentTime = desiredAudioTime;
          }
          if (this.musicGain && this.ctx) {
            const effectiveEndT = Math.min(
              opts.needleLiftTime,
              opts.needleDropTime + Math.max(0.5, safeEnd - opts.audioStartOffset),
            );
            const playProgress = t - opts.needleDropTime;
            const remaining = effectiveEndT - t;
            let env = 1;
            if (playProgress < 0.35) env = playProgress / 0.35;
            else if (remaining < 1.2) env = Math.max(0, remaining / 1.2);
            const target = this.muted ? 0 : 0.85 * env;
            this.musicGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.05);
          }
        }
      }
    } else {
      this.stopCrackle();
      if (this.musicEl && !this.musicEl.paused) {
        this.musicEl.pause();
      }
      if (this.musicGain && this.ctx) {
        this.musicGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      }
    }
  }

  public dispose() {
    this.stopMusic();
    this.releaseMusicElement();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
