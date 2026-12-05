import { describe, expect, it } from 'vitest';
import type { BikeFitMetrics, BikeFitProfile, MobilityProfile } from '../../src/types/biomechanics';
import { createDefaultStore, isValidAngleBand } from '../../src/engine/storage';
import {
  buildBikeFitProfileFromRider,
  computeBikeFitTargetRanges,
  computeProportionalCrankMm,
  computeSafeClosedHipFloor,
  evaluateCrankLengthInsight,
  normalizeMobilityDeviation,
} from '../../src/engine/bikeFitTargets';

function makeMobility(overrides: Partial<MobilityProfile> = {}): MobilityProfile {
  return {
    source: 'manual',
    overallScore: 60,
    tier: 'moderate',
    hamstringScore: 60,
    hipFlexionScore: 60,
    ankleDorsiScore: 60,
    thoracicShoulderScore: 60,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeProfile(overrides: Partial<BikeFitProfile> = {}): BikeFitProfile {
  return {
    bikeType: 'road',
    fitGoal: 'balanced',
    crankLengthMm: 170,
    riderHeightCm: 178,
    inseamCm: 83,
    mobility: makeMobility(),
    ...overrides,
  };
}

function makeMetrics(overrides: Partial<BikeFitMetrics> = {}): BikeFitMetrics {
  return {
    tdcClosedHipAngleDeg: 63,
    tdcMaxKneeFlexionDeg: 109,
    tdcKneeInternalDeg: 71,
    bdcKneeFlexionDeg: 35,
    bdcKneeInternalDeg: 145,
    bdcOpenHipAngleDeg: 108,
    bdcAnkleAngleDeg: 100,
    ankleRomDeg: 18,
    anklingWarning: false,
    kopsOffsetMm: 2,
    shinAngle3OClockDeg: 18,
    backAngleDeg: 42,
    shoulderAngleDeg: 85,
    elbowAngleDeg: 153,
    hipVerticalRockMm: 6,
    shoulderVerticalBobMm: 3,
    kneeTrackingConsistencyMm: 2.5,
    comForwardOffsetMm: 85,
    frontWeightPct: 39,
    rearWeightPct: 61,
    mmPerPx: 2.5,
    crankCenterNorm: { x: 0.44, y: 0.72 },
    crankRadiusPx: 68,
    activeSide: 'right',
    facingDir: 1,
    confidence: 'high',
    ...overrides,
  };
}

describe('bikeFitTargets', () => {
  it('normalizes mobility deviation around 60 baseline', () => {
    expect(normalizeMobilityDeviation(20)).toBeCloseTo(-1.0, 5);
    expect(normalizeMobilityDeviation(60)).toBeCloseTo(0.0, 5);
    expect(normalizeMobilityDeviation(100)).toBeCloseTo(1.0, 5);
    expect(normalizeMobilityDeviation(0)).toBeCloseTo(-1.5, 5);
  });

  it('computes canonical discipline base ranges and exact BDC internal knee mirror', () => {
    const road = computeBikeFitTargetRanges(makeProfile({ bikeType: 'road' }));
    const gravel = computeBikeFitTargetRanges(makeProfile({ bikeType: 'gravel' }));
    const tt = computeBikeFitTargetRanges(makeProfile({ bikeType: 'tt_tri' }));

    expect(road.bdcKneeFlexionDeg).toEqual({ min: 32, max: 40, ideal: 36 });
    expect(road.bdcKneeInternalDeg).toEqual({ min: 140, max: 148, ideal: 144 });
    expect(road.backAngleDeg).toEqual({ min: 38, max: 46, ideal: 42 });
    expect(road.kopsOffsetMm).toEqual({ min: -15, max: 15, ideal: 0 });

    expect(gravel.bdcKneeFlexionDeg).toEqual({ min: 34, max: 42, ideal: 38 });
    expect(gravel.backAngleDeg).toEqual({ min: 42, max: 50, ideal: 46 });
    expect(gravel.kopsOffsetMm).toEqual({ min: -20, max: 10, ideal: -5 });

    expect(tt.bdcKneeFlexionDeg).toEqual({ min: 30, max: 38, ideal: 34 });
    expect(tt.backAngleDeg).toEqual({ min: 12, max: 24, ideal: 18 });
    expect(tt.kopsOffsetMm).toEqual({ min: 15, max: 65, ideal: 40 });
    expect(tt.elbowAngleDeg).toEqual({ min: 85, max: 105, ideal: 95 });

    for (const targets of [road, gravel, tt]) {
      expect(isValidAngleBand(targets.bdcKneeFlexionDeg)).toBe(true);
      expect(isValidAngleBand(targets.bdcKneeInternalDeg)).toBe(true);
      expect(isValidAngleBand(targets.tdcMaxKneeFlexionDeg)).toBe(true);
      expect(isValidAngleBand(targets.tdcClosedHipAngleDeg)).toBe(true);
      expect(isValidAngleBand(targets.bdcOpenHipAngleDeg)).toBe(true);
      expect(isValidAngleBand(targets.bdcAnkleAngleDeg)).toBe(true);
      expect(isValidAngleBand(targets.kopsOffsetMm)).toBe(true);
      expect(isValidAngleBand(targets.backAngleDeg)).toBe(true);
      expect(isValidAngleBand(targets.shoulderAngleDeg)).toBe(true);
      expect(isValidAngleBand(targets.elbowAngleDeg)).toBe(true);
      expect(isValidAngleBand(targets.frontWeightPct)).toBe(true);

      // Exact 180 - flexion mirror invariant
      expect(targets.bdcKneeInternalDeg.min).toBeCloseTo(180 - targets.bdcKneeFlexionDeg.max, 1);
      expect(targets.bdcKneeInternalDeg.max).toBeCloseTo(180 - targets.bdcKneeFlexionDeg.min, 1);
      expect(targets.bdcKneeInternalDeg.ideal).toBeCloseTo(180 - targets.bdcKneeFlexionDeg.ideal, 1);
    }
  });

  it('applies Fit Goal offsets deterministically across Comfort, Balanced, and Performance/Aero', () => {
    const comfort = computeBikeFitTargetRanges(makeProfile({ fitGoal: 'comfort' }));
    const balanced = computeBikeFitTargetRanges(makeProfile({ fitGoal: 'balanced' }));
    const aero = computeBikeFitTargetRanges(makeProfile({ fitGoal: 'performance_aero' }));

    expect(comfort.backAngleDeg.ideal - balanced.backAngleDeg.ideal).toBeCloseTo(5, 1);
    expect(balanced.backAngleDeg.ideal - aero.backAngleDeg.ideal).toBeCloseTo(5, 1);

    expect(comfort.bdcKneeFlexionDeg.ideal - balanced.bdcKneeFlexionDeg.ideal).toBeCloseTo(2, 1);
    expect(balanced.bdcKneeFlexionDeg.ideal - aero.bdcKneeFlexionDeg.ideal).toBeCloseTo(2, 1);

    expect(comfort.kopsOffsetMm.ideal).toBe(-10);
    expect(aero.kopsOffsetMm.ideal).toBe(10);

    expect(comfort.shoulderAngleDeg.ideal).toBe(80);
    expect(aero.shoulderAngleDeg.ideal).toBe(89);

    // TT performance_aero respects minimum back angle floor >= 8 deg
    const ttAero = computeBikeFitTargetRanges(
      makeProfile({
        bikeType: 'tt_tri',
        fitGoal: 'performance_aero',
        mobility: makeMobility({ hamstringScore: 100, thoracicShoulderScore: 100 }),
      })
    );
    expect(ttAero.backAngleDeg.min).toBeGreaterThanOrEqual(8);
  });

  it('couples all 4 mobility domains into target ranges and enforces safe closed-hip floor', () => {
    const baseline = computeBikeFitTargetRanges(makeProfile());

    const lowHam = computeBikeFitTargetRanges(
      makeProfile({ mobility: makeMobility({ hamstringScore: 20 }) })
    );
    expect(lowHam.bdcKneeFlexionDeg.min - baseline.bdcKneeFlexionDeg.min).toBeCloseTo(2.5, 1);
    expect(lowHam.backAngleDeg.min - baseline.backAngleDeg.min).toBeCloseTo(3.0, 1);

    const lowHipAero = computeBikeFitTargetRanges(
      makeProfile({
        fitGoal: 'performance_aero',
        mobility: makeMobility({ hipFlexionScore: 20 }),
      })
    );
    const floor = computeSafeClosedHipFloor('road', 20);
    expect(floor.safeMinDeg).toBeCloseTo(56, 1);
    expect(lowHipAero.tdcClosedHipAngleDeg.min).toBeGreaterThanOrEqual(floor.safeMinDeg);

    const lowAnkle = computeBikeFitTargetRanges(
      makeProfile({ mobility: makeMobility({ ankleDorsiScore: 20 }) })
    );
    expect(lowAnkle.bdcAnkleAngleDeg.ideal).toBeGreaterThan(baseline.bdcAnkleAngleDeg.ideal);

    const highThor = computeBikeFitTargetRanges(
      makeProfile({ mobility: makeMobility({ thoracicShoulderScore: 100 }) })
    );
    expect(baseline.backAngleDeg.min - highThor.backAngleDeg.min).toBeCloseTo(2.5, 1);
    expect(highThor.shoulderAngleDeg.max - baseline.shoulderAngleDeg.max).toBeCloseTo(4.0, 1);
  });

  it('scales KOPS tolerance with inseam and derives fallback inseam from height', () => {
    const shortInseam = computeBikeFitTargetRanges(makeProfile({ inseamCm: 72 }));
    const tallInseam = computeBikeFitTargetRanges(makeProfile({ inseamCm: 94 }));
    const shortWidth = shortInseam.kopsOffsetMm.max - shortInseam.kopsOffsetMm.min;
    const tallWidth = tallInseam.kopsOffsetMm.max - tallInseam.kopsOffsetMm.min;
    expect(tallWidth).toBeGreaterThan(shortWidth);

    const longCrank = computeBikeFitTargetRanges(makeProfile({ crankLengthMm: 175 }));
    const shortCrank = computeBikeFitTargetRanges(makeProfile({ crankLengthMm: 165 }));
    expect(longCrank.bdcOpenHipAngleDeg.ideal).toBeGreaterThan(shortCrank.bdcOpenHipAngleDeg.ideal);
    // Longer crank must NOT lower tdcClosedHipAngleDeg.min (so pinched hips are still caught)
    expect(longCrank.tdcClosedHipAngleDeg.min).toBe(shortCrank.tdcClosedHipAngleDeg.min);

    const defaultStore = createDefaultStore();
    const built = buildBikeFitProfileFromRider(defaultStore.riderProfile, {
      inseamCm: Number.NaN,
      riderHeightCm: 180,
    });
    expect(built.inseamCm).toBeCloseTo(84.6, 1);
  });

  it('computes proportional crank length snapped to 2.5 mm increments', () => {
    expect(computeProportionalCrankMm(83)).toBe(167.5);
    expect(computeProportionalCrankMm(75)).toBe(160);
    expect(computeProportionalCrankMm(88)).toBe(175);
  });

  it('triggers Crank-Length Insight across all 3 biomechanical conditions and avoids false positives', () => {
    const roadProfile = makeProfile({ crankLengthMm: 175, inseamCm: 83 });
    const roadTargets = computeBikeFitTargetRanges(roadProfile);

    // Condition 1: Pinched TDC closed hip + >= 170 mm crank
    const pinched = evaluateCrankLengthInsight(
      roadProfile,
      makeMetrics({ tdcClosedHipAngleDeg: 50, tdcMaxKneeFlexionDeg: 112, bdcKneeFlexionDeg: 36 }),
      roadTargets
    );
    expect(pinched.triggered).toBe(true);
    expect(pinched.reasons).toContain('pinched_hip_long_crank');
    expect(pinched.suggestedCrankMm).toBeLessThanOrEqual(167.5);
    expect(pinched.expectedHipOpeningDeg).toBeCloseTo(pinched.crankDeltaMm * 0.45, 1);
    expect(pinched.message).toContain('mm');
    expect(pinched.message).toContain('+');

    // Condition 2: Excessive TDC knee flexion while BDC knee is already at/below max flexion
    const tdcKnee = evaluateCrankLengthInsight(
      makeProfile({ crankLengthMm: 170, inseamCm: 83 }),
      makeMetrics({ tdcClosedHipAngleDeg: 60, tdcMaxKneeFlexionDeg: 117, bdcKneeFlexionDeg: 35 }),
      computeBikeFitTargetRanges(makeProfile({ crankLengthMm: 170 }))
    );
    expect(tdcKnee.triggered).toBe(true);
    expect(tdcKnee.reasons).toContain('excessive_tdc_knee_flexion_at_max_extension');

    // Condition 3: Crank length > 21.5% of inseam (175 mm on 78 cm inseam = 22.44%)
    const longRatioProfile = makeProfile({ crankLengthMm: 175, inseamCm: 78 });
    const longRatio = evaluateCrankLengthInsight(
      longRatioProfile,
      makeMetrics({ tdcClosedHipAngleDeg: 62, tdcMaxKneeFlexionDeg: 110, bdcKneeFlexionDeg: 36 }),
      computeBikeFitTargetRanges(longRatioProfile)
    );
    expect(longRatio.triggered).toBe(true);
    expect(longRatio.reasons).toContain('crank_exceeds_inseam_ratio');
    expect(longRatio.crankToInseamRatio).toBeGreaterThan(0.215);

    // Non-trigger: balanced road rider
    const cleanProfile = makeProfile({ crankLengthMm: 170, inseamCm: 83 });
    const clean = evaluateCrankLengthInsight(
      cleanProfile,
      makeMetrics({ tdcClosedHipAngleDeg: 63, tdcMaxKneeFlexionDeg: 110, bdcKneeFlexionDeg: 35 }),
      computeBikeFitTargetRanges(cleanProfile)
    );
    expect(clean.triggered).toBe(false);
    expect(clean.message).toBeNull();

    // Floor edge case: already at 160 mm crank never suggests < 160 mm
    const minCrankProfile = makeProfile({ crankLengthMm: 160, inseamCm: 70 });
    const minCrank = evaluateCrankLengthInsight(
      minCrankProfile,
      makeMetrics({ tdcClosedHipAngleDeg: 48, tdcMaxKneeFlexionDeg: 118, bdcKneeFlexionDeg: 34 }),
      computeBikeFitTargetRanges(minCrankProfile)
    );
    expect(minCrank.triggered).toBe(false);
    expect(minCrank.suggestedCrankMm).toBe(160);
  });

  it('sanitizes NaN and out-of-range mobility scores inside buildBikeFitProfileFromRider', () => {
    const defaultStore = createDefaultStore();
    const built = buildBikeFitProfileFromRider(defaultStore.riderProfile, {
      mobility: makeMobility({
        overallScore: Number.NaN,
        hamstringScore: -25,
        hipFlexionScore: 180,
        ankleDorsiScore: Number.POSITIVE_INFINITY,
        thoracicShoulderScore: 42.6,
      }),
    });

    expect(built.mobility.overallScore).toBe(60);
    expect(built.mobility.tier).toBe('moderate');
    expect(built.mobility.hamstringScore).toBe(0);
    expect(built.mobility.hipFlexionScore).toBe(100);
    expect(built.mobility.ankleDorsiScore).toBe(60);
    expect(built.mobility.thoracicShoulderScore).toBe(43);
  });
});
