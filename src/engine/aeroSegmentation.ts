import type {
  AeroCalibrationMode,
  AeroCalibrationSpec,
  AeroFrontResult,
  BikeType,
  Landmark2D,
  Point2D,
  RiderProfile,
} from '../types/biomechanics';
import { clamp, POSE_LANDMARKS } from './geometry';

export interface FrontMaskInput {
  data: Float32Array;
  width: number;
  height: number;
}

export const WHEEL_DIAMETER_PRESETS_MM = {
  rim_622: 622,
  tire_25c: 674,
  tire_28c: 678,
  tire_32c: 686,
} as const;

export const DEFAULT_BIKE_ALLOWANCE_M2: Record<BikeType, number> = {
  tt_tri: 0.085,
  road: 0.095,
  gravel: 0.105,
};

export const MIN_MASK_THRESHOLD = 0.35;
export const MAX_MASK_THRESHOLD = 0.75;
export const DEFAULT_MASK_THRESHOLD = 0.5;
export const ACROMION_TO_DELTOID_RATIO = 1.18;

const MIN_VISIBLE_LANDMARK = 0.35;
const MIN_CALIPER_SPAN_PX = 1e-3;

function isValidPoint(point: Point2D | null | undefined): point is Point2D {
  return (
    point !== null &&
    point !== undefined &&
    Number.isFinite(point.x) &&
    Number.isFinite(point.y)
  );
}

function sanitizeThreshold(
  value: number | undefined,
  min: number,
  max: number,
  fallback = DEFAULT_MASK_THRESHOLD
): number {
  return value !== undefined && Number.isFinite(value)
    ? clamp(value, min, max)
    : clamp(fallback, min, max);
}

function sanitizeBikeAllowance(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value)
    ? clamp(value, 0, 0.3)
    : clamp(fallback, 0, 0.3);
}

function isValidMask(mask: FrontMaskInput | null | undefined): mask is FrontMaskInput {
  if (!mask) return false;
  if (!Number.isInteger(mask.width) || !Number.isInteger(mask.height)) return false;
  if (mask.width <= 0 || mask.height <= 0) return false;
  return mask.data instanceof Float32Array && mask.data.length >= mask.width * mask.height;
}

function isVisibleLandmark(lm: Landmark2D | undefined): lm is Landmark2D {
  return (
    lm !== undefined &&
    Number.isFinite(lm.x) &&
    Number.isFinite(lm.y) &&
    Number.isFinite(lm.visibility) &&
    lm.visibility >= MIN_VISIBLE_LANDMARK
  );
}

/**
 * Aspect-corrected pixel-to-meter scale factor (`m/px`) from two normalized points
 * and a known physical reference length in millimeters.
 */
export function computeMetersPerPx(
  pointA: Point2D,
  pointB: Point2D,
  width: number,
  height: number,
  referenceMm: number
): number {
  if (
    !isValidPoint(pointA) ||
    !isValidPoint(pointB) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    !Number.isFinite(referenceMm) ||
    width <= 0 ||
    height <= 0 ||
    referenceMm <= 0
  ) {
    return 0;
  }

  const dxPx = (pointB.x - pointA.x) * width;
  const dyPx = (pointB.y - pointA.y) * height;
  const spanPx = Math.hypot(dxPx, dyPx);
  if (!Number.isFinite(spanPx) || spanPx < MIN_CALIPER_SPAN_PX) {
    return 0;
  }

  return referenceMm / 1000 / spanPx;
}

