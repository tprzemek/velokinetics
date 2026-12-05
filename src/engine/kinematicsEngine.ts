import type {
  ActiveSide,
  ExerciseOrMobilityId,
  FacingDir,
  GymSeriesPoint,
  GymSetSummary,
  HealthStatus,
  Landmark2D,
  Point2D,
  RepSummary,
} from '../types/biomechanics';
import {
  POSE_LANDMARKS,
  angle2D,
  clamp,
  detectActiveSide,
  getSideIndices,
  mean,
  median,
  measureAnthropometricSegments,
} from './geometry';
import type { CoachingFeedback } from './exerciseRules';

export const GRAVITY_MS2 = 9.80665;
export const LEG_PRESS_SLED_SIN = Math.SQRT1_2; // sin(45 deg) = 0.70710678
export const CM_PER_PX_MIN = 0.05;
export const CM_PER_PX_MAX = 1.5;
export const HEEL_TO_EAR_STATURE_FRACTION = 0.936;
export const ANKLE_TO_SHOULDER_STATURE_FRACTION = 0.778;
export const LIMB_SUM_STATURE_FRACTION = 0.779; // 0.246 shin + 0.245 thigh + 0.288 torso
export const MAX_SAVED_SERIES_POINTS = 120;

export const EFFECTIVE_BODY_MASS_FACTOR: Record<ExerciseOrMobilityId, number> = {
  rdl: 0.62,
  squat_back: 0.86,
  squat_goblet: 0.86,
  split_squat: 0.84,
  step_up: 0.9,
  leg_press: 0.15,
  ohp_front: 0.12,
  ohp_side: 0.12,
  mob_hamstring: 0.5,
  mob_hip_flexion: 0.5,
  mob_ankle: 0.5,
  mob_thoracic: 0.5,
};

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

export function getEffectiveMassKg(
  exerciseId: ExerciseOrMobilityId,
  bodyWeightKg: number,
  externalLoadKg: number
): number {
  const bw = Number.isFinite(bodyWeightKg) && bodyWeightKg > 0 ? bodyWeightKg : 72;
  const ext = Number.isFinite(externalLoadKg) && externalLoadKg > 0 ? externalLoadKg : 0;
  const kBody = EFFECTIVE_BODY_MASS_FACTOR[exerciseId] ?? 0.5;
  return ext + kBody * bw;
}

export function getGravityInclineSin(exerciseId: ExerciseOrMobilityId): number {
  return exerciseId === 'leg_press' ? LEG_PRESS_SLED_SIN : 1.0;
}

// ============================================================================
// Auto Anthropometric & Manual 2-Point Calibration
// ============================================================================

export interface CalibrationEstimate {
  cmPerPx: number;
  method: 'heel_to_ear' | 'ankle_to_shoulder' | 'limb_sum' | 'fallback' | 'manual';
  sampleCount: number;
}

function isLandmarkVisible(lm: Landmark2D | undefined, minVis = 0.45): boolean {
  return (
    lm !== undefined &&
    Number.isFinite(lm.x) &&
    Number.isFinite(lm.y) &&
    Number.isFinite(lm.visibility) &&
    lm.visibility >= minVis
  );
}

function isUprightStandingFrame(
  landmarks: readonly Landmark2D[],
  width: number,
  height: number,
  side: ActiveSide
): boolean {
  const idx = getSideIndices(side);
  if (
    !isLandmarkVisible(landmarks[idx.shoulder]) ||
    !isLandmarkVisible(landmarks[idx.hip]) ||
    !isLandmarkVisible(landmarks[idx.knee]) ||
    !isLandmarkVisible(landmarks[idx.ankle])
  ) {
    return false;
  }
  const hipDeg = angle2D(
    landmarks[idx.shoulder],
    landmarks[idx.hip],
    landmarks[idx.knee],
    width,
    height
  );
  const kneeDeg = angle2D(
    landmarks[idx.hip],
    landmarks[idx.knee],
    landmarks[idx.ankle],
    width,
    height
  );
  return hipDeg !== null && kneeDeg !== null && hipDeg > 160 && kneeDeg > 160;
}

