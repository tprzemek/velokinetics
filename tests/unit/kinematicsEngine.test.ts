import { describe, expect, it } from 'vitest';
import type { GymSeriesPoint, Landmark2D, RepSummary } from '../../src/types/biomechanics';
import {
  CM_PER_PX_MAX,
  CM_PER_PX_MIN,
  GRAVITY_MS2,
  LEG_PRESS_SLED_SIN,
  calibrateCmPerPxFromLandmarks,
  calibrateManualTwoPoint,
  classifyVelocityLossZone,
  computeKinematicDerivatives,
  computeVelocityLossPct,
  downsampleGymSeries,
  enrichRepKinematics,
  getEffectiveMassKg,
  getGravityInclineSin,
} from '../../src/engine/kinematicsEngine';
import { generateDemoPoseFrame, minimumJerk } from '../../src/engine/gymDemoEngine';
import { POSE_LANDMARKS } from '../../src/engine/geometry';
import {
  analyzePoseFramesToSession,
  computeVideoSamplePlan,
  validateVideoFile,
} from '../../src/vision/videoAnalyzer';

function makeStandingLandmarks(options?: {
  earVisibility?: number;
  heelY?: number;
  earY?: number;
  ankleY?: number;
  shoulderY?: number;
}): Landmark2D[] {
  const lms: Landmark2D[] = Array.from({ length: 33 }, () => ({
    x: 0.5,
    y: 0.5,
    visibility: 0.95,
  }));
  const heelY = options?.heelY ?? 0.9;
  const earY = options?.earY ?? 0.1;
  const ankleY = options?.ankleY ?? 0.88;
  const shoulderY = options?.shoulderY ?? 0.2;
  const hipY = 0.52;
  const kneeY = 0.7;

  lms[POSE_LANDMARKS.RIGHT_EAR] = {
    x: 0.5,
    y: earY,
    visibility: options?.earVisibility ?? 0.95,
  };
  lms[POSE_LANDMARKS.RIGHT_SHOULDER] = { x: 0.5, y: shoulderY, visibility: 0.95 };
  lms[POSE_LANDMARKS.RIGHT_HIP] = { x: 0.5, y: hipY, visibility: 0.95 };
  lms[POSE_LANDMARKS.RIGHT_KNEE] = { x: 0.5, y: kneeY, visibility: 0.95 };
  lms[POSE_LANDMARKS.RIGHT_ANKLE] = { x: 0.5, y: ankleY, visibility: 0.95 };
  lms[POSE_LANDMARKS.RIGHT_HEEL] = { x: 0.48, y: heelY, visibility: 0.95 };
  lms[POSE_LANDMARKS.RIGHT_FOOT_INDEX] = { x: 0.56, y: heelY, visibility: 0.95 };
  return lms;
}

function makeRepStub(repNumber: number, mcv: number): RepSummary {
  return {
    repNumber,
    startTimeSec: 0,
    bottomTimeSec: 1.5,
    concentricStartSec: 1.5,
    endTimeSec: 2.5,
    eccentricSec: 1.5,
    concentricSec: 1.0,
    totalTimeSec: 2.5,
    romCm: 50,
    minHeightCm: 40,
    maxHeightCm: 90,
    meanConcentricVelocityMs: mcv,
    peakConcentricVelocityMs: mcv * 1.4,
    meanPowerW: 400,
    peakPowerW: 600,
    primaryAngleBottomDeg: 85,
    primaryAngleTopDeg: 174,
    maxPlumbDriftCm: 2.0,
    score: 92,
    subScores: { rom: 95, alignment: 92, path: 90, control: 90 },
    status: 'green',
    faults: [],
  };
}

