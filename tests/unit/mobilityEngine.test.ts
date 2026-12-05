import { describe, expect, it } from 'vitest';
import type { MobilityDrillId, MobilityProfile } from '../../src/types/biomechanics';
import {
  MOBILITY_DRILL_LIST,
  MobilityHoldTracker,
  commitMobilityCapture,
  computeMobilityBikeFitImpact,
  computeMobilityOverallScore,
  computeMobilityTier,
  evaluateMobilityFrame,
  scoreMobilityAngle,
} from '../../src/engine/mobilityEngine';
import { generateDemoPoseFrame } from '../../src/engine/gymDemoEngine';
import { createDefaultStore } from '../../src/engine/storage';

describe('mobilityEngine', () => {
  it('scores all 4 mobility drills monotonically at exact calibration anchor points', () => {
    // Hamstring (lower is better)
    expect(scoreMobilityAngle('mob_hamstring', 70)).toBeGreaterThanOrEqual(95);
    expect(scoreMobilityAngle('mob_hamstring', 85)).toBeCloseTo(75, 0);
    expect(scoreMobilityAngle('mob_hamstring', 100)).toBeCloseTo(50, 0);
    expect(scoreMobilityAngle('mob_hamstring', 120)).toBeLessThanOrEqual(20);
    expect(scoreMobilityAngle('mob_hamstring', 60)).toBeGreaterThan(
      scoreMobilityAngle('mob_hamstring', 110)
    );

    // Hip Flexion (lower is better)
    expect(scoreMobilityAngle('mob_hip_flexion', 50)).toBeGreaterThanOrEqual(95);
    expect(scoreMobilityAngle('mob_hip_flexion', 62)).toBeCloseTo(75, 0);
    expect(scoreMobilityAngle('mob_hip_flexion', 75)).toBeCloseTo(50, 0);
    expect(scoreMobilityAngle('mob_hip_flexion', 90)).toBeLessThanOrEqual(20);

    // Ankle Dorsiflexion (higher is better)
    expect(scoreMobilityAngle('mob_ankle', 38)).toBeGreaterThanOrEqual(95);
    expect(scoreMobilityAngle('mob_ankle', 32)).toBeCloseTo(75, 0);
    expect(scoreMobilityAngle('mob_ankle', 25)).toBeCloseTo(50, 0);
    expect(scoreMobilityAngle('mob_ankle', 18)).toBeLessThanOrEqual(20);

    // Thoracic / Shoulder Reach (higher is better)
    expect(scoreMobilityAngle('mob_thoracic', 172)).toBeGreaterThanOrEqual(95);
    expect(scoreMobilityAngle('mob_thoracic', 160)).toBeCloseTo(75, 0);
    expect(scoreMobilityAngle('mob_thoracic', 145)).toBeCloseTo(50, 0);
    expect(scoreMobilityAngle('mob_thoracic', 130)).toBeLessThanOrEqual(20);

    // Extreme clamps [0, 100]
    for (const drillId of MOBILITY_DRILL_LIST) {
      for (const extreme of [-10, 0, 180, 250]) {
        const sc = scoreMobilityAngle(drillId, extreme);
        expect(sc).toBeGreaterThanOrEqual(0);
        expect(sc).toBeLessThanOrEqual(100);
      }
      expect(scoreMobilityAngle(drillId, Number.NaN)).toBe(0);
    }
  });

  it('enforces posture guardrails for all 4 drills (normal PASS vs injectFault FAIL)', () => {
    for (const drillId of MOBILITY_DRILL_LIST) {
      const okFrame = generateDemoPoseFrame(drillId, 3.0, { injectFault: false });
      const okEval = evaluateMobilityFrame(drillId, okFrame.landmarks, okFrame.frameWidth, okFrame.frameHeight, {
        cmPerPx: 0.2,
        baselineHeelYNorm: 0.9,
      });
      expect(okEval.guardrailPassed, `${drillId} normal guardrail`).toBe(true);
      expect(okEval.guardrailWarnings).toHaveLength(0);
      expect(okEval.liveScore).toBeGreaterThanOrEqual(75);

      const badFrame = generateDemoPoseFrame(drillId, 3.0, { injectFault: true });
      const badEval = evaluateMobilityFrame(
        drillId,
        badFrame.landmarks,
        badFrame.frameWidth,
        badFrame.frameHeight,
        {
          cmPerPx: 0.2,
          baselineHeelYNorm: 0.9,
        }
      );
      expect(badEval.guardrailPassed, `${drillId} fault guardrail`).toBe(false);
      expect(badEval.guardrailWarnings.length).toBeGreaterThanOrEqual(1);
      expect(badEval.status).toBe('red');
    }
  });

  it('computes weighted composite mobility score (0.30/0.30/0.20/0.20) & tier boundaries', () => {
    const score = computeMobilityOverallScore({
      hamstringScore: 80,
      hipFlexionScore: 90,
      ankleDorsiScore: 70,
      thoracicShoulderScore: 60,
    });
    expect(score).toBe(77);
    expect(computeMobilityTier(49)).toBe('limited');
    expect(computeMobilityTier(50)).toBe('moderate');
    expect(computeMobilityTier(74)).toBe('moderate');
    expect(computeMobilityTier(75)).toBe('high');
  });

  it('completes 3-second hold-peak capture across all 4 drills and commits cleanly to store', () => {
    let store = createDefaultStore('2026-12-05T12:00:00.000Z');

    for (const drillId of MOBILITY_DRILL_LIST) {
      const tracker = new MobilityHoldTracker(drillId, 3.0);
      let finalStatus = null;

      // Step at 10 fps across 0..5.5s (1.5s entry + 4.0s hold)
      for (let step = 0; step <= 55; step += 1) {
        const t = step * 0.1;
        const pf = generateDemoPoseFrame(drillId, t, { injectFault: false, loop: false });
        finalStatus = tracker.update(pf.landmarks, pf.frameWidth, pf.frameHeight, t, {
          cmPerPx: 0.2,
        });
      }

      expect(finalStatus?.state, `${drillId} captured state`).toBe('captured');
      expect(finalStatus?.capturedResult).not.toBeNull();
      store = commitMobilityCapture(store, finalStatus!.capturedResult!, '2026-12-05T12:05:00.000Z');
    }

    expect(store.riderProfile.mobility.source).toBe('gym_assessment');
    expect(store.riderProfile.mobility.overallScore).toBeGreaterThanOrEqual(80);
    expect(store.riderProfile.mobility.tier).toBe('high');
    expect(store.riderProfile.mobility.measuredClosedHipDeg).toBeDefined();
    expect(store.riderProfile.mobility.measuredClosedHipDeg!).toBeLessThan(65);
    expect(store.mobilityAssessments.length).toBe(4);
  });

  it('resets hold timer on guardrail violation during injectFault', () => {
    const drillId: MobilityDrillId = 'mob_hamstring';
    const tracker = new MobilityHoldTracker(drillId, 3.0);
    let lastStatus = null;
    for (let step = 0; step <= 45; step += 1) {
      const t = step * 0.1;
      const pf = generateDemoPoseFrame(drillId, t, { injectFault: true, loop: false });
      lastStatus = tracker.update(pf.landmarks, pf.frameWidth, pf.frameHeight, t, {
        cmPerPx: 0.2,
      });
    }
    expect(lastStatus?.state).toBe('guardrail_fault');
    expect(lastStatus?.holdDurationSec).toBe(0);
    expect(lastStatus?.capturedResult).toBeNull();
  });

  it('computes Bike Fit target-range impact contrasting limited vs high mobility profiles', () => {
    const limitedProfile: MobilityProfile = {
      source: 'gym_assessment',
      overallScore: 42,
      tier: 'limited',
      hamstringScore: 40,
      hipFlexionScore: 45,
      ankleDorsiScore: 40,
      thoracicShoulderScore: 45,
      measuredClosedHipDeg: 68,
      updatedAt: '2026-12-05T12:00:00.000Z',
    };
    const highProfile: MobilityProfile = {
      source: 'gym_assessment',
      overallScore: 89,
      tier: 'high',
      hamstringScore: 90,
      hipFlexionScore: 90,
      ankleDorsiScore: 85,
      thoracicShoulderScore: 88,
      measuredClosedHipDeg: 46,
      updatedAt: '2026-12-05T12:00:00.000Z',
    };

    const limImpact = computeMobilityBikeFitImpact(limitedProfile);
    const highImpact = computeMobilityBikeFitImpact(highProfile);

    expect(limImpact.torsoFloorShiftDeg).toBeGreaterThanOrEqual(5);
    expect(limImpact.safeClosedHipFloorDeg).toBeGreaterThanOrEqual(74);
    expect(limImpact.ankleToleranceShiftDeg).toBeGreaterThan(0);

    expect(highImpact.torsoFloorShiftDeg).toBe(0);
    expect(highImpact.ankleToleranceShiftDeg).toBe(0);
    expect(highImpact.safeClosedHipFloorDeg).toBeLessThan(limImpact.safeClosedHipFloorDeg);
  });

  it('handles empty landmarks gracefully without NaN or exceptions', () => {
    const res = evaluateMobilityFrame('mob_hamstring', [], 0, 0);
    expect(res.angleDeg).toBeNull();
    expect(res.liveScore).toBe(0);
    expect(res.guardrailPassed).toBe(false);
  });
});
