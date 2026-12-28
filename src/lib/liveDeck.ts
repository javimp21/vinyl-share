import type { HandPoseState, RigState } from '../types';
import {
  ARM_YAW_INNER,
  ARM_YAW_LEAD_IN,
  ARM_YAW_REST,
  OMEGA_VISUAL,
  PLATTER_POS,
  PLINTH_TOP_Y,
  sampleCamera,
  solveArmYawForGrooveRadius,
  START_BTN_POS,
  VINYL_RADIUS,
  VINYL_REST_Y,
  type Shot,
} from './timeline';

// The turntable driven by real playback instead of by the video timeline: the needle rides the
// whole song, lifts on pause, jumps when the user seeks, and the record is swapped between albums.

const LIFT = 0.088;
/** Past this angle the arm is clear of the record, so it can leave the platter */
const ARM_YAW_CLEAR = solveArmYawForGrooveRadius(VINYL_RADIUS + 0.16);
const DISC_AWAY_Y = 5.2;
const FLOOD_SECONDS = 2.1;
const DIM_SECONDS = 0.55;
const CORNERS_LIT = 0.62;

const HIDDEN_HAND: HandPoseState = {
  visible: false,
  position: [0, -20, 0],
  rotation: [0, 0, 0],
  gripAmount: 0,
  pointAmount: 0,
  fingerSpread: 0,
  opacity: 0,
};

const FRONT: Omit<Shot, 't'> = { target: [-0.02, 0.42, 0.06], distance: 8.7, elevation: 36, azimuth: 0, fov: 28 };
const FRONT_WITH_SLEEVE: Omit<Shot, 't'> = { ...FRONT, target: [-0.02, 1.2, -0.2], distance: 12.6, elevation: 31 };
const START_SHOT: Omit<Shot, 't'> = {
  target: [START_BTN_POS[0], PLINTH_TOP_Y + 0.032, START_BTN_POS[2]],
  distance: 1.25,
  elevation: 24,
  azimuth: 18,
  fov: 28,
};

// One slow lap around the deck. It ends where it starts, so it can repeat all night.
const LAP_SECONDS = 150;
const buildLap = (front: Omit<Shot, 't'>): Shot[] => [
  { t: 0, ...front },
  { t: 32, ...front, distance: front.distance * 0.94, azimuth: -17, elevation: front.elevation - 5 },
  { t: 66, target: [-0.2, 0.5, 0.02], distance: 8.2, elevation: 60, azimuth: -6, fov: 28 },
  { t: 92, target: [0.02, 0.5, 0.22], distance: 7.2, elevation: 31, azimuth: 19, fov: 28 },
  { t: 118, ...front, distance: front.distance * 0.97, azimuth: 11, elevation: front.elevation - 2 },
  { t: LAP_SECONDS, ...front },
];
const LAP = buildLap(FRONT);
const LAP_WITH_SLEEVE = buildLap(FRONT_WITH_SLEEVE);

interface DeckPlayback {
  playing: boolean;
  positionSec: number;
  durationSec: number;
  trackIndex?: number;
  trackCount?: number;
}

type DiscState = 'on' | 'leaving' | 'away' | 'arriving';

const approach = (from: number, to: number, step: number) =>
  Math.abs(to - from) <= step ? to : from + Math.sign(to - from) * step;
const ease = (x: number) => x * x * (3 - 2 * x);

export class LiveDeck {
  movingCamera = true;
  withSleeve = false;
  /** Zooms straight onto the physical START button while waiting for the first tap */
  focusStart = false;
  /** Fires when the flood of light is about to reach, or has just left, the corners of the screen */
  onLights?: (on: boolean) => void;
  /** Fires when the stylus lands on the groove (`initial = true` on the first drop after `beginStart`) */
  onNeedleDrop?: (initial: boolean) => void;
  /** Fires when the stylus lifts back off the groove */
  onNeedleLift?: () => void;

  private playback: DeckPlayback | null = null;
  private playbackAt = 0;
  private cueTrackIndex?: number;
  private cueTrackCount?: number;
  private spin = 0;
  private spinSpeed = 0;
  private armYaw = ARM_YAW_REST;
  private armLift = 0;
  private lit = 0;
  private lights = false;
  private lap = 0;
  private lapSpeed = 0;
  private sleeveMix = 0;
  private startZoom = 0;
  private pressTimer = -1;
  private holdStartCam = 0;
  private starting = false;
  private startElapsed = 0;
  private leadInHold = 0;
  private hoverPause = 0;
  private hoverDone = false;
  private wasOnGroove = false;
  private initialDropPending = false;
  private disc: DiscState = 'on';
  /** 0 = on the platter, 1 = out of the picture */
  private discOut = 0;
  private nextDisc: (() => Promise<void>) | null = null;
  private time = 0;

  /** Depresses the physical START button and holds the zoom long enough to read it */
  pressStart(): void {
    this.pressTimer = 0;
    if (this.focusStart || this.startZoom > 0.2) {
      this.holdStartCam = 0.78;
    }
  }

