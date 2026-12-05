import type {
  ActiveSide,
  AnthropometricSegments,
  ExerciseOrMobilityId,
  FacingDir,
  GhostSkeleton,
  GymBikeAngleProfile,
  Landmark2D,
  Point2D,
} from '../types/biomechanics';
import {
  POSE_LANDMARKS,
  clamp,
  getSideIndices,
  lerp,
  measureAnthropometricSegments,
  midfootPlumbX,
} from './geometry';

export type GhostMode = 'track_phase' | 'tempo_pacer';

export interface TempoPacerProfile {
  topPauseSec: number;
  eccentricSec: number;
  bottomPauseSec: number;
  concentricSec: number;
  concentricFirst?: boolean;
}

export interface GhostSolveInput {
  exerciseId: ExerciseOrMobilityId;
  landmarks: readonly Landmark2D[];
  frameWidth: number;
  frameHeight: number;
  activeSide: ActiveSide;
  facingDir: FacingDir;
  segments: AnthropometricSegments;
  mode: GhostMode;
  livePrimaryAngleDeg?: number | null;
  timeSec?: number;
  mirrorTarget?: GymBikeAngleProfile | null;
  overridePhase01?: number;
}

const DEG = Math.PI / 180;
const WARMUP_FRAMES = 15;
const STEADY_ALPHA = 0.05;
const MIN_SEG_PX = 8;

export const EXERCISE_TEMPO_PROFILES: Record<ExerciseOrMobilityId, TempoPacerProfile> = {
  rdl: { topPauseSec: 0.5, eccentricSec: 2.3, bottomPauseSec: 0.3, concentricSec: 1.0 },
  squat_back: { topPauseSec: 0.5, eccentricSec: 2.2, bottomPauseSec: 0.3, concentricSec: 1.0 },
  squat_goblet: { topPauseSec: 0.5, eccentricSec: 2.2, bottomPauseSec: 0.3, concentricSec: 1.0 },
  split_squat: { topPauseSec: 0.4, eccentricSec: 2.0, bottomPauseSec: 0.3, concentricSec: 1.0 },
  step_up: {
    bottomPauseSec: 0.4,
    concentricSec: 1.0,
    topPauseSec: 0.4,
    eccentricSec: 1.8,
    concentricFirst: true,
  },
  leg_press: { topPauseSec: 0.4, eccentricSec: 2.0, bottomPauseSec: 0.3, concentricSec: 1.0 },
  ohp_front: {
    bottomPauseSec: 0.5,
    concentricSec: 0.9,
    topPauseSec: 0.4,
    eccentricSec: 1.6,
    concentricFirst: true,
  },
  ohp_side: {
    bottomPauseSec: 0.5,
    concentricSec: 0.9,
    topPauseSec: 0.4,
    eccentricSec: 1.6,
    concentricFirst: true,
  },
  mob_hamstring: { topPauseSec: 0.6, eccentricSec: 2.0, bottomPauseSec: 3.0, concentricSec: 1.4 },
  mob_hip_flexion: { topPauseSec: 0.6, eccentricSec: 2.0, bottomPauseSec: 3.0, concentricSec: 1.4 },
  mob_ankle: { topPauseSec: 0.6, eccentricSec: 2.0, bottomPauseSec: 3.0, concentricSec: 1.4 },
  mob_thoracic: { topPauseSec: 0.6, eccentricSec: 2.0, bottomPauseSec: 3.0, concentricSec: 1.4 },
};

export function minimumJerk(u: number): number {
  const c = clamp(u, 0, 1);
  return c * c * c * (10 + c * (-15 + 6 * c));
}

