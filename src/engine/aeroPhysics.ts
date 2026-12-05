import type {
  AeroDistanceSaving,
  AeroEnvironmentParams,
  AeroPresetId,
  AeroSimParams,
  AeroTelemetry,
  HelmetProfile,
  KitDragTier,
  RiderProfile,
} from '../types/biomechanics';
import { clamp } from './geometry';

export const GRAVITY_MS2 = 9.80665;
export const DEFAULT_AIR_DENSITY_KG_M3 = 1.225;
export const DEFAULT_CRR = 0.004;
export const SIM_BIKE_AREA_M2 = 0.09;
export const MIN_TOTAL_FRONTAL_AREA_M2 = 0.24;
export const MIN_CD = 0.6;
export const MAX_CD = 0.95;

/**
 * Du Bois Body Surface Area (m²): BSA = 0.007184 * H_cm^0.725 * W_kg^0.425.
 */
export function computeDuBoisBSA(heightCm: number, riderMassKg: number): number {
  const h = Number.isFinite(heightCm) ? clamp(heightCm, 120, 230) : 178;
  const w = Number.isFinite(riderMassKg) ? clamp(riderMassKg, 35, 160) : 70;
  return 0.007184 * Math.pow(h, 0.725) * Math.pow(w, 0.425);
}

/**
 * Exact reference Du Bois BSA at 178 cm / 70 kg (~1.87106 m²),
 * guaranteeing k_BSA === 1.0 at the reference rider.
 */
export const BSA_REF_M2 = computeDuBoisBSA(178, 70);

export const HELMET_CD_DELTA: Record<HelmetProfile, number> = {
  road_vented: 0.0,
  aero_road: -0.02,
  tt_tail: -0.042,
};

export const KIT_CD_DELTA: Record<KitDragTier, number> = {
  club_jersey: 0.045,
  race_jersey: 0.0,
  aero_skinsuit: -0.032,
  pro_ribbed_suit: -0.05,
};

export const SPEED_PRESETS_KMH = [35, 40, 45] as const;

export const RACE_DISTANCES = [
  { distanceKm: 20 as const, label: '20 km TT' },
  { distanceKm: 40 as const, label: '40 km TT' },
  { distanceKm: 90 as const, label: '90 km 70.3' },
  { distanceKm: 180 as const, label: '180 km Ironman' },
] as const;

export interface AeroPresetDefinition {
  id: AeroPresetId;
  label: string;
  shortLabel: string;
  description: string;
  targetCdaHint: string;
  params: AeroSimParams;
}

export const AERO_PRESETS: Record<AeroPresetId, AeroPresetDefinition> = {
  endurance_hoods: {
    id: 'endurance_hoods',
    label: 'Endurance Hoods',
    shortLabel: 'Endurance',
    description: 'Upright 45° torso, 42 cm bars, vented road helmet, club jersey',
    targetCdaHint: '~0.386 m²',
    params: {
      torsoAngleDeg: 45,
      reachDeltaMm: 0,
      barWidthCm: 42,
      forearmTiltDeg: 0,
      headTuckPct: 10,
      helmetType: 'road_vented',
      kitTier: 'club_jersey',
      bikeType: 'road',
    },
  },
  road_race_hoods: {
    id: 'road_race_hoods',
    label: 'Road Race Hoods',
    shortLabel: 'Race Hoods',
    description: '38° torso, +10 mm reach, 40 cm bars, aero road helmet, race jersey',
    targetCdaHint: '~0.335 m²',
    params: {
      torsoAngleDeg: 38,
      reachDeltaMm: 10,
      barWidthCm: 40,
      forearmTiltDeg: 0,
      headTuckPct: 25,
      helmetType: 'aero_road',
      kitTier: 'race_jersey',
      bikeType: 'road',
    },
  },
  road_aero_drops: {
    id: 'road_aero_drops',
    label: 'Road Aero Drops',
    shortLabel: 'Aero Drops',
    description: '28° torso, +15 mm reach, 38 cm bars, tucked head & bent elbows',
    targetCdaHint: '~0.301 m²',
    params: {
      torsoAngleDeg: 28,
      reachDeltaMm: 15,
      barWidthCm: 38,
      forearmTiltDeg: 5,
      headTuckPct: 45,
      helmetType: 'aero_road',
      kitTier: 'race_jersey',
      bikeType: 'road',
    },
  },
  tt_baseline: {
    id: 'tt_baseline',
    label: 'TT Baseline',
    shortLabel: 'TT Base',
    description: '18° torso, 30 cm pads, +5° extensions, aero road helmet',
    targetCdaHint: '~0.272 m²',
    params: {
      torsoAngleDeg: 18,
      reachDeltaMm: 0,
      barWidthCm: 30,
      forearmTiltDeg: 5,
      headTuckPct: 45,
      helmetType: 'aero_road',
      kitTier: 'race_jersey',
      bikeType: 'tt_tri',
    },
  },
  tt_optimized: {
    id: 'tt_optimized',
    label: 'TT Optimized',
    shortLabel: 'TT Opt',
    description: '10° flat back, +16° high-hands, 24 cm pads, TT helmet & skinsuit',
    targetCdaHint: '~0.208 m²',
    params: {
      torsoAngleDeg: 10,
      reachDeltaMm: 20,
      barWidthCm: 24,
      forearmTiltDeg: 16,
      headTuckPct: 85,
      helmetType: 'tt_tail',
      kitTier: 'aero_skinsuit',
      bikeType: 'tt_tri',
    },
  },
  pro_tt_tunnel: {
    id: 'pro_tt_tunnel',
    label: 'Pro TT Tunnel',
    shortLabel: 'Pro TT',
    description: '6° flat spine, +25 mm reach, 22 cm pads, +18° tilt, ribbed suit',
    targetCdaHint: '~0.189 m²',
    params: {
      torsoAngleDeg: 6,
      reachDeltaMm: 25,
      barWidthCm: 22,
      forearmTiltDeg: 18,
      headTuckPct: 95,
      helmetType: 'tt_tail',
      kitTier: 'pro_ribbed_suit',
      bikeType: 'tt_tri',
    },
  },
};

