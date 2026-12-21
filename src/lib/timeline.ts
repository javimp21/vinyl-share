import type {
  CameraMode,
  HandPoseState,
  RigState,
  TimelineConfig,
  TimelineMarkers,
} from '../types';

// Turntable geometry constants (1 unit = 100mm; desk surface at y = 0)
export const PLINTH_WIDTH = 4.0;
export const PLINTH_DEPTH = 3.3;
export const PLINTH_TOP_Y = 0.54;

export const PLATTER_POS: [number, number, number] = [-0.34, PLINTH_TOP_Y, -0.02];
export const PLATTER_RADIUS = 1.48;
export const SLIPMAT_RADIUS = 1.445;
export const SLIPMAT_TOP_Y = PLINTH_TOP_Y + 0.125; // 0.665

export const VINYL_RADIUS = 1.46;
export const VINYL_THICKNESS = 0.02;
export const VINYL_REST_Y = SLIPMAT_TOP_Y + 0.013; // 0.678 center of vinyl disc
export const VINYL_TOP_Y = VINYL_REST_Y + VINYL_THICKNESS / 2; // 0.688

// Button positions matching Javi's exact Black/Silver AT-LP70XBT photo
export const BT_BTN_POS: [number, number, number] = [-1.62, PLINTH_TOP_Y, 1.32];
export const SPEED_BTN_POS: [number, number, number] = [1.04, PLINTH_TOP_Y, 1.34];
export const STOP_BTN_POS: [number, number, number] = [1.32, PLINTH_TOP_Y, 1.34];
export const START_BTN_POS: [number, number, number] = [1.60, PLINTH_TOP_Y, 1.34];

// Tonearm pivot & exact effective length (pivot -> blue stylus tip)
export const ARM_PIVOT_POS: [number, number, number] = [1.26, 0.82, -0.86];
export const ARM_EFFECTIVE_LENGTH = 1.94;
export const STYLUS_LOCAL_Y = VINYL_TOP_Y - ARM_PIVOT_POS[1]; // -0.132

// Exact 2D circle-circle intersection for mathematically guaranteed groove landing
function solveArmYawForGrooveRadius(grooveR: number): number {
  const px = ARM_PIVOT_POS[0];
  const pz = ARM_PIVOT_POS[2];
  const cx = PLATTER_POS[0];
  const cz = PLATTER_POS[2];
  const L = ARM_EFFECTIVE_LENGTH;

  const vx = cx - px;
  const vz = cz - pz;
  const D = Math.hypot(vx, vz);
  const ux = vx / D;
  const uz = vz / D;

  const a = (L * L - grooveR * grooveR + D * D) / (2 * D);
  const h = Math.sqrt(Math.max(0.0001, L * L - a * a));

  // Perpendicular rotated toward front (+Z) of turntable
  const perpx = uz;
  const perpz = -ux;

  const sx = px + a * ux + h * perpx;
  const sz = pz + a * uz + h * perpz;

  // In arm local coords where +Z points forward at yaw = 0:
  // worldX = px + L * sin(yaw), worldZ = pz + L * cos(yaw)
  return Math.atan2(sx - px, sz - pz);
}

export const ARM_YAW_REST = -0.04; // rests cleanly over arm-rest clip, tip above SPEED/STOP
export const ARM_YAW_LEAD_IN = solveArmYawForGrooveRadius(1.37);
export const ARM_YAW_INNER = solveArmYawForGrooveRadius(0.76);

// Calmer, readable visual playback spin (~1 rev every 4.25s instead of dizzying 33⅓ real-time)
export const OMEGA_VISUAL = 1.48;

// Fixed timeline milestone constants
export const PLACE_END_TIME = 2.55;
export const BUTTON_PRESS_TIME = 3.85;
export const NEEDLE_DROP_TIME = 6.05;
export const RETURN_TAIL_DURATION = 3.2;
export const MIN_PLAY_DURATION = 6;
export const MAX_PLAY_DURATION = 600;

// Fraction of the groove span (lead-in -> inner groove) the stylus travels for a clip.
// Short clips creep gently (~12-15%); full songs (180s+) sweep ~85% of the record side.
function grooveSweepFraction(playDuration: number): number {
  const minFrac = 0.12;
  const maxFrac = 0.85;
  const k = clamp01((playDuration - 15) / (180 - 15));
  // Ease so mid-length clips progress naturally rather than linearly
  const shaped = 1 - Math.pow(1 - k, 1.6);
  const shortBoost = playDuration < 15 ? (playDuration / 15) : 1;
  return (minFrac + (maxFrac - minFrac) * shaped) * shortBoost;
}