export function calibrateCmPerPxFromLandmarks(
  frames: readonly (readonly Landmark2D[])[],
  frameWidth: number,
  frameHeight: number,
  heightCm: number,
  side?: ActiveSide
): CalibrationEstimate {
  const safeHeight = Number.isFinite(heightCm) && heightCm > 50 ? heightCm : 178;
  const safeW = Number.isFinite(frameWidth) && frameWidth > 0 ? frameWidth : 720;
  const safeH = Number.isFinite(frameHeight) && frameHeight > 0 ? frameHeight : 1280;

  if (!Array.isArray(frames) || frames.length === 0) {
    return {
      cmPerPx: clamp(safeHeight / Math.max(safeH * 0.7, 1), CM_PER_PX_MIN, CM_PER_PX_MAX),
      method: 'fallback',
      sampleCount: 0,
    };
  }

  const heelToEarSamples: number[] = [];
  const ankleToShoulderSamples: number[] = [];
  const limbSumSamples: number[] = [];

  for (let i = 0; i < frames.length; i += 1) {
    const lms = frames[i];
    if (!Array.isArray(lms) || lms.length < 33) continue;
    const activeSide = side ?? detectActiveSide(lms);
    const idx = getSideIndices(activeSide);
    const segs = measureAnthropometricSegments(lms, safeW, safeH, activeSide);

    const upright = isUprightStandingFrame(lms, safeW, safeH, activeSide);
    if (upright && heelToEarSamples.length < 15) {
      if (
        isLandmarkVisible(lms[idx.heel]) &&
        isLandmarkVisible(lms[idx.ear]) &&
        segs.heelToEarPx >= 40
      ) {
        heelToEarSamples.push(segs.heelToEarPx);
      }
    }
    if (upright && ankleToShoulderSamples.length < 15) {
      if (
        isLandmarkVisible(lms[idx.ankle]) &&
        isLandmarkVisible(lms[idx.shoulder]) &&
        segs.ankleToShoulderPx >= 35
      ) {
        ankleToShoulderSamples.push(segs.ankleToShoulderPx);
      }
    }

    if (
      limbSumSamples.length < 30 &&
      isLandmarkVisible(lms[idx.ankle]) &&
      isLandmarkVisible(lms[idx.knee]) &&
      isLandmarkVisible(lms[idx.hip]) &&
      isLandmarkVisible(lms[idx.shoulder])
    ) {
      const limbSum = segs.shinPx + segs.thighPx + segs.torsoPx;
      if (limbSum >= 40) {
        limbSumSamples.push(limbSum);
      }
    }
  }

  if (heelToEarSamples.length > 0) {
    const px = median(heelToEarSamples);
    return {
      cmPerPx: clamp(
        (HEEL_TO_EAR_STATURE_FRACTION * safeHeight) / Math.max(px, 1e-4),
        CM_PER_PX_MIN,
        CM_PER_PX_MAX
      ),
      method: 'heel_to_ear',
      sampleCount: heelToEarSamples.length,
    };
  }

  if (ankleToShoulderSamples.length > 0) {
    const px = median(ankleToShoulderSamples);
    return {
      cmPerPx: clamp(
        (ANKLE_TO_SHOULDER_STATURE_FRACTION * safeHeight) / Math.max(px, 1e-4),
        CM_PER_PX_MIN,
        CM_PER_PX_MAX
      ),
      method: 'ankle_to_shoulder',
      sampleCount: ankleToShoulderSamples.length,
    };
  }

  if (limbSumSamples.length > 0) {
    const px = median(limbSumSamples);
    return {
      cmPerPx: clamp(
        (LIMB_SUM_STATURE_FRACTION * safeHeight) / Math.max(px, 1e-4),
        CM_PER_PX_MIN,
        CM_PER_PX_MAX
      ),
      method: 'limb_sum',
      sampleCount: limbSumSamples.length,
    };
  }

  return {
    cmPerPx: clamp(safeHeight / Math.max(safeH * 0.7, 1), CM_PER_PX_MIN, CM_PER_PX_MAX),
    method: 'fallback',
    sampleCount: 0,
  };
}

