import { describe, expect, it } from 'vitest';
import {
  analyzeSideAeroPosture,
  computeBackFlatnessFromMask,
  evaluateHipGuardrail,
  getLatestBikeFitSession,
} from '../../src/engine/aeroSidePosture';
import { generateSideAeroDemo } from '../../src/engine/aeroDemo';
import { POSE_LANDMARK_COUNT, POSE_LANDMARKS } from '../../src/engine/geometry';
import type { BikeFitSession, Landmark2D, PoseFrame } from '../../src/types/biomechanics';

function buildSidePoseFrame(params: {
  width: number;
  height: number;
  backAngleDeg: number;
  forearmTiltDeg: number;
  headAboveShoulderCm: number;
  metersPerPx?: number;
  facingLeft?: boolean;
}): PoseFrame {
  const { width, height, backAngleDeg, forearmTiltDeg, headAboveShoulderCm } = params;
  const metersPerPx = params.metersPerPx ?? 0.004;
  const dir = params.facingLeft ? -1 : 1;

  const lm: Landmark2D[] = Array.from({ length: POSE_LANDMARK_COUNT }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
    visibility: 0.1,
  }));

  const set = (idx: number, xPx: number, yPx: number, vis = 0.96) => {
    lm[idx] = { x: xPx / width, y: yPx / height, z: 0, visibility: vis };
  };

  const hipX = width * (params.facingLeft ? 0.65 : 0.35);
  const hipY = height * 0.55;
  const torsoPx = Math.min(width, height) * 0.32;
  const backRad = (backAngleDeg * Math.PI) / 180;
  const shX = hipX + dir * torsoPx * Math.cos(backRad);
  const shY = hipY - torsoPx * Math.sin(backRad);

  const earX = shX + dir * 28;
  const earY = shY - headAboveShoulderCm / (metersPerPx * 100);
  const noseX = earX + dir * 16;
  const noseY = earY + 4;

  const elX = shX + dir * 20;
  const elY = shY + 55;
  const forearmPx = 65;
  const forearmRad = (forearmTiltDeg * Math.PI) / 180;
  const wrX = elX + dir * forearmPx * Math.cos(forearmRad);
  const wrY = elY - forearmPx * Math.sin(forearmRad);

  const kneeX = hipX + dir * 70;
  const kneeY = hipY + 30;
  const ankleX = hipX + dir * 50;
  const ankleY = hipY + 100;

  if (params.facingLeft) {
    set(POSE_LANDMARKS.NOSE, noseX, noseY);
    set(POSE_LANDMARKS.LEFT_EAR, earX, earY);
    set(POSE_LANDMARKS.LEFT_SHOULDER, shX, shY);
    set(POSE_LANDMARKS.LEFT_ELBOW, elX, elY);
    set(POSE_LANDMARKS.LEFT_WRIST, wrX, wrY);
    set(POSE_LANDMARKS.LEFT_HIP, hipX, hipY);
    set(POSE_LANDMARKS.LEFT_KNEE, kneeX, kneeY);
    set(POSE_LANDMARKS.LEFT_ANKLE, ankleX, ankleY);
    set(POSE_LANDMARKS.LEFT_HEEL, ankleX - dir * 8, ankleY + 6);
    set(POSE_LANDMARKS.LEFT_FOOT_INDEX, ankleX + dir * 18, ankleY + 6);
  } else {
    set(POSE_LANDMARKS.NOSE, noseX, noseY);
    set(POSE_LANDMARKS.RIGHT_EAR, earX, earY);
    set(POSE_LANDMARKS.RIGHT_SHOULDER, shX, shY);
    set(POSE_LANDMARKS.RIGHT_ELBOW, elX, elY);
    set(POSE_LANDMARKS.RIGHT_WRIST, wrX, wrY);
    set(POSE_LANDMARKS.RIGHT_HIP, hipX, hipY);
    set(POSE_LANDMARKS.RIGHT_KNEE, kneeX, kneeY);
    set(POSE_LANDMARKS.RIGHT_ANKLE, ankleX, ankleY);
    set(POSE_LANDMARKS.RIGHT_HEEL, ankleX - dir * 8, ankleY + 6);
    set(POSE_LANDMARKS.RIGHT_FOOT_INDEX, ankleX + dir * 18, ankleY + 6);
  }

  return {
    timestampMs: 1000,
    frameWidth: width,
    frameHeight: height,
    landmarks: lm,
    source: 'demo',
  };
}

