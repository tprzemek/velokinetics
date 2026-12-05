import { describe, expect, it } from 'vitest';
import type { Landmark2D } from '../../src/types/biomechanics';
import {
  POSE_LANDMARK_COUNT,
  POSE_LANDMARKS,
  angle2D,
  angle3D,
  clamp,
  computeCenterOfMass2D,
  cyclingKneeFlexion,
  cyclingKneeInternal,
  detectActiveSide,
  detectFacingDir,
  getSideIndices,
  horizontalDriftCm,
  lerp,
  mean,
  measureAnthropometricSegments,
  median,
  midfootPlumbX,
  midfootPlumbXNorm,
  percentile,
  segmentAngleFromHorizontal,
  segmentAngleFromVertical,
  segmentLengthPx,
  signedSegmentAngleFromVertical,
  stdDev,
  toPixelPoint,
} from '../../src/engine/geometry';

function makeSkeleton(overrides: Partial<Record<number, Partial<Landmark2D>>> = {}): Landmark2D[] {
  const base: Landmark2D[] = Array.from({ length: POSE_LANDMARK_COUNT }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
    visibility: 0.95,
  }));
  for (const [idxStr, patch] of Object.entries(overrides)) {
    const idx = Number(idxStr);
    if (patch && idx >= 0 && idx < POSE_LANDMARK_COUNT) {
      base[idx] = { ...base[idx], ...patch };
    }
  }
  return base;
}

describe('geometry: landmarks & side indices', () => {
  it('defines all 33 unique MediaPipe Pose landmark indices 0..32', () => {
    const values = Object.values(POSE_LANDMARKS);
    expect(values).toHaveLength(POSE_LANDMARK_COUNT);
    expect(new Set(values).size).toBe(33);
    expect(POSE_LANDMARKS.NOSE).toBe(0);
    expect(POSE_LANDMARKS.LEFT_SHOULDER).toBe(11);
    expect(POSE_LANDMARKS.RIGHT_HIP).toBe(24);
    expect(POSE_LANDMARKS.RIGHT_FOOT_INDEX).toBe(32);
  });

  it('returns correct left (odd) and right (even) side indices', () => {
    expect(getSideIndices('left')).toEqual({
      ear: 7,
      shoulder: 11,
      elbow: 13,
      wrist: 15,
      hip: 23,
      knee: 25,
      ankle: 27,
      heel: 29,
      footIndex: 31,
    });
    expect(getSideIndices('right')).toEqual({
      ear: 8,
      shoulder: 12,
      elbow: 14,
      wrist: 16,
      hip: 24,
      knee: 26,
      ankle: 28,
      heel: 30,
      footIndex: 32,
    });
  });
});