export function calibrateManualTwoPoint(
  pointA: Point2D,
  pointB: Point2D,
  frameWidth: number,
  frameHeight: number,
  referenceCm: number
): number | null {
  if (
    !Number.isFinite(pointA.x) ||
    !Number.isFinite(pointA.y) ||
    !Number.isFinite(pointB.x) ||
    !Number.isFinite(pointB.y) ||
    !Number.isFinite(frameWidth) ||
    !Number.isFinite(frameHeight) ||
    !Number.isFinite(referenceCm) ||
    frameWidth <= 0 ||
    frameHeight <= 0 ||
    referenceCm <= 0
  ) {
    return null;
  }
  const distPx = Math.hypot(
    (pointB.x - pointA.x) * frameWidth,
    (pointB.y - pointA.y) * frameHeight
  );
  if (!Number.isFinite(distPx) || distPx < 4) {
    return null;
  }
  return clamp(referenceCm / distPx, CM_PER_PX_MIN, CM_PER_PX_MAX);
}

export class AutoCalibrator {
  private heightCm: number;
  private manualOverride: number | null = null;
  private heelToEarSamples: number[] = [];
  private ankleToShoulderSamples: number[] = [];
  private limbSumSamples: number[] = [];
  private lastEstimate: CalibrationEstimate;

  constructor(heightCm: number) {
    this.heightCm = Number.isFinite(heightCm) && heightCm > 50 ? heightCm : 178;
    this.lastEstimate = {
      cmPerPx: clamp(this.heightCm / 896, CM_PER_PX_MIN, CM_PER_PX_MAX),
      method: 'fallback',
      sampleCount: 0,
    };
  }

  setHeightCm(heightCm: number): void {
    if (Number.isFinite(heightCm) && heightCm > 50) {
      this.heightCm = heightCm;
      this.recomputeEstimate(1280);
    }
  }

  setManualOverride(cmPerPx: number | null): void {
    if (cmPerPx !== null && Number.isFinite(cmPerPx) && cmPerPx > 0) {
      this.manualOverride = clamp(cmPerPx, CM_PER_PX_MIN, CM_PER_PX_MAX);
      this.lastEstimate = {
        cmPerPx: this.manualOverride,
        method: 'manual',
        sampleCount: 1,
      };
    } else {
      this.manualOverride = null;
      this.recomputeEstimate(1280);
    }
  }

  private recomputeEstimate(frameHeight: number): void {
    if (this.manualOverride !== null) {
      this.lastEstimate = {
        cmPerPx: this.manualOverride,
        method: 'manual',
        sampleCount: 1,
      };
      return;
    }
    if (this.heelToEarSamples.length > 0) {
      this.lastEstimate = {
        cmPerPx: clamp(
          (HEEL_TO_EAR_STATURE_FRACTION * this.heightCm) / median(this.heelToEarSamples),
          CM_PER_PX_MIN,
          CM_PER_PX_MAX
        ),
        method: 'heel_to_ear',
        sampleCount: this.heelToEarSamples.length,
      };
      return;
    }
    if (this.ankleToShoulderSamples.length > 0) {
      this.lastEstimate = {
        cmPerPx: clamp(
          (ANKLE_TO_SHOULDER_STATURE_FRACTION * this.heightCm) /
            median(this.ankleToShoulderSamples),
          CM_PER_PX_MIN,
          CM_PER_PX_MAX
        ),
        method: 'ankle_to_shoulder',
        sampleCount: this.ankleToShoulderSamples.length,
      };
      return;
    }
    if (this.limbSumSamples.length > 0) {
      this.lastEstimate = {
        cmPerPx: clamp(
          (LIMB_SUM_STATURE_FRACTION * this.heightCm) / median(this.limbSumSamples),
          CM_PER_PX_MIN,
          CM_PER_PX_MAX
        ),
        method: 'limb_sum',
        sampleCount: this.limbSumSamples.length,
      };
      return;
    }
    this.lastEstimate = {
      cmPerPx: clamp(
        this.heightCm / Math.max(frameHeight * 0.7, 1),
        CM_PER_PX_MIN,
        CM_PER_PX_MAX
      ),
      method: 'fallback',
      sampleCount: 0,
    };
  }

