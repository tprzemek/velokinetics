import type {
  ActiveSide,
  AeroSideResult,
  BikeFitSession,
  BikeType,
  FacingDir,
  HipGuardrailResult,
  Landmark2D,
  PoseFrame,
  RiderProfile,
} from '../types/biomechanics';
import type { FrontMaskInput } from './aeroSegmentation';
import {
  angle2D,
  clamp,
  detectActiveSide,
  detectFacingDir,
  getSideIndices,
  POSE_LANDMARKS,
  segmentAngleFromHorizontal,
  segmentLengthPx,
  toPixelPoint,
} from './geometry';

export interface HipGuardrailInput {
  torsoAngleDeg: number;
  bikeType: BikeType;
  hipFlexionScore: number; // 0..100 from store.riderProfile.mobility.hipFlexionScore
  crankLengthMm: number; // from store.riderProfile.crankLengthMm
  saddleForwardDeltaMm?: number;
  activeFitSession?: Pick<BikeFitSession, 'metrics' | 'profile'> | null;
  measuredClosedHipDeg?: number | null;
}

export interface SideAeroOptions {
  bikeType: BikeType;
  riderProfile: Pick<RiderProfile, 'heightCm' | 'crankLengthMm' | 'mobility'>;
  side?: ActiveSide;
  facingDir?: FacingDir;
  metersPerPx?: number | null;
  segmentationMask?: FrontMaskInput | null;
  maskThreshold?: number;
  activeFitSession?: Pick<BikeFitSession, 'metrics' | 'profile'> | null;
  saddleForwardDeltaMm?: number;
}

const MIN_MASK_COLUMNS = 8;
const MIN_TORSO_MASK_PX = 10;
const TORSO_HEIGHT_RATIO = 0.295; // hip-to-shoulder anthropometric ratio of standing height

/**
 * Selects the most recent Bike Fit session (preferring matching bikeType if supplied).
 */
export function getLatestBikeFitSession(
  sessions: readonly BikeFitSession[],
  preferredBikeType?: BikeType
): BikeFitSession | null {
  if (!Array.isArray(sessions) || sessions.length === 0) return null;

  const sortDesc = (list: readonly BikeFitSession[]): BikeFitSession[] =>
    [...list].sort((a, b) => {
      const ta = Date.parse(a.createdAt);
      const tb = Date.parse(b.createdAt);
      const safeA = Number.isFinite(ta) ? ta : 0;
      const safeB = Number.isFinite(tb) ? tb : 0;
      return safeB - safeA;
    });

  if (preferredBikeType) {
    const matching = sessions.filter((s) => s.profile.bikeType === preferredBikeType);
    if (matching.length > 0) {
      return sortDesc(matching)[0] ?? null;
    }
  }

  return sortDesc(sessions)[0] ?? null;
}

/**
 * Biomechanical Hip-Angle Guardrail:
 * Couples simulated/measured aero torso drop, crank length, saddle fore-aft,
 * Section 1 Hip Flexion Mobility score, and any saved Section 2A Bike Fit TDC closed hip angle.
 */