  /** Remembers which track inside an album to aim for before playback metadata arrives */
  setTrackContext(trackIndex?: number, trackCount?: number): void {
    this.cueTrackIndex = trackIndex;
    this.cueTrackCount = trackCount;
  }

  /** Realistic start sequence: button press -> platter spin-up -> tonearm swing -> needle drop + lead-in hold */
  beginStart(trackIndex?: number, trackCount?: number): void {
    if (trackCount !== undefined) {
      this.cueTrackIndex = trackIndex;
      this.cueTrackCount = trackCount;
    } else if (trackIndex !== undefined) {
      this.cueTrackIndex = trackIndex;
    }
    this.pressStart();
    this.starting = true;
    this.startElapsed = 0;
    this.hoverPause = 0;
    this.hoverDone = false;
    this.initialDropPending = true;
  }

  setPlayback(playback: DeckPlayback | null): void {
    this.playback = playback;
    this.playbackAt = performance.now();
    if (playback?.playing && !this.starting && this.leadInHold > 0) {
      this.leadInHold = 0;
    }
  }

  /** Takes the record away, runs `dress` while nobody can see it, and brings the new one down. */
  changeDisc(dress: () => Promise<void>): void {
    this.nextDisc = dress;
  }

  private progress(): number {
    const p = this.playback;
    if (!p || p.durationSec <= 0) return 0;
    const elapsed = p.playing ? (performance.now() - this.playbackAt) / 1000 : 0;
    return Math.min(1, Math.max(0, (p.positionSec + elapsed) / p.durationSec));
  }

  private moveDisc(dt: number): void {
    if (this.nextDisc && (this.disc === 'on' || this.disc === 'arriving')) {
      this.lights = false;
      if (this.disc === 'arriving' || this.armYaw >= ARM_YAW_CLEAR) this.disc = 'leaving';
    }
    if (this.disc === 'leaving') {
      this.discOut = approach(this.discOut, 1, dt / 0.6);
      if (this.discOut === 1) {
        this.disc = 'away';
        const dress = this.nextDisc;
        this.nextDisc = null;
        void dress?.()
          .catch(() => {})
          .then(() => {
            // Another album may have come in while this one was being painted
            this.disc = this.nextDisc ? 'leaving' : 'arriving';
          });
      }
    } else if (this.disc === 'arriving') {
      this.discOut = approach(this.discOut, 0, dt / 0.85);
      if (this.discOut === 0) this.disc = 'on';
    }
  }

  private moveArm(dt: number, armStartActive: boolean, holdActive: boolean): void {
    const playing = Boolean(this.playback?.playing) || armStartActive || holdActive;
    const overRecord = (Boolean(this.playback) || armStartActive || holdActive) && this.disc === 'on' && !this.nextDisc;
    const trackProgress = this.progress();
    const trackIndex = this.playback?.trackIndex ?? this.cueTrackIndex;
    const trackCount = this.playback?.trackCount ?? this.cueTrackCount;
    const grooveProgress =
      trackCount && trackCount > 1 && trackIndex !== undefined
        ? (Math.max(0, Math.min(trackCount - 1, trackIndex)) + trackProgress) / trackCount
        : trackProgress;
    const target = overRecord
      ? ARM_YAW_LEAD_IN + (ARM_YAW_INNER - ARM_YAW_LEAD_IN) * grooveProgress
      : ARM_YAW_REST;
    const gap = Math.abs(target - this.armYaw);
    const travelling = gap > 0.012;
    let hovering = false;
    if (this.starting && armStartActive && !travelling) {
      if (!this.hoverDone && this.armLift > LIFT * 0.75) {
        this.hoverDone = true;
        this.hoverPause = 0.22;
      }
      if (this.hoverPause > 0) {
        this.hoverPause = Math.max(0, this.hoverPause - dt);
        hovering = true;
      }
    }
    const down = !travelling && !hovering && (overRecord ? playing : true);
    const liftDur = this.starting ? 0.6 : 0.24;
    const dropDur = this.starting ? 0.85 : 0.48;

    this.armLift = approach(this.armLift, down ? 0 : LIFT, (dt * LIFT) / (down ? dropDur : liftDur));
    if (travelling) {
      if (this.armLift > LIFT * 0.8) {
        const swingSpeed = this.starting ? Math.min(0.42, 0.10 + gap * 0.58) : Math.min(0.85, 0.06 + gap * 3.2);
        this.armYaw = approach(this.armYaw, target, dt * swingSpeed);
      }
    } else {
      this.armYaw = target;
    }

    // The needle touches the groove: fire foley callback and flood the room with color
    const onGroove = overRecord && down && this.armLift < LIFT * 0.05;
    if (onGroove && !this.wasOnGroove) {
      this.lights = true;
      const isInitial = this.initialDropPending;
      this.initialDropPending = false;
      if (this.starting) {
        this.starting = false;
        this.leadInHold = 1.9;
      }
      this.onNeedleDrop?.(isInitial);
    } else if (!onGroove && this.wasOnGroove && this.armLift > LIFT * 0.25) {
      this.onNeedleLift?.();
    } else if (!this.playback && !armStartActive && !holdActive) {
      this.lights = false;
    }
    this.wasOnGroove = onGroove;
  }

