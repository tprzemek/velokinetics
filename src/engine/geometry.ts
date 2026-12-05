import type {
  ActiveSide,
  AnthropometricSegments,
  CenterOfMass2D,
  FacingDir,
  Landmark2D,
  Point2D,
} from '../types/biomechanics';

// ============================================================================
// MediaPipe Pose 33-Landmark Indices
// ============================================================================

export const POSE_LANDMARK_COUNT = 33 as const;

export const POSE_LANDMARKS = {
  NOSE: 0,
  LEFT_EYE_INNER: 1,
  LEFT_EYE: 2,
  LEFT_EYE_OUTER: 3,
  RIGHT_EYE_INNER: 4,
  RIGHT_EYE: 5,
  RIGHT_EYE_OUTER: 6,
  LEFT_EAR: 7,
  RIGHT_EAR: 8,
  MOUTH_LEFT: 9,
  MOUTH_RIGHT: 10,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_PINKY: 17,
  RIGHT_PINKY: 18,
  LEFT_INDEX: 19,
  RIGHT_INDEX: 20,
  LEFT_THUMB: 21,
  RIGHT_THUMB: 22,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
  LEFT_KNEE: 25,
  RIGHT_KNEE: 26,
  LEFT_ANKLE: 27,
  RIGHT_ANKLE: 28,
  LEFT_HEEL: 29,
  RIGHT_HEEL: 30,
  LEFT_FOOT_INDEX: 31,
  RIGHT_FOOT_INDEX: 32,
} as const;

export type PoseLandmarkIndex = (typeof POSE_LANDMARKS)[keyof typeof POSE_LANDMARKS];

export interface SideLandmarkIndices {
  ear: PoseLandmarkIndex;
  shoulder: PoseLandmarkIndex;
  elbow: PoseLandmarkIndex;
  wrist: PoseLandmarkIndex;
  hip: PoseLandmarkIndex;
  knee: PoseLandmarkIndex;
  ankle: PoseLandmarkIndex;
  heel: PoseLandmarkIndex;
  footIndex: PoseLandmarkIndex;
}

const LEFT_SIDE_INDICES: SideLandmarkIndices = {
  ear: POSE_LANDMARKS.LEFT_EAR,
  shoulder: POSE_LANDMARKS.LEFT_SHOULDER,
  elbow: POSE_LANDMARKS.LEFT_ELBOW,
  wrist: POSE_LANDMARKS.LEFT_WRIST,
  hip: POSE_LANDMARKS.LEFT_HIP,
  knee: POSE_LANDMARKS.LEFT_KNEE,
  ankle: POSE_LANDMARKS.LEFT_ANKLE,
  heel: POSE_LANDMARKS.LEFT_HEEL,
  footIndex: POSE_LANDMARKS.LEFT_FOOT_INDEX,
};

const RIGHT_SIDE_INDICES: SideLandmarkIndices = {
  ear: POSE_LANDMARKS.RIGHT_EAR,
  shoulder: POSE_LANDMARKS.RIGHT_SHOULDER,
  elbow: POSE_LANDMARKS.RIGHT_ELBOW,
  wrist: POSE_LANDMARKS.RIGHT_WRIST,
  hip: POSE_LANDMARKS.RIGHT_HIP,
  knee: POSE_LANDMARKS.RIGHT_KNEE,
  ankle: POSE_LANDMARKS.RIGHT_ANKLE,
  heel: POSE_LANDMARKS.RIGHT_HEEL,
  footIndex: POSE_LANDMARKS.RIGHT_FOOT_INDEX,
};

export function getSideIndices(side: ActiveSide): SideLandmarkIndices {
  return side === 'left' ? LEFT_SIDE_INDICES : RIGHT_SIDE_INDICES;
}

// ============================================================================
// Math Utilities
// ============================================================================

const RAD_TO_DEG = 180 / Math.PI;
const EPSILON = 1e-6;