  pushFrame(
    landmarks: readonly Landmark2D[],
    frameWidth: number,
    frameHeight: number,
    side: ActiveSide,
    isUpright: boolean
  ): CalibrationEstimate {
    if (this.manualOverride !== null) {
      return this.lastEstimate;
    }
    if (Array.isArray(landmarks) && landmarks.length >= 33 && frameWidth > 0 && frameHeight > 0) {
      const idx = getSideIndices(side);
      const segs = measureAnthropometricSegments(landmarks, frameWidth, frameHeight, side);

      if (isUpright) {
        if (
          isLandmarkVisible(landmarks[idx.heel]) &&
          isLandmarkVisible(landmarks[idx.ear]) &&
          segs.heelToEarPx >= 40
        ) {
          this.heelToEarSamples.push(segs.heelToEarPx);
          if (this.heelToEarSamples.length > 15) this.heelToEarSamples.shift();
        }
        if (
          isLandmarkVisible(landmarks[idx.ankle]) &&
          isLandmarkVisible(landmarks[idx.shoulder]) &&
          segs.ankleToShoulderPx >= 35
        ) {
          this.ankleToShoulderSamples.push(segs.ankleToShoulderPx);
          if (this.ankleToShoulderSamples.length > 15) this.ankleToShoulderSamples.shift();
        }
      }

      if (
        isLandmarkVisible(landmarks[idx.ankle]) &&
        isLandmarkVisible(landmarks[idx.knee]) &&
        isLandmarkVisible(landmarks[idx.hip]) &&
        isLandmarkVisible(landmarks[idx.shoulder])
      ) {
        const sum = segs.shinPx + segs.thighPx + segs.torsoPx;
        if (sum >= 40) {
          this.limbSumSamples.push(sum);
          if (this.limbSumSamples.length > 15) this.limbSumSamples.shift();
        }
      }
      this.recomputeEstimate(frameHeight);
    }
    return this.lastEstimate;
  }

  getEstimate(): CalibrationEstimate {
    return this.lastEstimate;
  }

  reset(): void {
    this.heelToEarSamples = [];
    this.ankleToShoulderSamples = [];
    this.limbSumSamples = [];
    this.recomputeEstimate(1280);
  }
}

// ============================================================================
// Displacement, 5-Point Smoothed Velocity, Acceleration & Power
// ============================================================================