export const AERO_PRESET_LIST: readonly AeroPresetDefinition[] = [
  AERO_PRESETS.endurance_hoods,
  AERO_PRESETS.road_race_hoods,
  AERO_PRESETS.road_aero_drops,
  AERO_PRESETS.tt_baseline,
  AERO_PRESETS.tt_optimized,
  AERO_PRESETS.pro_tt_tunnel,
];

export const DEFAULT_AERO_ENVIRONMENT: AeroEnvironmentParams = {
  speedKmh: 40,
  airDensityKgM3: DEFAULT_AIR_DENSITY_KG_M3,
  crr: DEFAULT_CRR,
  riderMassKg: 72,
  bikeMassKg: 8,
  riderHeightCm: 178,
  drivetrainEfficiency: 1.0,
};

export function createDefaultAeroEnvironment(
  riderProfile?: Partial<Pick<RiderProfile, 'bodyWeightKg' | 'bikeWeightKg' | 'heightCm'>>
): AeroEnvironmentParams {
  return {
    speedKmh: 40,
    airDensityKgM3: DEFAULT_AIR_DENSITY_KG_M3,
    crr: DEFAULT_CRR,
    riderMassKg:
      riderProfile?.bodyWeightKg !== undefined && Number.isFinite(riderProfile.bodyWeightKg)
        ? clamp(riderProfile.bodyWeightKg, 35, 160)
        : 72,
    bikeMassKg:
      riderProfile?.bikeWeightKg !== undefined && Number.isFinite(riderProfile.bikeWeightKg)
        ? clamp(riderProfile.bikeWeightKg, 4, 25)
        : 8,
    riderHeightCm:
      riderProfile?.heightCm !== undefined && Number.isFinite(riderProfile.heightCm)
        ? clamp(riderProfile.heightCm, 130, 220)
        : 178,
    drivetrainEfficiency: 1.0,
  };
}

function sanitizeEnv(env: AeroEnvironmentParams): Required<AeroEnvironmentParams> {
  return {
    speedKmh: Number.isFinite(env.speedKmh) ? clamp(env.speedKmh, 1, 100) : 40,
    airDensityKgM3: Number.isFinite(env.airDensityKgM3)
      ? clamp(env.airDensityKgM3, 0.8, 1.6)
      : DEFAULT_AIR_DENSITY_KG_M3,
    crr: Number.isFinite(env.crr) ? clamp(env.crr, 0, 0.02) : DEFAULT_CRR,
    riderMassKg: Number.isFinite(env.riderMassKg) ? clamp(env.riderMassKg, 35, 160) : 72,
    bikeMassKg: Number.isFinite(env.bikeMassKg) ? clamp(env.bikeMassKg, 4, 25) : 8,
    riderHeightCm: Number.isFinite(env.riderHeightCm) ? clamp(env.riderHeightCm, 120, 230) : 178,
    drivetrainEfficiency:
      env.drivetrainEfficiency !== undefined && Number.isFinite(env.drivetrainEfficiency)
        ? clamp(env.drivetrainEfficiency, 0.8, 1.0)
        : 1.0,
  };
}