export function clamp(value: number, min: number, max: number): number {
  const lo = min <= max ? min : max;
  const hi = min <= max ? max : min;
  if (!Number.isFinite(value)) return lo;
  if (value < lo) return lo;
  if (value > hi) return hi;
  return value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    if (Number.isFinite(v)) {
      sum += v;
      count += 1;
    }
  }
  return count > 0 ? sum / count : 0;
}

export function median(values: readonly number[]): number {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return 0;
  const sorted = [...finite].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) * 0.5;
}

export function percentile(values: readonly number[], p: number): number {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return 0;
  const sorted = [...finite].sort((a, b) => a - b);
  const clampedP = clamp(p, 0, 100);
  const idx = (sorted.length - 1) * (clampedP / 100);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return lerp(sorted[lo], sorted[hi], idx - lo);
}

export function stdDev(values: readonly number[], sample = false): number {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0 || (sample && finite.length < 2)) return 0;
  const mu = mean(finite);
  let sumSq = 0;
  for (let i = 0; i < finite.length; i += 1) {
    const diff = finite[i] - mu;
    sumSq += diff * diff;
  }
  const denom = sample ? finite.length - 1 : finite.length;
  return Math.sqrt(sumSq / denom);
}

// ============================================================================
// Validation Helpers
// ============================================================================

function isValidPoint2D(p: Pick<Landmark2D, 'x' | 'y'> | null | undefined): p is Point2D {
  return p != null && Number.isFinite(p.x) && Number.isFinite(p.y);
}

function isValidDims(width: number, height: number): boolean {
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0;
}

function isVisibleLandmark(
  lm: Landmark2D | null | undefined,
  minVisibility: number
): lm is Landmark2D {
  return (
    lm != null &&
    Number.isFinite(lm.x) &&
    Number.isFinite(lm.y) &&
    Number.isFinite(lm.visibility) &&
    lm.visibility >= minVisibility
  );
}

// ============================================================================
// Aspect-Corrected 2D & 3D Biomechanical Geometry
// ============================================================================

export function toPixelPoint(
  lm: Pick<Landmark2D, 'x' | 'y'>,
  width: number,
  height: number
): Point2D {
  return {
    x: lm.x * width,
    y: lm.y * height,
  };
}

/**
 * Aspect-corrected 2D joint angle at vertex `b` formed by segments `b->a` and `b->c`.
 * Multiplies normalized coordinates by `(width, height)` before vector math so 9:16
 * and 16:9 video frames never distort joint angles.
 */
export function angle2D(
  a: Pick<Landmark2D, 'x' | 'y'> | null | undefined,
  b: Pick<Landmark2D, 'x' | 'y'> | null | undefined,
  c: Pick<Landmark2D, 'x' | 'y'> | null | undefined,
  width: number,
  height: number
): number | null {
  if (!isValidPoint2D(a) || !isValidPoint2D(b) || !isValidPoint2D(c) || !isValidDims(width, height)) {
    return null;
  }
  const ux = (a.x - b.x) * width;
  const uy = (a.y - b.y) * height;
  const vx = (c.x - b.x) * width;
  const vy = (c.y - b.y) * height;

  const magU = Math.hypot(ux, uy);
  const magV = Math.hypot(vx, vy);
  if (!Number.isFinite(magU) || !Number.isFinite(magV) || magU < EPSILON || magV < EPSILON) {
    return null;
  }

  const dot = (ux / magU) * (vx / magV) + (uy / magU) * (vy / magV);
  if (!Number.isFinite(dot)) return null;
  const cosTheta = clamp(dot, -1, 1);
  return Math.acos(cosTheta) * RAD_TO_DEG;
}

/**
 * 3D joint angle at vertex `b` using MediaPipe world landmarks `(x, y, z)` in meters.
 */