export function computeTempoPacerPhase01(timeSec: number, profile: TempoPacerProfile): number {
  const cycle =
    profile.topPauseSec + profile.eccentricSec + profile.bottomPauseSec + profile.concentricSec;
  if (!Number.isFinite(timeSec) || !Number.isFinite(cycle) || cycle <= 1e-4) return 0;
  const t = ((timeSec % cycle) + cycle) % cycle;

  if (!profile.concentricFirst) {
    if (t < profile.topPauseSec) return 0;
    const t1 = t - profile.topPauseSec;
    if (t1 < profile.eccentricSec) {
      return profile.eccentricSec > 0 ? minimumJerk(t1 / profile.eccentricSec) : 1;
    }
    const t2 = t1 - profile.eccentricSec;
    if (t2 < profile.bottomPauseSec) return 1;
    const t3 = t2 - profile.bottomPauseSec;
    return profile.concentricSec > 0 ? 1 - minimumJerk(t3 / profile.concentricSec) : 0;
  }

  if (t < profile.bottomPauseSec) return 0;
  const t1 = t - profile.bottomPauseSec;
  if (t1 < profile.concentricSec) {
    return profile.concentricSec > 0 ? minimumJerk(t1 / profile.concentricSec) : 1;
  }
  const t2 = t1 - profile.concentricSec;
  if (t2 < profile.topPauseSec) return 1;
  const t3 = t2 - profile.topPauseSec;
  return profile.eccentricSec > 0 ? 1 - minimumJerk(t3 / profile.eccentricSec) : 0;
}

const TRACK_ANGLE_BOUNDS: Record<ExerciseOrMobilityId, { startDeg: number; peakDeg: number }> = {
  rdl: { startDeg: 172, peakDeg: 78 },
  squat_back: { startDeg: 172, peakDeg: 85 },
  squat_goblet: { startDeg: 172, peakDeg: 85 },
  split_squat: { startDeg: 168, peakDeg: 90 },
  step_up: { startDeg: 92, peakDeg: 172 },
  leg_press: { startDeg: 165, peakDeg: 85 },
  ohp_front: { startDeg: 70, peakDeg: 174 },
  ohp_side: { startDeg: 70, peakDeg: 174 },
  mob_hamstring: { startDeg: 172, peakDeg: 68 },
  mob_hip_flexion: { startDeg: 160, peakDeg: 52 },
  mob_ankle: { startDeg: 4, peakDeg: 38 },
  mob_thoracic: { startDeg: 30, peakDeg: 174 },
};

export function computeTrackPhase01(
  exerciseId: ExerciseOrMobilityId,
  livePrimaryAngleDeg: number | null | undefined
): number {
  if (livePrimaryAngleDeg == null || !Number.isFinite(livePrimaryAngleDeg)) return 0;
  const { startDeg, peakDeg } = TRACK_ANGLE_BOUNDS[exerciseId];
  const denom = peakDeg - startDeg;
  if (Math.abs(denom) < 1e-4) return 0;
  return clamp((livePrimaryAngleDeg - startDeg) / denom, 0, 1);
}

export function buildFallbackAnthropometricSegments(frameHeight: number): AnthropometricSegments {
  const safeH = Number.isFinite(frameHeight) && frameHeight > 50 ? frameHeight : 720;
  const staturePx = safeH * 0.72;
  return {
    shinPx: 0.246 * staturePx,
    thighPx: 0.245 * staturePx,
    torsoPx: 0.288 * staturePx,
    upperArmPx: 0.186 * staturePx,
    forearmPx: 0.146 * staturePx,
    neckPx: 0.115 * staturePx,
    shoulderWidthPx: 0.245 * staturePx,
    hipWidthPx: 0.191 * staturePx,
    heelToEarPx: 0.936 * staturePx,
    ankleToShoulderPx: 0.778 * staturePx,
  };
}

const SEGMENT_KEYS: readonly (keyof AnthropometricSegments)[] = [
  'shinPx',
  'thighPx',
  'torsoPx',
  'upperArmPx',
  'forearmPx',
  'neckPx',
  'shoulderWidthPx',
  'hipWidthPx',
  'heelToEarPx',
  'ankleToShoulderPx',
] as const;

export class AnthropometricSegmentTracker {
  private values: AnthropometricSegments = {
    shinPx: 0,
    thighPx: 0,
    torsoPx: 0,
    upperArmPx: 0,
    forearmPx: 0,
    neckPx: 0,
    shoulderWidthPx: 0,
    hipWidthPx: 0,
    heelToEarPx: 0,
    ankleToShoulderPx: 0,
  };
  private warmupCount = 0;
  private lastWidth = 0;
  private lastHeight = 0;