export function extractLoadPointNorm(
  landmarks: readonly Landmark2D[],
  exerciseId: ExerciseOrMobilityId,
  activeSide: ActiveSide,
  minVisibility = 0.45
): Point2D | null {
  if (!Array.isArray(landmarks) || landmarks.length < 33) return null;

  if (exerciseId === 'ohp_front') {
    const lW = landmarks[POSE_LANDMARKS.LEFT_WRIST];
    const rW = landmarks[POSE_LANDMARKS.RIGHT_WRIST];
    const lOk = isLandmarkVisible(lW, minVisibility);
    const rOk = isLandmarkVisible(rW, minVisibility);
    if (lOk && rOk) {
      return { x: 0.5 * (lW.x + rW.x), y: 0.5 * (lW.y + rW.y) };
    }
    if (lOk) return { x: lW.x, y: lW.y };
    if (rOk) return { x: rW.x, y: rW.y };
    return null;
  }

  const idx = getSideIndices(activeSide);
  if (exerciseId === 'leg_press') {
    const ank = landmarks[idx.ankle];
    if (isLandmarkVisible(ank, minVisibility)) {
      return { x: ank.x, y: ank.y };
    }
    return null;
  }

  const primaryWrist = landmarks[idx.wrist];
  if (isLandmarkVisible(primaryWrist, minVisibility)) {
    return { x: primaryWrist.x, y: primaryWrist.y };
  }
  const fallbackIdx =
    activeSide === 'left' ? POSE_LANDMARKS.RIGHT_WRIST : POSE_LANDMARKS.LEFT_WRIST;
  const fallbackWrist = landmarks[fallbackIdx];
  if (isLandmarkVisible(fallbackWrist, minVisibility)) {
    return { x: fallbackWrist.x, y: fallbackWrist.y };
  }
  return null;
}

export function computeLoadHeightCm(
  loadPointNorm: Point2D,
  baselineNorm: Point2D,
  frameWidth: number,
  frameHeight: number,
  cmPerPx: number,
  exerciseId: ExerciseOrMobilityId,
  facingDir: FacingDir
): number {
  if (
    !Number.isFinite(loadPointNorm.x) ||
    !Number.isFinite(loadPointNorm.y) ||
    !Number.isFinite(baselineNorm.x) ||
    !Number.isFinite(baselineNorm.y) ||
    !Number.isFinite(frameWidth) ||
    !Number.isFinite(frameHeight) ||
    !Number.isFinite(cmPerPx) ||
    frameWidth <= 0 ||
    frameHeight <= 0 ||
    cmPerPx <= 0
  ) {
    return 0;
  }

  if (exerciseId === 'leg_press') {
    const dxPx = (loadPointNorm.x - baselineNorm.x) * frameWidth * facingDir;
    const dyPx = (baselineNorm.y - loadPointNorm.y) * frameHeight;
    return (dxPx * LEG_PRESS_SLED_SIN + dyPx * LEG_PRESS_SLED_SIN) * cmPerPx;
  }

  return (baselineNorm.y - loadPointNorm.y) * frameHeight * cmPerPx;
}

export interface KinematicSampleInput {
  timeSec: number;
  heightCm: number;
}

export interface KinematicSampleOutput {
  timeSec: number;
  heightCm: number;
  smoothedHeightCm: number;
  velocityMs: number;
  accelerationMs2: number;
  powerW: number;
}