export function angle3D(
  a: Pick<Landmark2D, 'x' | 'y' | 'z'> | null | undefined,
  b: Pick<Landmark2D, 'x' | 'y' | 'z'> | null | undefined,
  c: Pick<Landmark2D, 'x' | 'y' | 'z'> | null | undefined
): number | null {
  if (
    a == null ||
    b == null ||
    c == null ||
    !Number.isFinite(a.x) ||
    !Number.isFinite(a.y) ||
    a.z === undefined ||
    !Number.isFinite(a.z) ||
    !Number.isFinite(b.x) ||
    !Number.isFinite(b.y) ||
    b.z === undefined ||
    !Number.isFinite(b.z) ||
    !Number.isFinite(c.x) ||
    !Number.isFinite(c.y) ||
    c.z === undefined ||
    !Number.isFinite(c.z)
  ) {
    return null;
  }

  const ux = a.x - b.x;
  const uy = a.y - b.y;
  const uz = a.z - b.z;
  const vx = c.x - b.x;
  const vy = c.y - b.y;
  const vz = c.z - b.z;

  const magU = Math.hypot(ux, uy, uz);
  const magV = Math.hypot(vx, vy, vz);
  if (!Number.isFinite(magU) || !Number.isFinite(magV) || magU < EPSILON || magV < EPSILON) {
    return null;
  }

  const dot =
    (ux / magU) * (vx / magV) + (uy / magU) * (vy / magV) + (uz / magU) * (vz / magV);
  if (!Number.isFinite(dot)) return null;
  const cosTheta = clamp(dot, -1, 1);
  return Math.acos(cosTheta) * RAD_TO_DEG;
}

/**
 * Unsigned inclination of segment `bottom -> top` from vertical upward (`0°` = straight up, `90°` = horizontal).
 */
export function segmentAngleFromVertical(
  bottom: Pick<Landmark2D, 'x' | 'y'> | null | undefined,
  top: Pick<Landmark2D, 'x' | 'y'> | null | undefined,
  width: number,
  height: number
): number | null {
  if (!isValidPoint2D(bottom) || !isValidPoint2D(top) || !isValidDims(width, height)) {
    return null;
  }
  const dx = (top.x - bottom.x) * width;
  const dy = (bottom.y - top.y) * height;
  const mag = Math.hypot(dx, dy);
  if (!Number.isFinite(mag) || mag < EPSILON) return null;
  return Math.atan2(Math.abs(dx), dy) * RAD_TO_DEG;
}

/**
 * Facing-direction invariant signed inclination from vertical upward.
 * Positive = leaning forward in `facingDir`; negative = leaning backward.
 */
export function signedSegmentAngleFromVertical(
  bottom: Pick<Landmark2D, 'x' | 'y'> | null | undefined,
  top: Pick<Landmark2D, 'x' | 'y'> | null | undefined,
  width: number,
  height: number,
  facingDir: FacingDir
): number | null {
  if (!isValidPoint2D(bottom) || !isValidPoint2D(top) || !isValidDims(width, height)) {
    return null;
  }
  const dx = (top.x - bottom.x) * width * facingDir;
  const dy = (bottom.y - top.y) * height;
  const mag = Math.hypot(dx, dy);
  if (!Number.isFinite(mag) || mag < EPSILON) return null;
  return Math.atan2(dx, dy) * RAD_TO_DEG;
}

/**
 * Angle of segment `hip -> shoulder` (or `elbow -> wrist`) above horizontal.
 * `90°` = vertical upright, `45°` = road back angle, `15°` = TT aero back angle, `0°` = horizontal.
 */
export function segmentAngleFromHorizontal(
  hip: Pick<Landmark2D, 'x' | 'y'> | null | undefined,
  shoulder: Pick<Landmark2D, 'x' | 'y'> | null | undefined,
  width: number,
  height: number,
  facingDir?: FacingDir
): number | null {
  if (!isValidPoint2D(hip) || !isValidPoint2D(shoulder) || !isValidDims(width, height)) {
    return null;
  }
  const dy = (hip.y - shoulder.y) * height;
  const rawDx = (shoulder.x - hip.x) * width;
  const dx = facingDir !== undefined ? rawDx * facingDir : Math.abs(rawDx);
  const mag = Math.hypot(dx, dy);
  if (!Number.isFinite(mag) || mag < EPSILON) return null;
  return Math.atan2(dy, dx) * RAD_TO_DEG;
}