/**
 * Unscaled reference rider projected frontal area (m²) before Du Bois BSA or measured-A anchoring.
 */
export function computeRiderAreaRaw(params: AeroSimParams): number {
  const torsoDeg = clamp(params.torsoAngleDeg, 6, 50);
  const reachMm = clamp(params.reachDeltaMm, -30, 40);
  const barCm = clamp(params.barWidthCm, 20, 46);
  const forearmDeg = clamp(params.forearmTiltDeg, -10, 25);
  const headTuck = clamp(params.headTuckPct, 0, 100) / 100;

  const torsoRad = (torsoDeg * Math.PI) / 180;
  const torsoComponent = 0.145 * Math.sin(torsoRad) + 0.032;
  const barComponent = 0.0018 * (barCm - 22) + 0.022;
  const headComponent = 0.034 * (1 - 0.42 * headTuck);

  return Math.max(
    0.05,
    0.125 +
      torsoComponent +
      barComponent +
      headComponent -
      0.00018 * reachMm -
      0.00035 * forearmDeg
  );
}

/**
 * Dimensionless aerodynamic drag coefficient Cd clamped to [0.60, 0.95].
 */
export function computeCd(params: AeroSimParams): number {
  const torsoDeg = clamp(params.torsoAngleDeg, 6, 50);
  const reachMm = clamp(params.reachDeltaMm, -30, 40);
  const forearmDeg = clamp(params.forearmTiltDeg, -10, 25);
  const headTuck = clamp(params.headTuckPct, 0, 100) / 100;

  const forearmGaussian =
    -0.024 * Math.exp(-Math.pow((forearmDeg - 16) / 10, 2)) + 0.008;
  const helmetDelta = HELMET_CD_DELTA[params.helmetType] ?? 0;
  const kitDelta = KIT_CD_DELTA[params.kitTier] ?? 0;

  return clamp(
    0.8 +
      0.001 * (torsoDeg - 15) +
      forearmGaussian -
      0.035 * headTuck -
      0.00025 * reachMm +
      helmetDelta +
      kitDelta,
    MIN_CD,
    MAX_CD
  );
}

function resolveAreaScale(
  anchorRefParams: AeroSimParams,
  env: Required<AeroEnvironmentParams>,
  anchorMeasuredAreaM2?: number | null
): number {
  if (
    anchorMeasuredAreaM2 !== undefined &&
    anchorMeasuredAreaM2 !== null &&
    Number.isFinite(anchorMeasuredAreaM2) &&
    anchorMeasuredAreaM2 > 0
  ) {
    const clampedTarget = clamp(anchorMeasuredAreaM2, MIN_TOTAL_FRONTAL_AREA_M2, 0.95);
    const targetRiderArea = Math.max(0.15, clampedTarget - SIM_BIKE_AREA_M2);
    const refRaw = Math.max(1e-6, computeRiderAreaRaw(anchorRefParams));
    return clamp(targetRiderArea / refRaw, 0.55, 1.85);
  }

  return computeDuBoisBSA(env.riderHeightCm, env.riderMassKg) / BSA_REF_M2;
}

export interface AeroPositionModel {
  riderAreaM2: number;
  bikeAreaM2: number;
  frontalAreaM2: number;
  cd: number;
  cdaM2: number;
}

export function evaluateAeroPosition(
  params: AeroSimParams,
  env: AeroEnvironmentParams,
  anchorRefParams?: AeroSimParams
): AeroPositionModel {
  const safeEnv = sanitizeEnv(env);
  const anchorVal = params.anchorMeasuredAreaM2 ?? anchorRefParams?.anchorMeasuredAreaM2;
  const kScale = resolveAreaScale(anchorRefParams ?? params, safeEnv, anchorVal);

  const rawRider = computeRiderAreaRaw(params);
  const scaledRider = kScale * rawRider;
  const frontalAreaM2 = Math.max(MIN_TOTAL_FRONTAL_AREA_M2, SIM_BIKE_AREA_M2 + scaledRider);
  const riderAreaM2 = frontalAreaM2 - SIM_BIKE_AREA_M2;
  const cd = computeCd(params);
  const cdaM2 = cd * frontalAreaM2;

  return {
    riderAreaM2,
    bikeAreaM2: SIM_BIKE_AREA_M2,
    frontalAreaM2,
    cd,
    cdaM2,
  };
}

