import { describe, expect, it } from 'vitest';
import {
  AERO_PRESET_LIST,
  AERO_PRESETS,
  BSA_REF_M2,
  computeAeroTelemetry,
  computeCd,
  computeDistanceSavingsForCda,
  computeDuBoisBSA,
  computePowerAtSpeed,
  computeSpeedComparisonTable,
  evaluateAeroPosition,
  formatTimeSaved,
  solveSpeedForPower,
  torsoAngleToStackDropMm,
} from '../../src/engine/aeroPhysics';
import type { AeroEnvironmentParams, AeroSimParams } from '../../src/types/biomechanics';

const BENCHMARK_ENV: AeroEnvironmentParams = {
  speedKmh: 40,
  airDensityKgM3: 1.225,
  crr: 0.004,
  riderMassKg: 70,
  bikeMassKg: 8,
  riderHeightCm: 178,
  drivetrainEfficiency: 1.0,
};

describe('aeroPhysics — Du Bois BSA, 6 verified presets, 7 What-If sliders & cubic solver', () => {
  it('scales frontal area via Du Bois BSA (kBsa === 1.0 at 178 cm / 70 kg) without altering Cd', () => {
    expect(computeDuBoisBSA(178, 70) / BSA_REF_M2).toBeCloseTo(1.0, 8);

    const smallRider = evaluateAeroPosition(AERO_PRESETS.tt_baseline.params, {
      ...BENCHMARK_ENV,
      riderHeightCm: 165,
      riderMassKg: 58,
    });
    const refRider = evaluateAeroPosition(AERO_PRESETS.tt_baseline.params, BENCHMARK_ENV);
    const tallRider = evaluateAeroPosition(AERO_PRESETS.tt_baseline.params, {
      ...BENCHMARK_ENV,
      riderHeightCm: 192,
      riderMassKg: 86,
    });

    expect(smallRider.frontalAreaM2).toBeLessThan(refRider.frontalAreaM2);
    expect(refRider.frontalAreaM2).toBeLessThan(tallRider.frontalAreaM2);
    expect(smallRider.cd).toBeCloseTo(refRider.cd, 8);
    expect(tallRider.cd).toBeCloseTo(refRider.cd, 8);
  });

  it('matches all 6 verified benchmark presets (A, Cd, CdA, P@40 km/h) and strictly decreases CdA', () => {
    const expected: Record<
      keyof typeof AERO_PRESETS,
      { a: number; cd: number; cda: number; powerW: number }
    > = {
      endurance_hoods: { a: 0.4401, cd: 0.8776, cda: 0.3863, powerW: 358.5 },
      road_race_hoods: { a: 0.4193, cd: 0.7979, cda: 0.3346, powerW: 315.1 },
      road_aero_drops: { a: 0.389, cd: 0.7743, cda: 0.3012, powerW: 287.1 },
      tt_baseline: { a: 0.354, cd: 0.7681, cda: 0.2719, powerW: 262.5 },
      tt_optimized: { a: 0.3104, cd: 0.6702, cda: 0.2081, powerW: 208.8 },
      pro_tt_tunnel: { a: 0.2938, cd: 0.6444, cda: 0.1893, powerW: 193.1 },
    };

    let prevCda = Infinity;
    for (const preset of AERO_PRESET_LIST) {
      const tel = computeAeroTelemetry(preset.params, preset.params, BENCHMARK_ENV);
      const exp = expected[preset.id];

      expect(tel.frontalAreaM2).toBeCloseTo(exp.a, 3);
      expect(tel.cd).toBeCloseTo(exp.cd, 3);
      expect(tel.cdaM2).toBeCloseTo(exp.cda, 3);
      expect(tel.totalPowerW).toBeCloseTo(exp.powerW, 0);
      expect(tel.deltaCdaM2).toBeCloseTo(0, 8);
      expect(tel.wattsSaved).toBeCloseTo(0, 8);
      expect(tel.cdaM2).toBeLessThan(prevCda);
      prevCda = tel.cdaM2;
    }
  });

  it('responds monotonically and physically across all 7 What-If slider parameters', () => {
    const base: AeroSimParams = { ...AERO_PRESETS.tt_baseline.params };

    // 1. Torso angle lower -> lower A & CdA
    const lowerTorso = evaluateAeroPosition({ ...base, torsoAngleDeg: 10 }, BENCHMARK_ENV);
    const higherTorso = evaluateAeroPosition({ ...base, torsoAngleDeg: 30 }, BENCHMARK_ENV);
    expect(lowerTorso.frontalAreaM2).toBeLessThan(higherTorso.frontalAreaM2);
    expect(lowerTorso.cdaM2).toBeLessThan(higherTorso.cdaM2);

    // 2. Reach longer -> slightly lower A & Cd
    const shortReach = evaluateAeroPosition({ ...base, reachDeltaMm: -20 }, BENCHMARK_ENV);
    const longReach = evaluateAeroPosition({ ...base, reachDeltaMm: 30 }, BENCHMARK_ENV);
    expect(longReach.frontalAreaM2).toBeLessThan(shortReach.frontalAreaM2);
    expect(longReach.cd).toBeLessThan(shortReach.cd);

    // 3. Bar / pad width narrower -> lower A & CdA
    const narrowBar = evaluateAeroPosition({ ...base, barWidthCm: 22 }, BENCHMARK_ENV);
    const wideBar = evaluateAeroPosition({ ...base, barWidthCm: 42 }, BENCHMARK_ENV);
    expect(narrowBar.frontalAreaM2).toBeLessThan(wideBar.frontalAreaM2);
    expect(narrowBar.cdaM2).toBeLessThan(wideBar.cdaM2);

    // 4. Forearm tilt Gaussian sweet spot peaks (lowest Cd) at +16 deg vs 0 deg and +25 deg
    const cdFlat = computeCd({ ...base, forearmTiltDeg: 0 });
    const cdSweet = computeCd({ ...base, forearmTiltDeg: 16 });
    const cdExtreme = computeCd({ ...base, forearmTiltDeg: 25 });
    expect(cdSweet).toBeLessThan(cdFlat);
    expect(cdSweet).toBeLessThan(cdExtreme);

    // 5. Head tuck higher -> lower A & Cd
    const lowTuck = evaluateAeroPosition({ ...base, headTuckPct: 10 }, BENCHMARK_ENV);
    const highTuck = evaluateAeroPosition({ ...base, headTuckPct: 90 }, BENCHMARK_ENV);
    expect(highTuck.frontalAreaM2).toBeLessThan(lowTuck.frontalAreaM2);
    expect(highTuck.cd).toBeLessThan(lowTuck.cd);

    // 6. Helmet profile ordering
    const cdVented = computeCd({ ...base, helmetType: 'road_vented' });
    const cdAeroRoad = computeCd({ ...base, helmetType: 'aero_road' });
    const cdTtTail = computeCd({ ...base, helmetType: 'tt_tail' });
    expect(cdTtTail).toBeLessThan(cdAeroRoad);
    expect(cdAeroRoad).toBeLessThan(cdVented);

    // 7. Kit drag tier ordering
    const cdClub = computeCd({ ...base, kitTier: 'club_jersey' });
    const cdRace = computeCd({ ...base, kitTier: 'race_jersey' });
    const cdSkin = computeCd({ ...base, kitTier: 'aero_skinsuit' });
    const cdRib = computeCd({ ...base, kitTier: 'pro_ribbed_suit' });
    expect(cdRib).toBeLessThan(cdSkin);
    expect(cdSkin).toBeLessThan(cdRace);
    expect(cdRace).toBeLessThan(cdClub);
  });

  it('anchors simulator frontal area to measured A while preserving A/B deltas', () => {
    const baseAnchored: AeroSimParams = {
      ...AERO_PRESETS.road_race_hoods.params,
      anchorMeasuredAreaM2: 0.365,
    };
    const sameTel = computeAeroTelemetry(baseAnchored, baseAnchored, BENCHMARK_ENV);
    expect(sameTel.frontalAreaM2).toBeCloseTo(0.365, 4);
    expect(sameTel.deltaCdaM2).toBeCloseTo(0, 6);
    expect(sameTel.wattsSaved).toBeCloseTo(0, 6);

    const optAnchored: AeroSimParams = {
      ...AERO_PRESETS.road_aero_drops.params,
      anchorMeasuredAreaM2: 0.365,
    };
    const optTel = computeAeroTelemetry(optAnchored, baseAnchored, BENCHMARK_ENV);
    expect(optTel.frontalAreaM2).toBeLessThan(0.365);
    expect(optTel.deltaCdaM2).toBeLessThan(0);
    expect(optTel.wattsSaved).toBeGreaterThan(0);
  });

  it('converges the 60-step cubic solver to < 1e-6 W residual and reproduces verified 0.275 -> 0.215 benchmark', () => {
    // Residual checks across wide power & speed range
    for (const targetW of [50, 200, 350, 800, 2500]) {
      const vMs = solveSpeedForPower(targetW, 0.24, BENCHMARK_ENV);
      const pCheck = computePowerAtSpeed(vMs, 0.24, BENCHMARK_ENV).totalPowerW;
      expect(Math.abs(pCheck - targetW)).toBeLessThan(1e-6);
    }

    // Verified direct CdA benchmark: 0.275 -> 0.215 @ 40 km/h, 78 kg total
    const v0 = 40 / 3.6;
    const pBase = computePowerAtSpeed(v0, 0.275, BENCHMARK_ENV).totalPowerW;
    const pOpt = computePowerAtSpeed(v0, 0.215, BENCHMARK_ENV).totalPowerW;
    expect(pBase).toBeCloseTo(265.05, 1);
    expect(pOpt).toBeCloseTo(214.64, 1);
    expect(pBase - pOpt).toBeCloseTo(50.41, 1);

    const savings = computeDistanceSavingsForCda(0.215, 0.275, BENCHMARK_ENV);
    expect(savings).toHaveLength(4);
    expect(savings[0].newSpeedKmh).toBeCloseTo(43.25, 1);
    expect(savings[0].distanceKm).toBe(20);
    expect(savings[0].timeSavedSec).toBeCloseTo(135.1, 0);
    expect(savings[1].distanceKm).toBe(40);
    expect(savings[1].timeSavedSec).toBeCloseTo(270.3, 0);
    expect(savings[2].distanceKm).toBe(90);
    expect(savings[2].timeSavedSec).toBeCloseTo(608.1, 0);
    expect(savings[3].distanceKm).toBe(180);
    expect(savings[3].timeSavedSec).toBeCloseTo(1216.2, 0);

    // Reverse comparison (worse CdA) produces positive deltaCda, negative wattsSaved, negative timeSaved
    const reverseTel = computeAeroTelemetry(
      AERO_PRESETS.endurance_hoods.params,
      AERO_PRESETS.tt_optimized.params,
      BENCHMARK_ENV
    );
    expect(reverseTel.deltaCdaM2).toBeGreaterThan(0);
    expect(reverseTel.wattsSaved).toBeLessThan(0);
    expect(reverseTel.distanceSavings[1].timeSavedSec).toBeLessThan(0);
    expect(reverseTel.distanceSavings[1].newSpeedKmh).toBeLessThan(40);
  });

  it('scales power accurately with rho, mass, Crr, drivetrain efficiency, and speed^3', () => {
    const baseTel = computeAeroTelemetry(
      AERO_PRESETS.tt_optimized.params,
      AERO_PRESETS.tt_baseline.params,
      BENCHMARK_ENV
    );
    const denseAir = computeAeroTelemetry(
      AERO_PRESETS.tt_optimized.params,
      AERO_PRESETS.tt_baseline.params,
      { ...BENCHMARK_ENV, airDensityKgM3: 1.32 }
    );
    const higherCrr = computeAeroTelemetry(
      AERO_PRESETS.tt_optimized.params,
      AERO_PRESETS.tt_baseline.params,
      { ...BENCHMARK_ENV, crr: 0.006 }
    );
    const crankMode = computeAeroTelemetry(
      AERO_PRESETS.tt_optimized.params,
      AERO_PRESETS.tt_baseline.params,
      { ...BENCHMARK_ENV, drivetrainEfficiency: 0.975 }
    );

    expect(denseAir.aeroPowerW).toBeGreaterThan(baseTel.aeroPowerW);
    expect(higherCrr.rollingPowerW).toBeGreaterThan(baseTel.rollingPowerW);
    expect(crankMode.totalPowerW).toBeCloseTo(baseTel.totalPowerW / 0.975, 4);
    // Speed & time saved remain invariant to drivetrainEfficiency display mode
    expect(crankMode.distanceSavings[1].newSpeedKmh).toBeCloseTo(
      baseTel.distanceSavings[1].newSpeedKmh,
      6
    );
    expect(crankMode.distanceSavings[1].timeSavedSec).toBeCloseTo(
      baseTel.distanceSavings[1].timeSavedSec,
      6
    );

    // Speed comparison table (35 / 40 / 45 km/h)
    const rows = computeSpeedComparisonTable(
      AERO_PRESETS.tt_optimized.params,
      AERO_PRESETS.tt_baseline.params,
      BENCHMARK_ENV
    );
    expect(rows).toHaveLength(3);
    expect(rows[1].wattsSaved).toBeGreaterThan(rows[0].wattsSaved);
    expect(rows[2].wattsSaved).toBeGreaterThan(rows[1].wattsSaved);

    // Aero power cubic scaling check: P_aero(45) / P_aero(35) === (45/35)^3
    const p35 = computePowerAtSpeed(35 / 3.6, 0.25, BENCHMARK_ENV).aeroPowerW;
    const p45 = computePowerAtSpeed(45 / 3.6, 0.25, BENCHMARK_ENV).aeroPowerW;
    expect(p45 / p35).toBeCloseTo(Math.pow(45 / 35, 3), 6);
  });

  it('formats time saved and handles extreme/NaN inputs gracefully', () => {
    expect(formatTimeSaved(0)).toBe('00:00');
    expect(formatTimeSaved(270.3)).toBe('04:30');
    expect(formatTimeSaved(-45)).toBe('-00:45');
    expect(formatTimeSaved(1216.2)).toBe('20:16');
    expect(formatTimeSaved(3665)).toBe('1:01:05');
    expect(formatTimeSaved(Number.NaN)).toBe('00:00');
    expect(torsoAngleToStackDropMm(18, 38)).toBe(170);

    // Out-of-range slider clamping without NaN
    const extremeParams: AeroSimParams = {
      torsoAngleDeg: -50,
      reachDeltaMm: 999,
      barWidthCm: 5,
      forearmTiltDeg: 100,
      headTuckPct: 250,
      helmetType: 'tt_tail',
      kitTier: 'pro_ribbed_suit',
    };
    const tel = computeAeroTelemetry(extremeParams, extremeParams, BENCHMARK_ENV);
    expect(Number.isFinite(tel.cdaM2)).toBe(true);
    expect(tel.frontalAreaM2).toBeGreaterThanOrEqual(0.24);
    expect(tel.cd).toBeGreaterThanOrEqual(0.6);
    expect(tel.cd).toBeLessThanOrEqual(0.95);
  });

  it('supports exact crr = 0 with zero rolling power and < 1e-10 W cubic solver residual', () => {
    const zeroCrrEnv: AeroEnvironmentParams = {
      ...BENCHMARK_ENV,
      crr: 0,
      drivetrainEfficiency: 1.0,
    };

    const v0 = 40 / 3.6;
    const pBase = computePowerAtSpeed(v0, 0.275, zeroCrrEnv);
    expect(pBase.rollingPowerW).toBe(0);
    const analyticalP0 = 0.5 * 1.225 * 0.275 * v0 * v0 * v0;
    expect(Math.abs(pBase.totalPowerW - analyticalP0)).toBeLessThan(1e-10);

    const vOpt = solveSpeedForPower(pBase.totalPowerW, 0.215, zeroCrrEnv);
    const pCheck = computePowerAtSpeed(vOpt, 0.215, zeroCrrEnv);
    expect(pCheck.rollingPowerW).toBe(0);
    expect(Math.abs(pCheck.totalPowerW - pBase.totalPowerW)).toBeLessThan(1e-10);

    const analyticalVOptKmh = 40 * Math.cbrt(0.275 / 0.215);
    expect(vOpt * 3.6).toBeCloseTo(analyticalVOptKmh, 8);
  });
});
