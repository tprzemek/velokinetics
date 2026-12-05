import type {
  ActiveSide,
  AngleBand,
  BikeMirrorLiveState,
  BikeMirrorMetricMatch,
  ExerciseId,
  ExerciseOrMobilityId,
  FacingDir,
  GymBikeAngleProfile,
  GymBikeAngleTargets,
  GymFrameAngles,
  GymViewMode,
  HealthStatus,
  Landmark2D,
  RepPhase,
  RepSubScores,
  RepSummary,
  SegmentStatusMap,
  SkeletonSegmentKey,
} from '../types/biomechanics';
import {
  POSE_LANDMARKS,
  angle2D,
  clamp,
  cyclingKneeFlexion,
  detectActiveSide,
  detectFacingDir,
  getSideIndices,
  horizontalDriftCm,
  mean,
  midfootPlumbXNorm,
  segmentAngleFromHorizontal,
  segmentAngleFromVertical,
  signedSegmentAngleFromVertical,
} from './geometry';

export type RepOrder = 'eccentric_first' | 'concentric_first';
export type PrimaryAngleKey = 'hipDeg' | 'kneeDeg' | 'elbowDeg';
export type MirrorPosturePhase = 'auto' | 'tdc' | 'bdc';

export interface ExerciseThresholds {
  /** Starting/lockout zone angle (top for ecc-first, peak for con-first) */
  topThresholdDeg: number;
  /** Threshold to enter descending eccentric (ecc-first) or ascending concentric (con-first) */
  startMoveThresholdDeg: number;
  /** Depth / turnaround zone threshold */
  turnaroundThresholdDeg: number;
  /** Threshold to finalize rep completion */
  completeThresholdDeg: number;
  /** Degrees past local extremum required to confirm phase reversal */
  reversalHysteresisDeg: number;
  /** Minimum angular ROM (deg) required for a valid rep */
  minRomDeg: number;
  /** Minimum rep duration (s) to reject noise spikes */
  minRepDurationSec: number;
}

export interface ExerciseConfig {
  id: ExerciseId;
  name: string;
  shortName: string;
  category: 'hinge' | 'squat' | 'unilateral' | 'press';
  view: GymViewMode;
  order: RepOrder;
  concentricFirst: boolean;
  primaryAngleKey: PrimaryAngleKey;
  primaryAngleLabel: string;
  defaultLoadKg: number;
  idealTempoEccSec: [number, number];
  idealTempoConSec: [number, number];
  idealBottomDeg: [number, number];
  idealTopDeg: [number, number];
  maxPlumbDriftIdealCm: number;
  maxPlumbDriftRedCm: number;
  thresholds: ExerciseThresholds;
  cyclingTransferCue: string;
}

export const EXERCISE_LIST: readonly ExerciseId[] = [
  'rdl',
  'squat_back',
  'squat_goblet',
  'split_squat',
  'step_up',
  'leg_press',
  'ohp_front',
  'ohp_side',
] as const;

export const EXERCISE_CONFIGS: Record<ExerciseId, ExerciseConfig> = {
  rdl: {
    id: 'rdl',
    name: 'Romanian Deadlift (RDL)',
    shortName: 'RDL / Hip Hinge',
    category: 'hinge',
    view: 'side',
    order: 'eccentric_first',
    concentricFirst: false,
    primaryAngleKey: 'hipDeg',
    primaryAngleLabel: 'Hip',
    defaultLoadKg: 60,
    idealTempoEccSec: [1.4, 3.5],
    idealTempoConSec: [0.5, 1.8],
    idealBottomDeg: [65, 95],
    idealTopDeg: [168, 180],
    maxPlumbDriftIdealCm: 5,
    maxPlumbDriftRedCm: 9,
    thresholds: {
      topThresholdDeg: 155,
      startMoveThresholdDeg: 148,
      turnaroundThresholdDeg: 115,
      completeThresholdDeg: 158,
      reversalHysteresisDeg: 8,
      minRomDeg: 40,
      minRepDurationSec: 0.8,
    },
    cyclingTransferCue: 'Builds posterior-chain hip-hinge stability for sustained aero climbs.',
  },
  squat_back: {
    id: 'squat_back',
    name: 'Back Squat',
    shortName: 'Back Squat',
    category: 'squat',
    view: 'side',
    order: 'eccentric_first',
    concentricFirst: false,
    primaryAngleKey: 'kneeDeg',
    primaryAngleLabel: 'Knee',
    defaultLoadKg: 70,
    idealTempoEccSec: [1.4, 3.5],
    idealTempoConSec: [0.5, 1.8],
    idealBottomDeg: [70, 100],
    idealTopDeg: [168, 180],
    maxPlumbDriftIdealCm: 6,
    maxPlumbDriftRedCm: 10,
    thresholds: {
      topThresholdDeg: 160,
      startMoveThresholdDeg: 152,
      turnaroundThresholdDeg: 115,
      completeThresholdDeg: 160,
      reversalHysteresisDeg: 8,
      minRomDeg: 45,
      minRepDurationSec: 0.8,
    },
    cyclingTransferCue: 'Develops peak quad & glute drive force matching 12-to-5 o-clock pedal power.',
  },
  squat_goblet: {
    id: 'squat_goblet',
    name: 'Goblet Squat',
    shortName: 'Goblet Squat',
    category: 'squat',
    view: 'side',
    order: 'eccentric_first',
    concentricFirst: false,
    primaryAngleKey: 'kneeDeg',
    primaryAngleLabel: 'Knee',
    defaultLoadKg: 24,
    idealTempoEccSec: [1.4, 3.5],
    idealTempoConSec: [0.5, 1.8],
    idealBottomDeg: [70, 100],
    idealTopDeg: [168, 180],
    maxPlumbDriftIdealCm: 6,
    maxPlumbDriftRedCm: 10,
    thresholds: {
      topThresholdDeg: 160,
      startMoveThresholdDeg: 152,
      turnaroundThresholdDeg: 115,
      completeThresholdDeg: 160,
      reversalHysteresisDeg: 8,
      minRomDeg: 45,
      minRepDurationSec: 0.8,
    },
    cyclingTransferCue: 'Reinforces upright thoracic posture & deep ankle-knee-hip coordination.',
  },
  split_squat: {
    id: 'split_squat',
    name: 'Split / Bulgarian Split Squat',
    shortName: 'Split Squat',
    category: 'unilateral',
    view: 'side',
    order: 'eccentric_first',
    concentricFirst: false,
    primaryAngleKey: 'kneeDeg',
    primaryAngleLabel: 'Lead Knee',
    defaultLoadKg: 30,
    idealTempoEccSec: [1.4, 3.5],
    idealTempoConSec: [0.5, 1.8],
    idealBottomDeg: [80, 105],
    idealTopDeg: [162, 178],
    maxPlumbDriftIdealCm: 6,
    maxPlumbDriftRedCm: 10,
    thresholds: {
      topThresholdDeg: 152,
      startMoveThresholdDeg: 145,
      turnaroundThresholdDeg: 118,
      completeThresholdDeg: 154,
      reversalHysteresisDeg: 8,
      minRomDeg: 35,
      minRepDurationSec: 0.8,
    },
    cyclingTransferCue: 'Eliminates L/R leg power imbalance & stabilizes pelvic tracking on the saddle.',
  },
  step_up: {
    id: 'step_up',
    name: 'Cycling Step-Up',
    shortName: 'Step-Up',
    category: 'unilateral',
    view: 'side',
    order: 'concentric_first',
    concentricFirst: true,
    primaryAngleKey: 'kneeDeg',
    primaryAngleLabel: 'Lead Knee',
    defaultLoadKg: 20,
    idealTempoEccSec: [1.2, 3.5],
    idealTempoConSec: [0.5, 1.8],
    idealBottomDeg: [80, 105],
    idealTopDeg: [165, 178],
    maxPlumbDriftIdealCm: 6,
    maxPlumbDriftRedCm: 10,
    thresholds: {
      topThresholdDeg: 158,
      startMoveThresholdDeg: 115,
      turnaroundThresholdDeg: 158,
      completeThresholdDeg: 118,
      reversalHysteresisDeg: 8,
      minRomDeg: 40,
      minRepDurationSec: 0.8,
    },
    cyclingTransferCue: 'Directly mirrors concentric unilateral pedal extension from TDC to BDC.',
  },
  leg_press: {
    id: 'leg_press',
    name: '45° Leg Press',
    shortName: 'Leg Press',
    category: 'squat',
    view: 'side',
    order: 'eccentric_first',
    concentricFirst: false,
    primaryAngleKey: 'kneeDeg',
    primaryAngleLabel: 'Knee',
    defaultLoadKg: 120,
    idealTempoEccSec: [1.4, 3.5],
    idealTempoConSec: [0.5, 1.8],
    idealBottomDeg: [75, 100],
    idealTopDeg: [158, 172],
    maxPlumbDriftIdealCm: 6,
    maxPlumbDriftRedCm: 10,
    thresholds: {
      topThresholdDeg: 148,
      startMoveThresholdDeg: 142,
      turnaroundThresholdDeg: 112,
      completeThresholdDeg: 148,
      reversalHysteresisDeg: 8,
      minRomDeg: 35,
      minRepDurationSec: 0.8,
    },
    cyclingTransferCue: 'High-force cycling leg drive with soft-knee lockout control (never >175°).',
  },
  ohp_front: {
    id: 'ohp_front',
    name: 'Standing Overhead Press (Front)',
    shortName: 'OHP · Front',
    category: 'press',
    view: 'front',
    order: 'concentric_first',
    concentricFirst: true,
    primaryAngleKey: 'elbowDeg',
    primaryAngleLabel: 'Elbow',
    defaultLoadKg: 40,
    idealTempoEccSec: [1.4, 3.5],
    idealTempoConSec: [0.5, 1.8],
    idealBottomDeg: [55, 85],
    idealTopDeg: [168, 180],
    maxPlumbDriftIdealCm: 5,
    maxPlumbDriftRedCm: 9,
    thresholds: {
      topThresholdDeg: 160,
      startMoveThresholdDeg: 102,
      turnaroundThresholdDeg: 160,
      completeThresholdDeg: 95,
      reversalHysteresisDeg: 10,
      minRomDeg: 60,
      minRepDurationSec: 0.8,
    },
    cyclingTransferCue: 'Balances L/R shoulder girdle endurance for long rides on hoods & aerobars.',
  },
  ohp_side: {
    id: 'ohp_side',
    name: 'Standing Overhead Press (Side)',
    shortName: 'OHP · Side',
    category: 'press',
    view: 'side',
    order: 'concentric_first',
    concentricFirst: true,
    primaryAngleKey: 'elbowDeg',
    primaryAngleLabel: 'Elbow',
    defaultLoadKg: 40,
    idealTempoEccSec: [1.4, 3.5],
    idealTempoConSec: [0.5, 1.8],
    idealBottomDeg: [55, 85],
    idealTopDeg: [168, 180],
    maxPlumbDriftIdealCm: 5,
    maxPlumbDriftRedCm: 9,
    thresholds: {
      topThresholdDeg: 160,
      startMoveThresholdDeg: 102,
      turnaroundThresholdDeg: 160,
      completeThresholdDeg: 95,
      reversalHysteresisDeg: 10,
      minRomDeg: 60,
      minRepDurationSec: 0.8,
    },
    cyclingTransferCue: 'Trains anti-extension core bracing & thoracic overhead stack without lumbar arch.',
  },
};

