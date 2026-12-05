import { describe, expect, it } from 'vitest';
import type { ExerciseId, Landmark2D } from '../../src/types/biomechanics';
import {
  EXERCISE_CONFIGS,
  EXERCISE_LIST,
  computeGymFrameAngles,
  computeWeightedRepScore,
  evaluateBikeAngleMirror,
  evaluateFrameHealth,
  getExerciseConfig,
  rangeScore,
} from '../../src/engine/exerciseRules';
import {
  generateBikeMirrorDemoFrame,
  generateDemoAnalyzedSession,
  generateDemoPoseFrame,
} from '../../src/engine/gymDemoEngine';
import {
  AnthropometricSegmentTracker,
  solveGhostSkeleton,
} from '../../src/engine/ghostSolver';
import { createDefaultGymBikeTargets } from '../../src/engine/storage';
import { POSE_LANDMARKS, angle2D } from '../../src/engine/geometry';

describe('exerciseRules & gymDemoEngine', () => {
  it('defines complete configurations for all 8 ExerciseIds', () => {
    expect(EXERCISE_LIST).toHaveLength(8);
    const expected: ExerciseId[] = [
      'rdl',
      'squat_back',
      'squat_goblet',
      'split_squat',
      'step_up',
      'leg_press',
      'ohp_front',
      'ohp_side',
    ];
    for (const id of expected) {
      const cfg = getExerciseConfig(id);
      expect(cfg.id).toBe(id);
      expect(cfg.name.length).toBeGreaterThan(2);
      expect(cfg.view).toBe(id === 'ohp_front' ? 'front' : 'side');
      expect(cfg.concentricFirst).toBe(
        id === 'step_up' || id === 'ohp_front' || id === 'ohp_side'
      );
      expect(EXERCISE_CONFIGS[id]).toBe(cfg);
    }
  });

  it('detects exactly 5 reps with strong scores and ~14-16% VL% across ALL 8 exercises', () => {
    for (const exId of EXERCISE_LIST) {
      const session = generateDemoAnalyzedSession(exId, {
        totalReps: 5,
        injectFault: false,
        sampleFps: 20,
      });

      expect(session.reps.length, `${exId} rep count`).toBe(5);
      expect(session.reps.map((r) => r.repNumber)).toEqual([1, 2, 3, 4, 5]);
      expect(session.summary.totalReps).toBe(5);
      expect(session.summary.whatYouDoWell.length).toBeGreaterThanOrEqual(1);
      expect(session.summary.velocityLossPct, `${exId} VL%`).toBeGreaterThanOrEqual(10);
      expect(session.summary.velocityLossPct, `${exId} VL%`).toBeLessThanOrEqual(20);

      for (const rep of session.reps) {
        expect(Number.isInteger(rep.score)).toBe(true);
        expect(rep.score).toBeGreaterThanOrEqual(0);
        expect(rep.score).toBeLessThanOrEqual(100);
        expect(rep.eccentricSec).toBeGreaterThan(0.5);
        expect(rep.concentricSec).toBeGreaterThan(0.3);
        expect(rep.primaryAngleTopDeg).toBeGreaterThan(rep.primaryAngleBottomDeg);
      }

      // First 3 fresh reps score high (>=80)
      for (const freshRep of session.reps.slice(0, 3)) {
        expect(freshRep.score, `${exId} rep ${freshRep.repNumber} score`).toBeGreaterThanOrEqual(80);
      }
    }
  });

  it('handles concentric-first phase order for step_up, ohp_front, and ohp_side', () => {
    const conFirst: ExerciseId[] = ['step_up', 'ohp_front', 'ohp_side'];
    for (const exId of conFirst) {
      const session = generateDemoAnalyzedSession(exId, { totalReps: 5, sampleFps: 20 });
      expect(session.reps.length).toBe(5);
      const firstConIdx = session.frames.findIndex((f) => f.phase === 'concentric');
      const firstEccIdx = session.frames.findIndex((f) => f.phase === 'eccentric');
      expect(firstConIdx).toBeGreaterThan(-1);
      expect(firstEccIdx).toBeGreaterThan(firstConIdx);
      for (const rep of session.reps) {
        expect(rep.primaryAngleTopDeg).toBeGreaterThan(rep.primaryAngleBottomDeg);
      }
    }
  });

  it('computes exact rangeScore boundaries and weighted 0.35/0.30/0.20/0.15 rep score', () => {
    expect(rangeScore(70, [70, 100], 20)).toBe(100);
    expect(rangeScore(100, [70, 100], 20)).toBe(100);
    expect(rangeScore(85, [70, 100], 20)).toBe(100);
    expect(rangeScore(60, [70, 100], 20)).toBe(50);
    expect(rangeScore(50, [70, 100], 20)).toBe(0);
    expect(rangeScore(140, [70, 100], 20)).toBe(0);

    const weighted = computeWeightedRepScore({
      rom: 100,
      alignment: 80,
      path: 60,
      control: 100,
    });
    expect(weighted).toBe(86);
    expect(
      computeWeightedRepScore({ rom: 150, alignment: 120, path: 100, control: 100 })
    ).toBe(100);
    expect(computeWeightedRepScore({ rom: -10, alignment: -5, path: 0, control: 0 })).toBe(0);
  });

  it('triggers RED segment alerts, faults, and lower scores under injectFault across key exercises', () => {
    const faultCases: ExerciseId[] = ['rdl', 'leg_press', 'ohp_front', 'ohp_side'];
    for (const exId of faultCases) {
      const clean = generateDemoAnalyzedSession(exId, { totalReps: 5, injectFault: false });
      const faulty = generateDemoAnalyzedSession(exId, { totalReps: 5, injectFault: true });

      expect(faulty.reps.length).toBe(5);
      const hasRedSegment = faulty.frames.some((f) =>
        Object.values(f.segmentStatuses).some((st) => st === 'red')
      );
      expect(hasRedSegment, `${exId} should have RED segment`).toBe(true);
      expect(faulty.reps.some((r) => r.faults.length > 0)).toBe(true);
      expect(faulty.reps.some((r) => r.status === 'red')).toBe(true);
      expect(faulty.summary.whatToImprove.length).toBeGreaterThanOrEqual(1);
      expect(faulty.summary.overallScore).toBeLessThan(clean.summary.overallScore - 10);

      if (exId === 'leg_press') {
        expect(
          faulty.reps.some((r) => r.faults.some((f) => /hyperextension/i.test(f)))
        ).toBe(true);
        // -40 ROM penalty sharply reduces ROM sub-score
        expect(faulty.reps[0].subScores.rom).toBeLessThanOrEqual(60);
      }
    }
  });

  it('preserves facing-direction invariance under horizontal mirroring (x -> 1 - x)', () => {
    for (const exId of ['rdl', 'squat_back'] as const) {
      const frameR = generateDemoPoseFrame(exId, 2.0, { facingDir: 1, frameWidth: 720, frameHeight: 1280 });
      const mirroredLandmarks: Landmark2D[] = frameR.landmarks.map((lm) => ({
        ...lm,
        x: 1 - lm.x,
      }));
      const anglesR = computeGymFrameAngles(frameR.landmarks, 720, 1280, {
        side: 'right',
        cmPerPx: 0.2,
      });
      const anglesM = computeGymFrameAngles(mirroredLandmarks, 720, 1280, {
        side: 'right',
        cmPerPx: 0.2,
      });

      expect(Math.abs((anglesR.hipDeg ?? 0) - (anglesM.hipDeg ?? 0))).toBeLessThan(0.5);
      expect(Math.abs((anglesR.kneeDeg ?? 0) - (anglesM.kneeDeg ?? 0))).toBeLessThan(0.5);
      expect(
        Math.abs((anglesR.torsoFromVerticalDeg ?? 0) - (anglesM.torsoFromVerticalDeg ?? 0))
      ).toBeLessThan(0.5);
      expect(
        Math.abs((anglesR.torsoSignedDeg ?? 0) - (anglesM.torsoSignedDeg ?? 0))
      ).toBeLessThan(0.5);
      expect(
        Math.abs((anglesR.shinFromVerticalDeg ?? 0) - (anglesM.shinFromVerticalDeg ?? 0))
      ).toBeLessThan(0.5);
      expect(
        Math.abs((anglesR.plumbDriftCm ?? 0) - (anglesM.plumbDriftCm ?? 0))
      ).toBeLessThan(0.2);
    }
  });

  it('evaluates front OHP bilateral asymmetry, forearm flare, and bar tilt accurately', () => {
    const base = generateDemoPoseFrame('ohp_front', 1.4, {
      injectFault: true,
      frameWidth: 720,
      frameHeight: 1280,
    });
    const angles = computeGymFrameAngles(base.landmarks, 720, 1280, {
      view: 'front',
      cmPerPx: 0.2,
    });
    expect(angles.elbowSymmetryDiffDeg).not.toBeNull();
    expect(angles.elbowSymmetryDiffDeg!).toBeGreaterThan(12);
    expect(angles.barTiltDeg).not.toBeNull();
    expect(angles.barTiltDeg!).toBeGreaterThan(0);
    expect(angles.forearmFlareDeg).not.toBeNull();
    expect(angles.forearmFlareDeg!).toBeGreaterThan(18);

    const health = evaluateFrameHealth('ohp_front', angles, 'top');
    expect(health.overallStatus).toBe('red');
    expect(health.criticalFaults.some((f) => /asymmetry/i.test(f))).toBe(true);
  });

  it('evaluates Bike-Angle Mirror across Road, Gravel, and TT defaults (normal vs fault)', () => {
    const defaults = createDefaultGymBikeTargets();
    for (const profile of defaults) {
      const idealFrame = generateBikeMirrorDemoFrame(profile, 3.0, {
        injectFault: false,
        frameWidth: 720,
        frameHeight: 1280,
      });
      const idealAngles = computeGymFrameAngles(idealFrame.landmarks, 720, 1280, {
        cmPerPx: 0.2,
      });
      const step1 = evaluateBikeAngleMirror(idealAngles, profile, {
        posturePhase: 'bdc',
        prevInZoneHoldSec: 0,
        dtSec: 0.25,
      });
      const step2 = evaluateBikeAngleMirror(idealAngles, profile, {
        posturePhase: 'bdc',
        prevInZoneHoldSec: step1.inZoneHoldSec,
        dtSec: 0.25,
      });

      expect(step1.matchPct, `${profile.id} matchPct`).toBeGreaterThanOrEqual(95);
      expect(step1.allInZone, `${profile.id} allInZone`).toBe(true);
      expect(step1.metrics.every((m) => m.status === 'green' && m.deltaDeg === 0)).toBe(true);
      expect(step2.inZoneHoldSec).toBeCloseTo(0.5, 2);

      // Faulty (+14 deg upright torso deviation)
      const faultFrame = generateBikeMirrorDemoFrame(profile, 3.0, {
        injectFault: true,
        frameWidth: 720,
        frameHeight: 1280,
      });
      const faultAngles = computeGymFrameAngles(faultFrame.landmarks, 720, 1280, {
        cmPerPx: 0.2,
      });
      const faultRes = evaluateBikeAngleMirror(faultAngles, profile, {
        posturePhase: 'bdc',
        prevInZoneHoldSec: step2.inZoneHoldSec,
        dtSec: 0.1,
      });
      const torsoMetric = faultRes.metrics.find((m) => m.key === 'torsoBackAngleDeg');
      expect(torsoMetric?.status).toBe('red');
      expect((torsoMetric?.deltaDeg ?? 0)).toBeGreaterThan(0);
      expect(faultRes.allInZone).toBe(false);
      expect(faultRes.inZoneHoldSec).toBe(0);
      expect(faultRes.matchPct).toBeLessThan(step1.matchPct);
    }
  });

  it('handles occluded, empty, and NaN landmarks safely without throwing or returning NaN', () => {
    const occluded: Landmark2D[] = Array.from({ length: 33 }, () => ({
      x: Number.NaN,
      y: Number.NaN,
      visibility: 0,
    }));
    const a1 = computeGymFrameAngles(occluded, 720, 1280);
    expect(a1.hipDeg).toBeNull();
    expect(a1.kneeDeg).toBeNull();
    expect(a1.elbowDeg).toBeNull();

    const a2 = computeGymFrameAngles([], 0, 0);
    expect(a2.hipDeg).toBeNull();

    const health = evaluateFrameHealth('rdl', a1, 'top');
    expect(health.overallStatus).toBe('green');
  });

  it('solves ghost FK cleanly with mirror invariance for side, leg_press, and front OHP', () => {
    const tracker = new AnthropometricSegmentTracker();
    const frameR = generateDemoPoseFrame('rdl', 2.0, { facingDir: 1 });
    const segs = tracker.update(frameR.landmarks, 720, 1280, 'right', true);

    const ghostR = solveGhostSkeleton({
      exerciseId: 'rdl',
      landmarks: frameR.landmarks,
      frameWidth: 720,
      frameHeight: 1280,
      activeSide: 'right',
      facingDir: 1,
      segments: segs,
      mode: 'track_phase',
      overridePhase01: 0.8,
    });
    const ghostL = solveGhostSkeleton({
      exerciseId: 'rdl',
      landmarks: frameR.landmarks,
      frameWidth: 720,
      frameHeight: 1280,
      activeSide: 'right',
      facingDir: -1,
      segments: segs,
      mode: 'track_phase',
      overridePhase01: 0.8,
    });

    const kneeR = angle2D(ghostR.joints.hip, ghostR.joints.knee, ghostR.joints.ankle, 1, 1);
    const kneeL = angle2D(ghostL.joints.hip, ghostL.joints.knee, ghostL.joints.ankle, 1, 1);
    expect(kneeR).not.toBeNull();
    expect(kneeL).not.toBeNull();
    expect(Math.abs(kneeR! - kneeL!)).toBeLessThan(0.1);

    const ghostOhp = solveGhostSkeleton({
      exerciseId: 'ohp_front',
      landmarks: frameR.landmarks,
      frameWidth: 720,
      frameHeight: 1280,
      activeSide: 'right',
      facingDir: 1,
      segments: segs,
      mode: 'tempo_pacer',
      timeSec: 1.0,
    });
    expect(ghostOhp.view).toBe('front');
    expect(ghostOhp.frontJoints).toBeDefined();
    expect(Number.isFinite(ghostOhp.frontJoints!.leftWrist.y)).toBe(true);
    expect(POSE_LANDMARKS.LEFT_WRIST).toBe(15);
  });

  it('keeps clean ohp_side green with <= 5 cm bar drift while fault ohp_side triggers RED faults (D1)', () => {
    const clean = generateDemoAnalyzedSession('ohp_side', {
      totalReps: 5,
      injectFault: false,
      sampleFps: 20,
    });
    expect(clean.reps).toHaveLength(5);
    expect(clean.summary.verdictStatus).toBe('green');
    expect(clean.summary.overallScore).toBeGreaterThanOrEqual(90);
    for (const rep of clean.reps) {
      expect(rep.subScores.path).toBeGreaterThanOrEqual(85);
      expect(rep.maxPlumbDriftCm).toBeLessThanOrEqual(5);
      expect(rep.status).not.toBe('red');
    }

    const faulty = generateDemoAnalyzedSession('ohp_side', {
      totalReps: 5,
      injectFault: true,
      sampleFps: 20,
    });
    expect(faulty.reps).toHaveLength(5);
    expect(faulty.summary.verdictStatus).toBe('red');
    expect(faulty.reps.some((r) => r.faults.some((f) => /drifting|arch|sway/i.test(f)))).toBe(true);
    expect(faulty.reps.some((r) => r.maxPlumbDriftCm > 7)).toBe(true);
  });

  it('guards solveGhostSkeleton ohp_front against finite-x / NaN-y landmarks with zero NaN outputs (D2)', () => {
    const tracker = new AnthropometricSegmentTracker();
    const nanYLandmarks: Landmark2D[] = Array.from({ length: 33 }, () => ({
      x: 0.5,
      y: Number.NaN,
      z: 0,
      visibility: 0.99,
    }));
    const segs = tracker.update(nanYLandmarks, 720, 1280, 'right', true);
    const ghost = solveGhostSkeleton({
      exerciseId: 'ohp_front',
      landmarks: nanYLandmarks,
      frameWidth: 720,
      frameHeight: 1280,
      activeSide: 'right',
      facingDir: 1,
      segments: segs,
      mode: 'track_phase',
    });

    for (const pt of Object.values(ghost.joints)) {
      expect(Number.isFinite(pt.x)).toBe(true);
      expect(Number.isFinite(pt.y)).toBe(true);
    }
    expect(ghost.frontJoints).toBeDefined();
    for (const pt of Object.values(ghost.frontJoints!)) {
      expect(Number.isFinite(pt.x)).toBe(true);
      expect(Number.isFinite(pt.y)).toBe(true);
    }
  });

  it('achieves allInZone === true and matchPct === 100 in Bike-Angle Mirror TDC mode across Road, Gravel, and TT-Aero (D4)', () => {
    const defaults = createDefaultGymBikeTargets();
    for (const profile of defaults) {
      const tdcFrame = generateBikeMirrorDemoFrame(profile, 3.5, {
        mirrorPosturePhase: 'tdc',
        injectFault: false,
        frameWidth: 720,
        frameHeight: 1280,
      });
      const angles = computeGymFrameAngles(tdcFrame.landmarks, 720, 1280, {
        side: 'right',
        facingDir: 1,
        cmPerPx: 0.2,
      });
      const res = evaluateBikeAngleMirror(angles, profile, { posturePhase: 'tdc' });
      expect(res.allInZone, `${profile.id} TDC allInZone`).toBe(true);
      expect(res.matchPct, `${profile.id} TDC matchPct`).toBe(100);
      expect(res.metrics.every((m) => m.status === 'green' && m.deltaDeg === 0)).toBe(true);

      const faultFrame = generateBikeMirrorDemoFrame(profile, 3.5, {
        mirrorPosturePhase: 'tdc',
        injectFault: true,
        frameWidth: 720,
        frameHeight: 1280,
      });
      const faultAngles = computeGymFrameAngles(faultFrame.landmarks, 720, 1280, {
        side: 'right',
        facingDir: 1,
        cmPerPx: 0.2,
      });
      const faultRes = evaluateBikeAngleMirror(faultAngles, profile, { posturePhase: 'tdc' });
      expect(faultRes.allInZone, `${profile.id} TDC fault allInZone`).toBe(false);
      expect(faultRes.metrics.some((m) => m.status === 'red')).toBe(true);
    }
  });

  it('deduplicates Leg Press hyperextension fault entries per rep', () => {
    const faulty = generateDemoAnalyzedSession('leg_press', {
      totalReps: 3,
      injectFault: true,
      sampleFps: 20,
    });
    expect(faulty.reps.length).toBeGreaterThanOrEqual(3);
    for (const rep of faulty.reps) {
      const hyperFaults = rep.faults.filter((f) => /hyperextension/i.test(f));
      expect(hyperFaults.length).toBe(1);
    }
  });
});