export function getDefaultReferenceMm(
  mode: AeroCalibrationMode,
  riderProfile?: Partial<Pick<RiderProfile, 'heightCm' | 'shoulderWidthCm'>>
): number {
  switch (mode) {
    case 'wheel_700c':
      return WHEEL_DIAMETER_PRESETS_MM.tire_28c;
    case 'shoulder_width': {
      const shoulderCm =
        riderProfile?.shoulderWidthCm !== undefined &&
        Number.isFinite(riderProfile.shoulderWidthCm) &&
        riderProfile.shoulderWidthCm > 0
          ? riderProfile.shoulderWidthCm
          : 42;
      return Math.round(clamp(shoulderCm, 25, 65) * 10);
    }
    case 'athlete_height': {
      const heightCm =
        riderProfile?.heightCm !== undefined &&
        Number.isFinite(riderProfile.heightCm) &&
        riderProfile.heightCm > 0
          ? riderProfile.heightCm
          : 178;
      return Math.round(clamp(heightCm, 130, 220) * 10);
    }
  }
}

export interface CreateCalibrationSpecOptions {
  mode: AeroCalibrationMode;
  width: number;
  height: number;
  pointA: Point2D;
  pointB: Point2D;
  referenceMm?: number;
  includeBikeAllowance?: boolean;
  bikeAllowanceM2?: number;
  bikeType?: BikeType;
  maskThreshold?: number;
  riderProfile?: Partial<Pick<RiderProfile, 'heightCm' | 'shoulderWidthCm'>>;
}

export function createCalibrationSpec(
  options: CreateCalibrationSpecOptions
): AeroCalibrationSpec {
  const referenceMm =
    options.referenceMm !== undefined &&
    Number.isFinite(options.referenceMm) &&
    options.referenceMm > 0
      ? options.referenceMm
      : getDefaultReferenceMm(options.mode, options.riderProfile);

  const hasValidPoints = isValidPoint(options.pointA) && isValidPoint(options.pointB);
  const pointA: Point2D = hasValidPoints
    ? { x: clamp(options.pointA.x, 0, 1), y: clamp(options.pointA.y, 0, 1) }
    : { x: 0.5, y: 0.5 };
  const pointB: Point2D = hasValidPoints
    ? { x: clamp(options.pointB.x, 0, 1), y: clamp(options.pointB.y, 0, 1) }
    : { x: 0.5, y: 0.5 };

  const metersPerPx = hasValidPoints
    ? computeMetersPerPx(pointA, pointB, options.width, options.height, referenceMm)
    : 0;

  const bikeAllowanceM2 = sanitizeBikeAllowance(
    options.bikeAllowanceM2,
    DEFAULT_BIKE_ALLOWANCE_M2[options.bikeType ?? 'road']
  );

  return {
    mode: options.mode,
    referenceMm,
    pointA,
    pointB,
    metersPerPx,
    includeBikeAllowance: options.includeBikeAllowance ?? true,
    bikeAllowanceM2,
    maskThreshold: sanitizeThreshold(
      options.maskThreshold,
      MIN_MASK_THRESHOLD,
      MAX_MASK_THRESHOLD,
      DEFAULT_MASK_THRESHOLD
    ),
  };
}