describe('kinematicsEngine', () => {
  it('calibrates cmPerPx accurately from upright heel-to-ear (0.936 * H)', () => {
    const lms = makeStandingLandmarks({ heelY: 0.9, earY: 0.1 }); // 800 px on height 1000
    const res = calibrateCmPerPxFromLandmarks([lms], 1000, 1000, 178, 'right');
    expect(res.method).toBe('heel_to_ear');
    expect(res.cmPerPx).toBeCloseTo((0.936 * 178) / 800, 4);
  });

  it('falls back to ankle-to-shoulder (0.778 * H) when ear is occluded and enforces [0.05, 1.5] clamp', () => {
    const lms = makeStandingLandmarks({
      earVisibility: 0,
      ankleY: 0.88,
      shoulderY: 0.2,
    }); // 680 px on height 1000
    const res = calibrateCmPerPxFromLandmarks([lms], 1000, 1000, 178, 'right');
    expect(res.method).toBe('ankle_to_shoulder');
    expect(res.cmPerPx).toBeCloseTo((0.778 * 178) / 680, 4);

    // Extreme huge frame height -> clamps to CM_PER_PX_MIN
    const tinyScale = calibrateCmPerPxFromLandmarks([lms], 1000, 20000, 178, 'right');
    expect(tinyScale.cmPerPx).toBe(CM_PER_PX_MIN);

    // Extreme tiny pixel span -> clamps to CM_PER_PX_MAX
    const hugeScale = calibrateCmPerPxFromLandmarks(
      [makeStandingLandmarks({ heelY: 0.55, earY: 0.5 })],
      1000,
      1000,
      178,
      'right'
    );
    expect(hugeScale.cmPerPx).toBe(CM_PER_PX_MAX);
  });

  it('computes exact manual 2-point calibration and rejects degenerate zero-distance points', () => {
    const cmPerPx = calibrateManualTwoPoint(
      { x: 0.2, y: 0.5 },
      { x: 0.2, y: 0.725 },
      1000,
      1000,
      45
    );
    expect(cmPerPx).toBeCloseTo(0.2, 5);

    const zeroDist = calibrateManualTwoPoint(
      { x: 0.3, y: 0.3 },
      { x: 0.3, y: 0.3 },
      1000,
      1000,
      45
    );
    expect(zeroDist).toBeNull();
  });

  it('computes exact MCV, ROM, and power on an analytical 0.50 m linear upward ramp over 1.0 s', () => {
    const samples = Array.from({ length: 21 }, (_, i) => ({
      timeSec: i * 0.05,
      heightCm: 40 + i * 2.5, // +50 cm over 1.0 s
    }));
    const derived = computeKinematicDerivatives(samples, 'rdl', 72, 60);
    const stubRep: RepSummary = {
      ...makeRepStub(1, 0),
      startTimeSec: 0,
      bottomTimeSec: 0,
      concentricStartSec: 0,
      endTimeSec: 1.0,
      eccentricSec: 0,
      concentricSec: 1.0,
      totalTimeSec: 1.0,
    };
    const enriched = enrichRepKinematics(stubRep, derived, 'rdl', 72, 60);
    const expectedMass = 60 + 0.62 * 72; // 104.64 kg
    const expectedPower = expectedMass * GRAVITY_MS2 * 0.5; // ~513.1 W

    expect(enriched.romCm).toBeCloseTo(50, 1);
    expect(enriched.meanConcentricVelocityMs).toBeCloseTo(0.5, 2);
    expect(Math.abs(enriched.meanPowerW - expectedPower)).toBeLessThan(25);
    expect(enriched.peakPowerW).toBeGreaterThanOrEqual(enriched.meanPowerW);
    expect(enriched.meanPowerW).toBeGreaterThan(0);
  });

  it('computes analytical minimum-jerk bell curve where PCV (~1.125 m/s) > MCV (~0.60 m/s)', () => {
    const samples = Array.from({ length: 41 }, (_, i) => {
      const u = i / 40;
      return {
        timeSec: u,
        heightCm: 30 + 60 * minimumJerk(u),
      };
    });
    const derived = computeKinematicDerivatives(samples, 'squat_back', 72, 70);
    const stubRep: RepSummary = {
      ...makeRepStub(1, 0),
      startTimeSec: 0,
      bottomTimeSec: 0,
      concentricStartSec: 0,
      endTimeSec: 1.0,
      eccentricSec: 0,
      concentricSec: 1.0,
      totalTimeSec: 1.0,
    };
    const enriched = enrichRepKinematics(stubRep, derived, 'squat_back', 72, 70);

    expect(enriched.meanConcentricVelocityMs).toBeCloseTo(0.6, 2);
    expect(enriched.peakConcentricVelocityMs).toBeCloseTo(1.125, 1);
    expect(enriched.peakConcentricVelocityMs).toBeGreaterThan(enriched.meanConcentricVelocityMs);
  });

  it('scales effective mass and 45-degree incline factor accurately for leg_press vs squat_back', () => {
    expect(getEffectiveMassKg('squat_back', 72, 60)).toBeCloseTo(121.92, 2);
    expect(getEffectiveMassKg('leg_press', 72, 60)).toBeCloseTo(70.8, 2);
    expect(getGravityInclineSin('leg_press')).toBeCloseTo(LEG_PRESS_SLED_SIN, 5);
    expect(getGravityInclineSin('squat_back')).toBe(1.0);

    const ramp = Array.from({ length: 21 }, (_, i) => ({
      timeSec: i * 0.05,
      heightCm: i * 2.5,
    }));
    const lp = computeKinematicDerivatives(ramp, 'leg_press', 72, 60);
    const sq = computeKinematicDerivatives(ramp, 'squat_back', 72, 60);
    expect(lp[10].powerW).toBeGreaterThan(0);
    expect(lp[10].powerW).toBeLessThan(sq[10].powerW);
  });

  it('computes Velocity Loss % and fatigue zone classifications accurately', () => {
    const reps = [0.8, 0.76, 0.72, 0.68, 0.64].map((v, idx) => makeRepStub(idx + 1, v));
    expect(computeVelocityLossPct(reps)).toBeCloseTo(20.0, 4);
    expect(computeVelocityLossPct([makeRepStub(1, 0.8)])).toBe(0);
    expect(computeVelocityLossPct([makeRepStub(1, 0.6), makeRepStub(2, 0.7)])).toBe(0);
    expect(computeVelocityLossPct([])).toBe(0);

    expect(classifyVelocityLossZone(5).status).toBe('green');
    expect(classifyVelocityLossZone(16).status).toBe('green');
    expect(classifyVelocityLossZone(25).status).toBe('yellow');
    expect(classifyVelocityLossZone(35).status).toBe('red');
  });

  it('downsamples long series to <= 120 points preserving exact endpoints', () => {
    const raw: GymSeriesPoint[] = Array.from({ length: 370 }, (_, i) => ({
      t: i * 0.05,
      hCm: 50 + Math.sin(i / 10) * 25,
      vMs: Math.cos(i / 10) * 0.5,
      hipDeg: 120,
      kneeDeg: 130,
      torsoDeg: 25,
      shinDeg: 12,
      phase: 'concentric',
    }));
    const ds = downsampleGymSeries(raw, 120);
    expect(ds.length).toBeLessThanOrEqual(120);
    expect(ds[0].t).toBe(raw[0].t);
    expect(ds[ds.length - 1].t).toBe(raw[raw.length - 1].t);
    expect(ds.every((p) => Number.isFinite(p.hCm) && Number.isFinite(p.vMs))).toBe(true);
  });

  it('guards against dt=0, NaN heights, and extreme acceleration spikes', () => {
    const badSamples = [
      { timeSec: 0, heightCm: 10 },
      { timeSec: 0, heightCm: Number.NaN },
      { timeSec: 0.001, heightCm: 500 },
    ];
    const out = computeKinematicDerivatives(badSamples, 'rdl', 72, 0);
    for (const s of out) {
      expect(Number.isFinite(s.velocityMs)).toBe(true);
      expect(Number.isFinite(s.accelerationMs2)).toBe(true);
      expect(s.accelerationMs2).toBeGreaterThanOrEqual(-15);
      expect(s.accelerationMs2).toBeLessThanOrEqual(20);
      expect(Number.isFinite(s.powerW)).toBe(true);
      expect(s.powerW).toBeGreaterThanOrEqual(0);
    }
  });

  it('sanitizes NaN frame timestamps in analyzePoseFramesToSession without leaking NaN (D3)', () => {
    const baseFrames = Array.from({ length: 12 }, (_, i) =>
      generateDemoPoseFrame('rdl', i * 0.05, { frameWidth: 720, frameHeight: 1280 })
    );
    const hostileFrames = baseFrames.map((pf, idx) =>
      idx === 0 || idx === 3 || idx === 7
        ? { ...pf, timestampMs: Number.NaN }
        : pf
    );

    const session = analyzePoseFramesToSession(hostileFrames, {
      exerciseId: 'rdl',
      calibration: {
        heightCm: 178,
        bodyWeightKg: 72,
        externalLoadKg: 60,
        mode: 'auto',
      },
    });

    expect(session.frames).toHaveLength(hostileFrames.length);
    for (const f of session.frames) {
      expect(Number.isFinite(f.timestampMs)).toBe(true);
      expect(Number.isFinite(f.timeSec)).toBe(true);
      expect(f.timeSec).toBeGreaterThanOrEqual(0);
    }
    expect(Number.isFinite(session.durationSec)).toBe(true);
    expect(session.durationSec).toBeGreaterThan(0);
  });

  it('caps computeVideoSamplePlan to <= 600 frames and validates video files cleanly', () => {
    for (const durationSec of [10, 45, 120, 600]) {
      const plan = computeVideoSamplePlan(durationSec);
      expect(plan.frameCount).toBeLessThanOrEqual(600);
      expect(plan.frameCount).toBeGreaterThan(0);
      expect(plan.timestampsSec.length).toBe(plan.frameCount);
      expect(plan.sampleFps).toBeGreaterThan(0);
    }

    const okFile = new File([new Uint8Array(1024)], 'squat.mp4', { type: 'video/mp4' });
    expect(validateVideoFile(okFile).ok).toBe(true);

    const emptyFile = new File([], 'empty.mp4', { type: 'video/mp4' });
    expect(validateVideoFile(emptyFile).ok).toBe(false);

    const badMimeFile = new File([new Uint8Array(64)], 'notes.txt', { type: 'text/plain' });
    expect(validateVideoFile(badMimeFile).ok).toBe(false);
  });
});