describe('geometry: coordinate scaling & aspect-corrected 2D/3D angles', () => {
  it('scales normalized coordinates to pixel points', () => {
    expect(toPixelPoint({ x: 0.5, y: 0.25 }, 720, 1280)).toEqual({ x: 360, y: 320 });
  });

  it('preserves exact 90-degree rotated right angles on both 9:16 portrait and 16:9 landscape frames', () => {
    const testFrame = (w: number, h: number) => {
      const bx = 0.5;
      const by = 0.5;
      // In pixel space: u = (100, -100), v = (100, 100) -> strictly perpendicular (90 deg)
      const a = { x: bx + 100 / w, y: by - 100 / h };
      const b = { x: bx, y: by };
      const c = { x: bx + 100 / w, y: by + 100 / h };
      return angle2D(a, b, c, w, h);
    };

    expect(testFrame(720, 1280)).toBeCloseTo(90, 6);
    expect(testFrame(1280, 720)).toBeCloseTo(90, 6);
  });

  it('computes acute 60, obtuse 120, straight 180, and folded 0 angles accurately', () => {
    const w = 1000;
    const h = 1000;
    const b = { x: 0.5, y: 0.5 };
    const a = { x: 0.7, y: 0.5 };

    const atDeg = (deg: number) => {
      const rad = (deg * Math.PI) / 180;
      return { x: 0.5 + 0.2 * Math.cos(rad), y: 0.5 + 0.2 * Math.sin(rad) };
    };

    expect(angle2D(a, b, atDeg(60), w, h)).toBeCloseTo(60, 6);
    expect(angle2D(a, b, atDeg(120), w, h)).toBeCloseTo(120, 6);
    expect(angle2D(a, b, atDeg(180), w, h)).toBeCloseTo(180, 6);
    expect(angle2D(a, b, atDeg(0), w, h)).toBeCloseTo(0, 6);
  });

  it('returns null for degenerate vectors, invalid dimensions, or missing/NaN points', () => {
    const p = { x: 0.5, y: 0.5 };
    expect(angle2D(p, p, { x: 0.6, y: 0.5 }, 720, 1280)).toBeNull();
    expect(angle2D({ x: 0.4, y: 0.5 }, p, { x: 0.6, y: 0.5 }, 0, 1280)).toBeNull();
    expect(angle2D({ x: 0.4, y: 0.5 }, p, { x: 0.6, y: 0.5 }, 720, -10)).toBeNull();
    expect(angle2D({ x: Number.NaN, y: 0.5 }, p, { x: 0.6, y: 0.5 }, 720, 1280)).toBeNull();
    expect(angle2D(null, p, { x: 0.6, y: 0.5 }, 720, 1280)).toBeNull();
  });

  it('computes exact 3D angles and guards missing z or zero vectors', () => {
    expect(
      angle3D({ x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 })
    ).toBeCloseTo(90, 6);
    expect(
      angle3D({ x: 1, y: 1, z: 1 }, { x: 0, y: 0, z: 0 }, { x: -1, y: -1, z: -1 })
    ).toBeCloseTo(180, 6);
    expect(angle3D({ x: 1, y: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 })).toBeNull();
    expect(
      angle3D({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 })
    ).toBeNull();
  });
});

describe('geometry: segment inclination & facing-direction mirror invariance', () => {
  it('computes vertical (0 / 90) and horizontal (90 / 0) segment angles', () => {
    const bottom = { x: 0.5, y: 0.8 };
    const topVert = { x: 0.5, y: 0.3 };
    const topHoriz = { x: 0.8, y: 0.8 };

    expect(segmentAngleFromVertical(bottom, topVert, 720, 1280)).toBeCloseTo(0, 6);
    expect(segmentAngleFromHorizontal(bottom, topVert, 720, 1280)).toBeCloseTo(90, 6);
    expect(segmentAngleFromVertical(bottom, topHoriz, 720, 1280)).toBeCloseTo(90, 6);
    expect(segmentAngleFromHorizontal(bottom, topHoriz, 720, 1280)).toBeCloseTo(0, 6);
  });

  it('computes exact 45-degree lean on 9:16 portrait frames with sign', () => {
    const w = 720;
    const h = 1280;
    const bottom = { x: 0.4, y: 0.7 };
    const top = { x: 0.4 + 100 / w, y: 0.7 - 100 / h };

    expect(segmentAngleFromVertical(bottom, top, w, h)).toBeCloseTo(45, 6);
    expect(signedSegmentAngleFromVertical(bottom, top, w, h, 1)).toBeCloseTo(45, 6);
    expect(signedSegmentAngleFromVertical(bottom, top, w, h, -1)).toBeCloseTo(-45, 6);
  });

  it('is strictly mirror-invariant (< 1e-9 deg) when x -> 1 - x and facingDir flips', () => {
    const w = 720;
    const h = 1280;
    const targetLeanDeg = 32;
    const rad = (targetLeanDeg * Math.PI) / 180;
    const lenPx = 220;

    const bottom = { x: 0.38, y: 0.72 };
    const top = {
      x: bottom.x + (lenPx * Math.sin(rad)) / w,
      y: bottom.y - (lenPx * Math.cos(rad)) / h,
    };

    const bottomMirrored = { x: 1 - bottom.x, y: bottom.y };
    const topMirrored = { x: 1 - top.x, y: top.y };

    const origVert = signedSegmentAngleFromVertical(bottom, top, w, h, 1);
    const mirrorVert = signedSegmentAngleFromVertical(bottomMirrored, topMirrored, w, h, -1);
    expect(origVert).toBeCloseTo(32, 6);
    expect(Math.abs((origVert ?? 0) - (mirrorVert ?? 0))).toBeLessThan(1e-9);

    const origHoriz = segmentAngleFromHorizontal(bottom, top, w, h, 1);
    const mirrorHoriz = segmentAngleFromHorizontal(bottomMirrored, topMirrored, w, h, -1);
    expect(origHoriz).toBeCloseTo(58, 6);
    expect(Math.abs((origHoriz ?? 0) - (mirrorHoriz ?? 0))).toBeLessThan(1e-9);
  });

  it('converts between internal knee angle and cycling knee flexion cleanly', () => {
    expect(cyclingKneeFlexion(144)).toBe(36);
    expect(cyclingKneeInternal(36)).toBe(144);
    expect(cyclingKneeFlexion(180)).toBe(0);
    expect(cyclingKneeInternal(0)).toBe(180);
    expect(cyclingKneeFlexion(-10)).toBe(180);
    expect(cyclingKneeFlexion(200)).toBe(0);
  });
});