export function updateCalibrationSpec(
  prev: AeroCalibrationSpec,
  patch: Partial<AeroCalibrationSpec>,
  width: number,
  height: number
): AeroCalibrationSpec {
  const mode = patch.mode ?? prev.mode;
  const referenceMm =
    patch.referenceMm !== undefined && Number.isFinite(patch.referenceMm) && patch.referenceMm > 0
      ? patch.referenceMm
      : prev.referenceMm;

  const pointAInvalid = patch.pointA !== undefined && !isValidPoint(patch.pointA);
  const pointBInvalid = patch.pointB !== undefined && !isValidPoint(patch.pointB);
  const hasInvalidPatchPoint = pointAInvalid || pointBInvalid;

  const safePrevA: Point2D = isValidPoint(prev.pointA)
    ? { x: clamp(prev.pointA.x, 0, 1), y: clamp(prev.pointA.y, 0, 1) }
    : { x: 0.5, y: 0.5 };
  const safePrevB: Point2D = isValidPoint(prev.pointB)
    ? { x: clamp(prev.pointB.x, 0, 1), y: clamp(prev.pointB.y, 0, 1) }
    : { x: 0.5, y: 0.5 };

  const pointA: Point2D =
    patch.pointA !== undefined && isValidPoint(patch.pointA)
      ? { x: clamp(patch.pointA.x, 0, 1), y: clamp(patch.pointA.y, 0, 1) }
      : safePrevA;
  const pointB: Point2D =
    patch.pointB !== undefined && isValidPoint(patch.pointB)
      ? { x: clamp(patch.pointB.x, 0, 1), y: clamp(patch.pointB.y, 0, 1) }
      : safePrevB;

  const shouldRecomputeScale =
    patch.pointA !== undefined ||
    patch.pointB !== undefined ||
    patch.referenceMm !== undefined ||
    patch.mode !== undefined ||
    patch.metersPerPx === undefined;

  const metersPerPx = hasInvalidPatchPoint
    ? 0
    : shouldRecomputeScale
      ? computeMetersPerPx(pointA, pointB, width, height, referenceMm)
      : Number.isFinite(patch.metersPerPx) && (patch.metersPerPx ?? 0) > 0
        ? (patch.metersPerPx as number)
        : computeMetersPerPx(pointA, pointB, width, height, referenceMm);

  const prevAllowance = Number.isFinite(prev.bikeAllowanceM2)
    ? prev.bikeAllowanceM2
    : DEFAULT_BIKE_ALLOWANCE_M2.road;
  const prevThreshold = Number.isFinite(prev.maskThreshold)
    ? prev.maskThreshold
    : DEFAULT_MASK_THRESHOLD;

  return {
    mode,
    referenceMm,
    pointA,
    pointB,
    metersPerPx,
    includeBikeAllowance: patch.includeBikeAllowance ?? prev.includeBikeAllowance,
    bikeAllowanceM2: sanitizeBikeAllowance(patch.bikeAllowanceM2, prevAllowance),
    maskThreshold: sanitizeThreshold(
      patch.maskThreshold,
      MIN_MASK_THRESHOLD,
      MAX_MASK_THRESHOLD,
      prevThreshold
    ),
  };
}

interface RowStats {
  rowMinX: Int32Array;
  rowMaxX: Int32Array;
  rowCount: Int32Array;
  foregroundPixels: number;
  silTopY: number;
  silBottomY: number;
  centroidX: number;
}

function scanMaskRows(mask: FrontMaskInput, threshold: number): RowStats {
  const { width, height, data } = mask;
  const rowMinX = new Int32Array(height);
  const rowMaxX = new Int32Array(height);
  const rowCount = new Int32Array(height);

  let foregroundPixels = 0;
  let silTopY = height;
  let silBottomY = -1;
  let sumX = 0;

  for (let y = 0; y < height; y += 1) {
    let minX = width;
    let maxX = -1;
    let count = 0;
    const rowOffset = y * width;

    for (let x = 0; x < width; x += 1) {
      const value = data[rowOffset + x];
      if (Number.isFinite(value) && value >= threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        count += 1;
        sumX += x;
      }
    }

    rowMinX[y] = count > 0 ? minX : -1;
    rowMaxX[y] = count > 0 ? maxX : -1;
    rowCount[y] = count;

    if (count > 0) {
      foregroundPixels += count;
      if (y < silTopY) silTopY = y;
      if (y > silBottomY) silBottomY = y;
    }
  }

  return {
    rowMinX,
    rowMaxX,
    rowCount,
    foregroundPixels,
    silTopY: foregroundPixels > 0 ? silTopY : 0,
    silBottomY: foregroundPixels > 0 ? silBottomY : 0,
    centroidX: foregroundPixels > 0 ? sumX / foregroundPixels : width * 0.5,
  };
}