export function evaluateHipGuardrail(input: HipGuardrailInput): HipGuardrailResult {
  const torsoDeg = Number.isFinite(input.torsoAngleDeg) ? clamp(input.torsoAngleDeg, 0, 90) : 25;
  const hipFlexScore = Number.isFinite(input.hipFlexionScore)
    ? clamp(input.hipFlexionScore, 0, 100)
    : 60;
  const crankMm = Number.isFinite(input.crankLengthMm)
    ? clamp(input.crankLengthMm, 150, 185)
    : 170;
  const saddleFwdMm =
    input.saddleForwardDeltaMm !== undefined && Number.isFinite(input.saddleForwardDeltaMm)
      ? clamp(input.saddleForwardDeltaMm, -50, 50)
      : 0;

  const mHip = (hipFlexScore - 60) / 40; // [-1.5, +1.0]
  const baseSafeMin = input.bikeType === 'tt_tri' ? 44 : 52;
  const safeMinClosedHipDeg = clamp(baseSafeMin - 4.0 * mHip, 38, 64);

  let predictedClosedHipDeg: number;
  if (
    input.measuredClosedHipDeg !== undefined &&
    input.measuredClosedHipDeg !== null &&
    Number.isFinite(input.measuredClosedHipDeg) &&
    input.measuredClosedHipDeg >= 20 &&
    input.measuredClosedHipDeg <= 120
  ) {
    predictedClosedHipDeg = input.measuredClosedHipDeg;
  } else if (
    input.activeFitSession &&
    Number.isFinite(input.activeFitSession.metrics.tdcClosedHipAngleDeg) &&
    Number.isFinite(input.activeFitSession.metrics.backAngleDeg) &&
    Number.isFinite(input.activeFitSession.profile.crankLengthMm)
  ) {
    const fit = input.activeFitSession;
    predictedClosedHipDeg = clamp(
      fit.metrics.tdcClosedHipAngleDeg +
        (torsoDeg - fit.metrics.backAngleDeg) +
        0.45 * (fit.profile.crankLengthMm - crankMm) +
        0.12 * saddleFwdMm,
      20,
      120
    );
  } else {
    const refHip = input.bikeType === 'tt_tri' ? 50 : 62;
    const refTorso = input.bikeType === 'tt_tri' ? 18 : 42;
    predictedClosedHipDeg = clamp(
      refHip + (torsoDeg - refTorso) + 0.45 * (170 - crankMm) + 0.12 * saddleFwdMm,
      20,
      120
    );
  }

  const marginDeg = predictedClosedHipDeg - safeMinClosedHipDeg;

  if (marginDeg >= 3) {
    return {
      status: 'safe',
      healthStatus: 'green',
      predictedClosedHipDeg,
      safeMinClosedHipDeg,
      marginDeg,
      message: `Closed hip angle at TDC (${predictedClosedHipDeg.toFixed(1)}°) stays safely above your ${safeMinClosedHipDeg.toFixed(1)}° mobility floor.`,
      suggestions: [],
    };
  }

  const suggestions: string[] = [];

  if (marginDeg >= 0) {
    if (crankMm >= 167.5) {
      const targetCrank = Math.max(160, crankMm - 5);
      const gainDeg = 0.45 * (crankMm - targetCrank);
      suggestions.push(
        `Consider shorter cranks (${targetCrank} mm vs ${crankMm} mm) to open TDC hip angle by ~+${gainDeg.toFixed(1)}°.`
      );
    }
    suggestions.push(
      'Test sustainable power at race cadence for 10–15 min and watch for hip-flexor pinching or knee flare at top dead center.'
    );
    if (hipFlexScore < 75) {
      suggestions.push(
        'Improve hip flexion mobility in Section 1 (Gym Mobility drills) to widen your safe aero margin.'
      );
    }

    return {
      status: 'caution',
      healthStatus: 'yellow',
      predictedClosedHipDeg,
      safeMinClosedHipDeg,
      marginDeg,
      message: `Approaching closed-hip mobility floor (${predictedClosedHipDeg.toFixed(1)}° vs ${safeMinClosedHipDeg.toFixed(1)}° min, +${marginDeg.toFixed(1)}° margin).`,
      suggestions,
    };
  }

  // Violation (marginDeg < 0)
  const deficitDeg = Math.abs(marginDeg);
  const stackRaiseMm = Math.max(5, Math.round(deficitDeg * 8.5));

  if (crankMm >= 167.5) {
    const targetCrank = Math.max(160, crankMm - 5);
    const gainDeg = 0.45 * (crankMm - targetCrank);
    suggestions.push(
      `Switch to shorter cranks (${targetCrank} mm vs ${crankMm} mm) to open closed hip angle by ~+${gainDeg.toFixed(1)}° without raising frontal area.`
    );
  }
  suggestions.push(
    `Raise cockpit stack by ~${stackRaiseMm} mm (or shift saddle forward 5–15 mm) to recover ${deficitDeg.toFixed(1)}° of TDC hip clearance.`
  );
  if (hipFlexScore < 75) {
    suggestions.push(
      `Complete Section 1 Hip Flexion mobility drills (current score ${Math.round(hipFlexScore)}/100) to safely lower your closed-hip limit.`
    );
  }

  return {
    status: 'violation',
    healthStatus: 'red',
    predictedClosedHipDeg,
    safeMinClosedHipDeg,
    marginDeg,
    message: `Hip impingement risk: predicted TDC closed hip (${predictedClosedHipDeg.toFixed(1)}°) drops ${deficitDeg.toFixed(1)}° below your ${safeMinClosedHipDeg.toFixed(1)}° safe floor.`,
    suggestions,
  };
}