export function isExerciseId(id: ExerciseOrMobilityId): id is ExerciseId {
  return Object.prototype.hasOwnProperty.call(EXERCISE_CONFIGS, id);
}

export function getExerciseConfig(id: ExerciseId): ExerciseConfig {
  return EXERCISE_CONFIGS[id];
}

// ============================================================================
// Helpers
// ============================================================================

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function worstStatus(a: HealthStatus | undefined, b: HealthStatus): HealthStatus {
  if (a === 'red' || b === 'red') return 'red';
  if (a === 'yellow' || b === 'yellow') return 'yellow';
  return 'green';
}

function setWorst(map: SegmentStatusMap, key: SkeletonSegmentKey, status: HealthStatus): void {
  map[key] = worstStatus(map[key], status);
}

export function rangeScore(
  value: number | null | undefined,
  band: readonly [number, number],
  tolerance: number
): number {
  if (value === null || value === undefined || !Number.isFinite(value)) return 80;
  const lo = Math.min(band[0], band[1]);
  const hi = Math.max(band[0], band[1]);
  if (value >= lo && value <= hi) return 100;
  const dist = value < lo ? lo - value : value - hi;
  const safeTol = Math.max(tolerance, 1e-4);
  return Math.round(clamp(100 * (1 - dist / safeTol), 0, 100));
}

export function evaluateBandStatus(
  value: number | null | undefined,
  ideal: readonly [number, number],
  cautionBuffer: number
): HealthStatus {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'green';
  const lo = Math.min(ideal[0], ideal[1]);
  const hi = Math.max(ideal[0], ideal[1]);
  if (value >= lo && value <= hi) return 'green';
  const buf = Math.max(0, cautionBuffer);
  if (value >= lo - buf && value <= hi + buf) return 'yellow';
  return 'red';
}

function createEmptyAngles(): GymFrameAngles {
  return {
    hipDeg: null,
    kneeDeg: null,
    kneeFlexionDeg: null,
    torsoFromVerticalDeg: null,
    torsoSignedDeg: null,
    torsoFromHorizontalDeg: null,
    shinFromVerticalDeg: null,
    ankleDeg: null,
    shoulderDeg: null,
    elbowDeg: null,
    elbowLeftDeg: null,
    elbowRightDeg: null,
    elbowSymmetryDiffDeg: null,
    forearmFlareDeg: null,
    barTiltDeg: null,
    headAlignmentDiffDeg: null,
    barAboveShoulderCm: null,
    kneeOverToeCm: null,
    plumbDriftCm: null,
    lumbarSwayCm: null,
    hipLiftCm: null,
  };
}

// ============================================================================
// Aspect-Corrected Frame Angle Computation
// ============================================================================

export interface ComputeAnglesOptions {
  side?: ActiveSide;
  facingDir?: FacingDir;
  cmPerPx?: number;
  view?: GymViewMode;
  minVisibility?: number;
  seatHipYNorm?: number | null;
  startHipXNorm?: number | null;
}

export function computeGymFrameAngles(
  landmarks: readonly Landmark2D[],
  frameWidth: number,
  frameHeight: number,
  options?: ComputeAnglesOptions
): GymFrameAngles {
  if (
    !Array.isArray(landmarks) ||
    landmarks.length < 33 ||
    !Number.isFinite(frameWidth) ||
    !Number.isFinite(frameHeight) ||
    frameWidth <= 0 ||
    frameHeight <= 0
  ) {
    return createEmptyAngles();
  }

  const minVis = options?.minVisibility ?? 0.45;
  const vis = (idx: number): boolean => {
    const lm = landmarks[idx];
    return (
      lm !== undefined &&
      Number.isFinite(lm.x) &&
      Number.isFinite(lm.y) &&
      Number.isFinite(lm.visibility) &&
      lm.visibility >= minVis
    );
  };

  const side = options?.side ?? detectActiveSide(landmarks);
  const facingDir = options?.facingDir ?? detectFacingDir(landmarks, side);
  const idx = getSideIndices(side);
  const cmPerPx =
    options?.cmPerPx !== undefined && Number.isFinite(options.cmPerPx) && options.cmPerPx > 0
      ? options.cmPerPx
      : 0;
  const view: GymViewMode = options?.view ?? 'side';

  const hipDeg =
    vis(idx.shoulder) && vis(idx.hip) && vis(idx.knee)
      ? angle2D(landmarks[idx.shoulder], landmarks[idx.hip], landmarks[idx.knee], frameWidth, frameHeight)
      : null;

  const kneeDeg =
    vis(idx.hip) && vis(idx.knee) && vis(idx.ankle)
      ? angle2D(landmarks[idx.hip], landmarks[idx.knee], landmarks[idx.ankle], frameWidth, frameHeight)
      : null;

  const kneeFlexionDeg = kneeDeg !== null ? cyclingKneeFlexion(kneeDeg) : null;

  const torsoFromVerticalDeg =
    vis(idx.hip) && vis(idx.shoulder)
      ? segmentAngleFromVertical(landmarks[idx.hip], landmarks[idx.shoulder], frameWidth, frameHeight)
      : null;

  const torsoSignedDeg =
    vis(idx.hip) && vis(idx.shoulder)
      ? signedSegmentAngleFromVertical(
          landmarks[idx.hip],
          landmarks[idx.shoulder],
          frameWidth,
          frameHeight,
          facingDir
        )
      : null;

  const torsoFromHorizontalDeg =
    vis(idx.hip) && vis(idx.shoulder)
      ? segmentAngleFromHorizontal(
          landmarks[idx.hip],
          landmarks[idx.shoulder],
          frameWidth,
          frameHeight,
          facingDir
        )
      : null;

  const shinFromVerticalDeg =
    vis(idx.ankle) && vis(idx.knee)
      ? segmentAngleFromVertical(landmarks[idx.ankle], landmarks[idx.knee], frameWidth, frameHeight)
      : null;

  const ankleDeg =
    vis(idx.knee) && vis(idx.ankle) && vis(idx.footIndex)
      ? angle2D(
          landmarks[idx.knee],
          landmarks[idx.ankle],
          landmarks[idx.footIndex],
          frameWidth,
          frameHeight
        )
      : null;

  const shoulderDeg =
    vis(idx.hip) && vis(idx.shoulder) && vis(idx.elbow)
      ? angle2D(
          landmarks[idx.hip],
          landmarks[idx.shoulder],
          landmarks[idx.elbow],
          frameWidth,
          frameHeight
        )
      : null;

  const elbowLeftDeg =
    vis(POSE_LANDMARKS.LEFT_SHOULDER) &&
    vis(POSE_LANDMARKS.LEFT_ELBOW) &&
    vis(POSE_LANDMARKS.LEFT_WRIST)
      ? angle2D(
          landmarks[POSE_LANDMARKS.LEFT_SHOULDER],
          landmarks[POSE_LANDMARKS.LEFT_ELBOW],
          landmarks[POSE_LANDMARKS.LEFT_WRIST],
          frameWidth,
          frameHeight
        )
      : null;

  const elbowRightDeg =
    vis(POSE_LANDMARKS.RIGHT_SHOULDER) &&
    vis(POSE_LANDMARKS.RIGHT_ELBOW) &&
    vis(POSE_LANDMARKS.RIGHT_WRIST)
      ? angle2D(
          landmarks[POSE_LANDMARKS.RIGHT_SHOULDER],
          landmarks[POSE_LANDMARKS.RIGHT_ELBOW],
          landmarks[POSE_LANDMARKS.RIGHT_WRIST],
          frameWidth,
          frameHeight
        )
      : null;

  let elbowDeg: number | null;
  if (view === 'front') {
    if (elbowLeftDeg !== null && elbowRightDeg !== null) {
      elbowDeg = 0.5 * (elbowLeftDeg + elbowRightDeg);
    } else {
      elbowDeg = elbowLeftDeg ?? elbowRightDeg;
    }
  } else {
    elbowDeg = side === 'left' ? elbowLeftDeg : elbowRightDeg;
  }

  const elbowSymmetryDiffDeg =
    elbowLeftDeg !== null && elbowRightDeg !== null ? Math.abs(elbowLeftDeg - elbowRightDeg) : null;

  const flareL =
    vis(POSE_LANDMARKS.LEFT_ELBOW) && vis(POSE_LANDMARKS.LEFT_WRIST)
      ? segmentAngleFromVertical(
          landmarks[POSE_LANDMARKS.LEFT_ELBOW],
          landmarks[POSE_LANDMARKS.LEFT_WRIST],
          frameWidth,
          frameHeight
        )
      : null;
  const flareR =
    vis(POSE_LANDMARKS.RIGHT_ELBOW) && vis(POSE_LANDMARKS.RIGHT_WRIST)
      ? segmentAngleFromVertical(
          landmarks[POSE_LANDMARKS.RIGHT_ELBOW],
          landmarks[POSE_LANDMARKS.RIGHT_WRIST],
          frameWidth,
          frameHeight
        )
      : null;
  const forearmFlareDeg =
    flareL !== null && flareR !== null ? Math.max(flareL, flareR) : (flareL ?? flareR);

  let barTiltDeg: number | null = null;
  if (vis(POSE_LANDMARKS.LEFT_WRIST) && vis(POSE_LANDMARKS.RIGHT_WRIST)) {
    const dxPx = Math.abs(
      (landmarks[POSE_LANDMARKS.RIGHT_WRIST].x - landmarks[POSE_LANDMARKS.LEFT_WRIST].x) * frameWidth
    );
    const dyPx = Math.abs(
      (landmarks[POSE_LANDMARKS.RIGHT_WRIST].y - landmarks[POSE_LANDMARKS.LEFT_WRIST].y) * frameHeight
    );
    if (dxPx > 1e-3) {
      barTiltDeg = (Math.atan2(dyPx, dxPx) * 180) / Math.PI;
    }
  }

  let headAlignmentDiffDeg: number | null = null;
  const headPt = vis(idx.ear)
    ? landmarks[idx.ear]
    : vis(POSE_LANDMARKS.NOSE)
      ? landmarks[POSE_LANDMARKS.NOSE]
      : null;
  if (headPt !== null && vis(idx.shoulder) && torsoSignedDeg !== null) {
    const neckSigned = signedSegmentAngleFromVertical(
      landmarks[idx.shoulder],
      headPt,
      frameWidth,
      frameHeight,
      facingDir
    );
    if (neckSigned !== null) {
      headAlignmentDiffDeg = Math.abs(neckSigned - torsoSignedDeg);
    }
  }

  let barAboveShoulderCm: number | null = null;
  if (cmPerPx > 0) {
    if (
      view === 'front' &&
      vis(POSE_LANDMARKS.LEFT_SHOULDER) &&
      vis(POSE_LANDMARKS.RIGHT_SHOULDER) &&
      vis(POSE_LANDMARKS.LEFT_WRIST) &&
      vis(POSE_LANDMARKS.RIGHT_WRIST)
    ) {
      const shY =
        0.5 *
        (landmarks[POSE_LANDMARKS.LEFT_SHOULDER].y + landmarks[POSE_LANDMARKS.RIGHT_SHOULDER].y);
      const wrY =
        0.5 * (landmarks[POSE_LANDMARKS.LEFT_WRIST].y + landmarks[POSE_LANDMARKS.RIGHT_WRIST].y);
      barAboveShoulderCm = (shY - wrY) * frameHeight * cmPerPx;
    } else if (vis(idx.shoulder) && vis(idx.wrist)) {
      barAboveShoulderCm = (landmarks[idx.shoulder].y - landmarks[idx.wrist].y) * frameHeight * cmPerPx;
    }
  }

  const kneeOverToeCm =
    cmPerPx > 0 && vis(idx.knee) && vis(idx.footIndex)
      ? (landmarks[idx.knee].x - landmarks[idx.footIndex].x) * frameWidth * facingDir * cmPerPx
      : null;

  let plumbDriftCm: number | null = null;
  if (cmPerPx > 0) {
    const midfootX = midfootPlumbXNorm(landmarks, side);
    const loadX =
      view === 'front' && vis(POSE_LANDMARKS.LEFT_WRIST) && vis(POSE_LANDMARKS.RIGHT_WRIST)
        ? 0.5 * (landmarks[POSE_LANDMARKS.LEFT_WRIST].x + landmarks[POSE_LANDMARKS.RIGHT_WRIST].x)
        : vis(idx.wrist)
          ? landmarks[idx.wrist].x
          : null;
    if (midfootX !== null && loadX !== null) {
      plumbDriftCm = horizontalDriftCm(loadX, midfootX, frameWidth, cmPerPx);
    }
  }

  const lumbarSwayCm =
    cmPerPx > 0 && vis(idx.hip) && options?.startHipXNorm != null && Number.isFinite(options.startHipXNorm)
      ? Math.abs((landmarks[idx.hip].x - options.startHipXNorm) * frameWidth) * cmPerPx
      : null;

  const hipLiftCm =
    cmPerPx > 0 && vis(idx.hip) && options?.seatHipYNorm != null && Number.isFinite(options.seatHipYNorm)
      ? Math.max(0, (options.seatHipYNorm - landmarks[idx.hip].y) * frameHeight * cmPerPx)
      : null;

  return {
    hipDeg,
    kneeDeg,
    kneeFlexionDeg,
    torsoFromVerticalDeg,
    torsoSignedDeg,
    torsoFromHorizontalDeg,
    shinFromVerticalDeg,
    ankleDeg,
    shoulderDeg,
    elbowDeg,
    elbowLeftDeg,
    elbowRightDeg,
    elbowSymmetryDiffDeg,
    forearmFlareDeg,
    barTiltDeg,
    headAlignmentDiffDeg,
    barAboveShoulderCm,
    kneeOverToeCm,
    plumbDriftCm,
    lumbarSwayCm,
    hipLiftCm,
  };
}