export function computeKinematicDerivatives(
  samples: readonly KinematicSampleInput[],
  exerciseId: ExerciseOrMobilityId,
  bodyWeightKg: number,
  externalLoadKg: number
): KinematicSampleOutput[] {
  const n = samples.length;
  if (n === 0) return [];

  // Sanitize heights (carry forward last finite value if NaN encountered)
  const rawT: number[] = new Array(n);
  const rawH: number[] = new Array(n);
  let lastValidH = 0;
  for (let i = 0; i < n; i += 1) {
    rawT[i] = Number.isFinite(samples[i].timeSec) ? samples[i].timeSec : i * 0.05;
    if (Number.isFinite(samples[i].heightCm)) {
      lastValidH = samples[i].heightCm;
    }
    rawH[i] = lastValidH;
  }

  // 5-point binomial smoothing (preserves linear ramps identically)
  const smoothH: number[] = new Array(n);
  for (let i = 0; i < n; i += 1) {
    if (i === 0 || i === n - 1) {
      smoothH[i] = rawH[i];
    } else if (i === 1 || i === n - 2) {
      smoothH[i] = (rawH[i - 1] + 2 * rawH[i] + rawH[i + 1]) / 4;
    } else {
      smoothH[i] =
        (rawH[i - 2] + 4 * rawH[i - 1] + 6 * rawH[i] + 4 * rawH[i + 1] + rawH[i + 2]) / 16;
    }
  }

  // Velocity (m/s)
  const vel: number[] = new Array(n);
  for (let i = 0; i < n; i += 1) {
    if (n < 2) {
      vel[i] = 0;
    } else if (i === 0) {
      const dt = rawT[1] - rawT[0];
      vel[i] = dt > 1e-4 ? (smoothH[1] - smoothH[0]) / 100 / dt : 0;
    } else if (i === n - 1) {
      const dt = rawT[n - 1] - rawT[n - 2];
      vel[i] = dt > 1e-4 ? (smoothH[n - 1] - smoothH[n - 2]) / 100 / dt : 0;
    } else {
      const dt = rawT[i + 1] - rawT[i - 1];
      vel[i] = dt > 1e-4 ? (smoothH[i + 1] - smoothH[i - 1]) / 100 / dt : 0;
    }
    if (!Number.isFinite(vel[i])) vel[i] = 0;
  }

  // Acceleration (m/s^2), clamped [-15, +20]
  const acc: number[] = new Array(n);
  for (let i = 0; i < n; i += 1) {
    let a = 0;
    if (n >= 2) {
      if (i === 0) {
        const dt = rawT[1] - rawT[0];
        a = dt > 1e-4 ? (vel[1] - vel[0]) / dt : 0;
      } else if (i === n - 1) {
        const dt = rawT[n - 1] - rawT[n - 2];
        a = dt > 1e-4 ? (vel[n - 1] - vel[n - 2]) / dt : 0;
      } else {
        const dt = rawT[i + 1] - rawT[i - 1];
        a = dt > 1e-4 ? (vel[i + 1] - vel[i - 1]) / dt : 0;
      }
    }
    acc[i] = clamp(Number.isFinite(a) ? a : 0, -15, 20);
  }

  const mEff = getEffectiveMassKg(exerciseId, bodyWeightKg, externalLoadKg);
  const inclineSin = getGravityInclineSin(exerciseId);

  const output: KinematicSampleOutput[] = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const v = vel[i];
    const powerW =
      v > 0 ? Math.max(0, mEff * (GRAVITY_MS2 * inclineSin + acc[i]) * v) : 0;
    output[i] = {
      timeSec: rawT[i],
      heightCm: rawH[i],
      smoothedHeightCm: smoothH[i],
      velocityMs: v,
      accelerationMs2: acc[i],
      powerW: Number.isFinite(powerW) ? powerW : 0,
    };
  }

  return output;
}

export class LiveKinematicsTracker {
  private exerciseId: ExerciseOrMobilityId;
  private bodyWeightKg: number;
  private externalLoadKg: number;
  private buffer: KinematicSampleInput[] = [];

  constructor(
    exerciseId: ExerciseOrMobilityId,
    bodyWeightKg: number,
    externalLoadKg: number
  ) {
    this.exerciseId = exerciseId;
    this.bodyWeightKg = bodyWeightKg;
    this.externalLoadKg = externalLoadKg;
  }

  updateConfig(
    exerciseId: ExerciseOrMobilityId,
    bodyWeightKg: number,
    externalLoadKg: number
  ): void {
    this.exerciseId = exerciseId;
    this.bodyWeightKg = bodyWeightKg;
    this.externalLoadKg = externalLoadKg;
  }

  push(
    timeSec: number,
    heightCm: number
  ): { heightCm: number; velocityMs: number; accelerationMs2: number; powerW: number } {
    if (Number.isFinite(timeSec) && Number.isFinite(heightCm)) {
      if (this.buffer.length === 0 || timeSec > this.buffer[this.buffer.length - 1].timeSec) {
        this.buffer.push({ timeSec, heightCm });
        if (this.buffer.length > 7) {
          this.buffer.shift();
        }
      }
    }
    const derived = computeKinematicDerivatives(
      this.buffer,
      this.exerciseId,
      this.bodyWeightKg,
      this.externalLoadKg
    );
    const last = derived[derived.length - 1];
    if (!last) {
      return { heightCm: 0, velocityMs: 0, accelerationMs2: 0, powerW: 0 };
    }
    return {
      heightCm: last.smoothedHeightCm,
      velocityMs: last.velocityMs,
      accelerationMs2: last.accelerationMs2,
      powerW: last.powerW,
    };
  }