function maxSpanInBand(stats: RowStats, yStart: number, yEnd: number, height: number): number {
  const lo = Math.max(0, Math.min(height - 1, Math.floor(yStart)));
  const hi = Math.max(0, Math.min(height - 1, Math.ceil(yEnd)));
  let maxSpan = 0;
  for (let y = lo; y <= hi; y += 1) {
    if (stats.rowCount[y] > 0) {
      const span = stats.rowMaxX[y] - stats.rowMinX[y] + 1;
      if (span > maxSpan) maxSpan = span;
    }
  }
  return maxSpan;
}

/**
 * Seeds a sensible 2-point caliper for the requested calibration mode using
 * the silhouette mask and optional front pose landmarks.
 */
export function autoSeedCalibration(
  mode: AeroCalibrationMode,
  mask: FrontMaskInput,
  riderProfile: Pick<RiderProfile, 'heightCm' | 'shoulderWidthCm' | 'preferredBikeType'>,
  landmarks?: readonly Landmark2D[] | null,
  threshold = DEFAULT_MASK_THRESHOLD
): AeroCalibrationSpec {
  const width = isValidMask(mask) ? mask.width : 320;
  const height = isValidMask(mask) ? mask.height : 400;
  const clampedThreshold = sanitizeThreshold(
    threshold,
    MIN_MASK_THRESHOLD,
    MAX_MASK_THRESHOLD,
    DEFAULT_MASK_THRESHOLD
  );
  const referenceMm = getDefaultReferenceMm(mode, riderProfile);
  const stats = isValidMask(mask) ? scanMaskRows(mask, clampedThreshold) : null;

  let pointA: Point2D;
  let pointB: Point2D;

  if (mode === 'wheel_700c') {
    pointA = { x: 0.5, y: 0.57 };
    pointB = { x: 0.5, y: 0.97 };
  } else if (mode === 'shoulder_width') {
    const lSh = landmarks?.[POSE_LANDMARKS.LEFT_SHOULDER];
    const rSh = landmarks?.[POSE_LANDMARKS.RIGHT_SHOULDER];

    if (isVisibleLandmark(lSh) && isVisibleLandmark(rSh)) {
      const yShNorm = clamp(0.5 * (lSh.y + rSh.y), 0.05, 0.95);
      const yShPx = Math.round(yShNorm * height);
      const bandHalf = Math.max(2, Math.round(Math.min(12, height * 0.03)));

      let outerLeftPx = width;
      let outerRightPx = -1;
      if (stats && stats.foregroundPixels > 0) {
        const yLo = Math.max(0, yShPx - bandHalf);
        const yHi = Math.min(height - 1, yShPx + bandHalf);
        for (let y = yLo; y <= yHi; y += 1) {
          if (stats.rowCount[y] > 0) {
            if (stats.rowMinX[y] < outerLeftPx) outerLeftPx = stats.rowMinX[y];
            if (stats.rowMaxX[y] > outerRightPx) outerRightPx = stats.rowMaxX[y];
          }
        }
      }

      if (outerRightPx > outerLeftPx) {
        pointA = { x: clamp(outerLeftPx / width, 0.02, 0.98), y: yShNorm };
        pointB = { x: clamp(outerRightPx / width, 0.02, 0.98), y: yShNorm };
      } else {
        const midX = 0.5 * (lSh.x + rSh.x);
        const halfSpan = 0.5 * Math.abs(lSh.x - rSh.x) * ACROMION_TO_DELTOID_RATIO;
        pointA = { x: clamp(midX - halfSpan, 0.02, 0.98), y: yShNorm };
        pointB = { x: clamp(midX + halfSpan, 0.02, 0.98), y: yShNorm };
      }
    } else if (stats && stats.foregroundPixels > 0) {
      const silHeight = Math.max(1, stats.silBottomY - stats.silTopY + 1);
      const yShPx = Math.round(stats.silTopY + 0.22 * silHeight);
      const yShNorm = clamp(yShPx / height, 0.05, 0.95);
      const row = clamp(yShPx, 0, height - 1);
      const xA = stats.rowCount[row] > 0 ? stats.rowMinX[row] / width : 0.34;
      const xB = stats.rowCount[row] > 0 ? stats.rowMaxX[row] / width : 0.66;
      pointA = { x: clamp(xA, 0.02, 0.98), y: yShNorm };
      pointB = { x: clamp(xB, 0.02, 0.98), y: yShNorm };
    } else {
      pointA = { x: 0.34, y: 0.32 };
      pointB = { x: 0.66, y: 0.32 };
    }
  } else {
    // athlete_height
    if (stats && stats.foregroundPixels > 0 && stats.silBottomY > stats.silTopY) {
      const xNorm = clamp(stats.centroidX / width, 0.1, 0.9);
      pointA = { x: xNorm, y: clamp(stats.silTopY / height, 0.02, 0.98) };
      pointB = { x: xNorm, y: clamp(stats.silBottomY / height, 0.02, 0.98) };
    } else {
      pointA = { x: 0.5, y: 0.08 };
      pointB = { x: 0.5, y: 0.95 };
    }
  }

  return createCalibrationSpec({
    mode,
    width,
    height,
    pointA,
    pointB,
    referenceMm,
    bikeType: riderProfile.preferredBikeType,
    maskThreshold: clampedThreshold,
    includeBikeAllowance: true,
    riderProfile,
  });
}