// ============================================================================
// Live Segment Health & Fault Evaluation
// ============================================================================

export interface FrameHealthEvaluation {
  segmentStatuses: SegmentStatusMap;
  faults: string[];
  criticalFaults: string[];
  overallStatus: HealthStatus;
}

export function evaluateFrameHealth(
  exerciseId: ExerciseId,
  angles: GymFrameAngles,
  phase: RepPhase
): FrameHealthEvaluation {
  const segmentStatuses: SegmentStatusMap = {
    torso: 'green',
    thigh: 'green',
    shin: 'green',
    upperArm: 'green',
    forearm: 'green',
    neckHead: 'green',
  };
  const faults: string[] = [];
  const criticalFaults: string[] = [];

  const pushFault = (msg: string, critical = false): void => {
    if (!faults.includes(msg)) faults.push(msg);
    if (critical && !criticalFaults.includes(msg)) criticalFaults.push(msg);
  };

  switch (exerciseId) {
    case 'rdl': {
      if (angles.kneeDeg !== null) {
        if (angles.kneeDeg < 140) {
          setWorst(segmentStatuses, 'thigh', 'red');
          setWorst(segmentStatuses, 'shin', 'red');
          pushFault('Squatting pattern — keep knee soft (155–172°)', true);
        } else if (angles.kneeDeg < 155 || angles.kneeDeg > 174) {
          setWorst(segmentStatuses, 'thigh', 'yellow');
          setWorst(segmentStatuses, 'shin', 'yellow');
        }
      }
      if (angles.shinFromVerticalDeg !== null) {
        if (angles.shinFromVerticalDeg > 18) {
          setWorst(segmentStatuses, 'shin', 'red');
          pushFault('Shins drifting forward (>18°) — push hips back', false);
        } else if (angles.shinFromVerticalDeg > 12) {
          setWorst(segmentStatuses, 'shin', 'yellow');
        }
      }
      if (angles.torsoFromVerticalDeg !== null && (phase === 'bottom' || (angles.hipDeg !== null && angles.hipDeg < 120))) {
        const torsoSt = evaluateBandStatus(angles.torsoFromVerticalDeg, [55, 85], 10);
        setWorst(segmentStatuses, 'torso', torsoSt);
        if (torsoSt === 'red') {
          pushFault('Hinge angle out of target range (55–85° torso)', false);
        }
      }
      if (phase === 'top' && angles.torsoSignedDeg !== null && angles.torsoSignedDeg < -8) {
        setWorst(segmentStatuses, 'torso', 'red');
        pushFault('Lumbar hyperextension at lockout', true);
      }
      if (angles.headAlignmentDiffDeg != null) {
        if (angles.headAlignmentDiffDeg > 26) {
          setWorst(segmentStatuses, 'neckHead', 'red');
          pushFault('Keep head/neck neutral with spine', false);
        } else if (angles.headAlignmentDiffDeg > 18) {
          setWorst(segmentStatuses, 'neckHead', 'yellow');
        }
      }
      if (angles.plumbDriftCm != null) {
        if (angles.plumbDriftCm > 9) {
          setWorst(segmentStatuses, 'upperArm', 'red');
          setWorst(segmentStatuses, 'forearm', 'red');
          pushFault('Bar drifted >9 cm off midfoot — keep lats tight', true);
        } else if (angles.plumbDriftCm > 5) {
          setWorst(segmentStatuses, 'upperArm', 'yellow');
          setWorst(segmentStatuses, 'forearm', 'yellow');
        }
      }
      break;
    }

    case 'squat_back':
    case 'squat_goblet': {
      const torsoGreen: [number, number] = exerciseId === 'squat_back' ? [22, 45] : [10, 30];
      const torsoRedMax = exerciseId === 'squat_back' ? 55 : 40;
      const inDepth = phase === 'bottom' || (angles.kneeDeg !== null && angles.kneeDeg < 130);

      if (angles.torsoFromVerticalDeg !== null && inDepth) {
        if (angles.torsoFromVerticalDeg > torsoRedMax) {
          setWorst(segmentStatuses, 'torso', 'red');
          pushFault('Excessive forward torso lean', true);
        } else if (angles.torsoFromVerticalDeg > torsoGreen[1]) {
          setWorst(segmentStatuses, 'torso', 'yellow');
        }
      }
      if (angles.shinFromVerticalDeg !== null) {
        if (angles.shinFromVerticalDeg > 42) {
          setWorst(segmentStatuses, 'shin', 'red');
          pushFault('Excessive forward shin collapse (>42°)', false);
        } else if (angles.shinFromVerticalDeg > 35) {
          setWorst(segmentStatuses, 'shin', 'yellow');
        }
      }
      if (
        inDepth &&
        angles.torsoFromVerticalDeg !== null &&
        angles.shinFromVerticalDeg !== null
      ) {
        const diff = Math.abs(angles.torsoFromVerticalDeg - angles.shinFromVerticalDeg);
        if (diff > 26) {
          setWorst(segmentStatuses, 'torso', 'red');
        } else if (diff > 18) {
          setWorst(segmentStatuses, 'torso', 'yellow');
        }
      }
      if (angles.kneeOverToeCm != null) {
        if (angles.kneeOverToeCm > 14) {
          setWorst(segmentStatuses, 'thigh', 'red');
          pushFault('Excessive knee travel past toes (>14 cm)', false);
        } else if (angles.kneeOverToeCm > 10) {
          setWorst(segmentStatuses, 'thigh', 'yellow');
        }
      }
      if (angles.plumbDriftCm != null) {
        if (angles.plumbDriftCm > 10) {
          setWorst(segmentStatuses, 'upperArm', 'red');
          setWorst(segmentStatuses, 'forearm', 'red');
          pushFault('Bar drifting off midfoot balance line', true);
        } else if (angles.plumbDriftCm > 6) {
          setWorst(segmentStatuses, 'upperArm', 'yellow');
          setWorst(segmentStatuses, 'forearm', 'yellow');
        }
      }
      break;
    }

    case 'split_squat': {
      if (angles.shinFromVerticalDeg !== null) {
        if (angles.shinFromVerticalDeg > 28) {
          setWorst(segmentStatuses, 'shin', 'red');
          pushFault('Excessive lead-shin angle (>28°)', true);
        } else if (angles.shinFromVerticalDeg > 20) {
          setWorst(segmentStatuses, 'shin', 'yellow');
        }
      }
      if (angles.torsoFromVerticalDeg !== null) {
        if (angles.torsoFromVerticalDeg > 35) {
          setWorst(segmentStatuses, 'torso', 'red');
          pushFault('Excessive forward torso collapse (>35°)', true);
        } else if (angles.torsoFromVerticalDeg > 25) {
          setWorst(segmentStatuses, 'torso', 'yellow');
        }
      }
      if (angles.kneeOverToeCm != null) {
        if (angles.kneeOverToeCm > 12) {
          setWorst(segmentStatuses, 'thigh', 'red');
          pushFault('Lead knee drifting too far past toes (>12 cm)', false);
        } else if (angles.kneeOverToeCm > 8) {
          setWorst(segmentStatuses, 'thigh', 'yellow');
        }
      }
      if (angles.plumbDriftCm != null && angles.plumbDriftCm > 10) {
        setWorst(segmentStatuses, 'upperArm', 'red');
        setWorst(segmentStatuses, 'forearm', 'red');
        pushFault('Load drifting off midfoot balance line', false);
      }
      break;
    }

    case 'step_up': {
      if (angles.shinFromVerticalDeg !== null) {
        if (angles.shinFromVerticalDeg > 28) {
          setWorst(segmentStatuses, 'shin', 'red');
          pushFault('Excessive lead-shin angle (>28°)', false);
        } else if (angles.shinFromVerticalDeg > 22) {
          setWorst(segmentStatuses, 'shin', 'yellow');
        }
      }
      if (angles.torsoFromVerticalDeg !== null) {
        if (angles.torsoFromVerticalDeg > 38) {
          setWorst(segmentStatuses, 'torso', 'red');
          pushFault('Excessive torso swing/momentum (>38°)', true);
        } else if (angles.torsoFromVerticalDeg > 30) {
          setWorst(segmentStatuses, 'torso', 'yellow');
        }
      }
      if (phase === 'top' && angles.kneeDeg !== null && angles.kneeDeg > 155) {
        const lockSt = evaluateBandStatus(angles.kneeDeg, [165, 178], 5);
        setWorst(segmentStatuses, 'thigh', lockSt);
      }
      break;
    }

    case 'leg_press': {
      if (angles.kneeDeg !== null) {
        if (angles.kneeDeg > 175) {
          setWorst(segmentStatuses, 'thigh', 'red');
          setWorst(segmentStatuses, 'shin', 'red');
          pushFault('Knee hyperextension (>175°) — avoid full snap lockout', true);
        } else if (angles.kneeDeg > 172) {
          setWorst(segmentStatuses, 'thigh', 'yellow');
          setWorst(segmentStatuses, 'shin', 'yellow');
        }
      }
      if (angles.hipLiftCm != null) {
        if (angles.hipLiftCm > 5) {
          setWorst(segmentStatuses, 'torso', 'red');
          pushFault('Pelvis lifting off pad (>5 cm butt-wink)', true);
        } else if (angles.hipLiftCm > 3) {
          setWorst(segmentStatuses, 'torso', 'yellow');
        }
      }
      break;
    }

    case 'ohp_front': {
      segmentStatuses.leftArm = 'green';
      segmentStatuses.rightArm = 'green';
      if (angles.elbowSymmetryDiffDeg != null) {
        if (angles.elbowSymmetryDiffDeg > 12) {
          const leftLag =
            angles.elbowLeftDeg != null &&
            angles.elbowRightDeg != null &&
            angles.elbowLeftDeg < angles.elbowRightDeg;
          setWorst(segmentStatuses, leftLag ? 'leftArm' : 'rightArm', 'red');
          setWorst(segmentStatuses, leftLag ? 'rightArm' : 'leftArm', 'yellow');
          pushFault('L/R elbow asymmetry (>12°)', true);
        } else if (angles.elbowSymmetryDiffDeg > 6) {
          setWorst(segmentStatuses, 'leftArm', 'yellow');
          setWorst(segmentStatuses, 'rightArm', 'yellow');
        }
      }
      if (angles.forearmFlareDeg != null) {
        if (angles.forearmFlareDeg > 18) {
          setWorst(segmentStatuses, 'leftArm', 'red');
          setWorst(segmentStatuses, 'rightArm', 'red');
          pushFault('Forearms flaring out (>18°) — stack wrists over elbows', false);
        } else if (angles.forearmFlareDeg > 10) {
          setWorst(segmentStatuses, 'leftArm', 'yellow');
          setWorst(segmentStatuses, 'rightArm', 'yellow');
        }
      }
      if (angles.barTiltDeg != null) {
        if (angles.barTiltDeg > 8) {
          setWorst(segmentStatuses, 'leftArm', 'red');
          setWorst(segmentStatuses, 'rightArm', 'red');
          pushFault('Uneven bar tilt (>8°)', false);
        } else if (angles.barTiltDeg > 4) {
          setWorst(segmentStatuses, 'leftArm', 'yellow');
          setWorst(segmentStatuses, 'rightArm', 'yellow');
        }
      }
      break;
    }

    case 'ohp_side': {
      if (angles.torsoSignedDeg !== null) {
        if (angles.torsoSignedDeg < -12) {
          setWorst(segmentStatuses, 'torso', 'red');
          pushFault('Excessive backward lean / lumbar arch (>12°)', true);
        } else if (angles.torsoSignedDeg > 12) {
          setWorst(segmentStatuses, 'torso', 'red');
          pushFault('Excessive forward lean', false);
        } else if (angles.torsoSignedDeg < -5 || angles.torsoSignedDeg > 6) {
          setWorst(segmentStatuses, 'torso', 'yellow');
        }
      }
      if (angles.lumbarSwayCm != null) {
        if (angles.lumbarSwayCm > 7) {
          setWorst(segmentStatuses, 'torso', 'red');
          pushFault('Hip/lumbar sway (>7 cm) — brace core & glutes', false);
        } else if (angles.lumbarSwayCm > 4) {
          setWorst(segmentStatuses, 'torso', 'yellow');
        }
      }
      if (angles.plumbDriftCm != null) {
        if (angles.plumbDriftCm > 9) {
          setWorst(segmentStatuses, 'upperArm', 'red');
          setWorst(segmentStatuses, 'forearm', 'red');
          pushFault('Bar drifting forward of midfoot/ear line', true);
        } else if (angles.plumbDriftCm > 5) {
          setWorst(segmentStatuses, 'upperArm', 'yellow');
          setWorst(segmentStatuses, 'forearm', 'yellow');
        }
      }
      break;
    }

    default: {
      const _exhaustive: never = exerciseId;
      void _exhaustive;
    }
  }

  let overallStatus: HealthStatus = 'green';
  const values = Object.values(segmentStatuses);
  for (let i = 0; i < values.length; i += 1) {
    const st = values[i];
    if (st !== undefined) {
      overallStatus = worstStatus(overallStatus, st);
    }
  }
  if (criticalFaults.length > 0) {
    overallStatus = 'red';
  }

  return {
    segmentStatuses,
    faults,
    criticalFaults,
    overallStatus,
  };
}