  reset(): void {
    this.buffer = [];
  }
}

// ============================================================================
// Per-Rep Enrichment, Velocity Loss %, Downsampling & Set Summary
// ============================================================================

export function enrichRepKinematics(
  rep: RepSummary,
  kinematics: readonly KinematicSampleOutput[],
  exerciseId: ExerciseOrMobilityId,
  bodyWeightKg: number,
  externalLoadKg: number
): RepSummary {
  const repSlice = kinematics.filter(
    (s) => s.timeSec >= rep.startTimeSec - 1e-4 && s.timeSec <= rep.endTimeSec + 1e-4
  );
  const conEnd = rep.concentricStartSec + rep.concentricSec;
  const conSlice = kinematics.filter(
    (s) => s.timeSec >= rep.concentricStartSec - 1e-4 && s.timeSec <= conEnd + 1e-4
  );

  const heights = repSlice.map((s) => s.smoothedHeightCm);
  const minHeightCm = heights.length > 0 ? Math.min(...heights) : rep.minHeightCm;
  const maxHeightCm = heights.length > 0 ? Math.max(...heights) : rep.maxHeightCm;
  const romCm = Math.max(0, maxHeightCm - minHeightCm);

  const conHeights = conSlice.map((s) => s.smoothedHeightCm);
  const conRomCm =
    conHeights.length >= 2 ? Math.max(0, Math.max(...conHeights) - Math.min(...conHeights)) : romCm;

  const meanConcentricVelocityMs =
    rep.concentricSec > 0.05 ? conRomCm / 100 / rep.concentricSec : 0;
  const peakConcentricVelocityMs = Math.max(
    meanConcentricVelocityMs,
    ...conSlice.map((s) => s.velocityMs),
    0
  );

  const mEff = getEffectiveMassKg(exerciseId, bodyWeightKg, externalLoadKg);
  const inclineSin = getGravityInclineSin(exerciseId);
  const fallbackPower = mEff * GRAVITY_MS2 * inclineSin * meanConcentricVelocityMs;
  const posPowers = conSlice.filter((s) => s.velocityMs > 0).map((s) => s.powerW);
  const meanPowerW = posPowers.length > 0 ? mean(posPowers) : fallbackPower;
  const peakPowerW = Math.max(meanPowerW, ...conSlice.map((s) => s.powerW), 0);

  return {
    ...rep,
    minHeightCm: round1(minHeightCm),
    maxHeightCm: round1(maxHeightCm),
    romCm: round1(romCm),
    meanConcentricVelocityMs: round2(meanConcentricVelocityMs),
    peakConcentricVelocityMs: round2(peakConcentricVelocityMs),
    meanPowerW: Math.round(meanPowerW),
    peakPowerW: Math.round(peakPowerW),
  };
}

export function computeVelocityLossPct(reps: readonly RepSummary[]): number {
  if (reps.length < 2) return 0;
  const mcvs = reps
    .map((r) => r.meanConcentricVelocityMs)
    .filter((v) => Number.isFinite(v) && v >= 0);
  if (mcvs.length < 2) return 0;
  const vBest = Math.max(...mcvs);
  const vLast = mcvs[mcvs.length - 1];
  if (vBest <= 1e-6) return 0;
  return round1(Math.max(0, ((vBest - vLast) / vBest) * 100));
}

export interface VelocityLossClassification {
  status: HealthStatus;
  label: string;
  shortLabel: string;
}