/**
 * Computes Back Flatness Index (0..100%) from the upper silhouette contour between
 * hip and shoulder using OLS linear regression RMS residual.
 */
export function computeBackFlatnessFromMask(
  mask: FrontMaskInput,
  hip: Landmark2D,
  shoulder: Landmark2D,
  threshold = 0.5
): number | null {
  if (
    !mask ||
    !(mask.data instanceof Float32Array) ||
    !Number.isInteger(mask.width) ||
    !Number.isInteger(mask.height) ||
    mask.width <= 0 ||
    mask.height <= 0 ||
    mask.data.length < mask.width * mask.height
  ) {
    return null;
  }

  if (
    !Number.isFinite(hip.x) ||
    !Number.isFinite(hip.y) ||
    !Number.isFinite(shoulder.x) ||
    !Number.isFinite(shoulder.y)
  ) {
    return null;
  }

  const hipPx = toPixelPoint(hip, mask.width, mask.height);
  const shPx = toPixelPoint(shoulder, mask.width, mask.height);
  const torsoLenMask = Math.hypot(shPx.x - hipPx.x, shPx.y - hipPx.y);
  if (!Number.isFinite(torsoLenMask) || torsoLenMask < MIN_TORSO_MASK_PX) {
    return null;
  }

  const xMinRaw = Math.min(hipPx.x, shPx.x);
  const xMaxRaw = Math.max(hipPx.x, shPx.x);
  const xSpan = xMaxRaw - xMinRaw;
  if (xSpan < MIN_MASK_COLUMNS) {
    return null;
  }

  // Trim 10% at each end to ignore helmet tail and glute curvature
  const xLo = Math.max(0, Math.ceil(xMinRaw + 0.1 * xSpan));
  const xHi = Math.min(mask.width - 1, Math.floor(xMaxRaw - 0.1 * xSpan));
  const maxSearchY = Math.min(
    mask.height - 1,
    Math.max(0, Math.ceil(Math.max(hipPx.y, shPx.y)))
  );
  const t = Number.isFinite(threshold) ? clamp(threshold, 0.05, 0.99) : 0.5;

  const xs: number[] = [];
  const ys: number[] = [];

  for (let x = xLo; x <= xHi; x += 1) {
    for (let y = 0; y <= maxSearchY; y += 1) {
      const val = mask.data[y * mask.width + x];
      if (Number.isFinite(val) && val >= t) {
        xs.push(x);
        ys.push(y);
        break;
      }
    }
  }

  const n = xs.length;
  if (n < MIN_MASK_COLUMNS) {
    return null;
  }

  let meanX = 0;
  let meanY = 0;
  for (let i = 0; i < n; i += 1) {
    meanX += xs[i];
    meanY += ys[i];
  }
  meanX /= n;
  meanY /= n;

  let covXY = 0;
  let varX = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - meanX;
    covXY += dx * (ys[i] - meanY);
    varX += dx * dx;
  }

  const slope = varX > 1e-6 ? covXY / varX : 0;
  const intercept = meanY - slope * meanX;

  let sumSqErr = 0;
  for (let i = 0; i < n; i += 1) {
    const predY = slope * xs[i] + intercept;
    const err = ys[i] - predY;
    sumSqErr += err * err;
  }
  const rmsResidual = Math.sqrt(sumSqErr / n);

  return clamp(100 * (1 - rmsResidual / (0.12 * torsoLenMask)), 0, 100);
}

function classifyHeadTuck(
  score: number
): AeroSideResult['headTuckLabel'] {
  if (score >= 75) return 'Tucked — Clean Airflow';
  if (score >= 50) return 'Moderate Gap';
  return 'High Head — Air Pocket Drag';
}

/**
 * Aspect-corrected, facing-direction-invariant Side-View Aero Posture Analyzer.
 */