  reset(): void {
    for (let i = 0; i < SEGMENT_KEYS.length; i += 1) {
      this.values[SEGMENT_KEYS[i]] = 0;
    }
    this.warmupCount = 0;
    this.lastWidth = 0;
    this.lastHeight = 0;
  }

  getWarmupCount(): number {
    return this.warmupCount;
  }

  update(
    landmarks: readonly Landmark2D[],
    frameWidth: number,
    frameHeight: number,
    side: ActiveSide,
    isUprightFrame = true
  ): AnthropometricSegments {
    if (
      !Number.isFinite(frameWidth) ||
      !Number.isFinite(frameHeight) ||
      frameWidth <= 0 ||
      frameHeight <= 0
    ) {
      return this.getSegments(720);
    }

    if (
      this.lastWidth > 0 &&
      (Math.abs(frameWidth - this.lastWidth) > 1 || Math.abs(frameHeight - this.lastHeight) > 1)
    ) {
      this.reset();
    }
    this.lastWidth = frameWidth;
    this.lastHeight = frameHeight;

    const measured = measureAnthropometricSegments(landmarks, frameWidth, frameHeight, side);

    let alpha: number;
    if (this.warmupCount < WARMUP_FRAMES) {
      if (measured.torsoPx >= MIN_SEG_PX || measured.thighPx >= MIN_SEG_PX) {
        this.warmupCount += 1;
      }
      alpha = 1 / Math.max(1, this.warmupCount);
    } else if (isUprightFrame) {
      alpha = STEADY_ALPHA;
    } else {
      return this.getSegments(frameHeight);
    }

    for (let i = 0; i < SEGMENT_KEYS.length; i += 1) {
      const key = SEGMENT_KEYS[i];
      const val = measured[key];
      if (!Number.isFinite(val) || val < MIN_SEG_PX) continue;
      const prev = this.values[key];
      if (prev < MIN_SEG_PX) {
        this.values[key] = val;
      } else {
        const clampedVal = clamp(val, prev * 0.65, prev * 1.45);
        this.values[key] = prev * (1 - alpha) + clampedVal * alpha;
      }
    }

    return this.getSegments(frameHeight);
  }

  getSegments(frameHeight: number): AnthropometricSegments {
    const inferredStatureHeight =
      this.values.torsoPx >= MIN_SEG_PX
        ? (this.values.torsoPx / 0.288) / 0.72
        : frameHeight;
    const fallback = buildFallbackAnthropometricSegments(inferredStatureHeight);
    const out: AnthropometricSegments = { ...fallback };
    for (let i = 0; i < SEGMENT_KEYS.length; i += 1) {
      const key = SEGMENT_KEYS[i];
      if (Number.isFinite(this.values[key]) && this.values[key] >= MIN_SEG_PX) {
        out[key] = this.values[key];
      }
    }
    return out;
  }
}

// ============================================================================
// 2-Link Analytical IK Helper
// ============================================================================

function solveTwoLinkElbow(
  shoulder: Point2D,
  wrist: Point2D,
  l1: number,
  l2: number,
  bendSignX: number
): Point2D {
  const dx = wrist.x - shoulder.x;
  const dy = wrist.y - shoulder.y;
  const rawDist = Math.hypot(dx, dy);
  const minD = Math.abs(l1 - l2) + 1e-2;
  const maxD = Math.max(minD + 1e-2, l1 + l2 - 1e-2);
  const dist = clamp(rawDist, minD, maxD);

  if (rawDist < 1e-4) {
    return { x: shoulder.x + bendSignX * l1 * 0.5, y: shoulder.y + l1 * 0.86 };
  }

  const ux = dx / rawDist;
  const uy = dy / rawDist;
  const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));

  const midX = shoulder.x + a * ux;
  const midY = shoulder.y + a * uy;

  // Two candidate perpendiculars: (-uy, ux) and (uy, -ux)
  const cand1: Point2D = { x: midX - h * uy, y: midY + h * ux };
  const cand2: Point2D = { x: midX + h * uy, y: midY - h * ux };

  // Prefer branch bending toward bendSignX (or downward if horizontal diff small)
  const score1 = (cand1.x - midX) * bendSignX + (cand1.y - midY) * 0.35;
  const score2 = (cand2.x - midX) * bendSignX + (cand2.y - midY) * 0.35;
  return score1 >= score2 ? cand1 : cand2;
}