// ============================================================================
// Weighted Rep Scoring & Coaching Feedback
// ============================================================================

export function computeWeightedRepScore(subScores: RepSubScores): number {
  return Math.round(
    clamp(
      0.35 * subScores.rom +
        0.3 * subScores.alignment +
        0.2 * subScores.path +
        0.15 * subScores.control,
      0,
      100
    )
  );
}

export interface CoachingFeedback {
  verdict: string;
  verdictStatus: HealthStatus;
  whatYouDoWell: string[];
  whatToImprove: string[];
}

export function generateCoachingFeedback(
  exerciseId: ExerciseId,
  reps: readonly RepSummary[],
  velocityLossPct: number
): CoachingFeedback {
  const config = EXERCISE_CONFIGS[exerciseId];
  if (reps.length === 0) {
    return {
      verdict: 'READY — Complete at least one full rep for biomechanics scoring & coaching.',
      verdictStatus: 'yellow',
      whatYouDoWell: ['Setup active — keep full body visible inside frame.'],
      whatToImprove: ['Perform a full controlled repetition through target ROM.'],
    };
  }

  const overallScore = Math.round(mean(reps.map((r) => r.score)));
  const hasRedRep = reps.some((r) => r.status === 'red');

  let verdictStatus: HealthStatus;
  let verdict: string;
  if (overallScore >= 85 && !hasRedRep) {
    verdictStatus = 'green';
    verdict = 'EXCELLENT — Clean cycling-transfer biomechanics & controlled load execution.';
  } else if (overallScore >= 70 && !hasRedRep) {
    verdictStatus = 'yellow';
    verdict = 'SOLID — Good foundational mechanics with targeted refinements available.';
  } else {
    verdictStatus = 'red';
    verdict = 'FORM PRIORITY — Correct flagged alignment/lockout faults before progressing load.';
  }

  const avgRom = mean(reps.map((r) => r.subScores.rom));
  const avgAlign = mean(reps.map((r) => r.subScores.alignment));
  const avgPath = mean(reps.map((r) => r.subScores.path));
  const avgControl = mean(reps.map((r) => r.subScores.control));
  const avgBottom = mean(reps.map((r) => r.primaryAngleBottomDeg));
  const avgTop = mean(reps.map((r) => r.primaryAngleTopDeg));
  const avgEcc = mean(reps.map((r) => r.eccentricSec));
  const avgCon = mean(reps.map((r) => r.concentricSec));
  const avgDrift = mean(reps.map((r) => r.maxPlumbDriftCm));

  const whatYouDoWell: string[] = [];
  const whatToImprove: string[] = [];

  if (avgRom >= 85) {
    whatYouDoWell.push(
      `Consistent ${config.primaryAngleLabel} ROM (${Math.round(avgBottom)}° bottom to ${Math.round(avgTop)}° lockout).`
    );
  }
  if (avgAlign >= 85) {
    whatYouDoWell.push(
      `Strong joint alignment & torso/shin posture stability (${Math.round(avgAlign)}/100).`
    );
  }
  if (avgPath >= 85) {
    whatYouDoWell.push(
      exerciseId === 'ohp_front'
        ? `Symmetric overhead bar path & stacked forearms (${Math.round(avgPath)}/100).`
        : exerciseId === 'leg_press'
          ? `Stable pelvic contact on seat pad throughout sled travel (${Math.round(avgPath)}/100).`
          : `Controlled load path over midfoot (avg drift ${avgDrift.toFixed(1)} cm).`
    );
  }
  if (avgControl >= 85) {
    whatYouDoWell.push(
      `Controlled tempo cadence (Ecc ${avgEcc.toFixed(1)}s / Con ${avgCon.toFixed(1)}s).`
    );
  }
  if (reps.length >= 2 && velocityLossPct <= 20) {
    whatYouDoWell.push(
      `Optimal cycling strength velocity loss (${velocityLossPct.toFixed(1)}% <= 20% threshold).`
    );
  }
  if (whatYouDoWell.length === 0) {
    whatYouDoWell.push(
      `Completed ${reps.length} full ${config.shortName} reps with consistent movement rhythm.`
    );
  }

  // Group faults by message across reps
  const faultRepsMap = new Map<string, number[]>();
  for (let i = 0; i < reps.length; i += 1) {
    const rep = reps[i];
    for (let j = 0; j < rep.faults.length; j += 1) {
      const f = rep.faults[j];
      const list = faultRepsMap.get(f) ?? [];
      list.push(rep.repNumber);
      faultRepsMap.set(f, list);
    }
  }
  for (const [faultMsg, repNums] of faultRepsMap.entries()) {
    if (whatToImprove.length >= 4) break;
    const prefix =
      repNums.length === 1
        ? `Rep ${repNums[0]}: `
        : repNums.length === reps.length
          ? `Reps 1–${reps.length}: `
          : `Reps ${repNums.join(', ')}: `;
    whatToImprove.push(`${prefix}${faultMsg}`);
  }

  if (whatToImprove.length < 4 && avgRom < 80) {
    whatToImprove.push(
      `Target ${config.primaryAngleLabel} bottom ${config.idealBottomDeg[0]}–${config.idealBottomDeg[1]}° & top ${config.idealTopDeg[0]}–${config.idealTopDeg[1]}° (avg ${Math.round(avgBottom)}° -> ${Math.round(avgTop)}°).`
    );
  }
  if (whatToImprove.length < 4 && avgAlign < 80) {
    whatToImprove.push(
      `Tighten alignment score (${Math.round(avgAlign)}/100) by keeping torso & shin angles inside target bands.`
    );
  }
  if (whatToImprove.length < 4 && avgPath < 80 && exerciseId !== 'leg_press') {
    whatToImprove.push(
      `Reduce load drift (${avgDrift.toFixed(1)} cm avg) closer to midfoot plumb line (<=${config.maxPlumbDriftIdealCm} cm).`
    );
  }
  if (whatToImprove.length < 4 && reps.length >= 2 && velocityLossPct > 20) {
    whatToImprove.push(
      `Velocity loss reached ${velocityLossPct.toFixed(1)}% (>20%) — trim rep count or rest longer for power quality.`
    );
  }
  if (whatToImprove.length === 0) {
    whatToImprove.push(
      `Maintain current mechanics and progress load gradually while keeping velocity loss <= 20%.`
    );
  }

  return {
    verdict,
    verdictStatus,
    whatYouDoWell: whatYouDoWell.slice(0, 4),
    whatToImprove: whatToImprove.slice(0, 4),
  };
}