export function classifyVelocityLossZone(vlPct: number): VelocityLossClassification {
  const safe = Number.isFinite(vlPct) ? Math.max(0, vlPct) : 0;
  if (safe < 10) {
    return { status: 'green', label: 'Speed / Neuromuscular', shortLabel: 'Speed' };
  }
  if (safe <= 20) {
    return { status: 'green', label: 'Optimal Cycling Strength', shortLabel: 'Optimal' };
  }
  if (safe <= 30) {
    return { status: 'yellow', label: 'High Fatigue', shortLabel: 'Fatigue' };
  }
  return { status: 'red', label: 'Excessive Fatigue — Stop Set', shortLabel: 'Stop Set' };
}

export function formatTempo(eccentricSec: number, concentricSec: number): string {
  const ecc = Number.isFinite(eccentricSec) ? Math.max(0, eccentricSec) : 0;
  const con = Number.isFinite(concentricSec) ? Math.max(0, concentricSec) : 0;
  return `↓${ecc.toFixed(1)}s / ↑${con.toFixed(1)}s`;
}

export function downsampleGymSeries(
  series: readonly GymSeriesPoint[],
  maxPoints = MAX_SAVED_SERIES_POINTS
): GymSeriesPoint[] {
  if (maxPoints <= 0 || series.length === 0) return [];
  if (series.length <= maxPoints) {
    return series.map((pt) => ({ ...pt }));
  }
  if (maxPoints === 1) {
    return [{ ...series[0] }];
  }
  const result: GymSeriesPoint[] = [];
  const step = (series.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i += 1) {
    const idx = i === maxPoints - 1 ? series.length - 1 : Math.round(i * step);
    result.push({ ...series[idx] });
  }
  return result;
}

export function computeGymSetSummary(
  reps: readonly RepSummary[],
  series: readonly GymSeriesPoint[],
  coaching: CoachingFeedback
): GymSetSummary {
  const totalReps = reps.length;
  const velocityLossPct = computeVelocityLossPct(reps);

  const topHeightCm =
    totalReps > 0
      ? round1(mean(reps.map((r) => r.maxHeightCm)))
      : series.length > 0
        ? round1(Math.max(...series.map((s) => s.hCm)))
        : 0;

  const bottomHeightCm =
    totalReps > 0
      ? round1(mean(reps.map((r) => r.minHeightCm)))
      : series.length > 0
        ? round1(Math.min(...series.map((s) => s.hCm)))
        : 0;

  const baselineHeightCm = series.length > 0 ? round1(series[0].hCm) : 0;

  return {
    overallScore: totalReps > 0 ? Math.round(mean(reps.map((r) => r.score))) : 0,
    verdict: coaching.verdict,
    verdictStatus: coaching.verdictStatus,
    totalReps,
    avgRepTimeSec: totalReps > 0 ? round2(mean(reps.map((r) => r.totalTimeSec))) : 0,
    meanConcentricVelocityMs:
      totalReps > 0 ? round2(mean(reps.map((r) => r.meanConcentricVelocityMs))) : 0,
    peakConcentricVelocityMs:
      totalReps > 0 ? round2(Math.max(...reps.map((r) => r.peakConcentricVelocityMs))) : 0,
    peakPowerW: totalReps > 0 ? Math.round(Math.max(...reps.map((r) => r.peakPowerW))) : 0,
    meanPowerW: totalReps > 0 ? Math.round(mean(reps.map((r) => r.meanPowerW))) : 0,
    velocityLossPct,
    avgEccentricSec: totalReps > 0 ? round2(mean(reps.map((r) => r.eccentricSec))) : 0,
    avgConcentricSec: totalReps > 0 ? round2(mean(reps.map((r) => r.concentricSec))) : 0,
    avgRomCm: totalReps > 0 ? round1(mean(reps.map((r) => r.romCm))) : 0,
    topHeightCm,
    bottomHeightCm,
    baselineHeightCm,
    whatYouDoWell: coaching.whatYouDoWell,
    whatToImprove: coaching.whatToImprove,
  };
}