function sanitizeSegments(
  segments: AnthropometricSegments,
  frameHeight: number
): AnthropometricSegments {
  const fb = buildFallbackAnthropometricSegments(frameHeight);
  return {
    shinPx: Number.isFinite(segments.shinPx) && segments.shinPx >= MIN_SEG_PX ? segments.shinPx : fb.shinPx,
    thighPx: Number.isFinite(segments.thighPx) && segments.thighPx >= MIN_SEG_PX ? segments.thighPx : fb.thighPx,
    torsoPx: Number.isFinite(segments.torsoPx) && segments.torsoPx >= MIN_SEG_PX ? segments.torsoPx : fb.torsoPx,
    upperArmPx:
      Number.isFinite(segments.upperArmPx) && segments.upperArmPx >= MIN_SEG_PX
        ? segments.upperArmPx
        : fb.upperArmPx,
    forearmPx:
      Number.isFinite(segments.forearmPx) && segments.forearmPx >= MIN_SEG_PX
        ? segments.forearmPx
        : fb.forearmPx,
    neckPx: Number.isFinite(segments.neckPx) && segments.neckPx >= MIN_SEG_PX ? segments.neckPx : fb.neckPx,
    shoulderWidthPx:
      Number.isFinite(segments.shoulderWidthPx) && segments.shoulderWidthPx >= MIN_SEG_PX
        ? segments.shoulderWidthPx
        : fb.shoulderWidthPx,
    hipWidthPx:
      Number.isFinite(segments.hipWidthPx) && segments.hipWidthPx >= MIN_SEG_PX
        ? segments.hipWidthPx
        : fb.hipWidthPx,
    heelToEarPx:
      Number.isFinite(segments.heelToEarPx) && segments.heelToEarPx >= MIN_SEG_PX
        ? segments.heelToEarPx
        : fb.heelToEarPx,
    ankleToShoulderPx:
      Number.isFinite(segments.ankleToShoulderPx) && segments.ankleToShoulderPx >= MIN_SEG_PX
        ? segments.ankleToShoulderPx
        : fb.ankleToShoulderPx,
  };
}

function getLandmarkPx(
  landmarks: readonly Landmark2D[],
  index: number,
  width: number,
  height: number,
  fallback: Point2D
): Point2D {
  const lm = landmarks[index];
  if (
    lm !== undefined &&
    Number.isFinite(lm.x) &&
    Number.isFinite(lm.y) &&
    lm.visibility >= 0.35
  ) {
    return { x: lm.x * width, y: lm.y * height };
  }
  return fallback;
}

// ============================================================================
// Main Forward-Kinematics Ghost Solver
// ============================================================================