// ============================================================================
// Dual-Order Hysteresis Rep State Machine
// ============================================================================

export interface RepFsmFrameInput {
  timeSec: number;
  angles: GymFrameAngles;
  heightCm: number;
  velocityMs: number;
  powerW: number;
  landmarks?: readonly Landmark2D[];
  activeSide?: ActiveSide;
}

export interface RepFsmStepResult {
  phase: RepPhase;
  completedRep: RepSummary | null;
  activeRepNumber: number;
  phaseProgress01: number;
}

type EccInternalState = 'idle_top' | 'eccentric' | 'bottom' | 'concentric' | 'concentric_lockout';
type ConInternalState = 'idle_bottom' | 'concentric' | 'top_hold' | 'eccentric' | 'eccentric_settle';

interface RepAccumulator {
  minHeightCm: number;
  maxHeightCm: number;
  maxPlumbDriftCm: number;
  maxKneeDeg: number;
  maxHipLiftCm: number;
  maxLumbarSwayCm: number;
  maxElbowSymDiffDeg: number;
  maxForearmFlareDeg: number;
  maxBarTiltDeg: number;
  worstTorsoSignedDeg: number | null;
  concentricVelocities: number[];
  concentricPowers: number[];
  bottomAngles: GymFrameAngles | null;
  topAngles: GymFrameAngles | null;
  faults: Set<string>;
  criticalFaults: Set<string>;
}

function createEmptyAccumulator(heightCm: number): RepAccumulator {
  const h = Number.isFinite(heightCm) ? heightCm : 0;
  return {
    minHeightCm: h,
    maxHeightCm: h,
    maxPlumbDriftCm: 0,
    maxKneeDeg: 0,
    maxHipLiftCm: 0,
    maxLumbarSwayCm: 0,
    maxElbowSymDiffDeg: 0,
    maxForearmFlareDeg: 0,
    maxBarTiltDeg: 0,
    worstTorsoSignedDeg: null,
    concentricVelocities: [],
    concentricPowers: [],
    bottomAngles: null,
    topAngles: null,
    faults: new Set<string>(),
    criticalFaults: new Set<string>(),
  };
}

function getPrimaryAngle(angles: GymFrameAngles, key: PrimaryAngleKey): number | null {
  const val = angles[key];
  return val !== null && Number.isFinite(val) ? val : null;
}

export class RepStateMachine {
  private readonly exerciseId: ExerciseId;
  private readonly config: ExerciseConfig;
  private eccState: EccInternalState = 'idle_top';
  private conState: ConInternalState = 'idle_bottom';
  private exposedPhase: RepPhase;
  private prevPrimary: number | null = null;
  private completedReps: RepSummary[] = [];

  // Shared baseline trackers
  private startHipXNorm: number | null = null;
  private seatHipYNorm: number | null = null;

  // Eccentric-first tracking
  private topPeakAngle = 0;
  private lastTopHoldTimeSec = 0;
  private repStartTimeSec = 0;
  private primaryTopStart = 170;
  private minAngle = 180;
  private minAngleTimeSec = 0;
  private lastBottomTimeSec = 0;
  private concentricStartSec = 0;
  private lockoutCrossTimeSec = 0;
  private lockoutPeakAngle = 0;
  private lockoutPeakTimeSec = 0;
  private plateauFrames = 0;

  // Concentric-first tracking
  private startMinAngle = 180;
  private lastBottomHoldTimeSec = 0;
  private primaryBottomStart = 80;
  private maxAngle = 0;
  private maxAngleTimeSec = 0;
  private lastTopTimeSec = 0;
  private concentricEndSec = 0;
  private eccentricStartSec = 0;
  private settleCrossTimeSec = 0;
  private settleMinAngle = 180;
  private settleMinTimeSec = 0;

  private acc: RepAccumulator = createEmptyAccumulator(0);

  constructor(exerciseId: ExerciseId) {
    this.exerciseId = exerciseId;
    this.config = EXERCISE_CONFIGS[exerciseId];
    this.exposedPhase = this.config.concentricFirst ? 'bottom' : 'top';
  }

  reset(): void {
    this.eccState = 'idle_top';
    this.conState = 'idle_bottom';
    this.exposedPhase = this.config.concentricFirst ? 'bottom' : 'top';
    this.prevPrimary = null;
    this.completedReps = [];
    this.startHipXNorm = null;
    this.seatHipYNorm = null;
    this.topPeakAngle = 0;
    this.lastTopHoldTimeSec = 0;
    this.repStartTimeSec = 0;
    this.primaryTopStart = 170;
    this.minAngle = 180;
    this.minAngleTimeSec = 0;
    this.lastBottomTimeSec = 0;
    this.concentricStartSec = 0;
    this.lockoutCrossTimeSec = 0;
    this.lockoutPeakAngle = 0;
    this.lockoutPeakTimeSec = 0;
    this.plateauFrames = 0;
    this.startMinAngle = 180;
    this.lastBottomHoldTimeSec = 0;
    this.primaryBottomStart = 80;
    this.maxAngle = 0;
    this.maxAngleTimeSec = 0;
    this.lastTopTimeSec = 0;
    this.concentricEndSec = 0;
    this.eccentricStartSec = 0;
    this.settleCrossTimeSec = 0;
    this.settleMinAngle = 180;
    this.settleMinTimeSec = 0;
    this.acc = createEmptyAccumulator(0);
  }

  getPhase(): RepPhase {
    return this.exposedPhase;
  }

  getCompletedReps(): readonly RepSummary[] {
    return this.completedReps;
  }

  getStartHipXNorm(): number | null {
    return this.startHipXNorm;
  }

  getSeatHipYNorm(): number | null {
    return this.seatHipYNorm;
  }

  private updateBaselines(input: RepFsmFrameInput): void {
    if (!input.landmarks || input.landmarks.length < 33) return;
    const side = input.activeSide ?? detectActiveSide(input.landmarks);
    const idx = getSideIndices(side);
    const hip = input.landmarks[idx.hip];
    if (!hip || hip.visibility < 0.45 || !Number.isFinite(hip.x) || !Number.isFinite(hip.y)) {
      return;
    }
    if (this.startHipXNorm === null) {
      this.startHipXNorm = hip.x;
    }
    if (this.seatHipYNorm === null) {
      this.seatHipYNorm = hip.y;
    } else if (this.exerciseId === 'leg_press' && hip.y > this.seatHipYNorm) {
      this.seatHipYNorm = hip.y;
    }
  }