export function analyzeSideAeroPosture(
  frame: PoseFrame,
  options: SideAeroOptions
): AeroSideResult {
  const width = Number.isFinite(frame.frameWidth) && frame.frameWidth > 0 ? frame.frameWidth : 640;
  const height = Number.isFinite(frame.frameHeight) && frame.frameHeight > 0 ? frame.frameHeight : 360;
  const landmarks = Array.isArray(frame.landmarks) ? frame.landmarks : [];

  const activeSide: ActiveSide = options.side ?? detectActiveSide(landmarks);
  const facingDir: FacingDir = options.facingDir ?? detectFacingDir(landmarks, activeSide);
  const idx = getSideIndices(activeSide);

  const hip = landmarks[idx.hip];
  const shoulder = landmarks[idx.shoulder];
  const elbow = landmarks[idx.elbow];
  const wrist = landmarks[idx.wrist];
  const earRaw = landmarks[idx.ear];
  const nose = landmarks[POSE_LANDMARKS.NOSE];
  const ear =
    earRaw && Number.isFinite(earRaw.visibility) && earRaw.visibility >= 0.35
      ? earRaw
      : nose;

  const torsoLenPx = segmentLengthPx(hip, shoulder, width, height);
  const heightCm = Number.isFinite(options.riderProfile.heightCm)
    ? clamp(options.riderProfile.heightCm, 130, 220)
    : 178;

  const resolvedMetersPerPx =
    options.metersPerPx !== undefined &&
    options.metersPerPx !== null &&
    Number.isFinite(options.metersPerPx) &&
    options.metersPerPx > 0
      ? options.metersPerPx
      : torsoLenPx !== null && torsoLenPx > 1
        ? (TORSO_HEIGHT_RATIO * (heightCm / 100)) / torsoLenPx
        : 0.004;

  // Back / torso angle above horizontal (aspect-corrected & facing-invariant)
  const rawBackAngle = segmentAngleFromHorizontal(hip, shoulder, width, height, facingDir);
  const backAngleDeg = clamp(rawBackAngle ?? 30, -10, 90);

  // Head / helmet vertical offset above shoulder & tuck score
  const headAboveShoulderCm =
    shoulder && ear && Number.isFinite(shoulder.y) && Number.isFinite(ear.y)
      ? (shoulder.y - ear.y) * height * resolvedMetersPerPx * 100
      : 8;

  const headTuckScore = clamp(
    100 - 1.8 * Math.max(0, headAboveShoulderCm - 2) * 3.5,
    0,
    100
  );
  const headTuckLabel = classifyHeadTuck(headTuckScore);

  // Back flatness index (OLS mask upper-contour preferred; landmark collinearity fallback)
  let backFlatnessIndex: number | null = null;
  if (options.segmentationMask && hip && shoulder) {
    backFlatnessIndex = computeBackFlatnessFromMask(
      options.segmentationMask,
      hip,
      shoulder,
      options.maskThreshold ?? 0.5
    );
  }

  if (backFlatnessIndex === null) {
    const neckAngle = angle2D(ear, shoulder, hip, width, height) ?? 180;
    const neckDev = Math.abs(180 - neckAngle);
    const baseFlat = 100 - 1.4 * Math.abs(backAngleDeg - 10);
    backFlatnessIndex = clamp(
      baseFlat - 0.35 * neckDev - Math.max(0, headAboveShoulderCm - 4) * 1.1,
      0,
      100
    );
  }

  // Forearm tilt angle above horizontal (+ high-hands, 0 flat, - downward)
  const rawForearmTilt = segmentAngleFromHorizontal(elbow, wrist, width, height, facingDir);
  const forearmTiltDeg = clamp(rawForearmTilt ?? 0, -75, 75);
  const uciForearmAdvisory = forearmTiltDeg > 20;

  // Coupled Biomechanical Hip-Angle Guardrail
  const guardrail = evaluateHipGuardrail({
    torsoAngleDeg: backAngleDeg,
    bikeType: options.bikeType,
    hipFlexionScore: options.riderProfile.mobility.hipFlexionScore,
    crankLengthMm: options.riderProfile.crankLengthMm,
    saddleForwardDeltaMm: options.saddleForwardDeltaMm,
    activeFitSession: options.activeFitSession,
  });

  return {
    backAngleDeg,
    backFlatnessIndex,
    headAboveShoulderCm,
    headTuckScore,
    headTuckLabel,
    forearmTiltDeg,
    uciForearmAdvisory,
    guardrail,
  };
}
