import { describe, expect, it } from 'vitest';
import type {
  BikeFitMetrics,
  BikeFitProfile,
  BikeFitSession,
  MobilityProfile,
} from '../../src/types/biomechanics';
import {
  createDefaultStore,
  exportStoreJson,
  importStoreJson,
  isValidGymBikeAngleProfile,
  upsertGymBikeTarget,
} from '../../src/engine/storage';
import { computeBikeFitTargetRanges } from '../../src/engine/bikeFitTargets';
import {
  buildGymBikeAngleProfile,
  compareBikeFitSessions,
  computeBikeFitScore,
  evaluateBikeFit,
  formatRecommendationBadge,
  sessionToGymBikeAngleProfile,
} from '../../src/engine/bikeFitRecommendations';

function makeMobility(): MobilityProfile {
  return {
    source: 'manual',
    overallScore: 60,
    tier: 'moderate',
    hamstringScore: 60,
    hipFlexionScore: 60,
    ankleDorsiScore: 60,
    thoracicShoulderScore: 60,
    updatedAt: '2026-01-01T00:00:00.000Z',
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
    tdcClosedHipAngleDeg: 62,
    tdcMaxKneeFlexionDeg: 109,
    tdcKneeInternalDeg: 71,
    bdcKneeFlexionDeg: 36,
    bdcKneeInternalDeg: 144,
    bdcOpenHipAngleDeg: 108,
    bdcAnkleAngleDeg: 100,
    ankleRomDeg: 18,
    anklingWarning: false,
    kopsOffsetMm: 0,
    shinAngle3OClockDeg: 18,
    backAngleDeg: 42,
    shoulderAngleDeg: 85,
    elbowAngleDeg: 155,
    hipVerticalRockMm: 5,
    shoulderVerticalBobMm: 3,
    kneeTrackingConsistencyMm: 2,
    comForwardOffsetMm: 95,
    frontWeightPct: 40,
    rearWeightPct: 60,
    mmPerPx: 2.5,
    crankCenterNorm: { x: 0.44, y: 0.72 },
    crankRadiusPx: 68,
    activeSide: 'right',
    facingDir: 1,
    confidence: 'high',
    ...overrides,
  };
}