const DEFAULT_RIDER_PROFILE = {
  heightCm: 178,
  crankLengthMm: 170,
  mobility: {
    source: 'manual' as const,
    overallScore: 60,
    tier: 'moderate' as const,
    hamstringScore: 60,
    hipFlexionScore: 60,
    ankleDorsiScore: 60,
    thoracicShoulderScore: 60,
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
};

describe('aeroSidePosture — angles, facing invariance, flatness, tuck & hip guardrail', () => {
  it('computes exact back angle and forearm tilt across 16:9 and 9:16 aspect ratios', () => {
    const cases = [
      { width: 640, height: 360, back: 40, forearm: -15 },
      { width: 640, height: 360, back: 15, forearm: 16 },
      { width: 360, height: 640, back: 28, forearm: 0 },
      { width: 360, height: 640, back: 8, forearm: 23 },
    ];

    for (const c of cases) {
      const frame = buildSidePoseFrame({
        width: c.width,
        height: c.height,
        backAngleDeg: c.back,
        forearmTiltDeg: c.forearm,
        headAboveShoulderCm: 4,
      });
      const res = analyzeSideAeroPosture(frame, {
        bikeType: c.back <= 20 ? 'tt_tri' : 'road',
        riderProfile: DEFAULT_RIDER_PROFILE,
        metersPerPx: 0.004,
      });

      expect(res.backAngleDeg).toBeCloseTo(c.back, 1);
      expect(res.forearmTiltDeg).toBeCloseTo(c.forearm, 1);
      expect(res.uciForearmAdvisory).toBe(c.forearm > 20);
    }
  });

  it('is strictly invariant to facing direction (right-facing vs mirrored left-facing)', () => {
    const rightFrame = buildSidePoseFrame({
      width: 640,
      height: 360,
      backAngleDeg: 16,
      forearmTiltDeg: 14,
      headAboveShoulderCm: 3.5,
      facingLeft: false,
    });
    const leftFrame = buildSidePoseFrame({
      width: 640,
      height: 360,
      backAngleDeg: 16,
      forearmTiltDeg: 14,
      headAboveShoulderCm: 3.5,
      facingLeft: true,
    });

    const resRight = analyzeSideAeroPosture(rightFrame, {
      bikeType: 'tt_tri',
      riderProfile: DEFAULT_RIDER_PROFILE,
      metersPerPx: 0.004,
    });
    const resLeft = analyzeSideAeroPosture(leftFrame, {
      bikeType: 'tt_tri',
      riderProfile: DEFAULT_RIDER_PROFILE,
      metersPerPx: 0.004,
    });

    expect(Math.abs(resRight.backAngleDeg - resLeft.backAngleDeg)).toBeLessThan(0.05);
    expect(Math.abs(resRight.forearmTiltDeg - resLeft.forearmTiltDeg)).toBeLessThan(0.05);
    expect(Math.abs(resRight.headAboveShoulderCm - resLeft.headAboveShoulderCm)).toBeLessThan(0.05);
    expect(Math.abs(resRight.headTuckScore - resLeft.headTuckScore)).toBeLessThan(0.1);
    expect(Math.abs(resRight.backFlatnessIndex - resLeft.backFlatnessIndex)).toBeLessThan(0.1);
    expect(resRight.guardrail.status).toBe(resLeft.guardrail.status);
  });

  it('distinguishes flat upper-back contour (>= 95%) from arched back (< 65%) using OLS mask flatness', () => {
    const w = 200;
    const h = 120;
    const hip: Landmark2D = { x: 0.2, y: 0.6, visibility: 0.95 }; // (40, 72)
    const shoulder: Landmark2D = { x: 0.8, y: 0.5, visibility: 0.95 }; // (160, 60)

    const flatData = new Float32Array(w * h);
    const archedData = new Float32Array(w * h);

    for (let x = 35; x <= 165; x += 1) {
      const t = (x - 40) / 120;
      const lineY = 72 + (60 - 72) * t;
      const flatTop = Math.round(lineY - 6);
      const archTop = Math.round(lineY - 6 - 32 * 4 * t * (1 - t));
      for (let y = 0; y < h; y += 1) {
        if (y >= flatTop && y <= lineY + 15) flatData[y * w + x] = 0.95;
        if (y >= archTop && y <= lineY + 15) archedData[y * w + x] = 0.95;
      }
    }

    const flatScore = computeBackFlatnessFromMask({ data: flatData, width: w, height: h }, hip, shoulder);
    const archedScore = computeBackFlatnessFromMask({ data: archedData, width: w, height: h }, hip, shoulder);

    expect(flatScore).not.toBeNull();
    expect(archedScore).not.toBeNull();
    expect(flatScore as number).toBeGreaterThanOrEqual(95);
    expect(archedScore as number).toBeLessThan(65);
  });

  it('classifies head/helmet tuck with exact frozen em-dash labels', () => {
    const tucked = analyzeSideAeroPosture(
      buildSidePoseFrame({
        width: 640,
        height: 360,
        backAngleDeg: 14,
        forearmTiltDeg: 15,
        headAboveShoulderCm: 1.5,
      }),
      { bikeType: 'tt_tri', riderProfile: DEFAULT_RIDER_PROFILE, metersPerPx: 0.004 }
    );
    expect(tucked.headTuckScore).toBe(100);
    expect(tucked.headTuckLabel).toBe('Tucked — Clean Airflow');

    const moderate = analyzeSideAeroPosture(
      buildSidePoseFrame({
        width: 640,
        height: 360,
        backAngleDeg: 25,
        forearmTiltDeg: 0,
        headAboveShoulderCm: 8,
      }),
      { bikeType: 'road', riderProfile: DEFAULT_RIDER_PROFILE, metersPerPx: 0.004 }
    );
    expect(moderate.headTuckScore).toBeCloseTo(62.2, 1);
    expect(moderate.headTuckLabel).toBe('Moderate Gap');

    const high = analyzeSideAeroPosture(
      buildSidePoseFrame({
        width: 640,
        height: 360,
        backAngleDeg: 40,
        forearmTiltDeg: -10,
        headAboveShoulderCm: 14,
      }),
      { bikeType: 'road', riderProfile: DEFAULT_RIDER_PROFILE, metersPerPx: 0.004 }
    );
    expect(high.headTuckScore).toBeLessThan(40);
    expect(high.headTuckLabel).toBe('High Head — Air Pocket Drag');
  });

  it('evaluates Hip-Angle Guardrail boundaries (SAFE / CAUTION / VIOLATION) and BikeFitSession coupling', () => {
    // Low mobility (25) + 175 mm cranks + 10 deg TT torso -> violation
    const violation = evaluateHipGuardrail({
      torsoAngleDeg: 10,
      bikeType: 'tt_tri',
      hipFlexionScore: 25,
      crankLengthMm: 175,
    });
    expect(violation.predictedClosedHipDeg).toBeCloseTo(39.75, 2);
    expect(violation.safeMinClosedHipDeg).toBeCloseTo(47.5, 2);
    expect(violation.marginDeg).toBeCloseTo(-7.75, 2);
    expect(violation.status).toBe('violation');
    expect(violation.healthStatus).toBe('red');
    expect(violation.suggestions.length).toBeGreaterThanOrEqual(2);
    expect(violation.suggestions.some((s) => /crank/i.test(s))).toBe(true);
    expect(violation.suggestions.some((s) => /mobility/i.test(s))).toBe(true);

    // High mobility (85) + 165 mm cranks + 16 deg TT torso -> safe
    const safe = evaluateHipGuardrail({
      torsoAngleDeg: 16,
      bikeType: 'tt_tri',
      hipFlexionScore: 85,
      crankLengthMm: 165,
    });
    expect(safe.status).toBe('safe');
    expect(safe.healthStatus).toBe('green');
    expect(safe.marginDeg).toBeGreaterThanOrEqual(3);
    expect(safe.suggestions).toEqual([]);

    // Caution zone: 0 <= margin < 3
    // hipFlexionScore=60 -> safeMin=44; refHip=50, refTorso=18; torso=13.5, crank=170 -> pred=45.5 -> margin=+1.5
    const caution = evaluateHipGuardrail({
      torsoAngleDeg: 13.5,
      bikeType: 'tt_tri',
      hipFlexionScore: 60,
      crankLengthMm: 170,
    });
    expect(caution.marginDeg).toBeCloseTo(1.5, 2);
    expect(caution.status).toBe('caution');
    expect(caution.healthStatus).toBe('yellow');

    // Coupling to active BikeFitSession
    const mockFit = {
      profile: {
        bikeType: 'tt_tri' as const,
        fitGoal: 'performance_aero' as const,
        crankLengthMm: 172.5,
        riderHeightCm: 178,
        inseamCm: 83,
        mobility: DEFAULT_RIDER_PROFILE.mobility,
      },
      metrics: {
        tdcClosedHipAngleDeg: 48,
        backAngleDeg: 16,
      },
    } as Pick<BikeFitSession, 'metrics' | 'profile'>;

    const coupled = evaluateHipGuardrail({
      torsoAngleDeg: 12, // -4 deg drop
      bikeType: 'tt_tri',
      hipFlexionScore: 60,
      crankLengthMm: 165, // 7.5 mm shorter -> +3.375 deg opening
      saddleForwardDeltaMm: 10, // +1.2 deg opening
      activeFitSession: mockFit,
    });
    // 48 - 4 + 0.45 * 7.5 + 0.12 * 10 = 48.575
    expect(coupled.predictedClosedHipDeg).toBeCloseTo(48.575, 3);
    expect(coupled.status).toBe('safe');
  });

  it('picks the latest matching BikeFitSession via getLatestBikeFitSession', () => {
    const s1 = {
      id: 'fit_1',
      createdAt: '2026-01-01T10:00:00Z',
      profile: { bikeType: 'road' },
    } as BikeFitSession;
    const s2 = {
      id: 'fit_2',
      createdAt: '2026-02-01T10:00:00Z',
      profile: { bikeType: 'tt_tri' },
    } as BikeFitSession;
    const s3 = {
      id: 'fit_3',
      createdAt: '2026-03-01T10:00:00Z',
      profile: { bikeType: 'road' },
    } as BikeFitSession;

    expect(getLatestBikeFitSession([], 'road')).toBeNull();
    expect(getLatestBikeFitSession([s1, s2, s3], 'road')?.id).toBe('fit_3');
    expect(getLatestBikeFitSession([s1, s2, s3], 'tt_tri')?.id).toBe('fit_2');
    expect(getLatestBikeFitSession([s1, s2, s3], 'gravel')?.id).toBe('fit_3');
  });

  it('analyzes all 4 side aero demo presets with expected posture bands and guardrail violation on tt_extreme_drop_side', () => {
    const hoods = generateSideAeroDemo('road_hoods_side');
    const drops = generateSideAeroDemo('aero_drops_side');
    const tt = generateSideAeroDemo('tt_tucked_side');
    const extreme = generateSideAeroDemo('tt_extreme_drop_side');

    const hoodsRes = analyzeSideAeroPosture(hoods.frame, {
      bikeType: hoods.bikeType,
      riderProfile: DEFAULT_RIDER_PROFILE,
      segmentationMask: hoods.segmentationMask,
      metersPerPx: hoods.metersPerPx,
    });
    const dropsRes = analyzeSideAeroPosture(drops.frame, {
      bikeType: drops.bikeType,
      riderProfile: DEFAULT_RIDER_PROFILE,
      segmentationMask: drops.segmentationMask,
      metersPerPx: drops.metersPerPx,
    });
    const ttRes = analyzeSideAeroPosture(tt.frame, {
      bikeType: tt.bikeType,
      riderProfile: DEFAULT_RIDER_PROFILE,
      segmentationMask: tt.segmentationMask,
      metersPerPx: tt.metersPerPx,
    });
    const extremeRes = analyzeSideAeroPosture(extreme.frame, {
      bikeType: extreme.bikeType,
      riderProfile: DEFAULT_RIDER_PROFILE,
      segmentationMask: extreme.segmentationMask,
      metersPerPx: extreme.metersPerPx,
    });

    expect(hoodsRes.backAngleDeg).toBeCloseTo(40, 1);
    expect(hoodsRes.backFlatnessIndex).toBeGreaterThanOrEqual(40);
    expect(hoodsRes.backFlatnessIndex).toBeLessThanOrEqual(65);
    expect(hoodsRes.headTuckLabel).toBe('High Head — Air Pocket Drag');
    expect(hoodsRes.guardrail.status).toBe('safe');

    expect(dropsRes.backAngleDeg).toBeCloseTo(28, 1);
    expect(dropsRes.backFlatnessIndex).toBeGreaterThan(hoodsRes.backFlatnessIndex);
    expect(dropsRes.headTuckLabel).toBe('Moderate Gap');

    expect(ttRes.backAngleDeg).toBeCloseTo(14, 1);
    expect(ttRes.backFlatnessIndex).toBeGreaterThanOrEqual(85);
    expect(ttRes.headTuckLabel).toBe('Tucked — Clean Airflow');
    expect(ttRes.uciForearmAdvisory).toBe(false);

    expect(extremeRes.backAngleDeg).toBeCloseTo(8, 1);
    expect(extremeRes.uciForearmAdvisory).toBe(true);
    expect(extremeRes.guardrail.status).toBe('violation');
    expect(extremeRes.guardrail.healthStatus).toBe('red');
  });

  it('falls back cleanly to 0.50 threshold when computeBackFlatnessFromMask receives NaN threshold', () => {
    const w = 200;
    const h = 120;
    const hip: Landmark2D = { x: 0.2, y: 0.6, visibility: 0.95 }; // (40, 72)
    const shoulder: Landmark2D = { x: 0.8, y: 0.5, visibility: 0.95 }; // (160, 60)

    // Fill mask with 0.20 noise everywhere above back, and 0.95 on flat back band.
    // If NaN collapsed to 0.05, top-down scan would hit y = 0 noise instead of the real back contour.
    const data = new Float32Array(w * h);
    data.fill(0.2);
    for (let x = 35; x <= 165; x += 1) {
      const t = (x - 40) / 120;
      const lineY = 72 + (60 - 72) * t;
      const topY = Math.round(lineY - 6);
      for (let y = topY; y <= Math.min(h - 1, Math.round(lineY + 15)); y += 1) {
        data[y * w + x] = 0.95;
      }
    }

    const scoreDefault = computeBackFlatnessFromMask({ data, width: w, height: h }, hip, shoulder, 0.5);
    const scoreNan = computeBackFlatnessFromMask(
      { data, width: w, height: h },
      hip,
      shoulder,
      Number.NaN
    );
    expect(scoreDefault).not.toBeNull();
    expect(scoreNan).not.toBeNull();
    expect(scoreNan).toBeCloseTo(scoreDefault as number, 6);
    expect(scoreNan as number).toBeGreaterThanOrEqual(95);
  });
});