  private accumulateFrame(input: RepFsmFrameInput, phase: RepPhase, isConcentric: boolean): void {
    const { angles, heightCm, velocityMs, powerW } = input;
    if (Number.isFinite(heightCm)) {
      this.acc.minHeightCm = Math.min(this.acc.minHeightCm, heightCm);
      this.acc.maxHeightCm = Math.max(this.acc.maxHeightCm, heightCm);
    }
    if (angles.plumbDriftCm != null && Number.isFinite(angles.plumbDriftCm)) {
      this.acc.maxPlumbDriftCm = Math.max(this.acc.maxPlumbDriftCm, Math.abs(angles.plumbDriftCm));
    }
    if (angles.kneeDeg !== null && Number.isFinite(angles.kneeDeg)) {
      this.acc.maxKneeDeg = Math.max(this.acc.maxKneeDeg, angles.kneeDeg);
    }
    if (angles.hipLiftCm != null && Number.isFinite(angles.hipLiftCm)) {
      this.acc.maxHipLiftCm = Math.max(this.acc.maxHipLiftCm, angles.hipLiftCm);
    }
    if (angles.lumbarSwayCm != null && Number.isFinite(angles.lumbarSwayCm)) {
      this.acc.maxLumbarSwayCm = Math.max(this.acc.maxLumbarSwayCm, angles.lumbarSwayCm);
    }
    if (angles.elbowSymmetryDiffDeg != null && Number.isFinite(angles.elbowSymmetryDiffDeg)) {
      this.acc.maxElbowSymDiffDeg = Math.max(this.acc.maxElbowSymDiffDeg, angles.elbowSymmetryDiffDeg);
    }
    if (angles.forearmFlareDeg != null && Number.isFinite(angles.forearmFlareDeg)) {
      this.acc.maxForearmFlareDeg = Math.max(this.acc.maxForearmFlareDeg, angles.forearmFlareDeg);
    }
    if (angles.barTiltDeg != null && Number.isFinite(angles.barTiltDeg)) {
      this.acc.maxBarTiltDeg = Math.max(this.acc.maxBarTiltDeg, angles.barTiltDeg);
    }
    if (angles.torsoSignedDeg !== null && Number.isFinite(angles.torsoSignedDeg)) {
      if (
        this.acc.worstTorsoSignedDeg === null ||
        Math.abs(angles.torsoSignedDeg) > Math.abs(this.acc.worstTorsoSignedDeg)
      ) {
        this.acc.worstTorsoSignedDeg = angles.torsoSignedDeg;
      }
    }
    if (isConcentric) {
      if (Number.isFinite(velocityMs) && velocityMs > 0) {
        this.acc.concentricVelocities.push(velocityMs);
      }
      if (Number.isFinite(powerW) && powerW > 0) {
        this.acc.concentricPowers.push(powerW);
      }
    }

    const health = evaluateFrameHealth(this.exerciseId, angles, phase);
    for (let i = 0; i < health.faults.length; i += 1) {
      this.acc.faults.add(health.faults[i]);
    }
    for (let i = 0; i < health.criticalFaults.length; i += 1) {
      this.acc.criticalFaults.add(health.criticalFaults[i]);
    }
  }

  private buildRepSummary(params: {
    startTimeSec: number;
    bottomTimeSec: number;
    concentricStartSec: number;
    endTimeSec: number;
    eccentricSec: number;
    concentricSec: number;
    totalTimeSec: number;
    primaryAngleBottomDeg: number;
    primaryAngleTopDeg: number;
  }): RepSummary {
    const cfg = this.config;
    const bottom = this.acc.bottomAngles;
    const top = this.acc.topAngles;

    // 1. ROM sub-score (35%)
    const bottomScore = rangeScore(params.primaryAngleBottomDeg, cfg.idealBottomDeg, 25);
    const topScore = rangeScore(params.primaryAngleTopDeg, cfg.idealTopDeg, 20);
    let rom = 0.5 * (bottomScore + topScore);

    if (this.exerciseId === 'leg_press' && this.acc.maxKneeDeg > 175) {
      rom = clamp(rom - 40, 0, 100);
      const msg = 'Knee hyperextension (>175°) — avoid full snap lockout';
      this.acc.faults.add(msg);
      this.acc.criticalFaults.add(msg);
    }

    // 2. Alignment sub-score (30%)
    const alignScores: number[] = [];
    let secondaryAngleDeg: number | undefined;

    switch (this.exerciseId) {
      case 'rdl': {
        alignScores.push(rangeScore(bottom?.kneeDeg, [155, 172], 20));
        alignScores.push(rangeScore(bottom?.torsoFromVerticalDeg, [55, 85], 25));
        alignScores.push(rangeScore(bottom?.shinFromVerticalDeg, [0, 12], 15));
        alignScores.push(rangeScore(bottom?.headAlignmentDiffDeg, [0, 18], 20));
        secondaryAngleDeg = bottom?.torsoFromVerticalDeg ?? undefined;
        break;
      }
      case 'squat_back': {
        alignScores.push(rangeScore(bottom?.hipDeg, [60, 95], 25));
        alignScores.push(rangeScore(bottom?.torsoFromVerticalDeg, [22, 45], 20));
        alignScores.push(rangeScore(bottom?.shinFromVerticalDeg, [15, 35], 18));
        alignScores.push(rangeScore(bottom?.kneeOverToeCm, [0, 10], 10));
        secondaryAngleDeg = bottom?.hipDeg ?? undefined;
        break;
      }
      case 'squat_goblet': {
        alignScores.push(rangeScore(bottom?.hipDeg, [60, 95], 25));
        alignScores.push(rangeScore(bottom?.torsoFromVerticalDeg, [10, 30], 20));
        alignScores.push(rangeScore(bottom?.shinFromVerticalDeg, [15, 35], 18));
        alignScores.push(rangeScore(bottom?.kneeOverToeCm, [0, 10], 10));
        secondaryAngleDeg = bottom?.hipDeg ?? undefined;
        break;
      }
      case 'split_squat': {
        alignScores.push(rangeScore(bottom?.hipDeg, [75, 105], 25));
        alignScores.push(rangeScore(bottom?.shinFromVerticalDeg, [0, 20], 18));
        alignScores.push(rangeScore(bottom?.torsoFromVerticalDeg, [5, 25], 20));
        alignScores.push(rangeScore(bottom?.kneeOverToeCm, [0, 8], 10));
        secondaryAngleDeg = bottom?.shinFromVerticalDeg ?? undefined;
        break;
      }
      case 'step_up': {
        alignScores.push(rangeScore(top?.hipDeg, [168, 180], 20));
        alignScores.push(rangeScore(bottom?.shinFromVerticalDeg, [5, 22], 18));
        alignScores.push(rangeScore(bottom?.torsoFromVerticalDeg, [10, 30], 20));
        secondaryAngleDeg = top?.hipDeg ?? undefined;
        break;
      }
      case 'leg_press': {
        alignScores.push(rangeScore(bottom?.hipDeg, [65, 95], 25));
        alignScores.push(rangeScore(this.acc.maxHipLiftCm, [0, 3], 5));
        secondaryAngleDeg = bottom?.hipDeg ?? undefined;
        break;
      }
      case 'ohp_front': {
        alignScores.push(rangeScore(this.acc.maxElbowSymDiffDeg, [0, 6], 14));
        alignScores.push(rangeScore(this.acc.maxForearmFlareDeg, [0, 10], 16));
        alignScores.push(rangeScore(this.acc.maxBarTiltDeg, [0, 4], 10));
        secondaryAngleDeg = this.acc.maxElbowSymDiffDeg;
        break;
      }
      case 'ohp_side': {
        alignScores.push(rangeScore(this.acc.worstTorsoSignedDeg, [-5, 6], 14));
        alignScores.push(rangeScore(this.acc.maxLumbarSwayCm, [0, 4], 8));
        secondaryAngleDeg = this.acc.worstTorsoSignedDeg ?? undefined;
        break;
      }
      default: {
        const _ex: never = this.exerciseId;
        void _ex;
      }
    }
    const alignment = alignScores.length > 0 ? mean(alignScores) : 80;

    // 3. Path sub-score (20%)
    let path: number;
    if (this.exerciseId === 'ohp_front') {
      path =
        0.5 * rangeScore(this.acc.maxBarTiltDeg, [0, 4], 10) +
        0.5 * rangeScore(this.acc.maxForearmFlareDeg, [0, 10], 16);
    } else if (this.exerciseId === 'leg_press') {
      path = rangeScore(this.acc.maxHipLiftCm, [0, 3], 6);
    } else {
      path = rangeScore(this.acc.maxPlumbDriftCm, [0, cfg.maxPlumbDriftIdealCm], 10);
    }

    // 4. Control sub-score (15%)
    const eccScore = rangeScore(params.eccentricSec, cfg.idealTempoEccSec, 1.2);
    const conScore = rangeScore(params.concentricSec, cfg.idealTempoConSec, 1.5);
    const control = 0.65 * eccScore + 0.35 * conScore;

    const subScores: RepSubScores = {
      rom: Math.round(clamp(rom, 0, 100)),
      alignment: Math.round(clamp(alignment, 0, 100)),
      path: Math.round(clamp(path, 0, 100)),
      control: Math.round(clamp(control, 0, 100)),
    };
    const score = computeWeightedRepScore(subScores);

    const faults = Array.from(this.acc.faults);
    const criticalFaults = Array.from(this.acc.criticalFaults);
    const status: HealthStatus =
      criticalFaults.length > 0 || score < 70
        ? 'red'
        : score < 85 || faults.length > 0
          ? 'yellow'
          : 'green';

    const romCm = Math.max(0, this.acc.maxHeightCm - this.acc.minHeightCm);
    const mcv =
      params.concentricSec > 0.05 ? (romCm / 100) / params.concentricSec : 0;
    const pcv =
      this.acc.concentricVelocities.length > 0
        ? Math.max(mcv, ...this.acc.concentricVelocities)
        : mcv;
    const meanPowerW =
      this.acc.concentricPowers.length > 0 ? mean(this.acc.concentricPowers) : 0;
    const peakPowerW =
      this.acc.concentricPowers.length > 0
        ? Math.max(meanPowerW, ...this.acc.concentricPowers)
        : meanPowerW;

    return {
      repNumber: this.completedReps.length + 1,
      startTimeSec: round2(params.startTimeSec),
      bottomTimeSec: round2(params.bottomTimeSec),
      concentricStartSec: round2(params.concentricStartSec),
      endTimeSec: round2(params.endTimeSec),
      eccentricSec: round2(params.eccentricSec),
      concentricSec: round2(params.concentricSec),
      totalTimeSec: round2(params.totalTimeSec),
      romCm: round1(romCm),
      minHeightCm: round1(this.acc.minHeightCm),
      maxHeightCm: round1(this.acc.maxHeightCm),
      meanConcentricVelocityMs: round2(mcv),
      peakConcentricVelocityMs: round2(pcv),
      meanPowerW: Math.round(meanPowerW),
      peakPowerW: Math.round(peakPowerW),
      primaryAngleBottomDeg: round1(params.primaryAngleBottomDeg),
      primaryAngleTopDeg: round1(params.primaryAngleTopDeg),
      ...(secondaryAngleDeg !== undefined ? { secondaryAngleDeg: round1(secondaryAngleDeg) } : {}),
      maxPlumbDriftCm: round1(this.acc.maxPlumbDriftCm),
      score,
      subScores,
      status,
      faults,
    };
  }

  private computePhaseProgress(primary: number | null): number {
    if (primary === null) return 0;
    const startDeg = this.config.concentricFirst
      ? 0.5 * (this.config.idealBottomDeg[0] + this.config.idealBottomDeg[1])
      : 0.5 * (this.config.idealTopDeg[0] + this.config.idealTopDeg[1]);
    const peakDeg = this.config.concentricFirst
      ? 0.5 * (this.config.idealTopDeg[0] + this.config.idealTopDeg[1])
      : 0.5 * (this.config.idealBottomDeg[0] + this.config.idealBottomDeg[1]);
    if (Math.abs(peakDeg - startDeg) < 1e-3) return 0;
    return clamp((primary - startDeg) / (peakDeg - startDeg), 0, 1);
  }