export function solveGhostSkeleton(input: GhostSolveInput): GhostSkeleton {
  const width = Number.isFinite(input.frameWidth) && input.frameWidth > 0 ? input.frameWidth : 720;
  const height = Number.isFinite(input.frameHeight) && input.frameHeight > 0 ? input.frameHeight : 1280;
  const d: FacingDir = input.facingDir === -1 ? -1 : 1;
  const seg = sanitizeSegments(input.segments, height);
  const idx = getSideIndices(input.activeSide);

  let phase01: number;
  if (input.overridePhase01 !== undefined && Number.isFinite(input.overridePhase01)) {
    phase01 = clamp(input.overridePhase01, 0, 1);
  } else if (input.mode === 'tempo_pacer') {
    phase01 = computeTempoPacerPhase01(
      input.timeSec ?? 0,
      EXERCISE_TEMPO_PROFILES[input.exerciseId]
    );
  } else if (input.mirrorTarget && input.livePrimaryAngleDeg == null) {
    phase01 = 1;
  } else {
    phase01 = computeTrackPhase01(input.exerciseId, input.livePrimaryAngleDeg);
  }

  // 1. Front-view Standing OHP
  if (input.exerciseId === 'ohp_front' && !input.mirrorTarget) {
    const lHipLm = input.landmarks[POSE_LANDMARKS.LEFT_HIP];
    const rHipLm = input.landmarks[POSE_LANDMARKS.RIGHT_HIP];
    const hipMid: Point2D =
      lHipLm &&
      rHipLm &&
      lHipLm.visibility >= 0.35 &&
      rHipLm.visibility >= 0.35 &&
      Number.isFinite(lHipLm.x) &&
      Number.isFinite(lHipLm.y) &&
      Number.isFinite(rHipLm.x) &&
      Number.isFinite(rHipLm.y)
        ? {
            x: 0.5 * (lHipLm.x + rHipLm.x) * width,
            y: 0.5 * (lHipLm.y + rHipLm.y) * height,
          }
        : { x: 0.5 * width, y: 0.6 * height };

    const halfHipW = Math.max(seg.hipWidthPx * 0.5, seg.torsoPx * 0.24);
    const halfShW = Math.max(seg.shoulderWidthPx * 0.5, seg.torsoPx * 0.36);
    const shoulderY = hipMid.y - seg.torsoPx;

    const leftHip: Point2D = { x: hipMid.x - halfHipW, y: hipMid.y };
    const rightHip: Point2D = { x: hipMid.x + halfHipW, y: hipMid.y };
    const leftShoulder: Point2D = { x: hipMid.x - halfShW, y: shoulderY };
    const rightShoulder: Point2D = { x: hipMid.x + halfShW, y: shoulderY };
    const head: Point2D = { x: hipMid.x, y: shoulderY - seg.neckPx };

    const gripHalfW = halfShW * 1.18;
    const wristY = lerp(
      shoulderY - 0.08 * seg.forearmPx,
      shoulderY - 0.97 * (seg.upperArmPx + seg.forearmPx),
      phase01
    );
    const leftWrist: Point2D = { x: hipMid.x - gripHalfW, y: wristY };
    const rightWrist: Point2D = { x: hipMid.x + gripHalfW, y: wristY };

    const leftElbow = solveTwoLinkElbow(leftShoulder, leftWrist, seg.upperArmPx, seg.forearmPx, -1);
    const rightElbow = solveTwoLinkElbow(
      rightShoulder,
      rightWrist,
      seg.upperArmPx,
      seg.forearmPx,
      1
    );

    const rightKnee: Point2D = { x: rightHip.x, y: rightHip.y + seg.thighPx };
    const rightAnkle: Point2D = { x: rightHip.x, y: rightKnee.y + seg.shinPx };

    return {
      view: 'front',
      phase01,
      joints: {
        ankle: rightAnkle,
        knee: rightKnee,
        hip: rightHip,
        shoulder: rightShoulder,
        head,
        elbow: rightElbow,
        wrist: rightWrist,
      },
      frontJoints: {
        leftHip,
        rightHip,
        leftShoulder,
        rightShoulder,
        leftElbow,
        rightElbow,
        leftWrist,
        rightWrist,
        head,
      },
    };
  }

  // 2. Seated 45-degree Leg Press
  if (input.exerciseId === 'leg_press' && !input.mirrorTarget) {
    const hip = getLandmarkPx(input.landmarks, idx.hip, width, height, {
      x: (0.5 - 0.14 * d) * width,
      y: 0.7 * height,
    });
    const backRad = 65 * DEG;
    const neckRad = 45 * DEG;
    const shoulder: Point2D = {
      x: hip.x - d * seg.torsoPx * Math.sin(backRad),
      y: hip.y - seg.torsoPx * Math.cos(backRad),
    };
    const head: Point2D = {
      x: shoulder.x - d * seg.neckPx * Math.sin(neckRad),
      y: shoulder.y - seg.neckPx * Math.cos(neckRad),
    };

    const thetaKneeRad = lerp(165, 88, phase01) * DEG;
    const r = Math.sqrt(
      Math.max(
        1,
        seg.thighPx * seg.thighPx +
          seg.shinPx * seg.shinPx -
          2 * seg.thighPx * seg.shinPx * Math.cos(thetaKneeRad)
      )
    );
    const sledRad = 45 * DEG;
    const ankle: Point2D = {
      x: hip.x + d * r * Math.cos(sledRad),
      y: hip.y - r * Math.sin(sledRad),
    };
    const cosBeta = clamp(
      (seg.thighPx * seg.thighPx + r * r - seg.shinPx * seg.shinPx) /
        (2 * seg.thighPx * Math.max(r, 1e-4)),
      -1,
      1
    );
    const thighElev = sledRad + Math.acos(cosBeta);
    const knee: Point2D = {
      x: hip.x + d * seg.thighPx * Math.cos(thighElev),
      y: hip.y - seg.thighPx * Math.sin(thighElev),
    };
    const elbow: Point2D = {
      x: shoulder.x + d * 0.35 * seg.upperArmPx,
      y: shoulder.y + 0.85 * seg.upperArmPx,
    };
    const wrist: Point2D = {
      x: hip.x + d * 0.28 * seg.forearmPx,
      y: hip.y + 0.12 * seg.forearmPx,
    };

    return {
      view: 'side',
      phase01,
      joints: { ankle, knee, hip, shoulder, head, elbow, wrist },
    };
  }

  // 3. Standing High Knee-to-Chest (mob_hip_flexion)
  if (input.exerciseId === 'mob_hip_flexion' && !input.mirrorTarget) {
    const hip = getLandmarkPx(input.landmarks, idx.hip, width, height, {
      x: 0.5 * width,
      y: 0.56 * height,
    });
    const torsoRad = 4 * DEG;
    const shoulder: Point2D = {
      x: hip.x + d * seg.torsoPx * Math.sin(torsoRad),
      y: hip.y - seg.torsoPx * Math.cos(torsoRad),
    };
    const head: Point2D = {
      x: shoulder.x + d * seg.neckPx * Math.sin(torsoRad),
      y: shoulder.y - seg.neckPx * Math.cos(torsoRad),
    };
    const hipDeg = lerp(160, 50, phase01);
    // Vector hip->shoulder is at angle torsoRad from straight up; hip->knee is clockwise/forward
    const thighFromUpRad = torsoRad + hipDeg * DEG;
    const knee: Point2D = {
      x: hip.x + d * seg.thighPx * Math.sin(thighFromUpRad),
      y: hip.y - seg.thighPx * Math.cos(thighFromUpRad),
    };
    const ankle: Point2D = {
      x: knee.x - d * seg.shinPx * Math.sin(8 * DEG),
      y: knee.y + seg.shinPx * Math.cos(8 * DEG),
    };
    const elbow: Point2D = {
      x: shoulder.x + d * 0.45 * seg.upperArmPx,
      y: shoulder.y + 0.88 * seg.upperArmPx,
    };
    const wrist: Point2D = {
      x: lerp(elbow.x, knee.x, 0.85),
      y: lerp(elbow.y, knee.y, 0.85),
    };

    return {
      view: 'side',
      phase01,
      joints: { ankle, knee, hip, shoulder, head, elbow, wrist },
    };
  }

  // 4. Side-View Standing FK Chain & Bike-Angle Mirror Locked Guide
  const ankle = getLandmarkPx(input.landmarks, idx.ankle, width, height, {
    x: 0.5 * width,
    y: 0.85 * height,
  });
  const xMidfoot = midfootPlumbX(input.landmarks, input.activeSide, width) ?? ankle.x;

  // Bike-Angle Mirror locked posture guide
  if (input.mirrorTarget) {
    const t = input.mirrorTarget.targets;
    const torsoDeg = clamp(90 - t.torsoBackAngleDeg.ideal, 5, 85);
    const shinDeg = clamp(t.shinAngleDeg.ideal, 0, 35);
    const hipTargetDeg = lerp(t.hipOpenDeg.ideal, t.hipClosedDeg.ideal, phase01);
    const thighDeg = clamp(180 - hipTargetDeg - torsoDeg, 0, 95);

    const shinRad = shinDeg * DEG;
    const thighRad = thighDeg * DEG;
    const torsoRad = torsoDeg * DEG;

    const knee: Point2D = {
      x: ankle.x + d * seg.shinPx * Math.sin(shinRad),
      y: ankle.y - seg.shinPx * Math.cos(shinRad),
    };
    const hip: Point2D = {
      x: knee.x - d * seg.thighPx * Math.sin(thighRad),
      y: knee.y - seg.thighPx * Math.cos(thighRad),
    };
    const shoulder: Point2D = {
      x: hip.x + d * seg.torsoPx * Math.sin(torsoRad),
      y: hip.y - seg.torsoPx * Math.cos(torsoRad),
    };
    const head: Point2D = {
      x: shoulder.x + d * seg.neckPx * Math.sin(torsoRad * 0.82),
      y: shoulder.y - seg.neckPx * Math.cos(torsoRad * 0.82),
    };

    const gammaUa = (t.shoulderAngleDeg.ideal - torsoDeg) * DEG;
    const elbow: Point2D = {
      x: shoulder.x + d * seg.upperArmPx * Math.sin(gammaUa),
      y: shoulder.y + seg.upperArmPx * Math.cos(gammaUa),
    };
    const gammaFa = gammaUa + (180 - t.elbowAngleDeg.ideal) * DEG;
    const wrist: Point2D = {
      x: elbow.x + d * seg.forearmPx * Math.sin(gammaFa),
      y: elbow.y + seg.forearmPx * Math.cos(gammaFa),
    };

    return {
      view: 'side',
      phase01,
      joints: { ankle, knee, hip, shoulder, head, elbow, wrist },
    };
  }

  // Exercise-specific side standing kinematics
  let shinDeg = 4;
  let kneeDeg = 172;
  let torsoDeg = 4;

  switch (input.exerciseId) {
    case 'rdl':
      shinDeg = lerp(2, 6, phase01);
      kneeDeg = lerp(172, 163, phase01);
      torsoDeg = lerp(4, 74, phase01);
      break;
    case 'squat_back':
      shinDeg = lerp(4, 24, phase01);
      kneeDeg = lerp(172, 85, phase01);
      torsoDeg = lerp(6, 34, phase01);
      break;
    case 'squat_goblet':
      shinDeg = lerp(4, 26, phase01);
      kneeDeg = lerp(172, 82, phase01);
      torsoDeg = lerp(4, 20, phase01);
      break;
    case 'split_squat':
      shinDeg = lerp(4, 12, phase01);
      kneeDeg = lerp(168, 90, phase01);
      torsoDeg = lerp(4, 15, phase01);
      break;
    case 'step_up':
      shinDeg = lerp(16, 4, phase01);
      kneeDeg = lerp(92, 172, phase01);
      torsoDeg = lerp(22, 5, phase01);
      break;
    case 'ohp_side':
      shinDeg = 2;
      kneeDeg = 174;
      torsoDeg = lerp(2, 0, phase01);
      break;
    case 'mob_hamstring':
      shinDeg = lerp(2, 4, phase01);
      kneeDeg = lerp(174, 170, phase01);
      torsoDeg = lerp(4, 102, phase01);
      break;
    case 'mob_ankle':
      shinDeg = lerp(4, 38, phase01);
      kneeDeg = lerp(172, 112, phase01);
      torsoDeg = lerp(4, 14, phase01);
      break;
    case 'mob_thoracic':
      shinDeg = 2;
      kneeDeg = 174;
      torsoDeg = lerp(3, 4, phase01);
      break;
    default:
      break;
  }

  const thighDeg = clamp(180 - kneeDeg - shinDeg, -15, 110);
  const shinRad = shinDeg * DEG;
  const thighRad = thighDeg * DEG;
  const torsoRad = torsoDeg * DEG;

  const knee: Point2D = {
    x: ankle.x + d * seg.shinPx * Math.sin(shinRad),
    y: ankle.y - seg.shinPx * Math.cos(shinRad),
  };
  const hip: Point2D = {
    x: knee.x - d * seg.thighPx * Math.sin(thighRad),
    y: knee.y - seg.thighPx * Math.cos(thighRad),
  };
  const shoulder: Point2D = {
    x: hip.x + d * seg.torsoPx * Math.sin(torsoRad),
    y: hip.y - seg.torsoPx * Math.cos(torsoRad),
  };
  const head: Point2D = {
    x: shoulder.x + d * seg.neckPx * Math.sin(torsoRad * 0.85),
    y: shoulder.y - seg.neckPx * Math.cos(torsoRad * 0.85),
  };

  let elbow: Point2D;
  let wrist: Point2D;

  if (input.exerciseId === 'ohp_side') {
    const rackWrist: Point2D = {
      x: shoulder.x + d * 0.16 * seg.upperArmPx,
      y: shoulder.y - 0.06 * seg.forearmPx,
    };
    const topWrist: Point2D = {
      x: lerp(shoulder.x, xMidfoot, 0.85),
      y: shoulder.y - 0.96 * (seg.upperArmPx + seg.forearmPx),
    };
    wrist = {
      x: lerp(rackWrist.x, topWrist.x, phase01),
      y: lerp(rackWrist.y, topWrist.y, phase01),
    };
    elbow = solveTwoLinkElbow(shoulder, wrist, seg.upperArmPx, seg.forearmPx, d);
  } else if (input.exerciseId === 'mob_thoracic') {
    const shoulderAngleDeg = lerp(30, 174, phase01);
    const gammaUa = (shoulderAngleDeg - torsoDeg) * DEG;
    elbow = {
      x: shoulder.x + d * seg.upperArmPx * Math.sin(gammaUa),
      y: shoulder.y + seg.upperArmPx * Math.cos(gammaUa),
    };
    const gammaFa = gammaUa + (180 - 172) * DEG;
    wrist = {
      x: elbow.x + d * seg.forearmPx * Math.sin(gammaFa),
      y: elbow.y + seg.forearmPx * Math.cos(gammaFa),
    };
  } else if (input.exerciseId === 'squat_back') {
    wrist = {
      x: shoulder.x - d * 0.14 * seg.upperArmPx,
      y: shoulder.y - 0.12 * seg.upperArmPx,
    };
    elbow = {
      x: shoulder.x - d * 0.45 * seg.upperArmPx,
      y: shoulder.y + 0.72 * seg.upperArmPx,
    };
  } else if (input.exerciseId === 'squat_goblet') {
    wrist = {
      x: shoulder.x + d * 0.46 * seg.upperArmPx,
      y: shoulder.y + 0.25 * seg.upperArmPx,
    };
    elbow = {
      x: shoulder.x + d * 0.24 * seg.upperArmPx,
      y: shoulder.y + 0.86 * seg.upperArmPx,
    };
  } else {
    // RDL, Split Squat, Step-Up, Hamstring, Ankle: arms hang naturally near midfoot plumb
    const hangX =
      input.exerciseId === 'rdl' || input.exerciseId === 'mob_hamstring'
        ? lerp(shoulder.x, xMidfoot, 0.85)
        : shoulder.x + d * 0.04 * seg.upperArmPx;
    wrist = {
      x: hangX,
      y: shoulder.y + 0.96 * (seg.upperArmPx + seg.forearmPx),
    };
    elbow = {
      x: lerp(shoulder.x, wrist.x, 0.5) - d * 0.05 * seg.upperArmPx,
      y: shoulder.y + 0.52 * (seg.upperArmPx + seg.forearmPx),
    };
  }

  return {
    view: 'side',
    phase01,
    joints: { ankle, knee, hip, shoulder, head, elbow, wrist },
  };
}