describe('geometry: auto-side hysteresis, facing direction, anthropometrics, plumb & CoM', () => {
  it('selects higher-visibility side and honors hysteresis band to prevent flicker', () => {
    const leftDominant = makeSkeleton({
      [POSE_LANDMARKS.LEFT_SHOULDER]: { visibility: 0.92 },
      [POSE_LANDMARKS.LEFT_HIP]: { visibility: 0.92 },
      [POSE_LANDMARKS.LEFT_KNEE]: { visibility: 0.92 },
      [POSE_LANDMARKS.LEFT_ANKLE]: { visibility: 0.92 },
      [POSE_LANDMARKS.RIGHT_SHOULDER]: { visibility: 0.6 },
      [POSE_LANDMARKS.RIGHT_HIP]: { visibility: 0.6 },
      [POSE_LANDMARKS.RIGHT_KNEE]: { visibility: 0.6 },
      [POSE_LANDMARKS.RIGHT_ANKLE]: { visibility: 0.6 },
    });
    expect(detectActiveSide(leftDominant)).toBe('left');

    const slightRight = makeSkeleton({
      [POSE_LANDMARKS.LEFT_SHOULDER]: { visibility: 0.8 },
      [POSE_LANDMARKS.LEFT_HIP]: { visibility: 0.8 },
      [POSE_LANDMARKS.LEFT_KNEE]: { visibility: 0.8 },
      [POSE_LANDMARKS.LEFT_ANKLE]: { visibility: 0.8 },
      [POSE_LANDMARKS.RIGHT_SHOULDER]: { visibility: 0.83 },
      [POSE_LANDMARKS.RIGHT_HIP]: { visibility: 0.83 },
      [POSE_LANDMARKS.RIGHT_KNEE]: { visibility: 0.83 },
      [POSE_LANDMARKS.RIGHT_ANKLE]: { visibility: 0.83 },
    });
    expect(detectActiveSide(slightRight, 'left', 0.05)).toBe('left');

    const clearRight = makeSkeleton({
      [POSE_LANDMARKS.LEFT_SHOULDER]: { visibility: 0.8 },
      [POSE_LANDMARKS.LEFT_HIP]: { visibility: 0.8 },
      [POSE_LANDMARKS.LEFT_KNEE]: { visibility: 0.8 },
      [POSE_LANDMARKS.LEFT_ANKLE]: { visibility: 0.8 },
      [POSE_LANDMARKS.RIGHT_SHOULDER]: { visibility: 0.88 },
      [POSE_LANDMARKS.RIGHT_HIP]: { visibility: 0.88 },
      [POSE_LANDMARKS.RIGHT_KNEE]: { visibility: 0.88 },
      [POSE_LANDMARKS.RIGHT_ANKLE]: { visibility: 0.88 },
    });
    expect(detectActiveSide(clearRight, 'left', 0.05)).toBe('right');
  });

  it('detects facing direction from foot, nose/ear, and wrist/hip fallbacks', () => {
    const facingRight = makeSkeleton({
      [POSE_LANDMARKS.RIGHT_HEEL]: { x: 0.4, y: 0.9, visibility: 0.9 },
      [POSE_LANDMARKS.RIGHT_FOOT_INDEX]: { x: 0.5, y: 0.9, visibility: 0.9 },
    });
    expect(detectFacingDir(facingRight, 'right')).toBe(1);

    const facingLeft = facingRight.map((lm) => ({ ...lm, x: 1 - lm.x }));
    expect(detectFacingDir(facingLeft, 'right')).toBe(-1);

    // Fallback to nose vs ear when foot is occluded
    const noseFallback = makeSkeleton({
      [POSE_LANDMARKS.RIGHT_HEEL]: { x: 0.4, visibility: 0.1 },
      [POSE_LANDMARKS.RIGHT_FOOT_INDEX]: { x: 0.5, visibility: 0.1 },
      [POSE_LANDMARKS.RIGHT_EAR]: { x: 0.55, visibility: 0.9 },
      [POSE_LANDMARKS.NOSE]: { x: 0.48, visibility: 0.9 },
    });
    expect(detectFacingDir(noseFallback, 'right')).toBe(-1);

    // Fallback to wrist vs hip when foot & head are occluded
    const wristFallback = makeSkeleton({
      [POSE_LANDMARKS.RIGHT_HEEL]: { visibility: 0.1 },
      [POSE_LANDMARKS.RIGHT_FOOT_INDEX]: { visibility: 0.1 },
      [POSE_LANDMARKS.RIGHT_EAR]: { visibility: 0.1 },
      [POSE_LANDMARKS.NOSE]: { visibility: 0.1 },
      [POSE_LANDMARKS.RIGHT_HIP]: { x: 0.4, visibility: 0.9 },
      [POSE_LANDMARKS.RIGHT_WRIST]: { x: 0.62, visibility: 0.9 },
    });
    expect(detectFacingDir(wristFallback, 'right')).toBe(1);
  });

  it('measures anthropometric segment lengths, midfoot plumb, and signed/unsigned drift', () => {
    const w = 720;
    const h = 1280;
    const standing = makeSkeleton({
      [POSE_LANDMARKS.RIGHT_EAR]: { x: 0.5, y: 0.15 },
      [POSE_LANDMARKS.RIGHT_SHOULDER]: { x: 0.5, y: 0.25 },
      [POSE_LANDMARKS.RIGHT_HIP]: { x: 0.5, y: 0.5 },
      [POSE_LANDMARKS.RIGHT_KNEE]: { x: 0.5, y: 0.7 },
      [POSE_LANDMARKS.RIGHT_ANKLE]: { x: 0.5, y: 0.9 },
      [POSE_LANDMARKS.RIGHT_HEEL]: { x: 0.4, y: 0.92 },
      [POSE_LANDMARKS.RIGHT_FOOT_INDEX]: { x: 0.5, y: 0.92 },
    });

    const seg = measureAnthropometricSegments(standing, w, h, 'right');
    expect(seg.shinPx).toBeCloseTo(0.2 * h, 5);
    expect(seg.thighPx).toBeCloseTo(0.2 * h, 5);
    expect(seg.torsoPx).toBeCloseTo(0.25 * h, 5);
    expect(seg.heelToEarPx).toBeCloseTo(0.77 * h, 5);
    expect(seg.ankleToShoulderPx).toBeCloseTo(0.65 * h, 5);
    expect(segmentLengthPx({ x: 0, y: 0 }, { x: 0.3, y: 0.4 }, 100, 100)).toBeCloseTo(50, 6);

    expect(midfootPlumbXNorm(standing, 'right')).toBeCloseTo(0.45, 6);
    expect(midfootPlumbX(standing, 'right', 1000)).toBeCloseTo(450, 6);

    // Ankle fallback when heel/footIndex invisible
    const noFoot = makeSkeleton({
      [POSE_LANDMARKS.RIGHT_HEEL]: { x: 0.4, visibility: 0.1 },
      [POSE_LANDMARKS.RIGHT_FOOT_INDEX]: { x: 0.5, visibility: 0.1 },
      [POSE_LANDMARKS.RIGHT_ANKLE]: { x: 0.47, visibility: 0.9 },
    });
    expect(midfootPlumbX(noFoot, 'right', 1000)).toBeCloseTo(470, 6);

    // Occluded foot + ankle -> null
    const occludedFoot = makeSkeleton({
      [POSE_LANDMARKS.RIGHT_HEEL]: { visibility: 0.1 },
      [POSE_LANDMARKS.RIGHT_FOOT_INDEX]: { visibility: 0.1 },
      [POSE_LANDMARKS.RIGHT_ANKLE]: { visibility: 0.1 },
    });
    expect(midfootPlumbX(occludedFoot, 'right', 1000)).toBeNull();

    // Horizontal drift cm (unsigned & facing-invariant signed)
    expect(horizontalDriftCm(0.5, 0.45, 1000, 0.2)).toBeCloseTo(10, 6);
    expect(horizontalDriftCm(0.5, 0.45, 1000, 0.2, 1)).toBeCloseTo(10, 6);
    expect(horizontalDriftCm(0.5, 0.55, 1000, 0.2, -1)).toBeCloseTo(10, 6);
  });

  it('computes Winter 2009 2D Center of Mass with weight normalization and occlusion resilience', () => {
    const collapsed = Array.from({ length: POSE_LANDMARK_COUNT }, () => ({
      x: 0.42,
      y: 0.63,
      visibility: 0.95,
    }));
    const comCollapsed = computeCenterOfMass2D(collapsed, 1000, 1000);
    expect(comCollapsed).not.toBeNull();
    expect(comCollapsed?.xNorm).toBeCloseTo(0.42, 9);
    expect(comCollapsed?.yNorm).toBeCloseTo(0.63, 9);

    const shifted = collapsed.map((lm, i) =>
      i === POSE_LANDMARKS.LEFT_SHOULDER || i === POSE_LANDMARKS.RIGHT_SHOULDER
        ? { ...lm, x: lm.x + 0.1 }
        : lm
    );
    const comShifted = computeCenterOfMass2D(shifted, 1000, 1000);
    expect(comShifted).not.toBeNull();
    expect((comShifted?.xNorm ?? 0) - (comCollapsed?.xNorm ?? 0)).toBeGreaterThan(0.025);

    // Head occluded -> still returns valid re-normalized CoM
    const headOccluded = collapsed.map((lm, i) =>
      i === POSE_LANDMARKS.NOSE || i === POSE_LANDMARKS.LEFT_EAR || i === POSE_LANDMARKS.RIGHT_EAR
        ? { ...lm, visibility: 0 }
        : lm
    );
    const comPartial = computeCenterOfMass2D(headOccluded, 1000, 1000);
    expect(comPartial).not.toBeNull();
    expect(comPartial?.xNorm).toBeCloseTo(0.42, 9);
  });
});