export interface PowerBreakdown {
  aeroPowerW: number;
  rollingPowerW: number;
  totalPowerW: number;
}

/**
 * Computes aerodynamic, rolling resistance, and total power (W) at speed `speedMs` (m/s).
 */
export function computePowerAtSpeed(
  speedMs: number,
  cdaM2: number,
  env: AeroEnvironmentParams
): PowerBreakdown {
  const safeEnv = sanitizeEnv(env);
  const v = Number.isFinite(speedMs) && speedMs > 0 ? speedMs : 0;
  const cda = Number.isFinite(cdaM2) && cdaM2 > 0 ? cdaM2 : 0;
  const totalMassKg = safeEnv.riderMassKg + safeEnv.bikeMassKg;
  const eta = safeEnv.drivetrainEfficiency;

  const aeroPowerW = (0.5 * safeEnv.airDensityKgM3 * cda * v * v * v) / eta;
  const rollingPowerW = (safeEnv.crr * totalMassKg * GRAVITY_MS2 * v) / eta;
  return {
    aeroPowerW,
    rollingPowerW,
    totalPowerW: aeroPowerW + rollingPowerW,
  };
}

/**
 * Exact 60-step bisection solver for the flat-road depressed cubic:
 *   (0.5 * rho * CdA * v^3 + Crr * m * g * v) / eta = targetPowerW
 * Returns steady-state speed in m/s (converges to < 1e-14 m/s).
 */