  update(delta: number): RigState {
    const dt = Math.min(delta, 0.1);
    this.time += dt;
    if (this.starting) {
      this.startElapsed += dt;
    }
    if (this.leadInHold > 0) {
      this.leadInHold = Math.max(0, this.leadInHold - dt);
    }
    const armStartActive = this.starting && this.startElapsed >= 0.95;
    const spinStartActive = this.starting && this.startElapsed >= 0.25;
    const holdActive = this.leadInHold > 0;
    const playing = Boolean(this.playback?.playing) || armStartActive || holdActive;

    this.moveDisc(dt);
    this.moveArm(dt, armStartActive, holdActive);

    const turning = (Boolean(this.playback?.playing) || spinStartActive || holdActive) && this.disc === 'on' && !this.nextDisc;
    const spinTau = this.starting ? 0.85 : 0.5;
    this.spinSpeed += ((turning ? OMEGA_VISUAL : 0) - this.spinSpeed) * (1 - Math.exp(-dt / spinTau));
    this.spin += this.spinSpeed * dt;
    const wasLit = this.lit > CORNERS_LIT;
    this.lit = approach(this.lit, this.lights ? 1 : 0, dt / (this.lights ? FLOOD_SECONDS : DIM_SECONDS));
    if (this.lit > CORNERS_LIT !== wasLit) this.onLights?.(!wasLit);

    let startButtonPress = 0;
    if (this.pressTimer >= 0) {
      this.pressTimer += dt;
      if (this.pressTimer < 0.14) {
        startButtonPress = ease(this.pressTimer / 0.14);
      } else if (this.pressTimer < 0.34) {
        startButtonPress = 1;
      } else if (this.pressTimer < 0.62) {
        startButtonPress = 1 - ease((this.pressTimer - 0.34) / 0.28);
      } else {
        this.pressTimer = -1;
        startButtonPress = 0;
      }
    }

    this.holdStartCam = Math.max(0, this.holdStartCam - dt);
    const wantStartZoom = this.focusStart || this.holdStartCam > 0;
    this.startZoom = approach(
      this.startZoom,
      wantStartZoom ? 1 : 0,
      dt / (wantStartZoom ? 0.72 : 1.05),
    );

    this.lapSpeed += ((playing && this.movingCamera ? 1 : 0) - this.lapSpeed) * (1 - Math.exp(-dt / 1.6));
    this.lap = (this.lap + this.lapSpeed * dt) % LAP_SECONDS;
    this.sleeveMix = approach(this.sleeveMix, this.withSleeve ? 1 : 0, dt / 1.2);
    const lap = this.movingCamera ? this.lap : 0;
    const near = sampleCamera(LAP, lap);
    const far = sampleCamera(LAP_WITH_SLEEVE, lap);
    const mix = ease(this.sleeveMix);
    const blend = (a: [number, number, number], b: [number, number, number], k: number) =>
      a.map((v, i) => v + (b[i] - v) * k) as [number, number, number];

    const deckPos = blend(near.position, far.position, mix);
    const deckTarget = blend(near.target, far.target, mix);
    const startShot = sampleCamera([{ t: 0, ...START_SHOT }], 0);
    const zoomMix = ease(this.startZoom);
    const pressing = this.pressTimer >= 0;

    const out = this.discOut * this.discOut;
    return {
      time: this.time,
      phase: playing ? 'playing' : 'stopped',
      vinylPos: [PLATTER_POS[0], VINYL_REST_Y + out * DISC_AWAY_Y, PLATTER_POS[2]],
      vinylTilt: [0.22 * out, 0, 0.1 * out],
      vinylSpinAngle: this.spin,
      platterSpinAngle: this.spin,
      platterRpm: (this.spinSpeed / OMEGA_VISUAL) * 33.333,
      armYaw: this.armYaw,
      armLift: this.armLift,
      startButtonPress,
      btLedColor: playing || pressing || this.starting || holdActive ? 'blue' : 'red',
      btLedIntensity: playing || pressing || this.starting || holdActive ? 2.4 + Math.sin(this.time * 2.5) * 0.25 : 1.5 + Math.sin(this.time * 3) * 0.35,
      leftHand: HIDDEN_HAND,
      rightHand: HIDDEN_HAND,
      lit: this.lit,
      cameraPos: blend(deckPos, startShot.position, zoomMix),
      cameraTarget: blend(deckTarget, startShot.target, zoomMix),
      cameraFov: near.fov + (startShot.fov - near.fov) * zoomMix,
    };
  }
}