function createZeroFrontResult(
  width: number,
  height: number,
  calibration: AeroCalibrationSpec,
  metersPerPx: number
): AeroFrontResult {
  return {
    riderAreaM2: 0,
    bikeAllowanceM2: 0,
    totalAreaM2: 0,
    foregroundPixels: 0,
    metersPerPx: Number.isFinite(metersPerPx) && metersPerPx > 0 ? metersPerPx : 0,
    headExposureCm2: 0,
    headExposurePct: 0,
    headProtrusionCm: 0,
    shoulderWidthCm: 0,
    shrugIndexPct: 0,
    elbowWidthCm: 0,
    elbowFlareFlag: false,
    maskWidth: Math.max(0, Math.floor(width)),
    maskHeight: Math.max(0, Math.floor(height)),
    calibrationMode: calibration.mode,
    zoneYBoundsNorm: {
      headBottomY: 0.16,
      shoulderY: 0.22,
      elbowY: 0.4,
    },
  };
}

/**
 * Computes calibrated frontal area (A) and zonal aerodynamic exposure metrics
 * from a Float32Array foreground confidence mask and optional 33-pt front landmarks.
 */
export function analyzeFrontSilhouette(
  mask: FrontMaskInput,
  calibration: AeroCalibrationSpec,
  landmarks?: readonly Landmark2D[] | null
): AeroFrontResult {
  if (!isValidMask(mask)) {
    return createZeroFrontResult(0, 0, calibration, 0);
  }

  const { width, height } = mask;
  const resolvedScale =
    calibration.metersPerPx === 0
      ? 0
      : Number.isFinite(calibration.metersPerPx) && calibration.metersPerPx > 0
        ? calibration.metersPerPx
        : computeMetersPerPx(
            calibration.pointA,
            calibration.pointB,
            width,
            height,
            calibration.referenceMm
          );

  const threshold = sanitizeThreshold(
    calibration.maskThreshold,
    0.05,
    0.99,
    DEFAULT_MASK_THRESHOLD
  );
  const stats = scanMaskRows(mask, threshold);

  if (stats.foregroundPixels === 0 || resolvedScale <= 0) {
    return createZeroFrontResult(width, height, calibration, resolvedScale);
  }

  const silHeightPx = Math.max(1, stats.silBottomY - stats.silTopY + 1);
  const pxAreaM2 = resolvedScale * resolvedScale;
  const riderAreaM2 = stats.foregroundPixels * pxAreaM2;
  const bikeAllowanceM2 = calibration.includeBikeAllowance
    ? sanitizeBikeAllowance(calibration.bikeAllowanceM2, 0)
    : 0;
  const totalAreaM2 = riderAreaM2 + bikeAllowanceM2;

  const lSh = landmarks?.[POSE_LANDMARKS.LEFT_SHOULDER];
  const rSh = landmarks?.[POSE_LANDMARKS.RIGHT_SHOULDER];
  const lEl = landmarks?.[POSE_LANDMARKS.LEFT_ELBOW];
  const rEl = landmarks?.[POSE_LANDMARKS.RIGHT_ELBOW];

  const hasShoulders = isVisibleLandmark(lSh) && isVisibleLandmark(rSh);
  const hasElbows = isVisibleLandmark(lEl) && isVisibleLandmark(rEl);

  let shoulderY: number;
  let elbowY: number;
  let headBottomY: number;

  if (hasShoulders) {
    shoulderY = clamp(0.5 * (lSh.y + rSh.y), 0, 1);
    elbowY = hasElbows
      ? clamp(0.5 * (lEl.y + rEl.y), 0, 1)
      : clamp(shoulderY + 0.14, 0, 1);
    headBottomY = clamp(shoulderY - 0.04 * (silHeightPx / height), 0, shoulderY);
  } else {
    headBottomY = clamp((stats.silTopY + 0.16 * silHeightPx) / height, 0, 1);
    shoulderY = clamp((stats.silTopY + 0.22 * silHeightPx) / height, 0, 1);
    elbowY = clamp((stats.silTopY + 0.4 * silHeightPx) / height, 0, 1);
  }

  // Head / Helmet exposure above headBottomY
  const headEndRow = Math.min(height - 1, Math.max(0, Math.floor(headBottomY * height)));
  let headPixels = 0;
  for (let y = 0; y <= headEndRow; y += 1) {
    headPixels += stats.rowCount[y];
  }
  const headExposureCm2 = headPixels * pxAreaM2 * 10000;
  const headExposurePct = clamp((headPixels / stats.foregroundPixels) * 100, 0, 100);
  const headProtrusionCm = Math.max(0, (shoulderY * height - stats.silTopY) * resolvedScale * 100);

  // Shoulder width & shrug compactness index
  const shBandHalf = Math.max(2, Math.round(Math.min(15, 0.04 * height)));
  const shoulderCenterPx = Math.round(shoulderY * height);
  const shoulderSpanPx = maxSpanInBand(
    stats,
    shoulderCenterPx - shBandHalf,
    shoulderCenterPx + shBandHalf,
    height
  );
  const shoulderWidthCm = shoulderSpanPx * resolvedScale * 100;

  const shCompact = clamp((46 - shoulderWidthCm) / (46 - 30), 0, 1);
  const headLow = clamp((24 - headProtrusionCm) / (24 - 6), 0, 1);
  const shrugIndexPct = Math.round(clamp((0.55 * headLow + 0.45 * shCompact) * 100, 0, 100));

  // Arm / elbow silhouette width & flare check
  const elBandPad = Math.max(2, Math.round(Math.min(10, 0.025 * height)));
  let elbowBandStart: number;
  let elbowBandEnd: number;
  if (hasElbows) {
    elbowBandStart = Math.floor(Math.min(lEl.y, rEl.y) * height) - elBandPad;
    elbowBandEnd = Math.ceil(Math.max(lEl.y, rEl.y) * height) + elBandPad;
  } else {
    const elbowCenterPx = Math.round(elbowY * height);
    elbowBandStart = elbowCenterPx - elBandPad;
    elbowBandEnd = elbowCenterPx + elBandPad;
  }
  const elbowSpanPx = maxSpanInBand(stats, elbowBandStart, elbowBandEnd, height);
  const elbowWidthCm = elbowSpanPx * resolvedScale * 100;
  const elbowFlareFlag = shoulderWidthCm > 0 && elbowWidthCm > shoulderWidthCm + 1.0;

  return {
    riderAreaM2,
    bikeAllowanceM2,
    totalAreaM2,
    foregroundPixels: stats.foregroundPixels,
    metersPerPx: resolvedScale,
    headExposureCm2,
    headExposurePct,
    headProtrusionCm,
    shoulderWidthCm,
    shrugIndexPct,
    elbowWidthCm,
    elbowFlareFlag,
    maskWidth: width,
    maskHeight: height,
    calibrationMode: calibration.mode,
    zoneYBoundsNorm: {
      headBottomY,
      shoulderY,
      elbowY,
    },
  };
}