export function solveSpeedForPower(
  targetPowerW: number,
  cdaM2: number,
  env: AeroEnvironmentParams
): number {
  if (!Number.isFinite(targetPowerW) || targetPowerW <= 0) {
    return 0;
  }

  const safeEnv = sanitizeEnv(env);
  const totalMassKg = safeEnv.riderMassKg + safeEnv.bikeMassKg;
  const eta = safeEnv.drivetrainEfficiency;
  const cda = Number.isFinite(cdaM2) && cdaM2 > 0 ? cdaM2 : 0;
  const rollingCoeff = (safeEnv.crr * totalMassKg * GRAVITY_MS2) / eta;

  if (cda <= 0) {
    return rollingCoeff > 0 ? targetPowerW / rollingCoeff : 0;
  }

  const aeroCoeff = (0.5 * safeEnv.airDensityKgM3 * cda) / eta;
  const powerFn = (v: number): number => aeroCoeff * v * v * v + rollingCoeff * v;

  let lo = 0;
  let hi = 50; // 180 km/h initial upper bound
  while (powerFn(hi) < targetPowerW && hi < 500) {
    hi *= 2;
  }

  for (let i = 0; i < 60; i += 1) {
    const mid = 0.5 * (lo + hi);
    if (powerFn(mid) < targetPowerW) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  return 0.5 * (lo + hi);
}

/**
 * Computes race-distance time savings across 20 / 40 / 90 / 180 km at constant baseline power.
 */
export function computeDistanceSavingsForCda(
  optimizedCdaM2: number,
  baselineCdaM2: number,
  env: AeroEnvironmentParams
): AeroDistanceSaving[] {
  const safeEnv = sanitizeEnv(env);
  const vBaseMs = safeEnv.speedKmh / 3.6;
  const basePower = computePowerAtSpeed(vBaseMs, baselineCdaM2, safeEnv).totalPowerW;
  const vOptMs = solveSpeedForPower(basePower, optimizedCdaM2, safeEnv);
  const newSpeedKmh = vOptMs * 3.6;

  return RACE_DISTANCES.map(({ distanceKm, label }) => {
    const distanceM = distanceKm * 1000;
    const baselineTimeSec = vBaseMs > 0 ? distanceM / vBaseMs : 0;
    const optimizedTimeSec = vOptMs > 0 ? distanceM / vOptMs : 0;
    const timeSavedSec = baselineTimeSec - optimizedTimeSec;

    return {
      distanceKm,
      label,
      baselineTimeSec,
      optimizedTimeSec,
      timeSavedSec,
      newSpeedKmh,
    };
  });
}

/**
 * Full real-time A/B Aerodynamic Telemetry computation.
 */
export function computeAeroTelemetry(
  optimized: AeroSimParams,
  baseline: AeroSimParams,
  env: AeroEnvironmentParams
): AeroTelemetry {
  const safeEnv = sanitizeEnv(env);
  const anchorVal = optimized.anchorMeasuredAreaM2 ?? baseline.anchorMeasuredAreaM2 ?? null;
  const optWithAnchor: AeroSimParams =
    anchorVal !== null ? { ...optimized, anchorMeasuredAreaM2: anchorVal } : optimized;
  const baseWithAnchor: AeroSimParams =
    anchorVal !== null ? { ...baseline, anchorMeasuredAreaM2: anchorVal } : baseline;

  const baseModel = evaluateAeroPosition(baseWithAnchor, safeEnv, baseWithAnchor);
  const optModel = evaluateAeroPosition(optWithAnchor, safeEnv, baseWithAnchor);

  const vBaseMs = safeEnv.speedKmh / 3.6;
  const basePower = computePowerAtSpeed(vBaseMs, baseModel.cdaM2, safeEnv);
  const optPower = computePowerAtSpeed(vBaseMs, optModel.cdaM2, safeEnv);

  const deltaCdaM2 = optModel.cdaM2 - baseModel.cdaM2;
  const wattsSaved = basePower.totalPowerW - optPower.totalPowerW;
  const distanceSavings = computeDistanceSavingsForCda(
    optModel.cdaM2,
    baseModel.cdaM2,
    safeEnv
  );

  return {
    frontalAreaM2: optModel.frontalAreaM2,
    riderAreaM2: optModel.riderAreaM2,
    bikeAreaM2: optModel.bikeAreaM2,
    cd: optModel.cd,
    cdaM2: optModel.cdaM2,
    deltaCdaM2,
    aeroPowerW: optPower.aeroPowerW,
    rollingPowerW: optPower.rollingPowerW,
    totalPowerW: optPower.totalPowerW,
    baselinePowerW: basePower.totalPowerW,
    wattsSaved,
    distanceSavings,
  };
}

export interface SpeedComparisonRow {
  speedKmh: number;
  baselinePowerW: number;
  optimizedPowerW: number;
  wattsSaved: number;
  newSpeedKmh: number;
}

export function computeSpeedComparisonTable(
  optimized: AeroSimParams,
  baseline: AeroSimParams,
  env: AeroEnvironmentParams,
  speedsKmh: readonly number[] = SPEED_PRESETS_KMH
): SpeedComparisonRow[] {
  return speedsKmh.map((speedKmh) => {
    const telemetry = computeAeroTelemetry(optimized, baseline, {
      ...env,
      speedKmh,
    });
    const newSpeedKmh = telemetry.distanceSavings[0]?.newSpeedKmh ?? speedKmh;
    return {
      speedKmh,
      baselinePowerW: telemetry.baselinePowerW,
      optimizedPowerW: telemetry.totalPowerW,
      wattsSaved: telemetry.wattsSaved,
      newSpeedKmh,
    };
  });
}

/**
 * Linked stack-drop estimate (mm) derived from torso angle change (~8.5 mm per degree).
 */
export function torsoAngleToStackDropMm(torsoAngleDeg: number, refTorsoDeg = 38): number {
  if (!Number.isFinite(torsoAngleDeg) || !Number.isFinite(refTorsoDeg)) return 0;
  return Math.round((refTorsoDeg - torsoAngleDeg) * 8.5);
}

/**
 * Formats seconds saved as `MM:SS` (or `-MM:SS` when slower, `H:MM:SS` when >= 1 hour).
 */
export function formatTimeSaved(seconds: number): string {
  if (!Number.isFinite(seconds)) return '00:00';
  const rounded = Math.round(seconds);
  if (rounded === 0) return '00:00';
  const sign = rounded < 0 ? '-' : '';
  const abs = Math.abs(rounded);
  const hours = Math.floor(abs / 3600);
  const mins = Math.floor((abs % 3600) / 60);
  const secs = abs % 60;

  if (hours > 0) {
    return `${sign}${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${sign}${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