  private finalizeEccentricFirstRep(nextPrimary: number | null, nextTimeSec: number, nextHeightCm: number): RepSummary | null {
    const th = this.config.thresholds;
    const romDeg = Math.max(this.primaryTopStart, this.lockoutPeakAngle) - this.minAngle;
    const totalDur = this.lockoutPeakTimeSec - this.repStartTimeSec;

    let emitted: RepSummary | null = null;
    if (romDeg >= th.minRomDeg && totalDur >= th.minRepDurationSec) {
      const eccentricSec = Math.max(0.1, this.minAngleTimeSec - this.repStartTimeSec);
      const concentricSec = Math.max(0.1, this.lockoutPeakTimeSec - this.concentricStartSec);
      const totalTimeSec = Math.max(0.2, this.lockoutPeakTimeSec - this.repStartTimeSec);

      emitted = this.buildRepSummary({
        startTimeSec: this.repStartTimeSec,
        bottomTimeSec: this.minAngleTimeSec,
        concentricStartSec: this.concentricStartSec,
        endTimeSec: this.lockoutPeakTimeSec,
        eccentricSec,
        concentricSec,
        totalTimeSec,
        primaryAngleBottomDeg: this.minAngle,
        primaryAngleTopDeg: this.lockoutPeakAngle,
      });
      this.completedReps.push(emitted);
    }

    if (nextPrimary !== null && nextPrimary < th.startMoveThresholdDeg) {
      this.eccState = 'eccentric';
      this.exposedPhase = 'eccentric';
      this.repStartTimeSec = Math.max(this.lockoutPeakTimeSec, nextTimeSec - 0.15);
      this.primaryTopStart = Math.max(this.lockoutPeakAngle, th.topThresholdDeg);
      this.minAngle = nextPrimary;
      this.minAngleTimeSec = nextTimeSec;
      this.lastBottomTimeSec = nextTimeSec;
      this.acc = createEmptyAccumulator(nextHeightCm);
    } else {
      this.eccState = 'idle_top';
      this.exposedPhase = 'top';
      this.topPeakAngle = nextPrimary ?? this.lockoutPeakAngle;
      this.lastTopHoldTimeSec = nextTimeSec;
    }

    return emitted;
  }

  private finalizeConcentricFirstRep(nextPrimary: number | null, nextTimeSec: number, nextHeightCm: number): RepSummary | null {
    const th = this.config.thresholds;
    const bottomAngle = Math.min(this.primaryBottomStart, this.settleMinAngle);
    const romDeg = this.maxAngle - bottomAngle;
    const totalDur = this.settleMinTimeSec - this.repStartTimeSec;

    let emitted: RepSummary | null = null;
    if (romDeg >= th.minRomDeg && totalDur >= th.minRepDurationSec) {
      const concentricSec = Math.max(0.1, this.concentricEndSec - this.concentricStartSec);
      const eccentricSec = Math.max(0.1, this.settleMinTimeSec - this.eccentricStartSec);
      const totalTimeSec = Math.max(0.2, this.settleMinTimeSec - this.repStartTimeSec);

      emitted = this.buildRepSummary({
        startTimeSec: this.repStartTimeSec,
        bottomTimeSec: this.repStartTimeSec,
        concentricStartSec: this.concentricStartSec,
        endTimeSec: this.settleMinTimeSec,
        eccentricSec,
        concentricSec,
        totalTimeSec,
        primaryAngleBottomDeg: bottomAngle,
        primaryAngleTopDeg: this.maxAngle,
      });
      this.completedReps.push(emitted);
    }

    if (nextPrimary !== null && nextPrimary > th.startMoveThresholdDeg) {
      this.conState = 'concentric';
      this.exposedPhase = 'concentric';
      this.repStartTimeSec = Math.max(this.settleMinTimeSec, nextTimeSec - 0.15);
      this.concentricStartSec = this.repStartTimeSec;
      this.primaryBottomStart = Math.min(this.settleMinAngle, nextPrimary);
      this.maxAngle = nextPrimary;
      this.maxAngleTimeSec = nextTimeSec;
      this.lastTopTimeSec = nextTimeSec;
      this.acc = createEmptyAccumulator(nextHeightCm);
    } else {
      this.conState = 'idle_bottom';
      this.exposedPhase = 'bottom';
      this.startMinAngle = nextPrimary ?? this.settleMinAngle;
      this.lastBottomHoldTimeSec = nextTimeSec;
    }

    return emitted;
  }

  update(input: RepFsmFrameInput): RepFsmStepResult {
    this.updateBaselines(input);
    const primary = getPrimaryAngle(input.angles, this.config.primaryAngleKey);

    if (primary === null || !Number.isFinite(input.timeSec)) {
      return {
        phase: this.exposedPhase,
        completedRep: null,
        activeRepNumber: this.completedReps.length + 1,
        phaseProgress01: this.computePhaseProgress(primary),
      };
    }

    const th = this.config.thresholds;
    let completedRep: RepSummary | null = null;

    if (!this.config.concentricFirst) {
      switch (this.eccState) {
        case 'idle_top': {
          this.exposedPhase = 'top';
          if (primary >= this.topPeakAngle - 1.5) {
            this.topPeakAngle = Math.max(this.topPeakAngle, primary);
            this.lastTopHoldTimeSec = input.timeSec;
          }
          if (primary < th.startMoveThresholdDeg && this.prevPrimary !== null && primary < this.prevPrimary) {
            this.eccState = 'eccentric';
            this.exposedPhase = 'eccentric';
            this.repStartTimeSec =
              this.lastTopHoldTimeSec > 0
                ? Math.max(this.lastTopHoldTimeSec, input.timeSec - 0.6)
                : input.timeSec;
            this.primaryTopStart = Math.max(this.topPeakAngle, th.topThresholdDeg);
            this.minAngle = primary;
            this.minAngleTimeSec = input.timeSec;
            this.lastBottomTimeSec = input.timeSec;
            this.acc = createEmptyAccumulator(input.heightCm);
            this.acc.bottomAngles = input.angles;
            this.accumulateFrame(input, 'eccentric', false);
          }
          break;
        }

        case 'eccentric':
        case 'bottom': {
          if (primary < this.minAngle - 0.1) {
            this.minAngle = primary;
            this.minAngleTimeSec = input.timeSec;
            this.acc.bottomAngles = input.angles;
          }
          if (primary <= this.minAngle + 0.5) {
            this.lastBottomTimeSec = input.timeSec;
          }

          if (this.minAngle <= th.turnaroundThresholdDeg && primary <= this.minAngle + 3) {
            this.eccState = 'bottom';
            this.exposedPhase = 'bottom';
          } else {
            this.eccState = 'eccentric';
            this.exposedPhase = 'eccentric';
          }
          this.accumulateFrame(input, this.exposedPhase, false);

          // Phantom micro-dip abort guard
          if (this.minAngle > th.turnaroundThresholdDeg && primary >= th.topThresholdDeg) {
            this.eccState = 'idle_top';
            this.exposedPhase = 'top';
            this.topPeakAngle = primary;
            this.lastTopHoldTimeSec = input.timeSec;
            break;
          }

          // Reversal to concentric
          if (
            (this.minAngle <= th.turnaroundThresholdDeg ||
              this.primaryTopStart - this.minAngle >= th.minRomDeg * 0.7) &&
            primary >= this.minAngle + th.reversalHysteresisDeg
          ) {
            this.eccState = 'concentric';
            this.exposedPhase = 'concentric';
            this.concentricStartSec = Math.min(
              Math.max(this.lastBottomTimeSec, this.minAngleTimeSec),
              Math.max(this.minAngleTimeSec, input.timeSec - 0.02)
            );
            this.accumulateFrame(input, 'concentric', true);
          }
          break;
        }

        case 'concentric': {
          this.exposedPhase = 'concentric';
          this.accumulateFrame(input, 'concentric', true);
          if (primary < this.minAngle) {
            this.minAngle = primary;
            this.minAngleTimeSec = input.timeSec;
            this.lastBottomTimeSec = input.timeSec;
            this.acc.bottomAngles = input.angles;
            this.eccState = 'bottom';
            this.exposedPhase = 'bottom';
            break;
          }
          if (primary >= th.completeThresholdDeg) {
            this.eccState = 'concentric_lockout';
            this.lockoutCrossTimeSec = input.timeSec;
            this.lockoutPeakAngle = primary;
            this.lockoutPeakTimeSec = input.timeSec;
            this.acc.topAngles = input.angles;
            this.plateauFrames = 0;
          }
          break;
        }

        case 'concentric_lockout': {
          if (primary > this.lockoutPeakAngle + 0.25) {
            this.lockoutPeakAngle = primary;
            this.lockoutPeakTimeSec = input.timeSec;
            this.acc.topAngles = input.angles;
            this.plateauFrames = 0;
            this.exposedPhase = 'concentric';
            this.accumulateFrame(input, 'concentric', true);
          } else {
            this.plateauFrames += 1;
            this.exposedPhase = 'top';
            this.accumulateFrame(input, 'top', false);
          }

          if (
            this.plateauFrames >= 2 ||
            primary <= this.lockoutPeakAngle - 1.5 ||
            input.timeSec - this.lockoutCrossTimeSec >= 0.45
          ) {
            completedRep = this.finalizeEccentricFirstRep(primary, input.timeSec, input.heightCm);
          }
          break;
        }
      }
    } else {
      // Concentric-first mode: step_up, ohp_front, ohp_side
      switch (this.conState) {
        case 'idle_bottom': {
          this.exposedPhase = 'bottom';
          if (primary <= this.startMinAngle + 1.5) {
            this.startMinAngle = Math.min(this.startMinAngle, primary);
            this.lastBottomHoldTimeSec = input.timeSec;
          }
          if (primary > th.startMoveThresholdDeg && this.prevPrimary !== null && primary > this.prevPrimary) {
            this.conState = 'concentric';
            this.exposedPhase = 'concentric';
            this.repStartTimeSec =
              this.lastBottomHoldTimeSec > 0
                ? Math.max(this.lastBottomHoldTimeSec, input.timeSec - 0.6)
                : input.timeSec;
            this.concentricStartSec = this.repStartTimeSec;
            this.primaryBottomStart = Math.min(this.startMinAngle, primary);
            this.maxAngle = primary;
            this.maxAngleTimeSec = input.timeSec;
            this.lastTopTimeSec = input.timeSec;
            this.acc = createEmptyAccumulator(input.heightCm);
            this.acc.bottomAngles = input.angles;
            this.acc.topAngles = input.angles;
            this.accumulateFrame(input, 'concentric', true);
          }
          break;
        }

        case 'concentric':
        case 'top_hold': {
          if (primary > this.maxAngle + 0.1) {
            this.maxAngle = primary;
            this.maxAngleTimeSec = input.timeSec;
            this.acc.topAngles = input.angles;
          }
          if (primary >= this.maxAngle - 0.5) {
            this.lastTopTimeSec = input.timeSec;
          }

          if (this.maxAngle >= th.turnaroundThresholdDeg && primary >= this.maxAngle - 3) {
            this.conState = 'top_hold';
            this.exposedPhase = 'top';
          } else {
            this.conState = 'concentric';
            this.exposedPhase = 'concentric';
          }
          this.accumulateFrame(input, this.exposedPhase, this.exposedPhase === 'concentric');

          // Abort guard
          if (this.maxAngle < th.turnaroundThresholdDeg && primary <= th.completeThresholdDeg) {
            this.conState = 'idle_bottom';
            this.exposedPhase = 'bottom';
            this.startMinAngle = primary;
            this.lastBottomHoldTimeSec = input.timeSec;
            break;
          }

          // Reversal to eccentric
          if (
            (this.maxAngle >= th.turnaroundThresholdDeg ||
              this.maxAngle - this.primaryBottomStart >= th.minRomDeg * 0.7) &&
            primary <= this.maxAngle - th.reversalHysteresisDeg
          ) {
            this.conState = 'eccentric';
            this.exposedPhase = 'eccentric';
            this.concentricEndSec = this.maxAngleTimeSec;
            this.eccentricStartSec = Math.max(this.lastTopTimeSec, this.maxAngleTimeSec);
            this.accumulateFrame(input, 'eccentric', false);
          }
          break;
        }

        case 'eccentric': {
          this.exposedPhase = 'eccentric';
          this.accumulateFrame(input, 'eccentric', false);
          if (primary <= th.completeThresholdDeg) {
            this.conState = 'eccentric_settle';
            this.settleCrossTimeSec = input.timeSec;
            this.settleMinAngle = primary;
            this.settleMinTimeSec = input.timeSec;
            this.plateauFrames = 0;
          }
          break;
        }

        case 'eccentric_settle': {
          if (primary < this.settleMinAngle - 0.25) {
            this.settleMinAngle = primary;
            this.settleMinTimeSec = input.timeSec;
            this.plateauFrames = 0;
            this.exposedPhase = 'eccentric';
            this.accumulateFrame(input, 'eccentric', false);
          } else {
            this.plateauFrames += 1;
            this.exposedPhase = 'bottom';
            this.accumulateFrame(input, 'bottom', false);
          }

          if (
            this.plateauFrames >= 2 ||
            primary >= this.settleMinAngle + 1.5 ||
            input.timeSec - this.settleCrossTimeSec >= 0.4
          ) {
            completedRep = this.finalizeConcentricFirstRep(primary, input.timeSec, input.heightCm);
          }
          break;
        }
      }
    }

    this.prevPrimary = primary;

    return {
      phase: this.exposedPhase,
      completedRep,
      activeRepNumber: this.completedReps.length + 1,
      phaseProgress01: this.computePhaseProgress(primary),
    };
  }