/**
 * Convert internal knee angle (`140–150°`) to cycling knee flexion (`30–40°`).
 */
export function cyclingKneeFlexion(internalKneeDeg: number): number {
  if (!Number.isFinite(internalKneeDeg)) return 0;
  return clamp(180 - internalKneeDeg, 0, 180);
}

/**
 * Convert cycling knee flexion (`30–40°`) to internal knee angle (`140–150°`).
 */
export function cyclingKneeInternal(flexionDeg: number): number {
  if (!Number.isFinite(flexionDeg)) return 180;
  return clamp(180 - flexionDeg, 0, 180);
}

// ============================================================================
// Side Detection, Facing Direction, Anthropometrics, Plumb & Winter 2009 CoM
// ============================================================================

const CORE_LEFT_INDICES = [
  POSE_LANDMARKS.LEFT_SHOULDER,
  POSE_LANDMARKS.LEFT_HIP,
  POSE_LANDMARKS.LEFT_KNEE,
  POSE_LANDMARKS.LEFT_ANKLE,
] as const;

const CORE_RIGHT_INDICES = [
  POSE_LANDMARKS.RIGHT_SHOULDER,
  POSE_LANDMARKS.RIGHT_HIP,
  POSE_LANDMARKS.RIGHT_KNEE,
  POSE_LANDMARKS.RIGHT_ANKLE,
] as const;

export function detectActiveSide(
  landmarks: readonly Landmark2D[],
  previousSide?: ActiveSide,
  hysteresis = 0.05
): ActiveSide {
  if (!Array.isArray(landmarks)) {
    return previousSide ?? 'right';
  }
  const visL = mean(CORE_LEFT_INDICES.map((i) => landmarks[i]?.visibility ?? 0));
  const visR = mean(CORE_RIGHT_INDICES.map((i) => landmarks[i]?.visibility ?? 0));

  if (visL > visR + hysteresis) return 'left';
  if (visR > visL + hysteresis) return 'right';

  if (previousSide !== undefined) {
    return previousSide;
  }

  const leftZs = CORE_LEFT_INDICES.map((i) => landmarks[i]?.z).filter(
    (z): z is number => z !== undefined && Number.isFinite(z)
  );
  const rightZs = CORE_RIGHT_INDICES.map((i) => landmarks[i]?.z).filter(
    (z): z is number => z !== undefined && Number.isFinite(z)
  );

  if (leftZs.length === CORE_LEFT_INDICES.length && rightZs.length === CORE_RIGHT_INDICES.length) {
    const zL = mean(leftZs);
    const zR = mean(rightZs);
    if (zL < zR - 1e-4) return 'left';
    if (zR < zL - 1e-4) return 'right';
  }

  return 'right';
}

export function detectFacingDir(landmarks: readonly Landmark2D[], side: ActiveSide): FacingDir {
  if (!Array.isArray(landmarks)) {
    return 1;
  }
  const idx = getSideIndices(side);
  const heel = landmarks[idx.heel];
  const footIndex = landmarks[idx.footIndex];
  if (
    isVisibleLandmark(heel, 0.4) &&
    isVisibleLandmark(footIndex, 0.4) &&
    Math.abs(footIndex.x - heel.x) > 0.01
  ) {
    return footIndex.x >= heel.x ? 1 : -1;
  }

  const nose = landmarks[POSE_LANDMARKS.NOSE];
  const ear = landmarks[idx.ear];
  if (
    isVisibleLandmark(nose, 0.4) &&
    isVisibleLandmark(ear, 0.4) &&
    Math.abs(nose.x - ear.x) > 0.008
  ) {
    return nose.x >= ear.x ? 1 : -1;
  }

  const wrist = landmarks[idx.wrist];
  const hip = landmarks[idx.hip];
  if (
    isVisibleLandmark(wrist, 0.4) &&
    isVisibleLandmark(hip, 0.4) &&
    Math.abs(wrist.x - hip.x) > 0.015
  ) {
    return wrist.x >= hip.x ? 1 : -1;
  }

  const shoulder = landmarks[idx.shoulder];
  if (
    isVisibleLandmark(shoulder, 0.4) &&
    isVisibleLandmark(hip, 0.4) &&
    Math.abs(shoulder.x - hip.x) > 0.015
  ) {
    return shoulder.x >= hip.x ? 1 : -1;
  }

  return 1;
}

