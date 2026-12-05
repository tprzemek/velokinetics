import { describe, expect, it } from 'vitest';
import {
  analyzeFrontSilhouette,
  autoSeedCalibration,
  buildMaskOverlayRgba,
  computeMetersPerPx,
  createCalibrationSpec,
  DEFAULT_BIKE_ALLOWANCE_M2,
  DEFAULT_MASK_THRESHOLD,
  extractMaskContour,
  updateCalibrationSpec,
  WHEEL_DIAMETER_PRESETS_MM,
  type FrontMaskInput,
} from '../../src/engine/aeroSegmentation';
import { generateFrontAeroDemo } from '../../src/engine/aeroDemo';
import { POSE_LANDMARK_COUNT, POSE_LANDMARKS } from '../../src/engine/geometry';
import type { Landmark2D } from '../../src/types/biomechanics';

function makeRectMask(
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  value = 0.95
): FrontMaskInput {
  const data = new Float32Array(width * height);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      data[y * width + x] = value;
    }
  }
  return { data, width, height };
}

function makeEmptyLandmarks(): Landmark2D[] {
  return Array.from({ length: POSE_LANDMARK_COUNT }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
    visibility: 0.0,
  }));
}

describe('aeroSegmentation — calibration, frontal area, zonal exposure & overlays', () => {
  it('computes exact frontal area on a 100x100 solid foreground square at s = 0.005 m/px', () => {
    const mask = makeRectMask(200, 200, 50, 50, 150, 150, 0.92);
    // 100 px span for 500 mm -> 0.005 m/px exactly
    const cal = createCalibrationSpec({
      mode: 'wheel_700c',
      width: 200,
      height: 200,
      pointA: { x: 0.5, y: 0.25 },
      pointB: { x: 0.5, y: 0.75 },
      referenceMm: 500,
      includeBikeAllowance: false,
      maskThreshold: 0.5,
    });

    expect(cal.metersPerPx).toBeCloseTo(0.005, 8);
    const res = analyzeFrontSilhouette(mask, cal);
    expect(res.foregroundPixels).toBe(10000);
    expect(res.riderAreaM2).toBeCloseTo(0.25, 6);
    expect(res.bikeAllowanceM2).toBe(0);
    expect(res.totalAreaM2).toBeCloseTo(0.25, 6);
  });

  it('toggles bike frontal allowance cleanly across TT (0.085), Road (0.095), and Gravel (0.105)', () => {
    const mask = makeRectMask(200, 200, 50, 50, 150, 150, 0.9);
    const baseCal = createCalibrationSpec({
      mode: 'wheel_700c',
      width: 200,
      height: 200,
      pointA: { x: 0.5, y: 0.25 },
      pointB: { x: 0.5, y: 0.75 },
      referenceMm: 500,
      includeBikeAllowance: false,
    });

    const riderOnly = analyzeFrontSilhouette(mask, baseCal);
    expect(riderOnly.bikeAllowanceM2).toBe(0);
    expect(riderOnly.totalAreaM2).toBe(riderOnly.riderAreaM2);

    for (const allowance of [
      DEFAULT_BIKE_ALLOWANCE_M2.tt_tri,
      DEFAULT_BIKE_ALLOWANCE_M2.road,
      DEFAULT_BIKE_ALLOWANCE_M2.gravel,
    ]) {
      const calWithBike = updateCalibrationSpec(
        baseCal,
        { includeBikeAllowance: true, bikeAllowanceM2: allowance },
        200,
        200
      );
      const res = analyzeFrontSilhouette(mask, calWithBike);
      expect(res.bikeAllowanceM2).toBeCloseTo(allowance, 6);
      expect(res.totalAreaM2).toBeCloseTo(res.riderAreaM2 + allowance, 6);
    }
  });

  it('computes accurate pixel-to-meter scales across all 3 calibration modes and non-square aspect ratios', () => {
    // Mode 1: 700c wheel (678 mm over 169.5 px -> 0.004 m/px)
    const wheelScale = computeMetersPerPx(
      { x: 0.5, y: 0.1 },
      { x: 0.5, y: 0.1 + 169.5 / 400 },
      320,
      400,
      WHEEL_DIAMETER_PRESETS_MM.tire_28c
    );
    expect(wheelScale).toBeCloseTo(0.004, 6);

    // Mode 2: shoulder width (420 mm over 105 px -> 0.004 m/px)
    const shoulderScale = computeMetersPerPx(
      { x: 0.5 - 52.5 / 320, y: 0.3 },
      { x: 0.5 + 52.5 / 320, y: 0.3 },
      320,
      400,
      420
    );
    expect(shoulderScale).toBeCloseTo(0.004, 6);

    // Mode 3: athlete height (1780 mm over 356 px -> 0.005 m/px)
    const heightScale = computeMetersPerPx(
      { x: 0.5, y: 0.05 },
      { x: 0.5, y: 0.05 + 356 / 400 },
      320,
      400,
      1780
    );
    expect(heightScale).toBeCloseTo(0.005, 6);

    // Diagonal span on non-square 320x400: dx = 0.3 * 320 = 96 px, dy = 0.32 * 400 = 128 px -> hypot = 160 px
    const diagScale = computeMetersPerPx(
      { x: 0.2, y: 0.2 },
      { x: 0.5, y: 0.52 },
      320,
      400,
      640
    );
    expect(diagScale).toBeCloseTo(0.004, 6);
  });

  it('auto-seeds calibration cleanly for wheel_700c, shoulder_width (with landmarks), and athlete_height', () => {
    const demo = generateFrontAeroDemo('road_hoods');
    const profile = {
      heightCm: 178,
      shoulderWidthCm: 42,
      preferredBikeType: 'road' as const,
    };

    const wheelSpec = autoSeedCalibration('wheel_700c', demo.mask, profile, demo.landmarks);
    expect(wheelSpec.referenceMm).toBe(678);
    expect(wheelSpec.metersPerPx).toBeGreaterThan(0.003);

    const shSpec = autoSeedCalibration('shoulder_width', demo.mask, profile, demo.landmarks);
    expect(shSpec.referenceMm).toBe(420);
    expect(shSpec.metersPerPx).toBeGreaterThan(0.003);
    expect(shSpec.pointB.x).toBeGreaterThan(shSpec.pointA.x);

    const hSpec = autoSeedCalibration('athlete_height', demo.mask, profile, demo.landmarks);
    expect(hSpec.referenceMm).toBe(1780);
    expect(hSpec.metersPerPx).toBeGreaterThan(0.003);
    expect(hSpec.pointB.y).toBeGreaterThan(hSpec.pointA.y);
  });

  it('monotonically reduces foreground pixels and rider area as mask threshold increases (0.35 -> 0.50 -> 0.70)', () => {
    const width = 100;
    const height = 100;
    const data = new Float32Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const dist = Math.hypot(x - 50, y - 50);
        data[y * width + x] = Math.max(0, 1 - dist / 40);
      }
    }
    const mask: FrontMaskInput = { data, width, height };
    const baseCal = createCalibrationSpec({
      mode: 'wheel_700c',
      width,
      height,
      pointA: { x: 0.5, y: 0.1 },
      pointB: { x: 0.5, y: 0.9 },
      referenceMm: 400,
      includeBikeAllowance: false,
      maskThreshold: 0.35,
    });

    const low = analyzeFrontSilhouette(mask, baseCal);
    const mid = analyzeFrontSilhouette(
      mask,
      updateCalibrationSpec(baseCal, { maskThreshold: 0.5 }, width, height)
    );
    const high = analyzeFrontSilhouette(
      mask,
      updateCalibrationSpec(baseCal, { maskThreshold: 0.7 }, width, height)
    );

    expect(low.foregroundPixels).toBeGreaterThan(mid.foregroundPixels);
    expect(mid.foregroundPixels).toBeGreaterThan(high.foregroundPixels);
    expect(low.riderAreaM2).toBeGreaterThan(mid.riderAreaM2);
    expect(mid.riderAreaM2).toBeGreaterThan(high.riderAreaM2);
  });

  it('detects shoulder width, elbow flare vs tucked arms, and head protrusion with landmarks and mask-only fallback', () => {
    const width = 200;
    const height = 200;
    // Scale = 0.005 m/px -> 0.5 cm per pixel
    const cal = createCalibrationSpec({
      mode: 'wheel_700c',
      width,
      height,
      pointA: { x: 0.5, y: 0.25 },
      pointB: { x: 0.5, y: 0.75 },
      referenceMm: 500,
      includeBikeAllowance: false,
    });

    // Build T-shaped mask with wide flared elbows (100 px = 50 cm) vs shoulders (80 px = 40 cm)
    const flaredData = new Float32Array(width * height);
    const fill = (x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          flaredData[y * width + x] = 0.95;
        }
      }
    };
    fill(85, 20, 115, 50); // head: 30x30 = 900 px; top at y=20
    fill(60, 50, 140, 85); // shoulders: 80 px wide = 40 cm; center y=60
    fill(50, 95, 150, 130); // elbows: 100 px wide = 50 cm; center y=110
    fill(75, 130, 125, 180); // lower body

    const lm = makeEmptyLandmarks();
    lm[POSE_LANDMARKS.LEFT_SHOULDER] = { x: 0.68, y: 0.3, visibility: 0.95 }; // y=60
    lm[POSE_LANDMARKS.RIGHT_SHOULDER] = { x: 0.32, y: 0.3, visibility: 0.95 };
    lm[POSE_LANDMARKS.LEFT_ELBOW] = { x: 0.72, y: 0.55, visibility: 0.95 }; // y=110
    lm[POSE_LANDMARKS.RIGHT_ELBOW] = { x: 0.28, y: 0.55, visibility: 0.95 };

    const flaredRes = analyzeFrontSilhouette({ data: flaredData, width, height }, cal, lm);
    expect(flaredRes.shoulderWidthCm).toBeCloseTo(40, 1);
    expect(flaredRes.elbowWidthCm).toBeCloseTo(50, 1);
    expect(flaredRes.elbowFlareFlag).toBe(true);
    expect(flaredRes.headProtrusionCm).toBeCloseTo((60 - 20) * 0.5, 1);
    expect(flaredRes.headExposureCm2).toBeGreaterThan(150);
    expect(flaredRes.headExposurePct).toBeGreaterThan(5);

    // Mask-only fallback (no landmarks) still yields valid finite zonal metrics
    const maskOnlyRes = analyzeFrontSilhouette({ data: flaredData, width, height }, cal, null);
    expect(maskOnlyRes.shoulderWidthCm).toBeGreaterThan(0);
    expect(maskOnlyRes.headExposureCm2).toBeGreaterThan(0);
    expect(Number.isFinite(maskOnlyRes.shrugIndexPct)).toBe(true);

    // Tucked elbows (60 px = 30 cm < 40 cm shoulders) -> elbowFlareFlag === false
    const tuckedData = new Float32Array(width * height);
    const fillTucked = (x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          tuckedData[y * width + x] = 0.95;
        }
      }
    };
    fillTucked(85, 36, 115, 55);
    fillTucked(60, 50, 140, 85);
    fillTucked(70, 95, 130, 130); // elbows 60 px = 30 cm
    fillTucked(75, 130, 125, 180);

    const tuckedRes = analyzeFrontSilhouette({ data: tuckedData, width, height }, cal, lm);
    expect(tuckedRes.elbowWidthCm).toBeCloseTo(30, 1);
    expect(tuckedRes.elbowFlareFlag).toBe(false);
    expect(tuckedRes.shrugIndexPct).toBeGreaterThan(flaredRes.shrugIndexPct);
  });

  it('extracts exact perimeter pixels and builds valid RGBA overlay buffers', () => {
    const mask = makeRectMask(20, 20, 5, 5, 15, 15, 0.95);
    const contour = extractMaskContour(mask, 0.5);
    let edgeCount = 0;
    for (let i = 0; i < contour.length; i += 1) {
      if (contour[i] === 1) edgeCount += 1;
    }
    // 10x10 solid square perimeter = 10*4 - 4 = 36 pixels
    expect(edgeCount).toBe(36);

    const rgba = buildMaskOverlayRgba(mask, { threshold: 0.5, contourThicknessPx: 1 });
    expect(rgba.length).toBe(20 * 20 * 4);
    // Background pixel (0, 0) has alpha 0
    expect(rgba[3]).toBe(0);
    // Contour pixel (5, 5) has full contour alpha (255)
    expect(rgba[(5 * 20 + 5) * 4 + 3]).toBe(255);
    // Interior foreground pixel (10, 10) has translucent fill alpha (107)
    expect(rgba[(10 * 20 + 10) * 4 + 3]).toBe(107);
  });

  it('runs all 3 front demo presets through analyzeFrontSilhouette with realistic monotonic aero ordering', () => {
    const hoodsDemo = generateFrontAeroDemo('road_hoods');
    const dropsDemo = generateFrontAeroDemo('aero_drops');
    const ttDemo = generateFrontAeroDemo('tt_tuck');

    const hoods = analyzeFrontSilhouette(
      hoodsDemo.mask,
      hoodsDemo.defaultCalibration,
      hoodsDemo.landmarks
    );
    const drops = analyzeFrontSilhouette(
      dropsDemo.mask,
      dropsDemo.defaultCalibration,
      dropsDemo.landmarks
    );
    const tt = analyzeFrontSilhouette(
      ttDemo.mask,
      ttDemo.defaultCalibration,
      ttDemo.landmarks
    );

    expect(hoods.totalAreaM2).toBeGreaterThan(drops.totalAreaM2);
    expect(drops.totalAreaM2).toBeGreaterThan(tt.totalAreaM2);
    expect(hoods.riderAreaM2).toBeGreaterThan(drops.riderAreaM2);
    expect(drops.riderAreaM2).toBeGreaterThan(tt.riderAreaM2);

    expect(tt.shrugIndexPct).toBeGreaterThan(drops.shrugIndexPct);
    expect(drops.shrugIndexPct).toBeGreaterThan(hoods.shrugIndexPct);

    expect(hoods.elbowFlareFlag).toBe(true);
    expect(drops.elbowFlareFlag).toBe(false);
    expect(tt.elbowFlareFlag).toBe(false);

    expect(hoods.totalAreaM2).toBeGreaterThan(0.36);
    expect(hoods.totalAreaM2).toBeLessThan(0.50);
    expect(tt.totalAreaM2).toBeGreaterThan(0.25);
    expect(tt.totalAreaM2).toBeLessThan(0.38);
  });

  it('handles empty masks, NaN pixels, and degenerate zero-span calipers without throwing or returning NaN', () => {
    const badCal = createCalibrationSpec({
      mode: 'wheel_700c',
      width: 100,
      height: 100,
      pointA: { x: 0.5, y: 0.5 },
      pointB: { x: 0.5, y: 0.5 },
      referenceMm: 678,
      includeBikeAllowance: false,
    });
    expect(badCal.metersPerPx).toBe(0);

    const nanData = new Float32Array(100);
    nanData.fill(Number.NaN);
    const resNan = analyzeFrontSilhouette({ data: nanData, width: 10, height: 10 }, badCal);
    expect(resNan.foregroundPixels).toBe(0);
    expect(resNan.riderAreaM2).toBe(0);
    expect(Number.isFinite(resNan.totalAreaM2)).toBe(true);
    expect(Number.isFinite(resNan.shrugIndexPct)).toBe(true);

    const resEmpty = analyzeFrontSilhouette(
      { data: new Float32Array(0), width: 0, height: 0 },
      badCal
    );
    expect(resEmpty.foregroundPixels).toBe(0);
    expect(resEmpty.totalAreaM2).toBe(0);
  });

  it('rejects NaN and Infinity caliper coordinates without fabricating (0, 0) scale', () => {
    const nanCreate = createCalibrationSpec({
      mode: 'wheel_700c',
      width: 320,
      height: 400,
      pointA: { x: Number.NaN, y: Number.NaN },
      pointB: { x: 0.5, y: 0.9 },
      referenceMm: 678,
      includeBikeAllowance: true,
    });
    expect(nanCreate.metersPerPx).toBe(0);
    expect(Number.isFinite(nanCreate.pointA.x)).toBe(true);
    expect(Number.isFinite(nanCreate.pointA.y)).toBe(true);

    const infCreate = createCalibrationSpec({
      mode: 'wheel_700c',
      width: 320,
      height: 400,
      pointA: { x: 0.5, y: 0.2 },
      pointB: { x: Number.POSITIVE_INFINITY, y: 0.9 },
      referenceMm: 678,
      includeBikeAllowance: true,
    });
    expect(infCreate.metersPerPx).toBe(0);

    const validCal = createCalibrationSpec({
      mode: 'wheel_700c',
      width: 200,
      height: 200,
      pointA: { x: 0.5, y: 0.25 },
      pointB: { x: 0.5, y: 0.75 },
      referenceMm: 500,
      includeBikeAllowance: true,
    });
    expect(validCal.metersPerPx).toBeCloseTo(0.005, 8);

    const nanUpdate = updateCalibrationSpec(
      validCal,
      { pointA: { x: Number.NaN, y: 0.5 } },
      200,
      200
    );
    expect(nanUpdate.metersPerPx).toBe(0);
    expect(nanUpdate.pointA).toEqual(validCal.pointA);
    expect(nanUpdate.pointB).toEqual(validCal.pointB);

    const mask = makeRectMask(200, 200, 50, 50, 150, 150, 0.95);
    const nanUpdateRes = analyzeFrontSilhouette(mask, nanUpdate);
    expect(nanUpdateRes.bikeAllowanceM2).toBe(0);
    expect(nanUpdateRes.totalAreaM2).toBe(0);
  });

  it('falls back cleanly to DEFAULT_MASK_THRESHOLD (0.50) when maskThreshold is NaN', () => {
    const created = createCalibrationSpec({
      mode: 'wheel_700c',
      width: 200,
      height: 200,
      pointA: { x: 0.5, y: 0.25 },
      pointB: { x: 0.5, y: 0.75 },
      referenceMm: 500,
      maskThreshold: Number.NaN,
      bikeAllowanceM2: Number.NaN,
    });
    expect(created.maskThreshold).toBe(DEFAULT_MASK_THRESHOLD);
    expect(created.bikeAllowanceM2).toBe(DEFAULT_BIKE_ALLOWANCE_M2.road);

    const customPrev = updateCalibrationSpec(created, { maskThreshold: 0.62 }, 200, 200);
    const updatedNan = updateCalibrationSpec(
      customPrev,
      { maskThreshold: Number.NaN, bikeAllowanceM2: Number.NaN },
      200,
      200
    );
    expect(updatedNan.maskThreshold).toBe(0.62);
    expect(updatedNan.bikeAllowanceM2).toBe(DEFAULT_BIKE_ALLOWANCE_M2.road);

    // Mask with 0.20 background haze and 0.90 core: NaN threshold must default to 0.50 (not 0.05)
    const hazeMask = makeRectMask(40, 40, 0, 0, 40, 40, 0.2);
    for (let y = 10; y < 30; y += 1) {
      for (let x = 10; x < 30; x += 1) {
        hazeMask.data[y * 40 + x] = 0.9;
      }
    }
    const rawNanSpec = { ...created, maskThreshold: Number.NaN, includeBikeAllowance: false };
    const res = analyzeFrontSilhouette(hazeMask, rawNanSpec);
    expect(res.foregroundPixels).toBe(400);

    const contour = extractMaskContour(hazeMask, Number.NaN);
    let edgeCount = 0;
    for (let i = 0; i < contour.length; i += 1) {
      if (contour[i] === 1) edgeCount += 1;
    }
    // 20x20 core perimeter = 20*4 - 4 = 76 pixels (not 40x40 full frame)
    expect(edgeCount).toBe(76);

    const rgba = buildMaskOverlayRgba(hazeMask, { threshold: Number.NaN, contourThicknessPx: 1 });
    // Haze pixel (0, 0) at 0.20 must remain transparent (alpha === 0)
    expect(rgba[3]).toBe(0);
    // Core interior pixel (20, 20) at 0.90 must be filled
    expect(rgba[(20 * 40 + 20) * 4 + 3]).toBe(107);
  });

  it('returns zero bikeAllowanceM2 and zero totalAreaM2 on zero-length caliper or empty mask even when bike allowance is enabled', () => {
    const mask = makeRectMask(200, 200, 50, 50, 150, 150, 0.95);
    const zeroSpanCal = createCalibrationSpec({
      mode: 'wheel_700c',
      width: 200,
      height: 200,
      pointA: { x: 0.5, y: 0.5 },
      pointB: { x: 0.5, y: 0.5 },
      referenceMm: 678,
      includeBikeAllowance: true,
      bikeAllowanceM2: DEFAULT_BIKE_ALLOWANCE_M2.road,
    });
    const zeroSpanRes = analyzeFrontSilhouette(mask, zeroSpanCal);
    expect(zeroSpanRes.foregroundPixels).toBe(0);
    expect(zeroSpanRes.riderAreaM2).toBe(0);
    expect(zeroSpanRes.bikeAllowanceM2).toBe(0);
    expect(zeroSpanRes.totalAreaM2).toBe(0);

    const validCal = createCalibrationSpec({
      mode: 'wheel_700c',
      width: 200,
      height: 200,
      pointA: { x: 0.5, y: 0.25 },
      pointB: { x: 0.5, y: 0.75 },
      referenceMm: 500,
      includeBikeAllowance: true,
      bikeAllowanceM2: DEFAULT_BIKE_ALLOWANCE_M2.road,
    });
    const emptyMaskRes = analyzeFrontSilhouette(
      { data: new Float32Array(200 * 200), width: 200, height: 200 },
      validCal
    );
    expect(emptyMaskRes.foregroundPixels).toBe(0);
    expect(emptyMaskRes.bikeAllowanceM2).toBe(0);
    expect(emptyMaskRes.totalAreaM2).toBe(0);

    const invalidEmptyRes = analyzeFrontSilhouette(
      { data: new Float32Array(0), width: 0, height: 0 },
      validCal
    );
    expect(invalidEmptyRes.bikeAllowanceM2).toBe(0);
    expect(invalidEmptyRes.totalAreaM2).toBe(0);
  });
});