  flush(): RepSummary | null {
    if (!this.config.concentricFirst && this.eccState === 'concentric_lockout') {
      return this.finalizeEccentricFirstRep(null, this.lockoutPeakTimeSec, this.acc.maxHeightCm);
    }
    if (this.config.concentricFirst && this.conState === 'eccentric_settle') {
      return this.finalizeConcentricFirstRep(null, this.settleMinTimeSec, this.acc.minHeightCm);
    }
    return null;
  }
}

// ============================================================================
// Bike-Angle Mirror Live Matcher
// ============================================================================

export interface EvaluateMirrorOptions {
  posturePhase?: MirrorPosturePhase;
  prevInZoneHoldSec?: number;
  dtSec?: number;
}

function buildMirrorMetric(
  key: keyof GymBikeAngleTargets,
  label: string,
  currentDeg: number | null,
  target: AngleBand
): { match: BikeMirrorMetricMatch; score: number | null } {
  if (currentDeg === null || !Number.isFinite(currentDeg)) {
    return {
      match: {
        key,
        label,
        currentDeg: null,
        target,
        deltaDeg: null,
        status: 'yellow',
        cue: 'Move into side view',
      },
      score: null,
    };
  }

  const roundedCurrent = round1(currentDeg);
  const deltaDeg =
    roundedCurrent < target.min
      ? round1(roundedCurrent - target.min)
      : roundedCurrent > target.max
        ? round1(roundedCurrent - target.max)
        : 0;
  const status: HealthStatus =
    deltaDeg === 0 ? 'green' : Math.abs(deltaDeg) <= 6 ? 'yellow' : 'red';

  let cue: string;
  if (deltaDeg === 0) {
    cue = 'IN ZONE';
  } else if (key === 'torsoBackAngleDeg') {
    cue =
      deltaDeg > 0
        ? `Hinge lower (+${Math.abs(deltaDeg).toFixed(0)}°)`
        : `Lift chest (${deltaDeg.toFixed(0)}°)`;
  } else {
    cue =
      deltaDeg > 0
        ? `+${deltaDeg.toFixed(0)}° above target`
        : `${deltaDeg.toFixed(0)}° below target`;
  }

  return {
    match: {
      key,
      label,
      currentDeg: roundedCurrent,
      target,
      deltaDeg,
      status,
      cue,
    },
    score: rangeScore(roundedCurrent, [target.min, target.max], 20),
  };
}

export function evaluateBikeAngleMirror(
  angles: GymFrameAngles,
  profile: GymBikeAngleProfile,
  options?: EvaluateMirrorOptions
): BikeMirrorLiveState {
  const posturePref = options?.posturePhase ?? 'auto';
  const useTdc =
    posturePref === 'tdc' ||
    (posturePref === 'auto' && angles.hipDeg !== null && angles.hipDeg <= 85);

  const tdcShinHalfSpan = Math.max(
    6,
    Math.round((profile.targets.shinAngleDeg.max - profile.targets.shinAngleDeg.min) * 0.5)
  );
  const tdcShinIdeal = clamp(
    Math.round(
      profile.targets.hipClosedDeg.ideal +
        profile.targets.kneeFlexionTdcDeg.ideal -
        profile.targets.torsoBackAngleDeg.ideal -
        90
    ),
    profile.targets.shinAngleDeg.min,
    65
  );
  const shinTargetBand: AngleBand = useTdc
    ? {
        min: Math.max(0, tdcShinIdeal - tdcShinHalfSpan),
        max: Math.min(80, tdcShinIdeal + tdcShinHalfSpan),
        ideal: tdcShinIdeal,
      }
    : profile.targets.shinAngleDeg;

  const items = [
    buildMirrorMetric(
      'torsoBackAngleDeg',
      'Torso / Back',
      angles.torsoFromHorizontalDeg,
      profile.targets.torsoBackAngleDeg
    ),
    useTdc
      ? buildMirrorMetric(
          'hipClosedDeg',
          'Hip (Closed TDC)',
          angles.hipDeg,
          profile.targets.hipClosedDeg
        )
      : buildMirrorMetric(
          'hipOpenDeg',
          'Hip (Open BDC)',
          angles.hipDeg,
          profile.targets.hipOpenDeg
        ),
    useTdc
      ? buildMirrorMetric(
          'kneeFlexionTdcDeg',
          'Knee Flex (TDC)',
          angles.kneeFlexionDeg,
          profile.targets.kneeFlexionTdcDeg
        )
      : buildMirrorMetric(
          'kneeExtensionBdcIntDeg',
          'Knee Ext (BDC)',
          angles.kneeDeg,
          profile.targets.kneeExtensionBdcIntDeg
        ),
    buildMirrorMetric(
      'shinAngleDeg',
      'Shin Angle',
      angles.shinFromVerticalDeg,
      shinTargetBand
    ),
    buildMirrorMetric(
      'shoulderAngleDeg',
      'Shoulder',
      angles.shoulderDeg,
      profile.targets.shoulderAngleDeg
    ),
    buildMirrorMetric(
      'elbowAngleDeg',
      'Elbow',
      angles.elbowDeg,
      profile.targets.elbowAngleDeg
    ),
  ];

  const metrics = items.map((item) => item.match);
  const validScores = items
    .map((item) => item.score)
    .filter((s): s is number => s !== null && Number.isFinite(s));
  const validMetrics = metrics.filter((m) => m.currentDeg !== null);

  const matchPct = validScores.length > 0 ? Math.round(mean(validScores)) : 0;
  const allInZone = validMetrics.length >= 3 && validMetrics.every((m) => m.status === 'green');
  const safeDt = clamp(options?.dtSec ?? 0, 0, 0.5);
  const prevHold = Math.max(0, options?.prevInZoneHoldSec ?? 0);
  const inZoneHoldSec = allInZone ? round2(prevHold + safeDt) : 0;

  return {
    profileId: profile.id,
    profileLabel: profile.label,
    bikeType: profile.bikeType,
    matchPct,
    inZoneHoldSec,
    allInZone,
    metrics,
  };
}

export function evaluateMirrorSegmentStatuses(mirrorState: BikeMirrorLiveState): SegmentStatusMap {
  const statusMap: SegmentStatusMap = {
    torso: 'green',
    thigh: 'green',
    shin: 'green',
    upperArm: 'green',
    forearm: 'green',
    neckHead: 'green',
  };

  for (let i = 0; i < mirrorState.metrics.length; i += 1) {
    const m = mirrorState.metrics[i];
    if (m.currentDeg === null) continue;
    switch (m.key) {
      case 'torsoBackAngleDeg':
        setWorst(statusMap, 'torso', m.status);
        break;
      case 'hipClosedDeg':
      case 'hipOpenDeg':
        setWorst(statusMap, 'thigh', m.status);
        break;
      case 'kneeFlexionTdcDeg':
      case 'kneeExtensionBdcIntDeg':
      case 'kneeExtensionBdcFlexDeg':
        setWorst(statusMap, 'thigh', m.status);
        setWorst(statusMap, 'shin', m.status);
        break;
      case 'shinAngleDeg':
        setWorst(statusMap, 'shin', m.status);
        break;
      case 'shoulderAngleDeg':
        setWorst(statusMap, 'upperArm', m.status);
        break;
      case 'elbowAngleDeg':
        setWorst(statusMap, 'forearm', m.status);
        break;
      default:
        break;
    }
  }

  return statusMap;
}