export function segmentLengthPx(
  a: Pick<Landmark2D, 'x' | 'y'> | null | undefined,
  b: Pick<Landmark2D, 'x' | 'y'> | null | undefined,
  width: number,
  height: number
): number | null {
  if (!isValidPoint2D(a) || !isValidPoint2D(b) || !isValidDims(width, height)) {
    return null;
  }
  return Math.hypot((a.x - b.x) * width, (a.y - b.y) * height);
}

export function measureAnthropometricSegments(
  landmarks: readonly Landmark2D[],
  width: number,
  height: number,
  side?: ActiveSide
): AnthropometricSegments {
  if (!Array.isArray(landmarks)) {
    return {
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
  }
  const activeSide = side ?? detectActiveSide(landmarks);
  const idx = getSideIndices(activeSide);

  const heel = landmarks[idx.heel];
  const ear = landmarks[idx.ear];
  const ankle = landmarks[idx.ankle];
  const shoulder = landmarks[idx.shoulder];

  const heelToEarPx =
    isValidPoint2D(heel) && isValidPoint2D(ear) && isValidDims(width, height)
      ? Math.abs((heel.y - ear.y) * height)
      : 0;

  const ankleToShoulderPx =
    isValidPoint2D(ankle) && isValidPoint2D(shoulder) && isValidDims(width, height)
      ? Math.abs((ankle.y - shoulder.y) * height)
      : 0;

  return {
    shinPx: segmentLengthPx(ankle, landmarks[idx.knee], width, height) ?? 0,
    thighPx: segmentLengthPx(landmarks[idx.knee], landmarks[idx.hip], width, height) ?? 0,
    torsoPx: segmentLengthPx(landmarks[idx.hip], shoulder, width, height) ?? 0,
    upperArmPx: segmentLengthPx(shoulder, landmarks[idx.elbow], width, height) ?? 0,
    forearmPx: segmentLengthPx(landmarks[idx.elbow], landmarks[idx.wrist], width, height) ?? 0,
    neckPx: segmentLengthPx(shoulder, ear, width, height) ?? 0,
    shoulderWidthPx:
      segmentLengthPx(
        landmarks[POSE_LANDMARKS.LEFT_SHOULDER],
        landmarks[POSE_LANDMARKS.RIGHT_SHOULDER],
        width,
        height
      ) ?? 0,
    hipWidthPx:
      segmentLengthPx(
        landmarks[POSE_LANDMARKS.LEFT_HIP],
        landmarks[POSE_LANDMARKS.RIGHT_HIP],
        width,
        height
      ) ?? 0,
    heelToEarPx,
    ankleToShoulderPx,
  };
}

export function midfootPlumbXNorm(
  landmarks: readonly Landmark2D[],
  side: ActiveSide
): number | null {
  if (!Array.isArray(landmarks)) return null;
  const idx = getSideIndices(side);
  const heel = landmarks[idx.heel];
  const footIndex = landmarks[idx.footIndex];
  if (isVisibleLandmark(heel, 0.4) && isVisibleLandmark(footIndex, 0.4)) {
    return 0.5 * (heel.x + footIndex.x);
  }
  const ankle = landmarks[idx.ankle];
  if (isVisibleLandmark(ankle, 0.4)) {
    return ankle.x;
  }
  return null;
}

export function midfootPlumbX(
  landmarks: readonly Landmark2D[],
  side: ActiveSide,
  width: number
): number | null {
  if (!Array.isArray(landmarks) || !Number.isFinite(width) || width <= 0) return null;
  const xNorm = midfootPlumbXNorm(landmarks, side);
  return xNorm === null ? null : xNorm * width;
}

export function horizontalDriftCm(
  loadXNorm: number,
  midfootXNorm: number,
  width: number,
  cmPerPx: number,
  facingDir?: FacingDir
): number {
  if (
    !Number.isFinite(loadXNorm) ||
    !Number.isFinite(midfootXNorm) ||
    !Number.isFinite(width) ||
    !Number.isFinite(cmPerPx) ||
    width <= 0 ||
    cmPerPx <= 0
  ) {
    return 0;
  }
  const deltaCm = (loadXNorm - midfootXNorm) * width * cmPerPx;
  return facingDir !== undefined ? deltaCm * facingDir : Math.abs(deltaCm);
}

function interpolatePoint(a: Point2D, b: Point2D, t: number): Point2D {
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
  };
}

