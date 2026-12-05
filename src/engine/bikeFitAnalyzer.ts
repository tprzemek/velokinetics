import type {
  ActiveSide,
  BikeFitMetrics,
  BikeFitProfile,
  CameraSidePref,
  FacingDir,
  Landmark2D,
  Point2D,
  PoseFrame,
} from '../types/biomechanics';
import {
  POSE_LANDMARK_COUNT,
  POSE_LANDMARKS,
  angle2D,
  clamp,
  computeCenterOfMass2D,
  cyclingKneeFlexion,
  cyclingKneeInternal,
  detectActiveSide,
  detectFacingDir,
  getSideIndices,
  lerp,
  mean,
  measureAnthropometricSegments,
  median,
  percentile,
  segmentAngleFromHorizontal,
  segmentAngleFromVertical,
  segmentLengthPx,
  stdDev,
  toPixelPoint,
} from './geometry';
import { PoseLandmarkFilterBank, type SmoothingMode } from '../vision/oneEuroFilter';

export type BikeFitPhaseKey = 'tdc' | 'front3' | 'bdc' | 'rear9';
export type BikeFitPhaseLabel = 'TDC' | "3 o'clock" | 'BDC' | "9 o'clock" | 'Transition';

export interface BikeFitAnalyzerOptions {
  cameraSide?: CameraSidePref;
  trimEdgeSec?: number;
  applySmoothing?: boolean;
  maxTrajectoryPoints?: number;
}

export interface RevolutionMetrics {
  revIndex: number;
  startFrameIdx: number;
  endFrameIdx: number;
  durationSec: number;
  cadenceRpm: number;
  tdcFrameIdx: number;
  front3FrameIdx: number;
  bdcFrameIdx: number;
  rear9FrameIdx: number;
  tdcClosedHipAngleDeg: number;
  tdcMaxKneeFlexionDeg: number;
  bdcKneeFlexionDeg: number;
  bdcOpenHipAngleDeg: number;
  bdcAnkleAngleDeg: number;
  ankleRomDeg: number;
  kopsOffsetMm: number;
  shinAngle3OClockDeg: number;
  backAngleDeg: number;
  shoulderAngleDeg: number;
  elbowAngleDeg: number;
  comForwardOffsetMm: number;
}

export interface BikeFitAnalysisResult {
  metrics: BikeFitMetrics;
  revolutionsAnalyzed: number;
  cadenceRpm: number;
  revolutions: RevolutionMetrics[];
  keyframeLandmarks: {
    tdc: Landmark2D[];
    bdc: Landmark2D[];
    front3: Landmark2D[];
  };
  keyframeIndices: {
    tdc: number;
    bdc: number;
    front3: number;
    rear9: number;
  };
  currentPhaseDeg: number;
  warnings: string[];
}

export interface FrontViewKneeResult {
  leftMaxDevMm: number;
  rightMaxDevMm: number;
  maxAbsDevMm: number;
  signedDominantDevMm: number;
  leftStatus: 'stable' | 'medial_valgus' | 'lateral_flare';
  rightStatus: 'stable' | 'medial_valgus' | 'lateral_flare';
  status: 'stable' | 'medial_valgus' | 'lateral_flare';
  mmPerPx: number;
  frameWidth: number;
  corridorHalfNorm: number;
  frameCount: number;
  leftKneeTrail: Point2D[];
  rightKneeTrail: Point2D[];
  plumbLines: {
    leftHip: Point2D;
    leftAnkle: Point2D;
    rightHip: Point2D;
    rightAnkle: Point2D;
  };
}

export interface LiveBikeFitSnapshot {
  displayLandmarks: Landmark2D[];
  phaseDeg: number;
  phaseLabel: BikeFitPhaseLabel;
  phaseKey: BikeFitPhaseKey;
  revolutionsAnalyzed: number;
  cadenceRpm: number;
  activeSide: ActiveSide;
  facingDir: FacingDir;
  instantAngles: {
    hipDeg: number | null;
    kneeFlexionDeg: number | null;
    kneeInternalDeg: number | null;
    ankleDeg: number | null;
    backDeg: number | null;
    shoulderDeg: number | null;
    elbowDeg: number | null;
  };
  analysis: BikeFitAnalysisResult | null;
}

export interface BikeFitLiveAnalyzerOptions extends BikeFitAnalyzerOptions {
  maxWindowSec?: number;
  smoothingMode?: SmoothingMode;
}

interface CircleFitResult {
  cx: number;
  cy: number;
  radiusPx: number;
  usedKasa: boolean;
}

const MIN_VALID_FRAMES = 6;
const MIN_CADENCE_RPM = 40;
const MAX_CADENCE_RPM = 140;
const CROSSING_DEBOUNCE_MS = 350;
const FRONT_VALGUS_THRESHOLD_MM = 15;