describe('geometry: math utilities', () => {
  it('computes clamp, lerp, mean, median, percentile, and stdDev correctly', () => {
    expect(clamp(15, 0, 10)).toBe(10);
    expect(clamp(-5, 0, 10)).toBe(0);
    expect(lerp(10, 20, 0.25)).toBe(12.5);
    expect(mean([])).toBe(0);
    expect(mean([2, 4, 6])).toBe(4);

    const unsorted = [9, 1, 5, 3, 7];
    expect(median(unsorted)).toBe(5);
    expect(unsorted).toEqual([9, 1, 5, 3, 7]); // non-mutating
    expect(median([1, 2, 3, 4])).toBe(2.5);

    expect(percentile([10, 20, 30, 40, 50], 0)).toBe(10);
    expect(percentile([10, 20, 30, 40, 50], 50)).toBe(median([10, 20, 30, 40, 50]));
    expect(percentile([10, 20, 30, 40, 50], 100)).toBe(50);

    expect(stdDev([5, 5, 5])).toBe(0);
    expect(stdDev([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2.0, 9);
    expect(stdDev([2, 4, 4, 4, 5, 5, 7, 9], true)).toBeGreaterThan(2.0);
  });

  it('guards NaN/Infinity in clamp, cyclingKneeFlexion, cyclingKneeInternal, and huge-coordinate overflows in angles', () => {
    expect(clamp(Number.NaN, 0, 180)).toBe(0);
    expect(clamp(Number.POSITIVE_INFINITY, 10, 50)).toBe(10);
    expect(clamp(Number.NEGATIVE_INFINITY, 10, 50)).toBe(10);

    expect(cyclingKneeFlexion(Number.NaN)).toBe(0);
    expect(cyclingKneeFlexion(Number.POSITIVE_INFINITY)).toBe(0);
    expect(cyclingKneeInternal(Number.NaN)).toBe(180);
    expect(cyclingKneeInternal(Number.NEGATIVE_INFINITY)).toBe(180);

    // 1e308 * 1920 overflows to Infinity -> must return null, never NaN
    expect(angle2D({ x: 1e308, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 1e308 }, 1920, 1080)).toBeNull();
    // 1e200 stays finite in hypot -> normalized dot product computes 90 deg cleanly without NaN
    expect(angle2D({ x: 1e200, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 1e200 }, 1, 1)).toBeCloseTo(
      90,
      6
    );
    expect(
      angle3D({ x: 1e308, y: 0, z: 0 }, { x: -1e308, y: 0, z: 0 }, { x: 0, y: 1e308, z: 0 })
    ).toBeNull();
    expect(
      angle3D({ x: 1e200, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1e200 })
    ).toBeCloseTo(90, 6);

    expect(segmentAngleFromVertical({ x: 0, y: 0 }, { x: 1e308, y: 0 }, 1920, 1080)).toBeNull();
    expect(
      signedSegmentAngleFromVertical({ x: 0, y: 0 }, { x: 1e308, y: 0 }, 1920, 1080, 1)
    ).toBeNull();
    expect(segmentAngleFromHorizontal({ x: 0, y: 0 }, { x: 1e308, y: 0 }, 1920, 1080)).toBeNull();
  });

  it('handles null and undefined landmark arrays safely without throwing', () => {
    const nullLandmarks = null as unknown as Landmark2D[];
    const undefLandmarks = undefined as unknown as Landmark2D[];

    for (const bad of [nullLandmarks, undefLandmarks]) {
      expect(computeCenterOfMass2D(bad, 1920, 1080)).toBeNull();
      expect(midfootPlumbXNorm(bad, 'right')).toBeNull();
      expect(midfootPlumbX(bad, 'right', 1920)).toBeNull();
      expect(detectActiveSide(bad)).toBe('right');
      expect(detectActiveSide(bad, 'left')).toBe('left');
      expect(detectFacingDir(bad, 'right')).toBe(1);
      expect(measureAnthropometricSegments(bad, 1920, 1080)).toEqual({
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
      });
    }
  });
});