function visibleMidpoint(
  a: Landmark2D | undefined,
  b: Landmark2D | undefined,
  minVis: number
): Point2D | null {
  const aOk = isVisibleLandmark(a, minVis);
  const bOk = isVisibleLandmark(b, minVis);
  if (aOk && bOk) return { x: 0.5 * (a.x + b.x), y: 0.5 * (a.y + b.y) };
  if (aOk) return { x: a.x, y: a.y };
  if (bOk) return { x: b.x, y: b.y };
  return null;
}

/**
 * Winter (2009) 2D whole-body Center of Mass using standard anthropometric mass fractions:
 * Head+Neck (0.081), Trunk (0.497), Upper Arms (0.056), Forearms+Hands (0.044),
 * Thighs (0.200), Shanks+Feet (0.122). Sum = 1.000.
 */
export function computeCenterOfMass2D(
  landmarks: readonly Landmark2D[],
  width: number,
  height: number,
  side?: ActiveSide
): CenterOfMass2D | null {
  if (!Array.isArray(landmarks) || !isValidDims(width, height) || landmarks.length < 29) {
    return null;
  }

  const minVis = 0.25;
  let sumX = 0;
  let sumY = 0;
  let totalW = 0;

  const addSegment = (pt: Point2D | null, weight: number): void => {
    if (pt === null) return;
    sumX += weight * pt.x;
    sumY += weight * pt.y;
    totalW += weight;
  };

  const addSideLimb = (
    proximal: Landmark2D | undefined,
    distal: Landmark2D | undefined,
    fracFromProximal: number,
    weight: number
  ): void => {
    if (isVisibleLandmark(proximal, minVis) && isVisibleLandmark(distal, minVis)) {
      addSegment(interpolatePoint(proximal, distal, fracFromProximal), weight);
    }
  };

  if (side !== undefined) {
    const idx = getSideIndices(side);
    const ear = landmarks[idx.ear];
    const nose = landmarks[POSE_LANDMARKS.NOSE];
    const headPt = isVisibleLandmark(ear, minVis)
      ? { x: ear.x, y: ear.y }
      : isVisibleLandmark(nose, minVis)
        ? { x: nose.x, y: nose.y }
        : null;
    addSegment(headPt, 0.081);

    const hip = landmarks[idx.hip];
    const shoulder = landmarks[idx.shoulder];
    if (isVisibleLandmark(hip, minVis) && isVisibleLandmark(shoulder, minVis)) {
      addSegment(interpolatePoint(hip, shoulder, 0.5), 0.497);
    }

    addSideLimb(shoulder, landmarks[idx.elbow], 0.436, 0.056);
    addSideLimb(landmarks[idx.elbow], landmarks[idx.wrist], 0.5, 0.044);
    addSideLimb(hip, landmarks[idx.knee], 0.433, 0.2);
    addSideLimb(landmarks[idx.knee], landmarks[idx.ankle], 0.5, 0.122);
  } else {
    const earMid = visibleMidpoint(
      landmarks[POSE_LANDMARKS.LEFT_EAR],
      landmarks[POSE_LANDMARKS.RIGHT_EAR],
      minVis
    );
    const nose = landmarks[POSE_LANDMARKS.NOSE];
    const headPt =
      earMid ?? (isVisibleLandmark(nose, minVis) ? { x: nose.x, y: nose.y } : null);
    addSegment(headPt, 0.081);

    const hipMid = visibleMidpoint(
      landmarks[POSE_LANDMARKS.LEFT_HIP],
      landmarks[POSE_LANDMARKS.RIGHT_HIP],
      minVis
    );
    const shoulderMid = visibleMidpoint(
      landmarks[POSE_LANDMARKS.LEFT_SHOULDER],
      landmarks[POSE_LANDMARKS.RIGHT_SHOULDER],
      minVis
    );
    if (hipMid && shoulderMid) {
      addSegment(interpolatePoint(hipMid, shoulderMid, 0.5), 0.497);
    }

    const addBilateral = (
      lProx: Landmark2D | undefined,
      lDist: Landmark2D | undefined,
      rProx: Landmark2D | undefined,
      rDist: Landmark2D | undefined,
      frac: number,
      totalWeight: number
    ): void => {
      const lOk = isVisibleLandmark(lProx, minVis) && isVisibleLandmark(lDist, minVis);
      const rOk = isVisibleLandmark(rProx, minVis) && isVisibleLandmark(rDist, minVis);
      if (lOk && rOk) {
        addSegment(interpolatePoint(lProx, lDist, frac), totalWeight * 0.5);
        addSegment(interpolatePoint(rProx, rDist, frac), totalWeight * 0.5);
      } else if (lOk) {
        addSegment(interpolatePoint(lProx, lDist, frac), totalWeight);
      } else if (rOk) {
        addSegment(interpolatePoint(rProx, rDist, frac), totalWeight);
      }
    };

    addBilateral(
      landmarks[POSE_LANDMARKS.LEFT_SHOULDER],
      landmarks[POSE_LANDMARKS.LEFT_ELBOW],
      landmarks[POSE_LANDMARKS.RIGHT_SHOULDER],
      landmarks[POSE_LANDMARKS.RIGHT_ELBOW],
      0.436,
      0.056
    );
    addBilateral(
      landmarks[POSE_LANDMARKS.LEFT_ELBOW],
      landmarks[POSE_LANDMARKS.LEFT_WRIST],
      landmarks[POSE_LANDMARKS.RIGHT_ELBOW],
      landmarks[POSE_LANDMARKS.RIGHT_WRIST],
      0.5,
      0.044
    );
    addBilateral(
      landmarks[POSE_LANDMARKS.LEFT_HIP],
      landmarks[POSE_LANDMARKS.LEFT_KNEE],
      landmarks[POSE_LANDMARKS.RIGHT_HIP],
      landmarks[POSE_LANDMARKS.RIGHT_KNEE],
      0.433,
      0.2
    );
    addBilateral(
      landmarks[POSE_LANDMARKS.LEFT_KNEE],
      landmarks[POSE_LANDMARKS.LEFT_ANKLE],
      landmarks[POSE_LANDMARKS.RIGHT_KNEE],
      landmarks[POSE_LANDMARKS.RIGHT_ANKLE],
      0.5,
      0.122
    );
  }

  if (totalW < 0.5) return null;

  const xNorm = sumX / totalW;
  const yNorm = sumY / totalW;
  return {
    xNorm,
    yNorm,
    xPx: xNorm * width,
    yPx: yNorm * height,
  };
}
