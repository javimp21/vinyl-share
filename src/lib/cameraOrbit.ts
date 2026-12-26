import type { EnvironmentStyle } from '../types';

export type Vec3 = [number, number, number];

const MIN_DIST = 1.15;
const MAX_DIST = 15.5;
const MIN_EL = (6 * Math.PI) / 180;
const MAX_EL = (84 * Math.PI) / 180;
const DESK_MAX_AZ = (78 * Math.PI) / 180;
const TARGET_BOUNDS = {
  x: [-1.9, 1.9] as const,
  y: [0.22, 1.85] as const,
  z: [-1.7, 1.6] as const,
};
const DAMP_RATE = 11;
const RESET_DURATION = 0.65;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function toSpherical(pos: Vec3, target: Vec3): { distance: number; elevation: number; azimuth: number } {
  const dx = pos[0] - target[0];
  const dy = pos[1] - target[1];
  const dz = pos[2] - target[2];
  const distance = Math.max(0.01, Math.hypot(dx, dy, dz));
  const elevation = Math.asin(clamp(dy / distance, -1, 1));
  const azimuth = Math.atan2(dx, dz);
  return { distance, elevation, azimuth };
}

function fromSpherical(target: Vec3, distance: number, elevation: number, azimuth: number): Vec3 {
  const cosEl = Math.cos(elevation);
  return [
    target[0] + distance * cosEl * Math.sin(azimuth),
    target[1] + distance * Math.sin(elevation),
    target[2] + distance * cosEl * Math.cos(azimuth),
  ];
}

function lerp(a: number, b: number, k: number): number {
  return a + (b - a) * k;
}

function lerp3(a: Vec3, b: Vec3, k: number): Vec3 {
  return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
}

/** Smooth damped spherical orbit / zoom / pan controller layered cleanly over automated shots. */
export class CameraOrbit {
  onActiveChange?: (active: boolean) => void;

  private active = false;
  private blend = 0;

  private target: Vec3 = [0, 0.5, 0];
  private distance = 8.7;
  private elevation = 0.6;
  private azimuth = 0;

  private curTarget: Vec3 = [0, 0.5, 0];
  private curDistance = 8.7;
  private curElevation = 0.6;
  private curAzimuth = 0;

  private lastBasePos: Vec3 = [0, 7, 11];
  private lastBaseTarget: Vec3 = [0, 0.5, 0];

  setLastBase(pos: Vec3, target: Vec3): void {
    this.lastBasePos = [...pos];
    this.lastBaseTarget = [...target];
  }

  isActive(): boolean {
    return this.active;
  }

  isEngaged(): boolean {
    return this.active || this.blend > 0.001;
  }

  private setActive(next: boolean): void {
    if (this.active === next) return;
    this.active = next;
    this.onActiveChange?.(next);
  }

  private clampAngles(env: EnvironmentStyle): void {
    this.elevation = clamp(this.elevation, MIN_EL, MAX_EL);
    if (env === 'desk') {
      this.azimuth = clamp(this.azimuth, -DESK_MAX_AZ, DESK_MAX_AZ);
    }
  }

  private clampTarget(): void {
    this.target = [
      clamp(this.target[0], TARGET_BOUNDS.x[0], TARGET_BOUNDS.x[1]),
      clamp(this.target[1], TARGET_BOUNDS.y[0], TARGET_BOUNDS.y[1]),
      clamp(this.target[2], TARGET_BOUNDS.z[0], TARGET_BOUNDS.z[1]),
    ];
  }

  private engage(env: EnvironmentStyle): void {
    if (this.active) return;
    if (this.blend <= 0.001) {
      // Starting fresh from the automated shot: snap both desired and current so there is zero jump
      const s = toSpherical(this.lastBasePos, this.lastBaseTarget);
      this.target = [...this.lastBaseTarget];
      this.curTarget = [...this.lastBaseTarget];
      this.distance = this.curDistance = clamp(s.distance, MIN_DIST, MAX_DIST);
      this.elevation = this.curElevation = clamp(s.elevation, MIN_EL, MAX_EL);
      this.azimuth = this.curAzimuth = env === 'desk' ? clamp(s.azimuth, -DESK_MAX_AZ, DESK_MAX_AZ) : s.azimuth;
      this.blend = 1;
    }
    this.setActive(true);
  }

  orbitBy(dAzimuthRad: number, dElevationRad: number, env: EnvironmentStyle): void {
    this.engage(env);
    this.azimuth += dAzimuthRad;
    this.elevation += dElevationRad;
    this.clampAngles(env);
  }

  zoomBy(logDelta: number, env: EnvironmentStyle): void {
    this.engage(env);
    this.distance = clamp(this.distance * Math.exp(logDelta), MIN_DIST, MAX_DIST);
  }

  panBy(dxScreen: number, dyScreen: number, viewportHeight: number, fovDeg: number, env: EnvironmentStyle): void {
    this.engage(env);
    const scale = (2 * this.distance * Math.tan((fovDeg * Math.PI) / 360)) / Math.max(1, viewportHeight);
    const cosAz = Math.cos(this.curAzimuth);
    const sinAz = Math.sin(this.curAzimuth);
    const cosEl = Math.cos(this.curElevation);
    const sinEl = Math.sin(this.curElevation);

    // Camera right vector (horizontal) and camera up vector
    const rightX = cosAz;
    const rightZ = -sinAz;
    const upX = -sinEl * sinAz;
    const upY = cosEl;
    const upZ = -sinEl * cosAz;

    const shiftRight = -dxScreen * scale;
    const shiftUp = dyScreen * scale;

    this.target = [
      this.target[0] + rightX * shiftRight + upX * shiftUp,
      this.target[1] + upY * shiftUp,
      this.target[2] + rightZ * shiftRight + upZ * shiftUp,
    ];
    this.clampTarget();
  }

  reset(immediate = false): void {
    if (immediate) {
      this.blend = 0;
      this.setActive(false);
      return;
    }
    if (!this.active && this.blend <= 0.001) return;
    this.setActive(false);
  }

  resolve(
    basePos: Vec3,
    baseTarget: Vec3,
    baseFov: number,
    delta: number,
    env: EnvironmentStyle,
  ): { position: Vec3; target: Vec3; fov: number } {
    this.setLastBase(basePos, baseTarget);
    const dt = Math.min(Math.max(delta, 0), 0.1);

    if (!this.isEngaged()) {
      return { position: basePos, target: baseTarget, fov: baseFov };
    }

    if (this.active) {
      this.clampAngles(env);
      this.clampTarget();
      this.blend = 1;
    } else {
      this.blend = Math.max(0, this.blend - dt / RESET_DURATION);
    }

    const k = dt > 0 ? 1 - Math.exp(-dt * DAMP_RATE) : 1;
    this.curTarget = lerp3(this.curTarget, this.target, k);
    this.curDistance = lerp(this.curDistance, this.distance, k);
    this.curElevation = lerp(this.curElevation, this.elevation, k);
    this.curAzimuth = lerp(this.curAzimuth, this.azimuth, k);

    const orbitPos = fromSpherical(this.curTarget, this.curDistance, this.curElevation, this.curAzimuth);
    const b = this.blend * this.blend * (3 - 2 * this.blend);

    return {
      position: lerp3(basePos, orbitPos, b),
      target: lerp3(baseTarget, this.curTarget, b),
      fov: baseFov,
    };
  }
}