export function getTimelineMarkers(cfg: TimelineConfig): TimelineMarkers {
  const playDuration = Math.max(MIN_PLAY_DURATION, Math.min(MAX_PLAY_DURATION, cfg.playDuration || 14));
  const needleLiftTime = NEEDLE_DROP_TIME + playDuration;
  return {
    placeEndTime: PLACE_END_TIME,
    buttonPressTime: BUTTON_PRESS_TIME,
    needleDropTime: NEEDLE_DROP_TIME,
    needleLiftTime,
    totalDuration: needleLiftTime + RETURN_TAIL_DURATION,
  };
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function seg(t: number, start: number, end: number): number {
  if (end <= start) return t >= end ? 1 : 0;
  return clamp01((t - start) / (end - start));
}

function lerp(a: number, b: number, k: number): number {
  return a + (b - a) * k;
}

function lerp3(
  a: [number, number, number],
  b: [number, number, number],
  k: number,
): [number, number, number] {
  return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
}

function smoothstep(x: number): number {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
}

function smootherstep(x: number): number {
  const t = clamp01(x);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function easeOutCubic(x: number): number {
  const t = clamp01(x);
  return 1 - Math.pow(1 - t, 3);
}

function easeInOutQuad(x: number): number {
  const t = clamp01(x);
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

// Analytical angular position for smooth belt-drive ramp-up and coast-down
function computePlatterAngle(
  t: number,
  spinStart: number,
  spinFull: number,
  slowStart: number,
  slowEnd: number,
): { angle: number; rpm: number } {
  const W = OMEGA_VISUAL;
  const rampUpDur = spinFull - spinStart;
  const rampDownDur = slowEnd - slowStart;

  if (t <= spinStart) {
    return { angle: 0, rpm: 0 };
  }
  if (t < spinFull) {
    const u = (t - spinStart) / rampUpDur;
    // speed(u) = W * smoothstep(u); integral of 3u^2 - 2u^3 is u^3 - 0.5*u^4
    const angle = W * rampUpDur * (u * u * u - 0.5 * u * u * u * u);
    return { angle, rpm: 33.333 * smoothstep(u) };
  }

  const angleAtFull = W * rampUpDur * 0.5;
  if (t <= slowStart) {
    return { angle: angleAtFull + W * (t - spinFull), rpm: 33.333 };
  }

  const angleAtSlow = angleAtFull + W * (slowStart - spinFull);
  if (t < slowEnd) {
    const u = (t - slowStart) / rampDownDur;
    // speed(u) = W * (1 - smoothstep(u)); integral is u - (u^3 - 0.5*u^4)
    const angle = angleAtSlow + W * rampDownDur * (u - (u * u * u - 0.5 * u * u * u * u));
    return { angle, rpm: 33.333 * (1 - smoothstep(u)) };
  }

  return { angle: angleAtSlow + W * rampDownDur * 0.5, rpm: 0 };
}

export function computeRigState(
  rawTime: number,
  cfg: TimelineConfig,
  cameraMode: CameraMode = 'dynamic',
): RigState {
  const m = getTimelineMarkers(cfg);
  const t = Math.max(0, Math.min(m.totalDuration, rawTime));

  // 1. Vinyl placement position & subtle natural tilt while hands carry it
  const restPos: [number, number, number] = [PLATTER_POS[0], VINYL_REST_Y, PLATTER_POS[2]];
  const enterPos: [number, number, number] = [PLATTER_POS[0] - 0.15, 2.35, 2.95];
  const hoverPos: [number, number, number] = [PLATTER_POS[0], 1.56, PLATTER_POS[2] + 0.04];

  let vinylPos: [number, number, number] = [...restPos];
  let vinylTilt: [number, number, number] = [0, 0, 0];

  if (t < 1.55) {
    const k = smootherstep(seg(t, 0.0, 1.55));
    vinylPos = lerp3(enterPos, hoverPos, k);
    vinylTilt = [lerp(0.28, 0.03, k), lerp(-0.08, 0, k), lerp(-0.04, 0, k)];
  } else if (t < PLACE_END_TIME) {
    const k = easeInOutQuad(seg(t, 1.55, PLACE_END_TIME));
    // Gentle drop easing with micro-pause near spindle alignment
    const dropK = smootherstep(seg(t, 1.55, 2.48));
    vinylPos = [
      lerp(hoverPos[0], restPos[0], k),
      lerp(hoverPos[1], restPos[1], dropK),
      lerp(hoverPos[2], restPos[2], k),
    ];
    vinylTilt = [lerp(0.03, 0, k), 0, 0];
  }

  // 2. Platter & Vinyl spin (belt-drive starts ~0.08s after START button press)
  const spin = computePlatterAngle(
    t,
    BUTTON_PRESS_TIME + 0.08,
    BUTTON_PRESS_TIME + 1.9,
    m.needleLiftTime + 1.25,
    m.totalDuration - 0.25,
  );

  // 3. START button press depth
  let startButtonPress = 0;
  if (t >= 3.68 && t <= 4.10) {
    if (t < BUTTON_PRESS_TIME) {
      startButtonPress = smoothstep(seg(t, 3.68, BUTTON_PRESS_TIME));
    } else {
      startButtonPress = 1 - smoothstep(seg(t, BUTTON_PRESS_TIME, 4.10));
    }
  }

  // 4. Automatic tonearm choreography (tracks slowly inward across the groove during playback)
  const playSpan = m.needleLiftTime - m.needleDropTime;
  const yawAtLift = lerp(ARM_YAW_LEAD_IN, ARM_YAW_INNER, grooveSweepFraction(playSpan));
  let armYaw = ARM_YAW_REST;
  let armLift = 0;

  if (t >= 4.15 && t < 4.50) {
    armLift = 0.088 * smoothstep(seg(t, 4.15, 4.50));
  } else if (t >= 4.50 && t < 5.55) {
    armLift = 0.088;
    armYaw = lerp(ARM_YAW_REST, ARM_YAW_LEAD_IN, smootherstep(seg(t, 4.50, 5.55)));
  } else if (t >= 5.55 && t < NEEDLE_DROP_TIME) {
    armYaw = ARM_YAW_LEAD_IN;
    armLift = 0.088 * (1 - smootherstep(seg(t, 5.55, NEEDLE_DROP_TIME)));
  } else if (t >= NEEDLE_DROP_TIME && t < m.needleLiftTime) {
    // Constant groove pitch => near-linear inward travel; tiny ease-in avoids a velocity kink at drop
    const u = seg(t, NEEDLE_DROP_TIME, m.needleLiftTime);
    const easeIn = Math.min(1, playSpan / 2.5);
    const raw = u < 0.04 ? lerp(u, (u * u) / 0.08, easeIn) : u - 0.02 * easeIn;
    armYaw = lerp(ARM_YAW_LEAD_IN, yawAtLift, clamp01(raw / (1 - 0.02 * easeIn)));
    armLift = 0;
  } else if (t >= m.needleLiftTime && t < m.needleLiftTime + 0.45) {
    armYaw = yawAtLift;
    armLift = 0.09 * smoothstep(seg(t, m.needleLiftTime, m.needleLiftTime + 0.45));
  } else if (t >= m.needleLiftTime + 0.45 && t < m.needleLiftTime + 1.85) {
    armYaw = lerp(yawAtLift, ARM_YAW_REST, smootherstep(seg(t, m.needleLiftTime + 0.45, m.needleLiftTime + 1.85)));
    armLift = 0.09;
  } else if (t >= m.needleLiftTime + 1.85 && t < m.needleLiftTime + 2.35) {
    armYaw = ARM_YAW_REST;
    armLift = 0.09 * (1 - smootherstep(seg(t, m.needleLiftTime + 1.85, m.needleLiftTime + 2.35)));
  }

  // 5. Bluetooth LED (switches from red standby to glowing blue while playing)
  const btLedColor: 'red' | 'blue' = t >= BUTTON_PRESS_TIME && t < m.totalDuration - 0.5 ? 'blue' : 'red';
  const btLedIntensity =
    btLedColor === 'blue' ? 2.4 + Math.sin(t * 2.5) * 0.25 : 1.5 + Math.sin(t * 3.0) * 0.35;

  // 6. Realistic Skinned Hands — edge-flush oblique L-grip (zero overlap onto vinyl surface)
  // Left hand cradles upper-left edge (~210°); right hand cradles lower-right edge (~65°).
  // gripR = VINYL_RADIUS + 0.27 & y = vinylPos[1] - 0.07 seats thumb & index pads strictly at the vertical edge.
  const thetaL = (210 * Math.PI) / 180;
  const thetaR = (65 * Math.PI) / 180;
  const gripR = VINYL_RADIUS + 0.27;

  const leftEdge: [number, number, number] = [
    vinylPos[0] + gripR * Math.cos(thetaL),
    vinylPos[1] - 0.07,
    vinylPos[2] + gripR * Math.sin(thetaL),
  ];
  const rightEdge: [number, number, number] = [
    vinylPos[0] + gripR * Math.cos(thetaR),
    vinylPos[1] - 0.07,
    vinylPos[2] + gripR * Math.sin(thetaR),
  ];

  // For right GLB hand pointing (pointAmount=1), index-finger-tip relative to WEB_MID sits near
  // (+0.15, -0.075, -0.895). With gentle wrist pitch (-0.10 rad around X), offset root so fingertip
  // lands dead-center on START_BTN_POS (1.60, 0.584, 1.34) while palm stays safely forward at z=2.23.
  const leftOff: [number, number, number] = [-3.25, 1.45, -1.15];
  const rightAboveBtn: [number, number, number] = [
    START_BTN_POS[0] - 0.15,
    START_BTN_POS[1] + 0.36,
    START_BTN_POS[2] + 0.89,
  ];
  const rightPressBtn: [number, number, number] = [
    START_BTN_POS[0] - 0.15,
    START_BTN_POS[1] + 0.22,
    START_BTN_POS[2] + 0.89,
  ];
  const rightOff: [number, number, number] = [2.95, 1.35, 3.85];

  let leftHand: HandPoseState = {
    visible: false,
    position: [...leftOff],
    rotation: [0.03, -1.12, 0.03],
    gripAmount: 1.0,
    pointAmount: 0,
    fingerSpread: 0.1,
    opacity: 0,
  };

  let rightHand: HandPoseState = {
    visible: false,
    position: [...rightOff],
    rotation: [0.03, -0.52, -0.03],
    gripAmount: 1.0,
    pointAmount: 0,
    fingerSpread: 0.1,
    opacity: 0,
  };

  if (t <= PLACE_END_TIME) {
    leftHand = {
      visible: true,
      position: leftEdge,
      rotation: [vinylTilt[0] + 0.03, -1.12, 0.03],
      gripAmount: 1.0,
      pointAmount: 0,
      fingerSpread: 0.1,
      opacity: smoothstep(seg(t, 0.0, 0.22)),
    };
    rightHand = {
      visible: true,
      position: rightEdge,
      rotation: [vinylTilt[0] + 0.03, -0.52, -0.03],
      gripAmount: 1.0,
      pointAmount: 0,
      fingerSpread: 0.1,
      opacity: smoothstep(seg(t, 0.0, 0.22)),
    };
  } else {
    // Left hand lifts gently upward and slides out upper-left clear of the open dust cover
    if (t < 3.45) {
      const rel = smoothstep(seg(t, PLACE_END_TIME, 2.86));
      const exit = smootherstep(seg(t, 2.75, 3.45));
      const releasePos: [number, number, number] = [
        restPos[0] + gripR * Math.cos(thetaL) - 0.22 * rel,
        restPos[1] - 0.07 + 0.54 * rel,
        restPos[2] + gripR * Math.sin(thetaL) - 0.10 * rel,
      ];
      leftHand = {
        visible: true,
        position: lerp3(releasePos, leftOff, exit),
        rotation: [lerp(0.03, -0.10, exit), lerp(-1.12, -1.25, exit), lerp(0.03, -0.04, exit)],
        gripAmount: lerp(1.0, 0.08, rel),
        pointAmount: 0,
        fingerSpread: lerp(0.1, 0.25, rel),
        opacity: 1 - smoothstep(seg(t, 3.15, 3.45)),
      };
    }

    // Right hand lifts UP (+0.62) & FORWARD (+0.42) completely clear of resting stylus,
    // sweeps through high front arc (1.05, 1.28, 2.02), then descends onto START button.
    const midArc: [number, number, number] = [1.05, 1.28, 2.02];
    if (t < 3.05) {
      const rel = smoothstep(seg(t, PLACE_END_TIME, 2.90));
      const startMove = smootherstep(seg(t, 2.72, 3.05));
      const releasePos: [number, number, number] = [
        restPos[0] + gripR * Math.cos(thetaR) + 0.12 * rel,
        restPos[1] - 0.07 + 0.62 * rel,
        restPos[2] + gripR * Math.sin(thetaR) + 0.42 * rel,
      ];
      rightHand = {
        visible: true,
        position: lerp3(releasePos, midArc, startMove),
        rotation: [lerp(0.03, -0.06, startMove), lerp(-0.52, 0.02, startMove), lerp(-0.03, 0.0, startMove)],
        gripAmount: lerp(1.0, 0.12, rel),
        pointAmount: lerp(0, 0.45, startMove),
        fingerSpread: lerp(0.1, 0.14, rel),
        opacity: 1,
      };
    } else if (t < 3.62) {
      const k = smootherstep(seg(t, 3.05, 3.62));
      rightHand = {
        visible: true,
        position: [
          lerp(midArc[0], rightAboveBtn[0], k),
          lerp(midArc[1], rightAboveBtn[1], k) + Math.sin(k * Math.PI) * 0.14,
          lerp(midArc[2], rightAboveBtn[2], k),
        ],
        rotation: [lerp(-0.06, -0.10, k), lerp(0.02, 0.02, k), lerp(0.0, 0.0, k)],
        gripAmount: 0.12,
        pointAmount: lerp(0.45, 1.0, k),
        fingerSpread: 0.04,
        opacity: 1,
      };
    } else if (t < 4.16) {
      let pressK = 0;
      if (t < BUTTON_PRESS_TIME) {
        pressK = smoothstep(seg(t, 3.62, BUTTON_PRESS_TIME));
      } else {
        pressK = 1 - smoothstep(seg(t, BUTTON_PRESS_TIME, 4.16));
      }
      rightHand = {
        visible: true,
        position: lerp3(rightAboveBtn, rightPressBtn, pressK),
        rotation: [-0.10, 0.02, 0.0],
        gripAmount: 0.08,
        pointAmount: 1.0,
        fingerSpread: 0.02,
        opacity: 1,
      };
    } else if (t < 4.95) {
      const exit = smootherstep(seg(t, 4.16, 4.95));
      rightHand = {
        visible: true,
        position: lerp3(rightAboveBtn, rightOff, exit),
        rotation: [lerp(-0.10, -0.16, exit), lerp(0.02, 0.35, exit), lerp(0.0, 0.12, exit)],
        gripAmount: lerp(0.08, 0.18, exit),
        pointAmount: lerp(1.0, 0.12, exit),
        fingerSpread: lerp(0.02, 0.18, exit),
        opacity: 1 - smoothstep(seg(t, 4.62, 4.95)),
      };
    }
  }

  // 7. Phase label
  let phase: RigState['phase'] = 'stopped';
  if (t < 0.7) phase = 'entering';
  else if (t < PLACE_END_TIME) phase = 'placing';
  else if (t < 4.15) phase = 'pressing';
  else if (t < NEEDLE_DROP_TIME) phase = 'starting';
  else if (t < m.needleLiftTime) phase = 'playing';
  else if (t < m.totalDuration - 0.15) phase = 'returning';

  // 8. Camera framing (guaranteed to fit 4.00 x 3.30 AT-LP70XBT nicely in 1:1 and 4:5!)
  const heroPos: [number, number, number] = [0.0, 5.15, 4.15];
  const heroTarget: [number, number, number] = [0.0, 0.56, 0.02];
  let cameraPos: [number, number, number] = [...heroPos];
  let cameraTarget: [number, number, number] = [...heroTarget];
  let cameraFov = 38;

  if (cameraMode === 'dynamic') {
    const startGlide = smootherstep(seg(t, 3.0, 5.8));
    const closeFocus = smootherstep(seg(t, NEEDLE_DROP_TIME, NEEDLE_DROP_TIME + 3.8));
    const returnGlide = smootherstep(seg(t, m.needleLiftTime - 0.5, m.totalDuration));

    const playStartPos: [number, number, number] = [0.85, 4.35, 3.95];
    const playStartTarget: [number, number, number] = [0.10, 0.58, 0.05];

    const playClosePos: [number, number, number] = [-0.65, 3.55, 3.65];
    const playCloseTarget: [number, number, number] = [-0.08, 0.65, 0.08];

    cameraPos = lerp3(heroPos, playStartPos, startGlide);
    cameraTarget = lerp3(heroTarget, playStartTarget, startGlide);

    // Subtle slow cinematic sweep during playback
    const gentleOrbit = Math.sin(seg(t, NEEDLE_DROP_TIME, m.needleLiftTime) * Math.PI) * 0.45;
    cameraPos = lerp3(cameraPos, playClosePos, closeFocus * 0.85);
    cameraTarget = lerp3(cameraTarget, playCloseTarget, closeFocus * 0.85);
    cameraPos[0] += gentleOrbit * 0.28;

    // Ease back to full hero shot for return-to-rest finale
    cameraPos = lerp3(cameraPos, heroPos, easeOutCubic(returnGlide));
    cameraTarget = lerp3(cameraTarget, heroTarget, easeOutCubic(returnGlide));
    cameraFov = 38 - closeFocus * 2.2 * (1 - returnGlide);
  }

  return {
    time: t,
    phase,
    vinylPos,
    vinylTilt,
    vinylSpinAngle: spin.angle,
    platterSpinAngle: spin.angle,
    platterRpm: spin.rpm,
    armYaw,
    armLift,
    startButtonPress,
    btLedColor,
    btLedIntensity,
    leftHand,
    rightHand,
    cameraPos,
    cameraTarget,
    cameraFov,
  };
}