/**
 * Extracts a 4-neighbor binary boundary contour (`1` on edge foreground pixels, `0` elsewhere).
 */
export function extractMaskContour(
  mask: FrontMaskInput,
  threshold = DEFAULT_MASK_THRESHOLD
): Uint8Array {
  if (!isValidMask(mask)) {
    return new Uint8Array(0);
  }
  const { width, height, data } = mask;
  const contour = new Uint8Array(width * height);
  const t = sanitizeThreshold(threshold, 0.05, 0.99, DEFAULT_MASK_THRESHOLD);

  const isFg = (x: number, y: number): boolean => {
    const val = data[y * width + x];
    return Number.isFinite(val) && val >= t;
  };

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x += 1) {
      if (!isFg(x, y)) continue;
      const isEdge =
        x === 0 ||
        x === width - 1 ||
        y === 0 ||
        y === height - 1 ||
        !isFg(x - 1, y) ||
        !isFg(x + 1, y) ||
        !isFg(x, y - 1) ||
        !isFg(x, y + 1);
      if (isEdge) {
        contour[rowOffset + x] = 1;
      }
    }
  }

  return contour;
}

export interface MaskOverlayOptions {
  threshold?: number;
  fillRgba?: readonly [number, number, number, number];
  contourRgba?: readonly [number, number, number, number];
  contourThicknessPx?: 1 | 2;
}