describe('bikeFitRecommendations', () => {
  it('returns all 4 core priorities IN RANGE and score >= 94 for an ideal balanced fit', () => {
    const profile = makeProfile();
    const targets = computeBikeFitTargetRanges(profile);
    const metrics = makeMetrics();
    const result = evaluateBikeFit(profile, metrics, targets);

    expect(result.recommendations).toHaveLength(4);
    expect(result.recommendations.map((r) => r.priority)).toEqual([1, 2, 3, 4]);
    expect(result.recommendations.every((r) => r.direction === 'in_range')).toBe(true);
    expect(result.recommendations.every((r) => r.deltaMm === 0)).toBe(true);
    expect(result.recommendations.every((r) => r.status === 'green')).toBe(true);
    expect(result.priority1Blocked).toBe(false);
    expect(result.inRangeCount).toBe(4);
    expect(result.overallScore).toBeGreaterThanOrEqual(94);
    expect(formatRecommendationBadge(result.recommendations[0])).toBe('IN RANGE');
  });

  it('orders Priority 1 raise -> P4 shorten + P5 Crank Insight and flags Priority 1 blocking', () => {
    const profile = makeProfile({ crankLengthMm: 175 });
    const targets = computeBikeFitTargetRanges(profile);
    const metrics = makeMetrics({
      bdcKneeFlexionDeg: 47,
      bdcKneeInternalDeg: 133,
      tdcClosedHipAngleDeg: 47,
      tdcMaxKneeFlexionDeg: 119,
      kopsOffsetMm: -25,
      backAngleDeg: 34,
      shoulderAngleDeg: 112,
      elbowAngleDeg: 176,
    });

    const result = evaluateBikeFit(profile, metrics, targets);
    expect(result.recommendations).toHaveLength(5);
    expect(result.priority1Blocked).toBe(true);

    const [p1, p2, p3, p4, p5] = result.recommendations;
    expect(p1.target).toBe('saddle_height');
    expect(p1.direction).toBe('raise');
    expect(p1.deltaMm).toBeGreaterThanOrEqual(15);
    expect(p1.deltaMm).toBeLessThanOrEqual(25);
    expect(p1.status).toBe('red');
    expect(p1.blockedByPriority1).toBe(false);

    expect(p2.direction).toBe('move_forward');
    expect(p2.blockedByPriority1).toBe(true);
    expect(p3.direction).toBe('raise');
    expect(p3.blockedByPriority1).toBe(true);
    expect(p4.direction).toBe('shorten');
    expect(p4.deltaMm).toBeGreaterThanOrEqual(20);
    expect(p4.deltaMm).toBeLessThanOrEqual(30);
    expect(p4.status).toBe('red');
    expect(p4.blockedByPriority1).toBe(true);

    expect(p5.priority).toBe(5);
    expect(p5.target).toBe('crank_length');
    expect(p5.direction).toBe('shorter_cranks');
    expect(p5.deltaMm).toBeGreaterThan(0);
    expect(result.overallScore).toBeLessThan(75);
  });

  it('detects saddle too high via BDC knee extension OR excessive pelvic rocking', () => {
    const profile = makeProfile();
    const targets = computeBikeFitTargetRanges(profile);

    const highSaddle = evaluateBikeFit(
      profile,
      makeMetrics({
        bdcKneeFlexionDeg: 19,
        bdcKneeInternalDeg: 161,
        hipVerticalRockMm: 24,
        bdcAnkleAngleDeg: 118,
        anklingWarning: true,
      }),
      targets
    );
    expect(highSaddle.recommendations[0].direction).toBe('lower');
    expect(highSaddle.recommendations[0].deltaMm).toBeGreaterThanOrEqual(15);
    expect(highSaddle.recommendations[0].deltaMm).toBeLessThanOrEqual(25);
    expect(highSaddle.recommendations[0].status).toBe('red');
    expect(highSaddle.recommendations[0].summary.toLowerCase()).toContain('rocking');

    // Barely in range BDC knee flexion (33.5 >= 32) BUT excessive hip rock (21 mm) still triggers lower
    const rockingEdge = evaluateBikeFit(
      profile,
      makeMetrics({
        bdcKneeFlexionDeg: 33.5,
        bdcKneeInternalDeg: 146.5,
        hipVerticalRockMm: 21,
      }),
      targets
    );
    expect(rockingEdge.recommendations[0].direction).toBe('lower');
    expect(formatRecommendationBadge(rockingEdge.recommendations[0])).toContain('LOWER -');
  });

  it('handles Priority 2 fore-aft coupling, Priority 3 hip-pinch guard, and Priority 4 locked-elbow guard', () => {
    const profile = makeProfile();
    const targets = computeBikeFitTargetRanges(profile);

    // KOPS aft -> move_forward with height coupling note
    const aft = evaluateBikeFit(profile, makeMetrics({ kopsOffsetMm: -28 }), targets);
    expect(aft.recommendations[1].direction).toBe('move_forward');
    expect(aft.recommendations[1].couplingNote).toContain('3 mm');

    // KOPS ahead -> move_back
    const fwd = evaluateBikeFit(profile, makeMetrics({ kopsOffsetMm: 30 }), targets);
    expect(fwd.recommendations[1].direction).toBe('move_back');

    // Pinched hip with neutral KOPS -> move_forward
    const pinchedNeutral = evaluateBikeFit(
      profile,
      makeMetrics({ kopsOffsetMm: -5, tdcClosedHipAngleDeg: 50 }),
      targets
    );
    expect(pinchedNeutral.recommendations[1].direction).toBe('move_forward');

    // Upright back (54 deg) with open hip -> lower stack in 5 mm increments
    const uprightOpen = evaluateBikeFit(
      profile,
      makeMetrics({ backAngleDeg: 54, tdcClosedHipAngleDeg: 65 }),
      targets
    );
    expect(uprightOpen.recommendations[2].direction).toBe('lower');
    expect(uprightOpen.recommendations[2].deltaMm % 5).toBe(0);

    // Upright back (52 deg) WITH pinched hip (50 deg) -> MUST NOT recommend lowering stack!
    const uprightPinched = evaluateBikeFit(
      profile,
      makeMetrics({ backAngleDeg: 52, tdcClosedHipAngleDeg: 50 }),
      targets
    );
    expect(uprightPinched.recommendations[2].direction).not.toBe('lower');

    // Road rider with in-range shoulder (88 deg) but locked elbows (172 deg) -> shorten
    const lockedRoad = evaluateBikeFit(
      profile,
      makeMetrics({ shoulderAngleDeg: 88, elbowAngleDeg: 172 }),
      targets
    );
    expect(lockedRoad.recommendations[3].direction).toBe('shorten');
    expect(lockedRoad.recommendations[3].deltaMm).toBeGreaterThanOrEqual(10);

    // TT rider with 95 deg elbows does NOT trigger road locked-elbow rule
    const ttProfile = makeProfile({ bikeType: 'tt_tri' });
    const ttTargets = computeBikeFitTargetRanges(ttProfile);
    const ttRes = evaluateBikeFit(
      ttProfile,
      makeMetrics({
        bdcKneeFlexionDeg: 34,
        tdcClosedHipAngleDeg: 52,
        kopsOffsetMm: 40,
        backAngleDeg: 18,
        shoulderAngleDeg: 89,
        elbowAngleDeg: 95,
      }),
      ttTargets
    );
    expect(ttRes.recommendations[3].direction).toBe('in_range');
  });

  it('builds valid GymBikeAngleProfile passing storage validation and JSON round-trip', () => {
    for (const bikeType of ['road', 'gravel', 'tt_tri'] as const) {
      const profile = makeProfile({ bikeType });
      const targets = computeBikeFitTargetRanges(profile);
      const gymProfile = buildGymBikeAngleProfile(
        {
          id: `fit_${bikeType}_test`,
          sourceSessionId: `sess_${bikeType}`,
          label: `My ${bikeType} Fit`,
          profile,
          targets,
          measuredShinAngleDeg: 17.5,
        },
        '2026-06-01T12:00:00.000Z'
      );

      expect(isValidGymBikeAngleProfile(gymProfile)).toBe(true);

      const store = upsertGymBikeTarget(createDefaultStore(), gymProfile, true);
      expect(store.activeMirrorTargetId).toBe(gymProfile.id);

      const json = exportStoreJson(store);
      const imported = importStoreJson(json, createDefaultStore(), 'replace');
      expect(imported.ok).toBe(true);
      if (imported.ok) {
        expect(imported.store.activeMirrorTargetId).toBe(gymProfile.id);
        expect(imported.store.gymBikeTargets.some((t) => t.id === gymProfile.id)).toBe(true);
      }
    }
  });

  it('compares Before and After sessions with accurate deltas and trend classification', () => {
    const profile = makeProfile();
    const targets = computeBikeFitTargetRanges(profile);

    const beforeMetrics = makeMetrics({
      bdcKneeFlexionDeg: 47,
      bdcKneeInternalDeg: 133,
      kopsOffsetMm: -24,
      backAngleDeg: 34,
    });
    const afterMetrics = makeMetrics({
      bdcKneeFlexionDeg: 36,
      bdcKneeInternalDeg: 144,
      kopsOffsetMm: 2,
      backAngleDeg: 42,
    });

    const beforeEval = evaluateBikeFit(profile, beforeMetrics, targets);
    const afterEval = evaluateBikeFit(profile, afterMetrics, targets);

    const beforeSession: BikeFitSession = {
      id: 'fit_before',
      name: 'Before Adjustment',
      createdAt: '2026-06-01T10:00:00.000Z',
      profile,
      captureSource: 'demo',
      revolutionsAnalyzed: 5,
      cadenceRpm: 88,
      metrics: beforeMetrics,
      targetRanges: targets,
      recommendations: beforeEval.recommendations,
      crankInsight: beforeEval.crankInsight.message,
      overallScore: computeBikeFitScore(beforeMetrics, targets),
    };

    const afterSession: BikeFitSession = {
      id: 'fit_after',
      name: 'After Adjustment',
      createdAt: '2026-06-01T10:30:00.000Z',
      profile,
      captureSource: 'demo',
      revolutionsAnalyzed: 5,
      cadenceRpm: 88,
      metrics: afterMetrics,
      targetRanges: targets,
      recommendations: afterEval.recommendations,
      crankInsight: afterEval.crankInsight.message,
      overallScore: computeBikeFitScore(afterMetrics, targets),
    };

    const cmp = compareBikeFitSessions(beforeSession, afterSession);
    expect(cmp.scoreDelta).toBeGreaterThan(15);
    expect(cmp.improvedCount).toBeGreaterThanOrEqual(3);

    const bdcRow = cmp.rows.find((r) => r.key === 'bdcKneeFlexionDeg');
    expect(bdcRow).toBeDefined();
    expect(bdcRow?.delta).toBeCloseTo(-11, 1);
    expect(bdcRow?.trend).toBe('moved_into_range');

    const gymFromSession = sessionToGymBikeAngleProfile(afterSession);
    expect(isValidGymBikeAngleProfile(gymFromSession)).toBe(true);
    expect(gymFromSession.sourceSessionId).toBe(afterSession.id);
  });

  it('guards non-finite overallScore and treats equidistant ties as unchanged in compareBikeFitSessions', () => {
    const profile = makeProfile();
    const targets = computeBikeFitTargetRanges(profile);
    // Road balanced bdcKneeFlexionDeg target is { min: 32, max: 40, ideal: 36 }
    const beforeMetrics = makeMetrics({ bdcKneeFlexionDeg: 34, bdcKneeInternalDeg: 146 });
    const afterMetrics = makeMetrics({ bdcKneeFlexionDeg: 38, bdcKneeInternalDeg: 142 });

    const beforeEval = evaluateBikeFit(profile, beforeMetrics, targets);
    const afterEval = evaluateBikeFit(profile, afterMetrics, targets);

    const beforeSession: BikeFitSession = {
      id: 'fit_nan_before',
      name: 'NaN Score Before',
      createdAt: '2026-06-01T10:00:00.000Z',
      profile,
      captureSource: 'demo',
      revolutionsAnalyzed: 5,
      cadenceRpm: 88,
      metrics: beforeMetrics,
      targetRanges: targets,
      recommendations: beforeEval.recommendations,
      crankInsight: null,
      overallScore: Number.NaN,
    };

    const afterSession: BikeFitSession = {
      id: 'fit_inf_after',
      name: 'Inf Score After',
      createdAt: '2026-06-01T10:30:00.000Z',
      profile,
      captureSource: 'demo',
      revolutionsAnalyzed: 5,
      cadenceRpm: 88,
      metrics: afterMetrics,
      targetRanges: targets,
      recommendations: afterEval.recommendations,
      crankInsight: null,
      overallScore: Number.POSITIVE_INFINITY,
    };

    const cmp = compareBikeFitSessions(beforeSession, afterSession);
    expect(Number.isFinite(cmp.scoreDelta)).toBe(true);
    expect(cmp.scoreDelta).toBe(0);

    const bdcRow = cmp.rows.find((r) => r.key === 'bdcKneeFlexionDeg');
    expect(bdcRow).toBeDefined();
    expect(bdcRow?.trend).toBe('unchanged');
    expect(cmp.worsenedCount).toBe(0);
  });
});