function round1(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

function isFiniteLandmark(lm: Landmark2D | undefined): lm is Landmark2D {
  return (
    lm != null &&
    Number.isFinite(lm.x) &&
    Number.isFinite(lm.y) &&
    Number.isFinite(lm.visibility)
  );
}

function isValidPoseFrame(frame: PoseFrame | undefined): frame is PoseFrame {
  return (
    frame != null &&
    Number.isFinite(frame.timestampMs) &&
    Number.isFinite(frame.frameWidth) &&
    Number.isFinite(frame.frameHeight) &&
    frame.frameWidth > 0 &&
    frame.frameHeight > 0 &&
    Array.isArray(frame.landmarks) &&
    frame.landmarks.length >= POSE_LANDMARK_COUNT
  );
}

function cloneLandmarks(
  landmarks: readonly (Landmark2D | undefined | null)[] | undefined | null
): Landmark2D[] {
  const out: Landmark2D[] = [];
  for (let i = 0; i < POSE_LANDMARK_COUNT; i += 1) {
    const lm = landmarks ? landmarks[i] : undefined;
    if (!lm || !Number.isFinite(lm.x) || !Number.isFinite(lm.y)) {
      out.push({ x: 0, y: 0, visibility: 0 });
    } else {
      out.push({
        x: lm.x,
        y: lm.y,
        ...(lm.z !== undefined && Number.isFinite(lm.z) ? { z: lm.z } : {}),
        visibility: Number.isFinite(lm.visibility) ? clamp(lm.visibility, 0, 1) : 0,
      });
    }
  }
  return out;
}

export function circularPhaseDistDeg(a: number, b: number): number {
  const diff = Math.abs(((a - b) % 360 + 540) % 360 - 180);
  return diff;
}

export function classifyCrankPhaseLabel(phaseDeg: number): BikeFitPhaseLabel {
  const norm = ((phaseDeg % 360) + 360) % 360;
  if (circularPhaseDistDeg(norm, 0) <= 22) return 'TDC';
  if (circularPhaseDistDeg(norm, 90) <= 22) return "3 o'clock";
  if (circularPhaseDistDeg(norm, 180) <= 22) return 'BDC';
  if (circularPhaseDistDeg(norm, 270) <= 22) return "9 o'clock";
  return 'Transition';
}

export function classifyCrankPhaseKey(phaseDeg: number): BikeFitPhaseKey {
  const norm = ((phaseDeg % 360) + 360) % 360;
  const dists: Array<{ key: BikeFitPhaseKey; dist: number }> = [
    { key: 'tdc', dist: circularPhaseDistDeg(norm, 0) },
    { key: 'front3', dist: circularPhaseDistDeg(norm, 90) },
    { key: 'bdc', dist: circularPhaseDistDeg(norm, 180) },
    { key: 'rear9', dist: circularPhaseDistDeg(norm, 270) },
  ];
  dists.sort((a, b) => a.dist - b.dist);
  return dists[0].key;
}

/**
 * Zero-phase 5-point quadratic Savitzky-Golay filter ([-3, 12, 17, 12, -3] / 35).
 * Preserves pedal-stroke curvature with 0° phase lag and >0.999 amplitude fidelity at 80-110 RPM.
 */
export function smoothPoseFramesSG5(frames: readonly PoseFrame[]): PoseFrame[] {
  if (frames.length < 5) {
    return frames.map((f) => ({ ...f, landmarks: cloneLandmarks(f.landmarks) }));
  }

  const out: PoseFrame[] = frames.map((f) => ({
    ...f,
    landmarks: cloneLandmarks(f.landmarks),
  }));

  for (let i = 2; i < frames.length - 2; i += 1) {
    const fM2 = frames[i - 2].landmarks;
    const fM1 = frames[i - 1].landmarks;
    const f0 = frames[i].landmarks;
    const fP1 = frames[i + 1].landmarks;
    const fP2 = frames[i + 2].landmarks;
    const dst = out[i].landmarks;

    for (let k = 0; k < POSE_LANDMARK_COUNT; k += 1) {
      const lM2 = fM2[k];
      const lM1 = fM1[k];
      const l0 = f0[k];
      const lP1 = fP1[k];
      const lP2 = fP2[k];

      if (
        isFiniteLandmark(lM2) &&
        isFiniteLandmark(lM1) &&
        isFiniteLandmark(l0) &&
        isFiniteLandmark(lP1) &&
        isFiniteLandmark(lP2) &&
        lM2.visibility >= 0.35 &&
        lM1.visibility >= 0.35 &&
        l0.visibility >= 0.35 &&
        lP1.visibility >= 0.35 &&
        lP2.visibility >= 0.35
      ) {
        dst[k].x = (-3 * lM2.x + 12 * lM1.x + 17 * l0.x + 12 * lP1.x - 3 * lP2.x) / 35;
        dst[k].y = (-3 * lM2.y + 12 * lM1.y + 17 * l0.y + 12 * lP1.y - 3 * lP2.y) / 35;
      }
    }
  }

  return out;
}

/**
 * Fits a crank circle to pixel-space pedal points using Bounding-Box init
 * refined with centered algebraic Kåsa least-squares circle fitting.
 */
function fitCrankCirclePx(points: readonly Point2D[]): CircleFitResult {
  if (points.length === 0) {
    return { cx: 0, cy: 0, radiusPx: 0, usedKasa: false };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let sumX = 0;
  let sumY = 0;

  for (let i = 0; i < points.length; i += 1) {
    const p = points[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    sumX += p.x;
    sumY += p.y;
  }

  const cxBb = 0.5 * (minX + maxX);
  const cyBb = 0.5 * (minY + maxY);
  const rBb = 0.25 * (maxX - minX + (maxY - minY));

  if (points.length < 6 || rBb < 4) {
    return { cx: cxBb, cy: cyBb, radiusPx: rBb, usedKasa: false };
  }

  const meanX = sumX / points.length;
  const meanY = sumY / points.length;

  let sUU = 0;
  let sVV = 0;
  let sUV = 0;
  let sUZ = 0;
  let sVZ = 0;

  for (let i = 0; i < points.length; i += 1) {
    const u = points[i].x - meanX;
    const v = points[i].y - meanY;
    const z = u * u + v * v;
    sUU += u * u;
    sVV += v * v;
    sUV += u * v;
    sUZ += u * z;
    sVZ += v * z;
  }

  const det = sUU * sVV - sUV * sUV;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-6) {
    return { cx: cxBb, cy: cyBb, radiusPx: rBb, usedKasa: false };
  }

  const a = (sUZ * sVV - sVZ * sUV) / det;
  const b = (sUU * sVZ - sUV * sUZ) / det;
  const uc = a * 0.5;
  const vc = b * 0.5;
  const c = (sUU + sVV) / points.length;
  const rSq = c + uc * uc + vc * vc;

  if (!Number.isFinite(rSq) || rSq <= 0) {
    return { cx: cxBb, cy: cyBb, radiusPx: rBb, usedKasa: false };
  }

  const rKasa = Math.sqrt(rSq);
  const cxKasa = meanX + uc;
  const cyKasa = meanY + vc;

  let sumSqErr = 0;
  for (let i = 0; i < points.length; i += 1) {
    const radialErr = Math.hypot(points[i].x - cxKasa, points[i].y - cyKasa) - rKasa;
    sumSqErr += radialErr * radialErr;
  }
  const rmsResidual = Math.sqrt(sumSqErr / points.length);

  if (
    rKasa >= 0.75 * rBb &&
    rKasa <= 1.35 * rBb &&
    rmsResidual < 0.25 * rKasa
  ) {
    return { cx: cxKasa, cy: cyKasa, radiusPx: rKasa, usedKasa: true };
  }

  return { cx: cxBb, cy: cyBb, radiusPx: rBb, usedKasa: false };
}

function resamplePoints(points: readonly Point2D[], maxPoints: number): Point2D[] {
  if (points.length <= maxPoints) {
    return points.map((p) => ({ x: round2(p.x * 100) / 100, y: round2(p.y * 100) / 100 }));
  }
  const result: Point2D[] = [];
  const step = (points.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i += 1) {
    const idx = i === maxPoints - 1 ? points.length - 1 : Math.round(i * step);
    result.push({
      x: Number(points[idx].x.toFixed(4)),
      y: Number(points[idx].y.toFixed(4)),
    });
  }
  return result;
}

function getPedalProxyPx(
  landmarks: readonly Landmark2D[],
  footIdx: number,
  ankleIdx: number,
  width: number,
  height: number
): Point2D | null {
  const foot = landmarks[footIdx];
  if (isFiniteLandmark(foot) && foot.visibility >= 0.45) {
    return toPixelPoint(foot, width, height);
  }
  const ankle = landmarks[ankleIdx];
  if (isFiniteLandmark(ankle) && ankle.visibility >= 0.25) {
    return toPixelPoint(ankle, width, height);
  }
  if (isFiniteLandmark(foot)) {
    return toPixelPoint(foot, width, height);
  }
  if (isFiniteLandmark(ankle)) {
    return toPixelPoint(ankle, width, height);
  }
  return null;
}

function collectFinite(values: ReadonlyArray<number | null>): number[] {
  const out: number[] = [];
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    if (v !== null && Number.isFinite(v)) out.push(v);
  }
  return out;
}

/**
 * Multi-revolution side-view dynamic bike fit analyzer.
 * Computes aspect-corrected 2D kinematics, crank-circle calibration with anthropometric
 * cross-check, 4-phase extraction (TDC, 3 o'clock KOPS, BDC, 9 o'clock), stability,
 * Winter (2009) CoM weight balance, trajectory loops, and median-representative keyframes.
 */
export function analyzeBikeFitSequence(
  rawFrames: readonly PoseFrame[],
  profile: Pick<BikeFitProfile, 'crankLengthMm' | 'riderHeightCm'>,
  options: BikeFitAnalyzerOptions = {}
): BikeFitAnalysisResult | null {
  const warnings: string[] = [];
  const validFrames = rawFrames.filter(isValidPoseFrame);
  if (validFrames.length < MIN_VALID_FRAMES) {
    return null;
  }

  // Sort defensively by timestampMs if out-of-order
  let needsSort = false;
  for (let i = 1; i < validFrames.length; i += 1) {
    if (validFrames[i].timestampMs < validFrames[i - 1].timestampMs) {
      needsSort = true;
      break;
    }
  }
  let ordered = needsSort
    ? [...validFrames].sort((a, b) => a.timestampMs - b.timestampMs)
    : validFrames;

  // Optional edge trim (useful for uploaded trainer videos)
  const trimEdgeSec = options.trimEdgeSec ?? 0;
  if (trimEdgeSec > 0 && ordered.length >= 20) {
    const firstTs = ordered[0].timestampMs;
    const lastTs = ordered[ordered.length - 1].timestampMs;
    const durationSec = (lastTs - firstTs) / 1000;
    if (durationSec > trimEdgeSec * 2 + 2.0) {
      const startCutoff = firstTs + trimEdgeSec * 1000;
      const endCutoff = lastTs - trimEdgeSec * 1000;
      const trimmed = ordered.filter(
        (f) => f.timestampMs >= startCutoff && f.timestampMs <= endCutoff
      );
      if (trimmed.length >= MIN_VALID_FRAMES) {
        ordered = trimmed;
      }
    }
  }

  const frames =
    options.applySmoothing === false
      ? ordered.map((f) => ({ ...f, landmarks: cloneLandmarks(f.landmarks) }))
      : smoothPoseFramesSG5(ordered);
  const frameCount = frames.length;
  const refW = frames[0].frameWidth;
  const refH = frames[0].frameHeight;

  let anyVisibleLandmark = false;
  for (let i = 0; i < frameCount && !anyVisibleLandmark; i += 1) {
    const lms = frames[i].landmarks;
    for (let k = 0; k < lms.length; k += 1) {
      if (lms[k].visibility > 0) {
        anyVisibleLandmark = true;
        break;
      }
    }
  }
  if (!anyVisibleLandmark) {
    warnings.push(
      'All landmarks have zero visibility (completely occluded) — reposition camera for a clear side view.'
    );
  }

  // 1. Sequence-level majority vote for ActiveSide & FacingDir
  let activeSide: ActiveSide;
  if (options.cameraSide === 'left' || options.cameraSide === 'right') {
    activeSide = options.cameraSide;
  } else {
    let leftVotes = 0;
    let rightVotes = 0;
    let prev: ActiveSide | undefined;
    for (let i = 0; i < frameCount; i += 1) {
      const side = detectActiveSide(frames[i].landmarks, prev);
      prev = side;
      if (side === 'left') leftVotes += 1;
      else rightVotes += 1;
    }
    activeSide = leftVotes > rightVotes ? 'left' : 'right';
  }

  let rightFaceVotes = 0;
  let leftFaceVotes = 0;
  for (let i = 0; i < frameCount; i += 1) {
    const dir = detectFacingDir(frames[i].landmarks, activeSide);
    if (dir === 1) rightFaceVotes += 1;
    else leftFaceVotes += 1;
  }
  const facingDir: FacingDir = rightFaceVotes >= leftFaceVotes ? 1 : -1;
  const idx = getSideIndices(activeSide);

  // 2. Pedal proxy tracking & crank circle fit
  const pedalPtsPx: Array<Point2D | null> = new Array(frameCount);
  const validPedalPts: Point2D[] = [];
  const thighLensPx: number[] = [];
  const shinLensPx: number[] = [];

  for (let i = 0; i < frameCount; i += 1) {
    const f = frames[i];
    const p = getPedalProxyPx(f.landmarks, idx.footIndex, idx.ankle, f.frameWidth, f.frameHeight);
    pedalPtsPx[i] = p;
    if (p !== null) validPedalPts.push(p);

    const segs = measureAnthropometricSegments(f.landmarks, f.frameWidth, f.frameHeight, activeSide);
    if (segs.thighPx > 10) thighLensPx.push(segs.thighPx);
    if (segs.shinPx > 10) shinLensPx.push(segs.shinPx);
  }

  if (validPedalPts.length < MIN_VALID_FRAMES) {
    return null;
  }

  const circle = fitCrankCirclePx(validPedalPts);
  const crankLengthMm = clamp(
    Number.isFinite(profile.crankLengthMm) ? profile.crankLengthMm : 170,
    160,
    177.5
  );
  const riderHeightCm = clamp(
    Number.isFinite(profile.riderHeightCm) ? profile.riderHeightCm : 178,
    140,
    215
  );

  const lFemurMm = 0.245 * riderHeightCm * 10;
  const lTibiaMm = 0.242 * riderHeightCm * 10;
  const medThighPx = thighLensPx.length > 0 ? median(thighLensPx) : 0;
  const medShinPx = shinLensPx.length > 0 ? median(shinLensPx) : 0;
  const sAnthro = medThighPx + medShinPx > 20 ? (lFemurMm + lTibiaMm) / (medThighPx + medShinPx) : 0;

  let mmPerPx: number;
  if (circle.radiusPx >= 12) {
    const sCrank = crankLengthMm / circle.radiusPx;
    if (sAnthro <= 0 || (sCrank / sAnthro >= 0.55 && sCrank / sAnthro <= 1.85)) {
      mmPerPx = sCrank;
    } else {
      mmPerPx = sAnthro;
      warnings.push('Crank circle noisy — using height-based anthropometric scale.');
    }
  } else if (sAnthro > 0) {
    mmPerPx = sAnthro;
    warnings.push('Crank circle too small — using height-based anthropometric scale.');
  } else {
    mmPerPx = (riderHeightCm * 10) / Math.max(refH * 0.72, 1);
    warnings.push('Fallback pixel scale applied due to low landmark visibility.');
  }

  // 3. Per-frame phase & aspect-corrected biomechanical signals
  const phaseDegs: number[] = new Array(frameCount);
  const hipDegs: Array<number | null> = new Array(frameCount);
  const kneeIntDegs: Array<number | null> = new Array(frameCount);
  const kneeFlexDegs: Array<number | null> = new Array(frameCount);
  const ankleDegs: Array<number | null> = new Array(frameCount);
  const backDegs: Array<number | null> = new Array(frameCount);
  const shoulderDegs: Array<number | null> = new Array(frameCount);
  const elbowDegs: Array<number | null> = new Array(frameCount);
  const shinVertDegs: Array<number | null> = new Array(frameCount);
  const comFwdOffsetsMm: Array<number | null> = new Array(frameCount);
  const kopsOffsetsMm: Array<number | null> = new Array(frameCount);

  let lastKnownPhase = 0;
  for (let i = 0; i < frameCount; i += 1) {
    const f = frames[i];
    const W = f.frameWidth;
    const H = f.frameHeight;
    const lms = f.landmarks;

    const pPx = pedalPtsPx[i];
    if (pPx !== null) {
      const dxFwd = (pPx.x - circle.cx) * facingDir;
      const dyUp = -(pPx.y - circle.cy);
      const deg = ((Math.atan2(dxFwd, dyUp) * 180) / Math.PI + 360) % 360;
      phaseDegs[i] = deg;
      lastKnownPhase = deg;
    } else {
      phaseDegs[i] = lastKnownPhase;
    }

    const shoulder = lms[idx.shoulder];
    const elbow = lms[idx.elbow];
    const wrist = lms[idx.wrist];
    const hip = lms[idx.hip];
    const knee = lms[idx.knee];
    const ankle = lms[idx.ankle];
    const foot = lms[idx.footIndex];

    hipDegs[i] = angle2D(shoulder, hip, knee, W, H);
    const kInt = angle2D(hip, knee, ankle, W, H);
    kneeIntDegs[i] = kInt;
    kneeFlexDegs[i] = kInt !== null ? cyclingKneeFlexion(kInt) : null;
    ankleDegs[i] = angle2D(knee, ankle, foot, W, H);
    backDegs[i] = segmentAngleFromHorizontal(hip, shoulder, W, H, facingDir);
    shoulderDegs[i] = angle2D(hip, shoulder, elbow, W, H);
    elbowDegs[i] = angle2D(shoulder, elbow, wrist, W, H);
    shinVertDegs[i] = segmentAngleFromVertical(ankle, knee, W, H);

    const com = computeCenterOfMass2D(lms, W, H, activeSide);
    comFwdOffsetsMm[i] = com !== null ? (com.xPx - circle.cx) * facingDir * mmPerPx : null;

    if (isFiniteLandmark(knee) && pPx !== null) {
      const kneePxX = knee.x * W;
      kopsOffsetsMm[i] = (kneePxX - pPx.x) * facingDir * mmPerPx;
    } else {
      kopsOffsetsMm[i] = null;
    }
  }

  // 4. Multi-revolution segmentation (0° TDC forward crossings, 40-140 RPM, 350 ms debounce)
  const crossingIndices: number[] = [];
  let lastCrossingMs = -Infinity;
  for (let i = 1; i < frameCount; i += 1) {
    if (phaseDegs[i - 1] > 270 && phaseDegs[i] < 90) {
      const ts = frames[i].timestampMs;
      if (ts - lastCrossingMs >= CROSSING_DEBOUNCE_MS) {
        crossingIndices.push(i);
        lastCrossingMs = ts;
      }
    }
  }

  const extractRangeMetrics = (
    revIndex: number,
    startIdx: number,
    endIdx: number,
    durationSec: number,
    cadenceRpm: number
  ): RevolutionMetrics => {
    let tdcIdx = startIdx;
    let bestTdcDist = Infinity;
    let front3Idx = startIdx;
    let bestFront3Dist = Infinity;
    let bdcIdx = startIdx;
    let bestBdcDist = Infinity;
    let rear9Idx = startIdx;
    let bestRear9Dist = Infinity;

    const tdcHips: number[] = [];
    const tdcKneeFlexes: number[] = [];
    const bdcKneeFlexes: number[] = [];
    const bdcHips: number[] = [];
    const allAnkles: number[] = [];
    const allBacks: number[] = [];
    const allShoulders: number[] = [];
    const allElbows: number[] = [];
    const allComs: number[] = [];

    for (let i = startIdx; i <= endIdx; i += 1) {
      const p = phaseDegs[i];
      const dTdc = circularPhaseDistDeg(p, 0);
      if (dTdc < bestTdcDist) {
        bestTdcDist = dTdc;
        tdcIdx = i;
      }
      const dFront3 = circularPhaseDistDeg(p, 90);
      if (dFront3 < bestFront3Dist) {
        bestFront3Dist = dFront3;
        front3Idx = i;
      }
      const dBdc = circularPhaseDistDeg(p, 180);
      if (dBdc < bestBdcDist) {
        bestBdcDist = dBdc;
        bdcIdx = i;
      }
      const dRear9 = circularPhaseDistDeg(p, 270);
      if (dRear9 < bestRear9Dist) {
        bestRear9Dist = dRear9;
        rear9Idx = i;
      }

      if (p >= 330 || p <= 45) {
        if (hipDegs[i] !== null) tdcHips.push(hipDegs[i]!);
        if (kneeFlexDegs[i] !== null) tdcKneeFlexes.push(kneeFlexDegs[i]!);
      }
      if (p >= 145 && p <= 215) {
        if (kneeFlexDegs[i] !== null) bdcKneeFlexes.push(kneeFlexDegs[i]!);
        if (hipDegs[i] !== null) bdcHips.push(hipDegs[i]!);
      }

      if (ankleDegs[i] !== null) allAnkles.push(ankleDegs[i]!);
      if (backDegs[i] !== null) allBacks.push(backDegs[i]!);
      if (shoulderDegs[i] !== null) allShoulders.push(shoulderDegs[i]!);
      if (elbowDegs[i] !== null) allElbows.push(elbowDegs[i]!);
      if (comFwdOffsetsMm[i] !== null) allComs.push(comFwdOffsetsMm[i]!);
    }

    // Sub-frame interpolation at 3 o'clock (90 deg) for high KOPS precision
    let kopsVal = kopsOffsetsMm[front3Idx] ?? 0;
    let shinVal = shinVertDegs[front3Idx] ?? 18;
    for (let i = Math.max(startIdx + 1, front3Idx - 1); i <= Math.min(endIdx, front3Idx + 1); i += 1) {
      const p0 = phaseDegs[i - 1];
      const p1 = phaseDegs[i];
      if (p0 <= 90 && p1 >= 90 && p1 - p0 > 1e-4 && p1 - p0 < 90) {
        const t = (90 - p0) / (p1 - p0);
        const k0 = kopsOffsetsMm[i - 1];
        const k1 = kopsOffsetsMm[i];
        if (k0 !== null && k1 !== null) {
          kopsVal = lerp(k0, k1, t);
        }
        const s0 = shinVertDegs[i - 1];
        const s1 = shinVertDegs[i];
        if (s0 !== null && s1 !== null) {
          shinVal = lerp(s0, s1, t);
        }
        break;
      }
    }

    const fallbackHips = collectFinite(hipDegs.slice(startIdx, endIdx + 1));
    const fallbackKnees = collectFinite(kneeFlexDegs.slice(startIdx, endIdx + 1));

    const tdcClosedHipAngleDeg =
      tdcHips.length > 0
        ? Math.min(...tdcHips)
        : fallbackHips.length > 0
          ? Math.min(...fallbackHips)
          : 60;
    const tdcMaxKneeFlexionDeg =
      tdcKneeFlexes.length > 0
        ? Math.max(...tdcKneeFlexes)
        : fallbackKnees.length > 0
          ? Math.max(...fallbackKnees)
          : 110;
    const bdcKneeFlexionDeg =
      bdcKneeFlexes.length > 0
        ? Math.min(...bdcKneeFlexes)
        : fallbackKnees.length > 0
          ? Math.min(...fallbackKnees)
          : 36;
    const bdcOpenHipAngleDeg =
      bdcHips.length > 0
        ? Math.max(...bdcHips)
        : fallbackHips.length > 0
          ? Math.max(...fallbackHips)
          : 108;
    const bdcAnkleAngleDeg =
      ankleDegs[bdcIdx] !== null
        ? ankleDegs[bdcIdx]!
        : allAnkles.length > 0
          ? median(allAnkles)
          : 100;
    const ankleRomDeg =
      allAnkles.length >= 2 ? Math.max(...allAnkles) - Math.min(...allAnkles) : 0;

    return {
      revIndex,
      startFrameIdx: startIdx,
      endFrameIdx: endIdx,
      durationSec,
      cadenceRpm,
      tdcFrameIdx: tdcIdx,
      front3FrameIdx: front3Idx,
      bdcFrameIdx: bdcIdx,
      rear9FrameIdx: rear9Idx,
      tdcClosedHipAngleDeg,
      tdcMaxKneeFlexionDeg,
      bdcKneeFlexionDeg,
      bdcOpenHipAngleDeg,
      bdcAnkleAngleDeg,
      ankleRomDeg,
      kopsOffsetMm: kopsVal,
      shinAngle3OClockDeg: shinVal,
      backAngleDeg: allBacks.length > 0 ? median(allBacks) : 42,
      shoulderAngleDeg: allShoulders.length > 0 ? median(allShoulders) : 85,
      elbowAngleDeg: allElbows.length > 0 ? median(allElbows) : 155,
      comForwardOffsetMm: allComs.length > 0 ? median(allComs) : 60,
    };
  };

  const revolutions: RevolutionMetrics[] = [];
  for (let c = 1; c < crossingIndices.length; c += 1) {
    const startIdx = crossingIndices[c - 1];
    const endIdx = crossingIndices[c];
    if (endIdx - startIdx < 6) continue;
    const durationSec = (frames[endIdx].timestampMs - frames[startIdx].timestampMs) / 1000;
    if (!Number.isFinite(durationSec) || durationSec <= 0) continue;
    const cadenceRpm = 60 / durationSec;
    if (cadenceRpm < MIN_CADENCE_RPM || cadenceRpm > MAX_CADENCE_RPM) continue;

    revolutions.push(
      extractRangeMetrics(revolutions.length, startIdx, endIdx, durationSec, cadenceRpm)
    );
  }

  const revolutionsAnalyzed = revolutions.length;
  const useRevs =
    revolutions.length > 0
      ? revolutions
      : [
          extractRangeMetrics(
            0,
            0,
            frameCount - 1,
            Math.max((frames[frameCount - 1].timestampMs - frames[0].timestampMs) / 1000, 0.1),
            0
          ),
        ];

  if (revolutionsAnalyzed < 3) {
    warnings.push('Fewer than 3 complete revolutions detected — keep pedaling for higher confidence.');
  }

  // 5. Median aggregation across revolutions
  const tdcClosedHipAngleDeg = round1(median(useRevs.map((r) => r.tdcClosedHipAngleDeg)));
  const tdcMaxKneeFlexionDeg = round1(median(useRevs.map((r) => r.tdcMaxKneeFlexionDeg)));
  const tdcKneeInternalDeg = round1(cyclingKneeInternal(tdcMaxKneeFlexionDeg));
  const bdcKneeFlexionDeg = round1(median(useRevs.map((r) => r.bdcKneeFlexionDeg)));
  const bdcKneeInternalDeg = round1(cyclingKneeInternal(bdcKneeFlexionDeg));
  const bdcOpenHipAngleDeg = round1(median(useRevs.map((r) => r.bdcOpenHipAngleDeg)));
  const bdcAnkleAngleDeg = round1(median(useRevs.map((r) => r.bdcAnkleAngleDeg)));
  const ankleRomDeg = round1(median(useRevs.map((r) => r.ankleRomDeg)));
  const anklingWarning = bdcAnkleAngleDeg > 115 || ankleRomDeg > 25;
  const kopsOffsetMm = round1(median(useRevs.map((r) => r.kopsOffsetMm)));
  const shinAngle3OClockDeg = round1(median(useRevs.map((r) => r.shinAngle3OClockDeg)));
  const backAngleDeg = round1(median(useRevs.map((r) => r.backAngleDeg)));
  const shoulderAngleDeg = round1(median(useRevs.map((r) => r.shoulderAngleDeg)));
  const elbowAngleDeg = round1(median(useRevs.map((r) => r.elbowAngleDeg)));
  const comForwardOffsetMm = round1(median(useRevs.map((r) => r.comForwardOffsetMm)));
  const cadenceRpm = revolutionsAnalyzed > 0 ? round1(median(revolutions.map((r) => r.cadenceRpm))) : 0;

  // 6. Stability metrics over accepted revolution span (or all frames in fallback)
  const spanStart = revolutions.length > 0 ? revolutions[0].startFrameIdx : 0;
  const spanEnd = revolutions.length > 0 ? revolutions[revolutions.length - 1].endFrameIdx : frameCount - 1;

  const hipYPx: number[] = [];
  const shoulderYPx: number[] = [];
  const kneeBinsX: number[][] = Array.from({ length: 36 }, () => []);
  const kneeBinsY: number[][] = Array.from({ length: 36 }, () => []);

  for (let i = spanStart; i <= spanEnd; i += 1) {
    const f = frames[i];
    const hip = f.landmarks[idx.hip];
    const sh = f.landmarks[idx.shoulder];
    const knee = f.landmarks[idx.knee];
    if (isFiniteLandmark(hip) && hip.visibility >= 0.35) {
      hipYPx.push(hip.y * f.frameHeight);
    }
    if (isFiniteLandmark(sh) && sh.visibility >= 0.35) {
      shoulderYPx.push(sh.y * f.frameHeight);
    }
    if (isFiniteLandmark(knee) && knee.visibility >= 0.35) {
      const bin = clamp(Math.floor(phaseDegs[i] / 10), 0, 35);
      kneeBinsX[bin].push(knee.x * f.frameWidth);
      kneeBinsY[bin].push(knee.y * f.frameHeight);
    }
  }

  const hipVerticalRockMm =
    hipYPx.length >= 4 ? round1((percentile(hipYPx, 95) - percentile(hipYPx, 5)) * mmPerPx) : 0;
  const shoulderVerticalBobMm =
    shoulderYPx.length >= 4
      ? round1((percentile(shoulderYPx, 95) - percentile(shoulderYPx, 5)) * mmPerPx)
      : 0;

  let kneeTrackingConsistencyMm = 0;
  if (revolutionsAnalyzed >= 2) {
    const binRadialSds: number[] = [];
    for (let b = 0; b < 36; b += 1) {
      if (kneeBinsX[b].length >= 2) {
        const radialSdPx = Math.hypot(stdDev(kneeBinsX[b]), stdDev(kneeBinsY[b]));
        binRadialSds.push(radialSdPx * mmPerPx);
      }
    }
    if (binRadialSds.length > 0) {
      kneeTrackingConsistencyMm = round1(mean(binRadialSds));
    }
  }

  const frontWeightPct = round1(clamp(32 + comForwardOffsetMm / 12, 20, 60));
  const rearWeightPct = round1(100 - frontWeightPct);

  const consistencySd = {
    bdcKneeFlexionDeg:
      revolutionsAnalyzed >= 2 ? round2(stdDev(revolutions.map((r) => r.bdcKneeFlexionDeg))) : 0,
    tdcClosedHipAngleDeg:
      revolutionsAnalyzed >= 2 ? round2(stdDev(revolutions.map((r) => r.tdcClosedHipAngleDeg))) : 0,
    backAngleDeg:
      revolutionsAnalyzed >= 2 ? round2(stdDev(revolutions.map((r) => r.backAngleDeg))) : 0,
  };

  const confidence: 'low' | 'medium' | 'high' = !anyVisibleLandmark
    ? 'low'
    : revolutionsAnalyzed >= 5
      ? 'high'
      : revolutionsAnalyzed >= 3
        ? 'medium'
        : 'low';

  // 7. Trajectory loops from the last complete revolution (or full sequence in fallback)
  const trajRev = useRevs[useRevs.length - 1];
  const maxPts = options.maxTrajectoryPoints ?? 72;
  const hipTraj: Point2D[] = [];
  const kneeTraj: Point2D[] = [];
  const shoulderTraj: Point2D[] = [];
  const pedalTraj: Point2D[] = [];

  for (let i = trajRev.startFrameIdx; i <= trajRev.endFrameIdx; i += 1) {
    const f = frames[i];
    const lms = f.landmarks;
    const h = lms[idx.hip];
    const k = lms[idx.knee];
    const s = lms[idx.shoulder];
    const pPx = pedalPtsPx[i];
    if (isFiniteLandmark(h)) hipTraj.push({ x: h.x, y: h.y });
    if (isFiniteLandmark(k)) kneeTraj.push({ x: k.x, y: k.y });
    if (isFiniteLandmark(s)) shoulderTraj.push({ x: s.x, y: s.y });
    if (pPx !== null) pedalTraj.push({ x: pPx.x / f.frameWidth, y: pPx.y / f.frameHeight });
  }

  // 8. Median-representative revolution keyframes
  let repRev = useRevs[0];
  let bestDelta = Infinity;
  for (let r = 0; r < useRevs.length; r += 1) {
    const delta = Math.abs(useRevs[r].bdcKneeFlexionDeg - bdcKneeFlexionDeg);
    if (delta < bestDelta) {
      bestDelta = delta;
      repRev = useRevs[r];
    }
  }

  const metrics: BikeFitMetrics = {
    tdcClosedHipAngleDeg,
    tdcMaxKneeFlexionDeg,
    tdcKneeInternalDeg,
    bdcKneeFlexionDeg,
    bdcKneeInternalDeg,
    bdcOpenHipAngleDeg,
    bdcAnkleAngleDeg,
    ankleRomDeg,
    anklingWarning,
    kopsOffsetMm,
    shinAngle3OClockDeg,
    backAngleDeg,
    shoulderAngleDeg,
    elbowAngleDeg,
    hipVerticalRockMm,
    shoulderVerticalBobMm,
    kneeTrackingConsistencyMm,
    comForwardOffsetMm,
    frontWeightPct,
    rearWeightPct,
    trajectories: {
      hip: resamplePoints(hipTraj, maxPts),
      knee: resamplePoints(kneeTraj, maxPts),
      shoulder: resamplePoints(shoulderTraj, maxPts),
      pedal: resamplePoints(pedalTraj, maxPts),
    },
    consistencySd,
    mmPerPx: Number(mmPerPx.toFixed(4)),
    crankCenterNorm: {
      x: Number((circle.cx / refW).toFixed(4)),
      y: Number((circle.cy / refH).toFixed(4)),
    },
    crankRadiusPx: round2(circle.radiusPx),
    activeSide,
    facingDir,
    confidence,
  };

  return {
    metrics,
    revolutionsAnalyzed,
    cadenceRpm,
    revolutions,
    keyframeLandmarks: {
      tdc: cloneLandmarks(frames[repRev.tdcFrameIdx].landmarks),
      bdc: cloneLandmarks(frames[repRev.bdcFrameIdx].landmarks),
      front3: cloneLandmarks(frames[repRev.front3FrameIdx].landmarks),
    },
    keyframeIndices: {
      tdc: repRev.tdcFrameIdx,
      bdc: repRev.bdcFrameIdx,
      front3: repRev.front3FrameIdx,
      rear9: repRev.rear9FrameIdx,
    },
    currentPhaseDeg: round1(phaseDegs[frameCount - 1]),
    warnings,
  };
}

function classifyKneeDeviation(devMm: number): 'stable' | 'medial_valgus' | 'lateral_flare' {
  if (devMm < -FRONT_VALGUS_THRESHOLD_MM) return 'medial_valgus';
  if (devMm > FRONT_VALGUS_THRESHOLD_MM) return 'lateral_flare';
  return 'stable';
}

/**
 * Optional Front-View knee tracking analyzer.
 * Computes mirror-invariant lateral knee excursion vs Hip->Ankle plumb line in mm.
 */
export function analyzeFrontViewKneeTracking(
  rawFrames: readonly PoseFrame[],
  profile: Pick<BikeFitProfile, 'crankLengthMm' | 'riderHeightCm'> & { shoulderWidthCm?: number }
): FrontViewKneeResult | null {
  const validFrames = rawFrames.filter(isValidPoseFrame);
  if (validFrames.length < 5) return null;

  const frames = smoothPoseFramesSG5(validFrames);
  const leftAnkleYs: number[] = [];
  const rightAnkleYs: number[] = [];
  const shoulderSpansPx: number[] = [];

  const leftHipXs: number[] = [];
  const leftHipYs: number[] = [];
  const leftAnkleXs: number[] = [];
  const leftAnkleYNorms: number[] = [];
  const rightHipXs: number[] = [];
  const rightHipYs: number[] = [];
  const rightAnkleXs: number[] = [];
  const rightAnkleYNorms: number[] = [];

  const usableIndices: number[] = [];

  for (let i = 0; i < frames.length; i += 1) {
    const f = frames[i];
    const lms = f.landmarks;
    const lHip = lms[POSE_LANDMARKS.LEFT_HIP];
    const rHip = lms[POSE_LANDMARKS.RIGHT_HIP];
    const lKnee = lms[POSE_LANDMARKS.LEFT_KNEE];
    const rKnee = lms[POSE_LANDMARKS.RIGHT_KNEE];
    const lAnkle = lms[POSE_LANDMARKS.LEFT_ANKLE];
    const rAnkle = lms[POSE_LANDMARKS.RIGHT_ANKLE];

    if (
      isFiniteLandmark(lHip) &&
      isFiniteLandmark(rHip) &&
      isFiniteLandmark(lKnee) &&
      isFiniteLandmark(rKnee) &&
      isFiniteLandmark(lAnkle) &&
      isFiniteLandmark(rAnkle) &&
      lHip.visibility >= 0.45 &&
      rHip.visibility >= 0.45 &&
      lKnee.visibility >= 0.45 &&
      rKnee.visibility >= 0.45 &&
      lAnkle.visibility >= 0.45 &&
      rAnkle.visibility >= 0.45
    ) {
      usableIndices.push(i);
      leftAnkleYs.push(lAnkle.y * f.frameHeight);
      rightAnkleYs.push(rAnkle.y * f.frameHeight);

      leftHipXs.push(lHip.x);
      leftHipYs.push(lHip.y);
      leftAnkleXs.push(lAnkle.x);
      leftAnkleYNorms.push(lAnkle.y);
      rightHipXs.push(rHip.x);
      rightHipYs.push(rHip.y);
      rightAnkleXs.push(rAnkle.x);
      rightAnkleYNorms.push(rAnkle.y);

      const lSh = lms[POSE_LANDMARKS.LEFT_SHOULDER];
      const rSh = lms[POSE_LANDMARKS.RIGHT_SHOULDER];
      const shSpan = segmentLengthPx(lSh, rSh, f.frameWidth, f.frameHeight);
      if (shSpan !== null && shSpan > 15) {
        shoulderSpansPx.push(shSpan);
      }
    }
  }

  if (usableIndices.length < 5) return null;

  const crankMm = clamp(
    Number.isFinite(profile.crankLengthMm) ? profile.crankLengthMm : 170,
    160,
    177.5
  );
  const riderHeightCm = clamp(
    Number.isFinite(profile.riderHeightCm) ? profile.riderHeightCm : 178,
    140,
    215
  );

  const lSpanY = Math.max(...leftAnkleYs) - Math.min(...leftAnkleYs);
  const rSpanY = Math.max(...rightAnkleYs) - Math.min(...rightAnkleYs);
  const rYPx = 0.5 * ((lSpanY + rSpanY) * 0.5);

  const shMm =
    profile.shoulderWidthCm && Number.isFinite(profile.shoulderWidthCm) && profile.shoulderWidthCm > 25
      ? profile.shoulderWidthCm * 0.85 * 10
      : riderHeightCm * 0.2 * 10;
  const medShPx = shoulderSpansPx.length > 0 ? median(shoulderSpansPx) : 0;
  const sShoulder = medShPx > 15 ? shMm / medShPx : 0;

  let mmPerPx: number;
  if (rYPx >= 18) {
    const sCrank = crankMm / rYPx;
    if (sShoulder <= 0 || (sCrank / sShoulder >= 0.55 && sCrank / sShoulder <= 1.85)) {
      mmPerPx = sCrank;
    } else {
      mmPerPx = sShoulder;
    }
  } else if (sShoulder > 0) {
    mmPerPx = sShoulder;
  } else {
    mmPerPx = (riderHeightCm * 10) / Math.max(frames[0].frameHeight * 0.72, 1);
  }

  const leftSignedDevs: number[] = [];
  const rightSignedDevs: number[] = [];
  const leftKneeTrail: Point2D[] = [];
  const rightKneeTrail: Point2D[] = [];

  for (let u = 0; u < usableIndices.length; u += 1) {
    const f = frames[usableIndices[u]];
    const W = f.frameWidth;
    const lms = f.landmarks;
    const lHip = lms[POSE_LANDMARKS.LEFT_HIP];
    const rHip = lms[POSE_LANDMARKS.RIGHT_HIP];
    const lKnee = lms[POSE_LANDMARKS.LEFT_KNEE];
    const rKnee = lms[POSE_LANDMARKS.RIGHT_KNEE];
    const lAnkle = lms[POSE_LANDMARKS.LEFT_ANKLE];
    const rAnkle = lms[POSE_LANDMARKS.RIGHT_ANKLE];

    const midX = 0.5 * (lHip.x + rHip.x);

    const lDenom = lAnkle.y - lHip.y;
    if (Math.abs(lDenom) >= 1e-4) {
      const outwardL = lHip.x >= midX ? 1 : -1;
      const tL = clamp((lKnee.y - lHip.y) / lDenom, 0, 1);
      const plumbXL = lHip.x + tL * (lAnkle.x - lHip.x);
      leftSignedDevs.push((lKnee.x - plumbXL) * W * outwardL * mmPerPx);
      leftKneeTrail.push({ x: lKnee.x, y: lKnee.y });
    }

    const rDenom = rAnkle.y - rHip.y;
    if (Math.abs(rDenom) >= 1e-4) {
      const outwardR = rHip.x >= midX ? 1 : -1;
      const tR = clamp((rKnee.y - rHip.y) / rDenom, 0, 1);
      const plumbXR = rHip.x + tR * (rAnkle.x - rHip.x);
      rightSignedDevs.push((rKnee.x - plumbXR) * W * outwardR * mmPerPx);
      rightKneeTrail.push({ x: rKnee.x, y: rKnee.y });
    }
  }

  if (leftSignedDevs.length < 3 || rightSignedDevs.length < 3) return null;

  const pickDominant = (devs: readonly number[]): number => {
    const inwardPeak = percentile(devs, 5);
    const outwardPeak = percentile(devs, 95);
    return Math.abs(inwardPeak) >= Math.abs(outwardPeak) ? inwardPeak : outwardPeak;
  };

  const leftMaxDevMm = round1(pickDominant(leftSignedDevs));
  const rightMaxDevMm = round1(pickDominant(rightSignedDevs));
  const signedDominantDevMm =
    Math.abs(leftMaxDevMm) >= Math.abs(rightMaxDevMm) ? leftMaxDevMm : rightMaxDevMm;
  const maxAbsDevMm = round1(Math.abs(signedDominantDevMm));

  const leftStatus = classifyKneeDeviation(leftMaxDevMm);
  const rightStatus = classifyKneeDeviation(rightMaxDevMm);
  const status = classifyKneeDeviation(signedDominantDevMm);

  const refWidth = frames[usableIndices[0]].frameWidth;
  const corridorHalfNorm = Number(
    clamp(FRONT_VALGUS_THRESHOLD_MM / Math.max(mmPerPx * refWidth, 1), 0.002, 0.25).toFixed(5)
  );

  return {
    leftMaxDevMm,
    rightMaxDevMm,
    maxAbsDevMm,
    signedDominantDevMm,
    leftStatus,
    rightStatus,
    status,
    mmPerPx: Number(mmPerPx.toFixed(4)),
    frameWidth: refWidth,
    corridorHalfNorm,
    frameCount: usableIndices.length,
    leftKneeTrail: resamplePoints(leftKneeTrail, 60),
    rightKneeTrail: resamplePoints(rightKneeTrail, 60),
    plumbLines: {
      leftHip: { x: mean(leftHipXs), y: mean(leftHipYs) },
      leftAnkle: { x: mean(leftAnkleXs), y: mean(leftAnkleYNorms) },
      rightHip: { x: mean(rightHipXs), y: mean(rightHipYs) },
      rightAnkle: { x: mean(rightAnkleXs), y: mean(rightAnkleYNorms) },
    },
  };
}

/**
 * Merges optional front-view knee tracking results into a side-view BikeFitMetrics object.
 */
export function mergeFrontViewIntoMetrics(
  sideMetrics: BikeFitMetrics,
  frontResult: FrontViewKneeResult
): BikeFitMetrics {
  return {
    ...sideMetrics,
    frontViewLateralKneeDevMm: frontResult.maxAbsDevMm,
    frontViewKneeStatus: frontResult.status,
  };
}

/**
 * Live streaming bike-fit analyzer.
 * Uses high-cutoff One-Euro smoothing for flicker-free HUD skeleton display while
 * buffering un-lagged raw frames for zero-phase SG5 multi-revolution analysis.
 */
export class BikeFitLiveAnalyzer {
  private profile: Pick<BikeFitProfile, 'crankLengthMm' | 'riderHeightCm'>;
  private options: BikeFitLiveAnalyzerOptions;
  private displayFilter: PoseLandmarkFilterBank;
  private rawBuffer: PoseFrame[] = [];
  private cachedAnalysis: BikeFitAnalysisResult | null = null;
  private lastAnalysisTsMs = -Infinity;
  private lastPhaseDeg = 0;
  private lastActiveSide: ActiveSide = 'right';

  constructor(
    profile: Pick<BikeFitProfile, 'crankLengthMm' | 'riderHeightCm'>,
    options: BikeFitLiveAnalyzerOptions = {}
  ) {
    this.profile = { ...profile };
    this.options = { ...options };
    this.displayFilter = new PoseLandmarkFilterBank({
      mode: options.smoothingMode ?? 'one_euro',
      minCutoff: 3.5,
      beta: 8.0,
      dCutoff: 1.5,
      visibilityThreshold: 0.45,
      occlusionHoldMs: 250,
    });
  }

  pushFrame(frame: PoseFrame): LiveBikeFitSnapshot {
    const safeLandmarks = cloneLandmarks(frame?.landmarks);
    const safeTs = Number.isFinite(frame?.timestampMs) ? frame.timestampMs : 0;
    const safeW = Number.isFinite(frame?.frameWidth) && frame.frameWidth > 0 ? frame.frameWidth : 1280;
    const safeH = Number.isFinite(frame?.frameHeight) && frame.frameHeight > 0 ? frame.frameHeight : 720;

    const displayLandmarks = this.displayFilter.filter(safeLandmarks, safeTs);

    this.rawBuffer.push({
      ...frame,
      timestampMs: safeTs,
      frameWidth: safeW,
      frameHeight: safeH,
      landmarks: safeLandmarks,
    });

    const maxWindowMs = (this.options.maxWindowSec ?? 10) * 1000;
    const cutoffTs = safeTs - maxWindowMs;
    while (this.rawBuffer.length > 600 || (this.rawBuffer.length > 20 && this.rawBuffer[0].timestampMs < cutoffTs)) {
      this.rawBuffer.shift();
    }

    const activeSide =
      this.options.cameraSide === 'left' || this.options.cameraSide === 'right'
        ? this.options.cameraSide
        : detectActiveSide(displayLandmarks, this.lastActiveSide);
    this.lastActiveSide = activeSide;
    const facingDir = detectFacingDir(displayLandmarks, activeSide);
    const idx = getSideIndices(activeSide);

    const W = safeW;
    const H = safeH;
    const hipDeg = angle2D(
      displayLandmarks[idx.shoulder],
      displayLandmarks[idx.hip],
      displayLandmarks[idx.knee],
      W,
      H
    );
    const kneeInternalDeg = angle2D(
      displayLandmarks[idx.hip],
      displayLandmarks[idx.knee],
      displayLandmarks[idx.ankle],
      W,
      H
    );
    const kneeFlexionDeg = kneeInternalDeg !== null ? cyclingKneeFlexion(kneeInternalDeg) : null;
    const ankleDeg = angle2D(
      displayLandmarks[idx.knee],
      displayLandmarks[idx.ankle],
      displayLandmarks[idx.footIndex],
      W,
      H
    );
    const backDeg = segmentAngleFromHorizontal(
      displayLandmarks[idx.hip],
      displayLandmarks[idx.shoulder],
      W,
      H,
      facingDir
    );
    const shoulderDeg = angle2D(
      displayLandmarks[idx.hip],
      displayLandmarks[idx.shoulder],
      displayLandmarks[idx.elbow],
      W,
      H
    );
    const elbowDeg = angle2D(
      displayLandmarks[idx.shoulder],
      displayLandmarks[idx.elbow],
      displayLandmarks[idx.wrist],
      W,
      H
    );

    // Estimate instantaneous phase from cached crank center if available
    let phaseDeg = this.lastPhaseDeg;
    if (this.cachedAnalysis !== null) {
      const cx = this.cachedAnalysis.metrics.crankCenterNorm.x * W;
      const cy = this.cachedAnalysis.metrics.crankCenterNorm.y * H;
      const pPx = getPedalProxyPx(displayLandmarks, idx.footIndex, idx.ankle, W, H);
      if (pPx !== null) {
        const dxFwd = (pPx.x - cx) * facingDir;
        const dyUp = -(pPx.y - cy);
        phaseDeg = ((Math.atan2(dxFwd, dyUp) * 180) / Math.PI + 360) % 360;
      }
    }

    const crossedTdc = this.lastPhaseDeg > 270 && phaseDeg < 90;
    const shouldRecompute =
      this.rawBuffer.length >= 18 &&
      (this.cachedAnalysis === null ||
        crossedTdc ||
        safeTs - this.lastAnalysisTsMs >= 200);

    if (shouldRecompute) {
      this.cachedAnalysis = analyzeBikeFitSequence(this.rawBuffer, this.profile, {
        ...this.options,
        trimEdgeSec: 0,
      });
      this.lastAnalysisTsMs = safeTs;
      if (this.cachedAnalysis !== null) {
        phaseDeg = this.cachedAnalysis.currentPhaseDeg;
      }
    }

    this.lastPhaseDeg = phaseDeg;

    return {
      displayLandmarks,
      phaseDeg: round1(phaseDeg),
      phaseLabel: classifyCrankPhaseLabel(phaseDeg),
      phaseKey: classifyCrankPhaseKey(phaseDeg),
      revolutionsAnalyzed: this.cachedAnalysis?.revolutionsAnalyzed ?? 0,
      cadenceRpm: this.cachedAnalysis?.cadenceRpm ?? 0,
      activeSide,
      facingDir,
      instantAngles: {
        hipDeg: hipDeg !== null ? round1(hipDeg) : null,
        kneeFlexionDeg: kneeFlexionDeg !== null ? round1(kneeFlexionDeg) : null,
        kneeInternalDeg: kneeInternalDeg !== null ? round1(kneeInternalDeg) : null,
        ankleDeg: ankleDeg !== null ? round1(ankleDeg) : null,
        backDeg: backDeg !== null ? round1(backDeg) : null,
        shoulderDeg: shoulderDeg !== null ? round1(shoulderDeg) : null,
        elbowDeg: elbowDeg !== null ? round1(elbowDeg) : null,
      },
      analysis: this.cachedAnalysis,
    };
  }

  updateProfile(profile: Pick<BikeFitProfile, 'crankLengthMm' | 'riderHeightCm'>): void {
    this.profile = { ...profile };
    this.lastAnalysisTsMs = -Infinity;
  }

  getAnalysis(): BikeFitAnalysisResult | null {
    if (this.rawBuffer.length < MIN_VALID_FRAMES) return null;
    this.cachedAnalysis = analyzeBikeFitSequence(this.rawBuffer, this.profile, {
      ...this.options,
      trimEdgeSec: 0,
    });
    return this.cachedAnalysis;
  }

  getFrames(): readonly PoseFrame[] {
    return this.rawBuffer;
  }

  reset(): void {
    this.rawBuffer = [];
    this.cachedAnalysis = null;
    this.lastAnalysisTsMs = -Infinity;
    this.lastPhaseDeg = 0;
    this.displayFilter.reset();
  }
}
