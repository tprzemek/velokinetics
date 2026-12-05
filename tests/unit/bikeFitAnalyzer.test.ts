import { describe, expect, it } from 'vitest';
import type { PoseFrame } from '../../src/types/biomechanics';
import {
  BikeFitLiveAnalyzer,
  analyzeBikeFitSequence,
  analyzeFrontViewKneeTracking,
  mergeFrontViewIntoMetrics,
} from '../../src/engine/bikeFitAnalyzer';
import {
  generateBikeFitDemoSequence,
  getDemoPresetProfile,
  getDemoSchematicBike,
} from '../../src/engine/bikeFitDemo';
import { computeBikeFitTargetRanges } from '../../src/engine/bikeFitTargets';
import { evaluateBikeFit } from '../../src/engine/bikeFitRecommendations';

describe('bikeFitAnalyzer + bikeFitDemo end-to-end kinematics', () => {
  it('analyzes road_balanced 5-rev sequence with high precision and all P1-P4 in range', () => {
    const profile = getDemoPresetProfile('road_balanced');
    const frames = generateBikeFitDemoSequence('road_balanced', {
      revolutions: 5,
      fps: 60,
      cadenceRpm: 88,
    });
    const res = analyzeBikeFitSequence(frames, profile);
    expect(res).not.toBeNull();
    if (!res) return;

    expect(res.revolutionsAnalyzed).toBeGreaterThanOrEqual(4);
    expect(res.cadenceRpm).toBeGreaterThanOrEqual(86);
    expect(res.cadenceRpm).toBeLessThanOrEqual(90);
    expect(['medium', 'high']).toContain(res.metrics.confidence);

    expect(res.metrics.bdcKneeFlexionDeg).toBeGreaterThanOrEqual(32);
    expect(res.metrics.bdcKneeFlexionDeg).toBeLessThanOrEqual(38);
    expect(res.metrics.bdcKneeInternalDeg).toBeCloseTo(180 - res.metrics.bdcKneeFlexionDeg, 1);
    expect(res.metrics.tdcClosedHipAngleDeg).toBeGreaterThanOrEqual(60);
    expect(res.metrics.tdcClosedHipAngleDeg).toBeLessThanOrEqual(66);
    expect(res.metrics.tdcMaxKneeFlexionDeg).toBeGreaterThanOrEqual(108);
    expect(res.metrics.tdcMaxKneeFlexionDeg).toBeLessThanOrEqual(114);
    expect(res.metrics.kopsOffsetMm).toBeGreaterThanOrEqual(-5);
    expect(res.metrics.kopsOffsetMm).toBeLessThanOrEqual(13);
    expect(res.metrics.backAngleDeg).toBeGreaterThanOrEqual(41);
    expect(res.metrics.backAngleDeg).toBeLessThanOrEqual(43);
    expect(res.metrics.shoulderAngleDeg).toBeGreaterThanOrEqual(82);
    expect(res.metrics.shoulderAngleDeg).toBeLessThanOrEqual(89);
    expect(res.metrics.elbowAngleDeg).toBeGreaterThanOrEqual(149);
    expect(res.metrics.elbowAngleDeg).toBeLessThanOrEqual(157);
    expect(res.metrics.hipVerticalRockMm).toBeLessThan(8);
    expect(res.metrics.anklingWarning).toBe(false);
    expect(res.metrics.frontWeightPct).toBeGreaterThanOrEqual(33);
    expect(res.metrics.frontWeightPct).toBeLessThanOrEqual(43);
    expect(res.metrics.frontWeightPct + res.metrics.rearWeightPct).toBeCloseTo(100, 1);
    expect(res.metrics.trajectories?.pedal.length).toBeGreaterThan(16);
    expect(res.keyframeLandmarks.tdc).toHaveLength(33);
    expect(res.keyframeLandmarks.bdc).toHaveLength(33);
    expect(res.keyframeLandmarks.front3).toHaveLength(33);

    const targets = computeBikeFitTargetRanges(profile);
    const evalRes = evaluateBikeFit(profile, res.metrics, targets);
    expect(evalRes.inRangeCount).toBe(4);
    expect(evalRes.crankInsight.triggered).toBe(false);
    expect(evalRes.overallScore).toBeGreaterThanOrEqual(92);
  });

  it('detects saddle_too_low, pinched hip, long reach, and triggers Crank-Length Insight', () => {
    const profile = getDemoPresetProfile('saddle_too_low');
    const frames = generateBikeFitDemoSequence('saddle_too_low', { revolutions: 5, fps: 60 });
    const res = analyzeBikeFitSequence(frames, profile);
    expect(res).not.toBeNull();
    if (!res) return;

    expect(res.metrics.bdcKneeFlexionDeg).toBeGreaterThan(44);
    expect(res.metrics.tdcClosedHipAngleDeg).toBeLessThan(50);
    expect(res.metrics.kopsOffsetMm).toBeLessThan(-18);
    expect(res.metrics.backAngleDeg).toBeLessThan(36);
    expect(res.metrics.shoulderAngleDeg).toBeGreaterThan(105);
    expect(res.metrics.elbowAngleDeg).toBeGreaterThan(170);

    const targets = computeBikeFitTargetRanges(profile);
    const evalRes = evaluateBikeFit(profile, res.metrics, targets);
    expect(evalRes.recommendations[0].direction).toBe('raise');
    expect(evalRes.recommendations[3].direction).toBe('shorten');
    expect(evalRes.crankInsight.triggered).toBe(true);
    expect(evalRes.crankInsight.message).not.toBeNull();
    expect(evalRes.priority1Blocked).toBe(true);
  });

  it('detects saddle_too_high with excessive hip rocking and toe-down ankling warning', () => {
    const profile = getDemoPresetProfile('saddle_too_high');
    const frames = generateBikeFitDemoSequence('saddle_too_high', { revolutions: 5, fps: 60 });
    const res = analyzeBikeFitSequence(frames, profile);
    expect(res).not.toBeNull();
    if (!res) return;

    expect(res.metrics.bdcKneeFlexionDeg).toBeLessThan(23);
    expect(res.metrics.hipVerticalRockMm).toBeGreaterThan(18);
    expect(res.metrics.bdcAnkleAngleDeg).toBeGreaterThan(115);
    expect(res.metrics.anklingWarning).toBe(true);

    const targets = computeBikeFitTargetRanges(profile);
    const evalRes = evaluateBikeFit(profile, res.metrics, targets);
    expect(evalRes.recommendations[0].direction).toBe('lower');
    expect(evalRes.recommendations[0].status).toBe('red');
  });

  it('analyzes gravel_comfort and tt_aggressive presets in range for their profiles', () => {
    const gravelProfile = getDemoPresetProfile('gravel_comfort');
    const gravelFrames = generateBikeFitDemoSequence('gravel_comfort', { revolutions: 5, fps: 60 });
    const gravelRes = analyzeBikeFitSequence(gravelFrames, gravelProfile);
    expect(gravelRes).not.toBeNull();
    if (gravelRes) {
      expect(gravelRes.metrics.bdcKneeFlexionDeg).toBeGreaterThanOrEqual(36);
      expect(gravelRes.metrics.bdcKneeFlexionDeg).toBeLessThanOrEqual(42);
      expect(gravelRes.metrics.backAngleDeg).toBeGreaterThanOrEqual(48);
      expect(gravelRes.metrics.backAngleDeg).toBeLessThanOrEqual(52);
      const gravelEval = evaluateBikeFit(
        gravelProfile,
        gravelRes.metrics,
        computeBikeFitTargetRanges(gravelProfile)
      );
      expect(gravelEval.inRangeCount).toBe(4);
    }

    const ttProfile = getDemoPresetProfile('tt_aggressive');
    const ttFrames = generateBikeFitDemoSequence('tt_aggressive', { revolutions: 5, fps: 60 });
    const ttRes = analyzeBikeFitSequence(ttFrames, ttProfile);
    expect(ttRes).not.toBeNull();
    if (ttRes) {
      expect(ttRes.metrics.bdcKneeFlexionDeg).toBeGreaterThanOrEqual(31);
      expect(ttRes.metrics.bdcKneeFlexionDeg).toBeLessThanOrEqual(36);
      expect(ttRes.metrics.backAngleDeg).toBeGreaterThanOrEqual(15);
      expect(ttRes.metrics.backAngleDeg).toBeLessThanOrEqual(19);
      expect(ttRes.metrics.elbowAngleDeg).toBeGreaterThanOrEqual(88);
      expect(ttRes.metrics.elbowAngleDeg).toBeLessThanOrEqual(96);
      expect(ttRes.metrics.kopsOffsetMm).toBeGreaterThan(50);
      expect(ttRes.metrics.frontWeightPct).toBeGreaterThanOrEqual(43);
      expect(ttRes.metrics.frontWeightPct).toBeLessThanOrEqual(52);
      const ttEval = evaluateBikeFit(
        ttProfile,
        ttRes.metrics,
        computeBikeFitTargetRanges(ttProfile)
      );
      expect(ttEval.inRangeCount).toBe(4);
    }
  });

  it('maintains <0.5 deg facing-direction & raw horizontal-mirror invariance', () => {
    const profile = getDemoPresetProfile('road_balanced');
    const rightFrames = generateBikeFitDemoSequence('road_balanced', {
      revolutions: 5,
      fps: 60,
      facingDir: 1,
    });
    const leftFrames = generateBikeFitDemoSequence('road_balanced', {
      revolutions: 5,
      fps: 60,
      facingDir: -1,
    });
    const rawMirroredFrames: PoseFrame[] = rightFrames.map((f) => ({
      ...f,
      landmarks: f.landmarks.map((lm) => ({ ...lm, x: 1 - lm.x })),
    }));

    const rightRes = analyzeBikeFitSequence(rightFrames, profile)!;
    const leftRes = analyzeBikeFitSequence(leftFrames, profile)!;
    const mirrorRes = analyzeBikeFitSequence(rawMirroredFrames, profile)!;

    expect(rightRes.metrics.activeSide).toBe('right');
    expect(rightRes.metrics.facingDir).toBe(1);
    expect(leftRes.metrics.activeSide).toBe('left');
    expect(leftRes.metrics.facingDir).toBe(-1);
    expect(mirrorRes.metrics.facingDir).toBe(-1);

    for (const cmp of [leftRes, mirrorRes]) {
      expect(Math.abs(cmp.metrics.bdcKneeFlexionDeg - rightRes.metrics.bdcKneeFlexionDeg)).toBeLessThan(0.5);
      expect(Math.abs(cmp.metrics.tdcClosedHipAngleDeg - rightRes.metrics.tdcClosedHipAngleDeg)).toBeLessThan(0.5);
      expect(Math.abs(cmp.metrics.backAngleDeg - rightRes.metrics.backAngleDeg)).toBeLessThan(0.5);
      expect(Math.abs(cmp.metrics.shoulderAngleDeg - rightRes.metrics.shoulderAngleDeg)).toBeLessThan(0.5);
      expect(Math.abs(cmp.metrics.elbowAngleDeg - rightRes.metrics.elbowAngleDeg)).toBeLessThan(0.5);
      expect(Math.abs(cmp.metrics.kopsOffsetMm - rightRes.metrics.kopsOffsetMm)).toBeLessThan(2.0);
    }
  });

  it('maintains <0.3 deg aspect-ratio invariance between 16:9 landscape and 9:16 portrait', () => {
    const profile = getDemoPresetProfile('road_balanced');
    const landscape = generateBikeFitDemoSequence('road_balanced', {
      revolutions: 5,
      fps: 60,
      frameWidth: 1280,
      frameHeight: 720,
    });
    const portrait = generateBikeFitDemoSequence('road_balanced', {
      revolutions: 5,
      fps: 60,
      frameWidth: 720,
      frameHeight: 1280,
    });

    const landRes = analyzeBikeFitSequence(landscape, profile)!;
    const portRes = analyzeBikeFitSequence(portrait, profile)!;

    expect(Math.abs(landRes.metrics.bdcKneeFlexionDeg - portRes.metrics.bdcKneeFlexionDeg)).toBeLessThan(0.3);
    expect(Math.abs(landRes.metrics.tdcClosedHipAngleDeg - portRes.metrics.tdcClosedHipAngleDeg)).toBeLessThan(0.3);
    expect(Math.abs(landRes.metrics.backAngleDeg - portRes.metrics.backAngleDeg)).toBeLessThan(0.3);
    expect(Math.abs(landRes.metrics.shoulderAngleDeg - portRes.metrics.shoulderAngleDeg)).toBeLessThan(0.3);
    expect(Math.abs(landRes.metrics.kopsOffsetMm - portRes.metrics.kopsOffsetMm)).toBeLessThan(1.5);
  });

  it('recovers cadence across RPMs, handles noisy jitter, and degrades gracefully on degenerate inputs', () => {
    const profile = getDemoPresetProfile('road_balanced');

    const slow = analyzeBikeFitSequence(
      generateBikeFitDemoSequence('road_balanced', { revolutions: 4, fps: 60, cadenceRpm: 72 }),
      profile
    )!;
    expect(slow.cadenceRpm).toBeGreaterThanOrEqual(70);
    expect(slow.cadenceRpm).toBeLessThanOrEqual(74);

    const fast = analyzeBikeFitSequence(
      generateBikeFitDemoSequence('road_balanced', { revolutions: 5, fps: 60, cadenceRpm: 105 }),
      profile
    )!;
    expect(fast.cadenceRpm).toBeGreaterThanOrEqual(103);
    expect(fast.cadenceRpm).toBeLessThanOrEqual(107);

    // Deterministic synthetic jitter (+/- 0.0025 normalized)
    const cleanFrames = generateBikeFitDemoSequence('road_balanced', { revolutions: 5, fps: 60 });
    const cleanRes = analyzeBikeFitSequence(cleanFrames, profile)!;
    let seed = 42;
    const nextRand = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296 - 0.5;
    };
    const noisyFrames: PoseFrame[] = cleanFrames.map((f) => ({
      ...f,
      landmarks: f.landmarks.map((lm) => ({
        ...lm,
        x: lm.x + nextRand() * 0.005,
        y: lm.y + nextRand() * 0.005,
      })),
    }));
    const noisyRes = analyzeBikeFitSequence(noisyFrames, profile)!;
    expect(Math.abs(noisyRes.metrics.bdcKneeFlexionDeg - cleanRes.metrics.bdcKneeFlexionDeg)).toBeLessThan(1.5);

    // Short <2 rev clip -> low confidence + warning
    const shortFrames = generateBikeFitDemoSequence('road_balanced', { revolutions: 1, fps: 60 }).slice(0, 45);
    const shortRes = analyzeBikeFitSequence(shortFrames, profile);
    expect(shortRes).not.toBeNull();
    expect(shortRes?.metrics.confidence).toBe('low');
    expect(shortRes?.warnings.length).toBeGreaterThan(0);

    // Degenerate empty / <6 frames -> null safely
    expect(analyzeBikeFitSequence([], profile)).toBeNull();
    expect(analyzeBikeFitSequence(cleanFrames.slice(0, 4), profile)).toBeNull();

    // NaN landmarks handled without crashing
    const nanFrames: PoseFrame[] = cleanFrames.slice(0, 40).map((f, idx) =>
      idx % 5 === 0
        ? {
            ...f,
            landmarks: f.landmarks.map((lm, k) =>
              k === 26 ? { ...lm, x: Number.NaN, y: Number.POSITIVE_INFINITY, visibility: 0 } : lm
            ),
          }
        : f
    );
    const nanRes = analyzeBikeFitSequence(nanFrames, profile);
    expect(nanRes).not.toBeNull();
    expect(Number.isFinite(nanRes!.metrics.bdcKneeFlexionDeg)).toBe(true);
  });

  it('classifies Front-View Knee Tracking (stable, medial_valgus, lateral_flare) with mirror invariance', () => {
    const profile = getDemoPresetProfile('front_view_tracking');

    const stableRes = analyzeFrontViewKneeTracking(
      generateBikeFitDemoSequence('front_view_tracking', { frontVariant: 'stable', revolutions: 3 }),
      profile
    )!;
    expect(stableRes.status).toBe('stable');
    expect(stableRes.maxAbsDevMm).toBeLessThanOrEqual(10);

    const valgusRes = analyzeFrontViewKneeTracking(
      generateBikeFitDemoSequence('front_view_tracking', { frontVariant: 'valgus', revolutions: 3 }),
      profile
    )!;
    expect(valgusRes.status).toBe('medial_valgus');
    expect(valgusRes.maxAbsDevMm).toBeGreaterThanOrEqual(18);
    expect(valgusRes.signedDominantDevMm).toBeLessThanOrEqual(-18);

    const flareRes = analyzeFrontViewKneeTracking(
      generateBikeFitDemoSequence('front_view_tracking', { frontVariant: 'flare', revolutions: 3 }),
      profile
    )!;
    expect(flareRes.status).toBe('lateral_flare');
    expect(flareRes.maxAbsDevMm).toBeGreaterThanOrEqual(18);
    expect(flareRes.signedDominantDevMm).toBeGreaterThanOrEqual(18);

    // Mirrored valgus preserves exact classification and magnitude
    const mirroredValgus = analyzeFrontViewKneeTracking(
      generateBikeFitDemoSequence('front_view_tracking', {
        frontVariant: 'valgus',
        mirrored: true,
        revolutions: 3,
      }),
      profile
    )!;
    expect(mirroredValgus.status).toBe('medial_valgus');
    expect(Math.abs(mirroredValgus.maxAbsDevMm - valgusRes.maxAbsDevMm)).toBeLessThan(1.0);

    // Merge into side metrics
    const sideRes = analyzeBikeFitSequence(
      generateBikeFitDemoSequence('road_balanced', { revolutions: 4 }),
      getDemoPresetProfile('road_balanced')
    )!;
    const merged = mergeFrontViewIntoMetrics(sideRes.metrics, valgusRes);
    expect(merged.frontViewKneeStatus).toBe('medial_valgus');
    expect(merged.frontViewLateralKneeDevMm).toBe(valgusRes.maxAbsDevMm);
    expect(merged.bdcKneeFlexionDeg).toBe(sideRes.metrics.bdcKneeFlexionDeg);
  });

  it('streams frames through BikeFitLiveAnalyzer matching batch analysis within +/-0.8 deg', () => {
    const profile = getDemoPresetProfile('road_balanced');
    const frames = generateBikeFitDemoSequence('road_balanced', { revolutions: 5, fps: 60 });
    const batch = analyzeBikeFitSequence(frames, profile)!;

    const live = new BikeFitLiveAnalyzer(profile);
    let lastSnap = live.pushFrame(frames[0]);
    expect(lastSnap.revolutionsAnalyzed).toBe(0);
    expect(lastSnap.displayLandmarks).toHaveLength(33);

    for (let i = 1; i < frames.length; i += 1) {
      lastSnap = live.pushFrame(frames[i]);
    }

    expect(lastSnap.analysis).not.toBeNull();
    expect(lastSnap.revolutionsAnalyzed).toBeGreaterThanOrEqual(4);
    expect(
      Math.abs(lastSnap.analysis!.metrics.bdcKneeFlexionDeg - batch.metrics.bdcKneeFlexionDeg)
    ).toBeLessThan(0.8);

    live.reset();
    expect(live.getFrames()).toHaveLength(0);
    expect(live.getAnalysis()).toBeNull();
  });

  it('generates synchronized schematic bike geometry for side presets and null for front view', () => {
    const roadBike = getDemoSchematicBike('road_balanced', 250);
    expect(roadBike).not.toBeNull();
    expect(roadBike?.isTT).toBe(false);
    expect(roadBike?.dropBarBottom).toBeDefined();

    const ttBike = getDemoSchematicBike('tt_aggressive', 250);
    expect(ttBike).not.toBeNull();
    expect(ttBike?.isTT).toBe(true);
    expect(ttBike?.aeroPad).toBeDefined();

    expect(getDemoSchematicBike('front_view_tracking', 250)).toBeNull();
  });

  it('zeroes visibility on NaN/Infinity landmarks so ankle fallback works and hip rock never explodes', () => {
    const profile = getDemoPresetProfile('road_balanced');
    const cleanFrames = generateBikeFitDemoSequence('road_balanced', { revolutions: 5, fps: 60 });
    const cleanRes = analyzeBikeFitSequence(cleanFrames, profile)!;

    // 1. Corrupt RIGHT_FOOT_INDEX (32) with NaN coords but HIGH visibility (0.95)
    const badFootFrames: PoseFrame[] = cleanFrames.map((f) => ({
      ...f,
      landmarks: f.landmarks.map((lm, k) =>
        k === 32 ? { x: Number.NaN, y: Number.NaN, visibility: 0.95 } : lm
      ),
    }));
    const smoothFootRes = analyzeBikeFitSequence(badFootFrames, profile);
    const rawFootRes = analyzeBikeFitSequence(badFootFrames, profile, { applySmoothing: false });
    expect(smoothFootRes).not.toBeNull();
    expect(rawFootRes).not.toBeNull();
    expect(smoothFootRes!.revolutionsAnalyzed).toBeGreaterThanOrEqual(4);
    expect(smoothFootRes!.cadenceRpm).toBeGreaterThan(80);
    expect(smoothFootRes!.metrics.crankRadiusPx).toBeGreaterThan(30);
    expect(Math.abs(smoothFootRes!.metrics.bdcKneeFlexionDeg - rawFootRes!.metrics.bdcKneeFlexionDeg)).toBeLessThan(1.5);

    // 2. Corrupt 15 frames of RIGHT_HIP (24) with NaN/Infinity coords & high visibility (0.95)
    const spikedHipFrames: PoseFrame[] = cleanFrames.map((f, idx) =>
      idx >= 30 && idx < 45
        ? {
            ...f,
            landmarks: f.landmarks.map((lm, k) =>
              k === 24 ? { x: Number.NaN, y: Number.POSITIVE_INFINITY, visibility: 0.95 } : lm
            ),
          }
        : f
    );
    const spikedRes = analyzeBikeFitSequence(spikedHipFrames, profile)!;
    expect(Number.isFinite(spikedRes.metrics.hipVerticalRockMm)).toBe(true);
    expect(spikedRes.metrics.hipVerticalRockMm).toBeLessThan(12);
    expect(Math.abs(spikedRes.metrics.hipVerticalRockMm - cleanRes.metrics.hipVerticalRockMm)).toBeLessThan(4);
  });

  it('handles undefined landmark entries, all-occluded clips, and low-fps revolutions without crashing or NaN', () => {
    const profile = getDemoPresetProfile('road_balanced');
    const cleanFrames = generateBikeFitDemoSequence('road_balanced', { revolutions: 4, fps: 60 });

    const sparseLandmarks = Array.from({ length: 33 }, () => undefined) as unknown as PoseFrame['landmarks'];
    const undefinedFrames: PoseFrame[] = cleanFrames.slice(0, 24).map((f) => ({
      ...f,
      landmarks: sparseLandmarks,
    }));

    expect(() => analyzeBikeFitSequence(undefinedFrames, profile)).not.toThrow();
    expect(() => analyzeBikeFitSequence(undefinedFrames, profile, { applySmoothing: false })).not.toThrow();
    expect(() => analyzeFrontViewKneeTracking(undefinedFrames, profile)).not.toThrow();
    expect(analyzeFrontViewKneeTracking(undefinedFrames, profile)).toBeNull();

    const live = new BikeFitLiveAnalyzer(profile);
    expect(() => {
      for (const f of undefinedFrames) {
        const snap = live.pushFrame(f);
        expect(snap.displayLandmarks).toHaveLength(33);
        expect(Number.isFinite(snap.phaseDeg)).toBe(true);
      }
    }).not.toThrow();

    // All-occluded clip (visibility: 0 on all 33 landmarks) emits warning and low confidence
    const occludedFrames: PoseFrame[] = cleanFrames.map((f) => ({
      ...f,
      landmarks: f.landmarks.map((lm) => ({ ...lm, visibility: 0 })),
    }));
    const occludedRes = analyzeBikeFitSequence(occludedFrames, profile)!;
    expect(occludedRes.metrics.confidence).toBe('low');
    expect(occludedRes.warnings.some((w) => /occluded|visibility/i.test(w))).toBe(true);
    expect(Number.isFinite(occludedRes.metrics.bdcKneeFlexionDeg)).toBe(true);

    // Low-fps (14 fps at 90 RPM ≈ 9 frames/rev, and 12 fps at 100 RPM ≈ 7 frames/rev) still detects revs
    const lowFpsFrames = generateBikeFitDemoSequence('road_balanced', {
      revolutions: 5,
      fps: 12,
      cadenceRpm: 100,
    });
    const lowFpsRes = analyzeBikeFitSequence(lowFpsFrames, profile);
    expect(lowFpsRes).not.toBeNull();
    expect(lowFpsRes!.revolutionsAnalyzed).toBeGreaterThanOrEqual(3);
  });

  it('exposes accurate frameWidth and corridorHalfNorm on FrontViewKneeResult across aspect ratios', () => {
    const profile = getDemoPresetProfile('front_view_tracking');

    const wideRes = analyzeFrontViewKneeTracking(
      generateBikeFitDemoSequence('front_view_tracking', {
        frontVariant: 'valgus',
        revolutions: 3,
        frameWidth: 1280,
        frameHeight: 720,
      }),
      profile
    )!;
    const portraitRes = analyzeFrontViewKneeTracking(
      generateBikeFitDemoSequence('front_view_tracking', {
        frontVariant: 'valgus',
        revolutions: 3,
        frameWidth: 720,
        frameHeight: 1280,
      }),
      profile
    )!;

    expect(wideRes.frameWidth).toBe(1280);
    expect(portraitRes.frameWidth).toBe(720);
    expect(wideRes.corridorHalfNorm).toBeCloseTo(15 / (wideRes.mmPerPx * wideRes.frameWidth), 4);
    expect(portraitRes.corridorHalfNorm).toBeCloseTo(
      15 / (portraitRes.mmPerPx * portraitRes.frameWidth),
      4
    );
    expect(wideRes.corridorHalfNorm).toBeGreaterThan(0.002);
    expect(wideRes.corridorHalfNorm).toBeLessThan(0.05);
  });
});