/**
 * Builds an RGBA pixel buffer (`W * H * 4`) with translucent neon cyan fill
 * and a crisp 1px or 2px glowing boundary contour for fast canvas rendering.
 */
export function buildMaskOverlayRgba(
  mask: FrontMaskInput,
  options: MaskOverlayOptions = {}
): Uint8ClampedArray {
  if (!isValidMask(mask)) {
    return new Uint8ClampedArray(0);
  }

  const { width, height, data } = mask;
  const threshold = sanitizeThreshold(options.threshold, 0.05, 0.99, DEFAULT_MASK_THRESHOLD);
  const fillRgba = options.fillRgba ?? [34, 211, 238, 107];
  const contourRgba = options.contourRgba ?? [103, 232, 249, 255];
  const thickness = options.contourThicknessPx ?? 2;

  const contour = extractMaskContour(mask, threshold);
  let renderedContour = contour;

  if (thickness === 2) {
    const dilated = new Uint8Array(contour);
    for (let y = 0; y < height; y += 1) {
      const rowOffset = y * width;
      for (let x = 0; x < width; x += 1) {
        if (contour[rowOffset + x] === 1) {
          if (x > 0) dilated[rowOffset + x - 1] = 1;
          if (x + 1 < width) dilated[rowOffset + x + 1] = 1;
          if (y > 0) dilated[rowOffset - width + x] = 1;
          if (y + 1 < height) dilated[rowOffset + width + x] = 1;
        }
      }
    }
    renderedContour = dilated;
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const o = i * 4;
    if (renderedContour[i] === 1) {
      rgba[o] = contourRgba[0];
      rgba[o + 1] = contourRgba[1];
      rgba[o + 2] = contourRgba[2];
      rgba[o + 3] = contourRgba[3];
    } else {
      const val = data[i];
      if (Number.isFinite(val) && val >= threshold) {
        rgba[o] = fillRgba[0];
        rgba[o + 1] = fillRgba[1];
        rgba[o + 2] = fillRgba[2];
        rgba[o + 3] = fillRgba[3];
      }
    }
  }

  return rgba;
}
