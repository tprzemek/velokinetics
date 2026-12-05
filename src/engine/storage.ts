import type {
  AeroBaselineSession,
  AngleBand,
  BikeFitSession,
  BikeType,
  FitGoal,
  GymBikeAngleProfile,
  GymSeriesPoint,
  ImportStoreStats,
  MobilityDrillKey,
  MobilityProfile,
  MobilityTier,
  RiderProfile,
  SavedGymWorkout,
  StoreImportResult,
  UserPreferences,
  VeloKineticsStore,
} from '../types/biomechanics';
import { clamp } from './geometry';

export type { ImportStoreStats };
export type ImportStoreResult = StoreImportResult;

export const STORAGE_KEY = 'velokinetics_state_v1';
export const SCHEMA_VERSION = 1 as const;
export const APP_IDENTIFIER = 'VeloKinetics' as const;

export const DEFAULT_MIRROR_TARGET_IDS = [
  'default_road',
  'default_gravel',
  'default_tt',
] as const;

export const MAX_GYM_WORKOUTS = 50;
export const PRUNE_PASS1_MAX_WORKOUTS = 25;
export const PRUNE_PASS1_MAX_SERIES_POINTS = 60;
export const PRUNE_PASS2_MAX_WORKOUTS = 10;
export const PRUNE_PASS2_MAX_SERIES_POINTS = 20;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface SaveStoreResult {
  ok: boolean;
  pruned: boolean;
  error?: string;
}

const VALID_BIKE_TYPES: readonly BikeType[] = ['road', 'gravel', 'tt_tri'];
const VALID_FIT_GOALS: readonly FitGoal[] = ['comfort', 'balanced', 'performance_aero'];
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const REQUIRED_GYM_TARGET_KEYS = [
  'hipClosedDeg',
  'hipOpenDeg',
  'kneeFlexionTdcDeg',
  'kneeExtensionBdcFlexDeg',
  'kneeExtensionBdcIntDeg',
  'torsoBackAngleDeg',
  'shinAngleDeg',
  'shoulderAngleDeg',
  'elbowAngleDeg',
] as const;

// ============================================================================
// Internal Helpers
// ============================================================================

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function safeJsonReviver(key: string, value: unknown): unknown {
  if (DANGEROUS_KEYS.has(key)) {
    return undefined;
  }
  return value;
}

function stripDangerousKeys<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripDangerousKeys(item)) as unknown as T;
  }
  if (isPlainObject(value)) {
    const clean: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      if (DANGEROUS_KEYS.has(key)) continue;
      clean[key] = stripDangerousKeys(value[key]);
    }
    return clean as T;
  }
  return value;
}

function deepClone<T>(value: T): T {
  return stripDangerousKeys(JSON.parse(JSON.stringify(value), safeJsonReviver) as T);
}

function isFiniteInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

export function isValidIdRecord(value: unknown): value is { id: string } {
  return isPlainObject(value) && typeof value.id === 'string' && value.id.trim().length > 0;
}

export function isValidAngleBand(value: unknown): value is AngleBand {
  if (!isPlainObject(value)) return false;
  const { min, max, ideal } = value;
  return (
    typeof min === 'number' &&
    Number.isFinite(min) &&
    typeof max === 'number' &&
    Number.isFinite(max) &&
    typeof ideal === 'number' &&
    Number.isFinite(ideal) &&
    min <= max
  );
}

export function isValidGymBikeAngleProfile(value: unknown): value is GymBikeAngleProfile {
  if (!isPlainObject(value)) return false;
  if (typeof value.id !== 'string' || value.id.trim().length === 0) return false;
  if (typeof value.label !== 'string' || value.label.trim().length === 0) return false;
  if (!VALID_BIKE_TYPES.includes(value.bikeType as BikeType)) return false;
  if (!isPlainObject(value.targets)) return false;
  for (const key of REQUIRED_GYM_TARGET_KEYS) {
    if (!isValidAngleBand(value.targets[key])) return false;
  }
  return true;
}

function isQuotaExceededError(err: unknown): boolean {
  if (err == null || typeof err !== 'object') return false;
  const obj = err as { name?: unknown; code?: unknown; message?: unknown };
  if (obj.name === 'QuotaExceededError' || obj.name === 'NS_ERROR_DOM_QUOTA_REACHED') {
    return true;
  }
  if (obj.code === 22 || obj.code === 1014) {
    return true;
  }
  if (typeof obj.message === 'string' && /quota/i.test(obj.message)) {
    return true;
  }
  return false;
}

function downsampleSeries(
  series: readonly GymSeriesPoint[],
  maxPoints: number
): GymSeriesPoint[] {
  if (series.length <= maxPoints) {
    return series.map((pt) => ({ ...pt }));
  }
  if (maxPoints <= 0) return [];
  if (maxPoints === 1) return [{ ...series[0] }];

  const result: GymSeriesPoint[] = [];
  const step = (series.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i += 1) {
    const idx = i === maxPoints - 1 ? series.length - 1 : Math.round(i * step);
    result.push({ ...series[idx] });
  }
  return result;
}

function mergeById<T extends { id: string }>(existing: readonly T[], incoming: readonly T[]): T[] {
  const result: T[] = [];
  const indexById = new Map<string, number>();
  if (Array.isArray(existing)) {
    for (let i = 0; i < existing.length; i += 1) {
      const rawItem = existing[i];
      if (!isValidIdRecord(rawItem)) continue;
      const item = deepClone(rawItem) as T;
      const existingIdx = indexById.get(item.id);
      if (existingIdx !== undefined) {
        result[existingIdx] = item;
      } else {
        indexById.set(item.id, result.length);
        result.push(item);
      }
    }
  }
  if (Array.isArray(incoming)) {
    for (let i = 0; i < incoming.length; i += 1) {
      const rawItem = incoming[i];
      if (!isValidIdRecord(rawItem)) continue;
      const item = deepClone(rawItem) as T;
      const existingIdx = indexById.get(item.id);
      if (existingIdx !== undefined) {
        result[existingIdx] = item;
      } else {
        indexById.set(item.id, result.length);
        result.push(item);
      }
    }
  }
  return result;
}

function mergeMobilityAssessments(
  existing: readonly MobilityProfile[],
  incoming: readonly MobilityProfile[]
): MobilityProfile[] {
  const result: MobilityProfile[] = [];
  const indexByKey = new Map<string, number>();
  for (let i = 0; i < existing.length; i += 1) {
    const rawItem = existing[i];
    if (!isPlainObject(rawItem)) continue;
    const item = deepClone(rawItem);
    const key = item.id ?? item.updatedAt;
    indexByKey.set(key, result.length);
    result.push(item);
  }
  for (let i = 0; i < incoming.length; i += 1) {
    const rawItem = incoming[i];
    if (!isPlainObject(rawItem)) continue;
    const item = deepClone(rawItem);
    const key = item.id ?? item.updatedAt;
    const existingIdx = indexByKey.get(key);
    if (existingIdx !== undefined) {
      result[existingIdx] = item;
    } else {
      indexByKey.set(key, result.length);
      result.push(item);
    }
  }
  return result.slice(-50);
}

// ============================================================================
// Mobility Helpers
// ============================================================================

export function computeMobilityTier(overallScore: number): MobilityTier {
  if (overallScore < 50) return 'limited';
  if (overallScore < 75) return 'moderate';
  return 'high';
}

export function computeMobilityOverallScore(scores: {
  hamstringScore: number;
  hipFlexionScore: number;
  ankleDorsiScore: number;
  thoracicShoulderScore: number;
}): number {
  const ham = clamp(Number.isFinite(scores.hamstringScore) ? scores.hamstringScore : 60, 0, 100);
  const hip = clamp(Number.isFinite(scores.hipFlexionScore) ? scores.hipFlexionScore : 60, 0, 100);
  const ank = clamp(Number.isFinite(scores.ankleDorsiScore) ? scores.ankleDorsiScore : 60, 0, 100);
  const thor = clamp(
    Number.isFinite(scores.thoracicShoulderScore) ? scores.thoracicShoulderScore : 60,
    0,
    100
  );
  return clamp(Math.round(0.3 * ham + 0.3 * hip + 0.2 * ank + 0.2 * thor), 0, 100);
}

// ============================================================================
// Default Seed Factories
// ============================================================================

export function createDefaultMobilityProfile(nowIso?: string): MobilityProfile {
  const ts = nowIso ?? new Date().toISOString();
  return {
    source: 'manual',
    overallScore: 60,
    tier: 'moderate',
    hamstringScore: 60,
    hipFlexionScore: 60,
    ankleDorsiScore: 60,
    thoracicShoulderScore: 60,
    drills: {},
    updatedAt: ts,
  };
}

export function createDefaultPreferences(): UserPreferences {
  return {
    showGhost: true,
    ghostMode: 'track_phase',
    showPlumbLine: true,
    showLoadTrail: true,
    showSegmentationMask: false,
    audioCuesEnabled: false,
    cameraSide: 'auto',
    poseModelQuality: 'lite',
    smoothingMode: 'one_euro',
    preferredUnits: 'metric',
  };
}

export function createDefaultGymBikeTargets(nowIso?: string): GymBikeAngleProfile[] {
  const ts = nowIso ?? new Date().toISOString();
  return [
    {
      id: 'default_road',
      label: 'Road — Balanced',
      bikeType: 'road',
      updatedAt: ts,
      targets: {
        hipClosedDeg: { min: 52, max: 66, ideal: 58 },
        hipOpenDeg: { min: 100, max: 116, ideal: 108 },
        kneeFlexionTdcDeg: { min: 104, max: 114, ideal: 109 },
        kneeExtensionBdcFlexDeg: { min: 32, max: 40, ideal: 36 },
        kneeExtensionBdcIntDeg: { min: 140, max: 148, ideal: 144 },
        torsoBackAngleDeg: { min: 38, max: 46, ideal: 42 },
        shinAngleDeg: { min: 12, max: 24, ideal: 18 },
        shoulderAngleDeg: { min: 78, max: 92, ideal: 85 },
        elbowAngleDeg: { min: 145, max: 165, ideal: 155 },
      },
    },
    {
      id: 'default_gravel',
      label: 'Gravel — Endurance',
      bikeType: 'gravel',
      updatedAt: ts,
      targets: {
        hipClosedDeg: { min: 56, max: 70, ideal: 62 },
        hipOpenDeg: { min: 104, max: 120, ideal: 112 },
        kneeFlexionTdcDeg: { min: 102, max: 112, ideal: 107 },
        kneeExtensionBdcFlexDeg: { min: 34, max: 42, ideal: 38 },
        kneeExtensionBdcIntDeg: { min: 138, max: 146, ideal: 142 },
        torsoBackAngleDeg: { min: 42, max: 50, ideal: 46 },
        shinAngleDeg: { min: 12, max: 24, ideal: 18 },
        shoulderAngleDeg: { min: 74, max: 88, ideal: 81 },
        elbowAngleDeg: { min: 140, max: 162, ideal: 150 },
      },
    },
    {
      id: 'default_tt',
      label: 'TT / Tri — Aero',
      bikeType: 'tt_tri',
      updatedAt: ts,
      targets: {
        hipClosedDeg: { min: 45, max: 58, ideal: 50 },
        hipOpenDeg: { min: 90, max: 106, ideal: 98 },
        kneeFlexionTdcDeg: { min: 100, max: 112, ideal: 106 },
        kneeExtensionBdcFlexDeg: { min: 30, max: 38, ideal: 34 },
        kneeExtensionBdcIntDeg: { min: 142, max: 150, ideal: 146 },
        torsoBackAngleDeg: { min: 12, max: 24, ideal: 18 },
        shinAngleDeg: { min: 10, max: 22, ideal: 16 },
        shoulderAngleDeg: { min: 82, max: 96, ideal: 89 },
        elbowAngleDeg: { min: 85, max: 105, ideal: 95 },
      },
    },
  ];
}

export function createDefaultStore(nowIso?: string): VeloKineticsStore {
  const ts = nowIso ?? new Date().toISOString();
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: ts,
    riderProfile: {
      name: 'Rider',
      heightCm: 178,
      bodyWeightKg: 72,
      bikeWeightKg: 8,
      inseamCm: 83,
      shoulderWidthCm: 42,
      crankLengthMm: 170,
      preferredBikeType: 'road',
      fitGoal: 'balanced',
      mobility: createDefaultMobilityProfile(ts),
    },
    mobilityAssessments: [],
    gymWorkouts: [],
    bikeFitSessions: [],
    gymBikeTargets: createDefaultGymBikeTargets(ts),
    activeMirrorTargetId: 'default_road',
    aeroBaselines: [],
    preferences: createDefaultPreferences(),
  };
}

// ============================================================================
// Pure Domain Updaters
// ============================================================================

export function ensureDefaultGymBikeTargets(
  targets: readonly GymBikeAngleProfile[],
  nowIso?: string
): GymBikeAngleProfile[] {
  const ts = nowIso ?? new Date().toISOString();
  const defaults = createDefaultGymBikeTargets(ts);
  const existingMap = new Map<string, GymBikeAngleProfile>();
  for (let i = 0; i < targets.length; i += 1) {
    const item = targets[i];
    if (isValidGymBikeAngleProfile(item)) {
      const cloned = deepClone(item);
      if (typeof cloned.updatedAt !== 'string' || cloned.updatedAt.length === 0) {
        cloned.updatedAt = ts;
      }
      existingMap.set(cloned.id, cloned);
    }
  }

  const ordered: GymBikeAngleProfile[] = [];
  const defaultIds = new Set<string>(DEFAULT_MIRROR_TARGET_IDS);

  for (const def of defaults) {
    ordered.push(existingMap.get(def.id) ?? def);
  }

  for (const [id, item] of existingMap.entries()) {
    if (!defaultIds.has(id)) {
      ordered.push(item);
    }
  }

  return ordered;
}

export function updateMobilityDrill(
  store: VeloKineticsStore,
  drillKey: MobilityDrillKey,
  angleDeg: number,
  score: number,
  nowIso?: string
): VeloKineticsStore {
  const ts = nowIso ?? new Date().toISOString();
  const clampedScore = Math.round(clamp(Number.isFinite(score) ? score : 0, 0, 100));
  const roundedAngle = Number.isFinite(angleDeg) ? Math.round(angleDeg * 10) / 10 : 0;

  const prev = store.riderProfile.mobility;
  const hamstringScore = drillKey === 'hamstring' ? clampedScore : prev.hamstringScore;
  const hipFlexionScore = drillKey === 'hipFlexion' ? clampedScore : prev.hipFlexionScore;
  const ankleDorsiScore = drillKey === 'ankleDorsiflexion' ? clampedScore : prev.ankleDorsiScore;
  const thoracicShoulderScore =
    drillKey === 'thoracicShoulder' ? clampedScore : prev.thoracicShoulderScore;

  const overallScore = computeMobilityOverallScore({
    hamstringScore,
    hipFlexionScore,
    ankleDorsiScore,
    thoracicShoulderScore,
  });

  const nextMobility: MobilityProfile = {
    source: 'gym_assessment',
    overallScore,
    tier: computeMobilityTier(overallScore),
    hamstringScore,
    hipFlexionScore,
    ankleDorsiScore,
    thoracicShoulderScore,
    measuredClosedHipDeg:
      drillKey === 'hipFlexion' ? roundedAngle : prev.measuredClosedHipDeg,
    drills: {
      ...(prev.drills ? deepClone(prev.drills) : {}),
      [drillKey]: {
        angleDeg: roundedAngle,
        score: clampedScore,
        recordedAt: ts,
      },
    },
    updatedAt: ts,
  };

  const logEntry: MobilityProfile = {
    ...deepClone(nextMobility),
    id: `mob_${ts}_${drillKey}`,
  };

  return {
    ...store,
    updatedAt: ts,
    riderProfile: {
      ...store.riderProfile,
      mobility: nextMobility,
    },
    mobilityAssessments: [...store.mobilityAssessments, logEntry].slice(-50),
  };
}

export function setManualMobility(
  store: VeloKineticsStore,
  overallScore: number,
  domainOverrides?: Partial<
    Pick<
      MobilityProfile,
      'hamstringScore' | 'hipFlexionScore' | 'ankleDorsiScore' | 'thoracicShoulderScore'
    >
  >,
  nowIso?: string
): VeloKineticsStore {
  const ts = nowIso ?? new Date().toISOString();
  const prev = store.riderProfile.mobility;
  const hasOverrides =
    domainOverrides !== undefined &&
    (domainOverrides.hamstringScore !== undefined ||
      domainOverrides.hipFlexionScore !== undefined ||
      domainOverrides.ankleDorsiScore !== undefined ||
      domainOverrides.thoracicShoulderScore !== undefined);

  let hamstringScore: number;
  let hipFlexionScore: number;
  let ankleDorsiScore: number;
  let thoracicShoulderScore: number;
  let resolvedOverall: number;

  if (hasOverrides && domainOverrides) {
    const baseHam = Number.isFinite(prev.hamstringScore) ? prev.hamstringScore : 60;
    const baseHip = Number.isFinite(prev.hipFlexionScore) ? prev.hipFlexionScore : 60;
    const baseAnk = Number.isFinite(prev.ankleDorsiScore) ? prev.ankleDorsiScore : 60;
    const baseThor = Number.isFinite(prev.thoracicShoulderScore) ? prev.thoracicShoulderScore : 60;

    hamstringScore =
      domainOverrides.hamstringScore !== undefined && Number.isFinite(domainOverrides.hamstringScore)
        ? Math.round(clamp(domainOverrides.hamstringScore, 0, 100))
        : baseHam;
    hipFlexionScore =
      domainOverrides.hipFlexionScore !== undefined &&
      Number.isFinite(domainOverrides.hipFlexionScore)
        ? Math.round(clamp(domainOverrides.hipFlexionScore, 0, 100))
        : baseHip;
    ankleDorsiScore =
      domainOverrides.ankleDorsiScore !== undefined &&
      Number.isFinite(domainOverrides.ankleDorsiScore)
        ? Math.round(clamp(domainOverrides.ankleDorsiScore, 0, 100))
        : baseAnk;
    thoracicShoulderScore =
      domainOverrides.thoracicShoulderScore !== undefined &&
      Number.isFinite(domainOverrides.thoracicShoulderScore)
        ? Math.round(clamp(domainOverrides.thoracicShoulderScore, 0, 100))
        : baseThor;
    resolvedOverall = computeMobilityOverallScore({
      hamstringScore,
      hipFlexionScore,
      ankleDorsiScore,
      thoracicShoulderScore,
    });
  } else {
    const clampedOverall = Math.round(
      clamp(Number.isFinite(overallScore) ? overallScore : prev.overallScore, 0, 100)
    );
    hamstringScore = clampedOverall;
    hipFlexionScore = clampedOverall;
    ankleDorsiScore = clampedOverall;
    thoracicShoulderScore = clampedOverall;
    resolvedOverall = clampedOverall;
  }

  const nextMobility: MobilityProfile = {
    source: 'manual',
    overallScore: resolvedOverall,
    tier: computeMobilityTier(resolvedOverall),
    hamstringScore,
    hipFlexionScore,
    ankleDorsiScore,
    thoracicShoulderScore,
    ...(prev.measuredClosedHipDeg !== undefined
      ? { measuredClosedHipDeg: prev.measuredClosedHipDeg }
      : {}),
    drills: prev.drills ? deepClone(prev.drills) : {},
    updatedAt: ts,
  };

  return {
    ...store,
    updatedAt: ts,
    riderProfile: {
      ...store.riderProfile,
      mobility: nextMobility,
    },
  };
}

export function upsertGymBikeTarget(
  store: VeloKineticsStore,
  profile: GymBikeAngleProfile,
  activate = true,
  nowIso?: string
): VeloKineticsStore {
  const ts = nowIso ?? new Date().toISOString();
  const baseTargets = ensureDefaultGymBikeTargets(store.gymBikeTargets, ts);
  const clonedProfile = deepClone(profile);
  const idx = baseTargets.findIndex((t) => t.id === clonedProfile.id);

  const nextTargets =
    idx >= 0
      ? baseTargets.map((item, i) => (i === idx ? clonedProfile : item))
      : [...baseTargets, clonedProfile];

  const desiredActiveId = activate ? clonedProfile.id : store.activeMirrorTargetId;
  const activeMirrorTargetId = nextTargets.some((t) => t.id === desiredActiveId)
    ? desiredActiveId
    : 'default_road';

  return {
    ...store,
    updatedAt: ts,
    gymBikeTargets: nextTargets,
    activeMirrorTargetId,
  };
}

// ============================================================================
// Storage Resolution, Normalization, Load & Quota-Guarded Save
// ============================================================================

export function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) {
    return storage;
  }
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      const ls = globalThis.localStorage;
      if (ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function') {
        return ls;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function normalizeMobility(raw: unknown, fallback: MobilityProfile): MobilityProfile {
  if (!isPlainObject(raw)) return fallback;
  const ham = isFiniteInRange(raw.hamstringScore, 0, 100)
    ? Math.round(raw.hamstringScore)
    : fallback.hamstringScore;
  const hip = isFiniteInRange(raw.hipFlexionScore, 0, 100)
    ? Math.round(raw.hipFlexionScore)
    : fallback.hipFlexionScore;
  const ank = isFiniteInRange(raw.ankleDorsiScore, 0, 100)
    ? Math.round(raw.ankleDorsiScore)
    : fallback.ankleDorsiScore;
  const thor = isFiniteInRange(raw.thoracicShoulderScore, 0, 100)
    ? Math.round(raw.thoracicShoulderScore)
    : fallback.thoracicShoulderScore;
  const overall = isFiniteInRange(raw.overallScore, 0, 100)
    ? Math.round(raw.overallScore)
    : computeMobilityOverallScore({
        hamstringScore: ham,
        hipFlexionScore: hip,
        ankleDorsiScore: ank,
        thoracicShoulderScore: thor,
      });

  return {
    ...(typeof raw.id === 'string' && raw.id.length > 0 ? { id: raw.id } : {}),
    source: raw.source === 'gym_assessment' ? 'gym_assessment' : 'manual',
    overallScore: overall,
    tier: computeMobilityTier(overall),
    hamstringScore: ham,
    hipFlexionScore: hip,
    ankleDorsiScore: ank,
    thoracicShoulderScore: thor,
    ...(typeof raw.measuredClosedHipDeg === 'number' && Number.isFinite(raw.measuredClosedHipDeg)
      ? { measuredClosedHipDeg: raw.measuredClosedHipDeg }
      : {}),
    drills: isPlainObject(raw.drills) ? (deepClone(raw.drills) as MobilityProfile['drills']) : {},
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt.length > 0
      ? raw.updatedAt
      : fallback.updatedAt,
  };
}

function normalizeStore(raw: Record<string, unknown>): VeloKineticsStore {
  const defaults = createDefaultStore();
  const rp = isPlainObject(raw.riderProfile) ? raw.riderProfile : {};

  const riderProfile: RiderProfile = {
    name: typeof rp.name === 'string' ? rp.name : defaults.riderProfile.name,
    heightCm: isFiniteInRange(rp.heightCm, 80, 260) ? rp.heightCm : defaults.riderProfile.heightCm,
    bodyWeightKg: isFiniteInRange(rp.bodyWeightKg, 20, 250)
      ? rp.bodyWeightKg
      : defaults.riderProfile.bodyWeightKg,
    bikeWeightKg: isFiniteInRange(rp.bikeWeightKg, 2, 40)
      ? rp.bikeWeightKg
      : defaults.riderProfile.bikeWeightKg,
    inseamCm: isFiniteInRange(rp.inseamCm, 40, 140) ? rp.inseamCm : defaults.riderProfile.inseamCm,
    shoulderWidthCm: isFiniteInRange(rp.shoulderWidthCm, 20, 80)
      ? rp.shoulderWidthCm
      : defaults.riderProfile.shoulderWidthCm,
    crankLengthMm: isFiniteInRange(rp.crankLengthMm, 120, 210)
      ? rp.crankLengthMm
      : defaults.riderProfile.crankLengthMm,
    preferredBikeType: VALID_BIKE_TYPES.includes(rp.preferredBikeType as BikeType)
      ? (rp.preferredBikeType as BikeType)
      : defaults.riderProfile.preferredBikeType,
    fitGoal: VALID_FIT_GOALS.includes(rp.fitGoal as FitGoal)
      ? (rp.fitGoal as FitGoal)
      : defaults.riderProfile.fitGoal,
    mobility: normalizeMobility(rp.mobility, defaults.riderProfile.mobility),
  };

  const rawTargets = Array.isArray(raw.gymBikeTargets)
    ? raw.gymBikeTargets.filter((t): t is GymBikeAngleProfile => isValidGymBikeAngleProfile(t))
    : [];
  const gymBikeTargets = ensureDefaultGymBikeTargets(rawTargets);

  const rawActiveId =
    typeof raw.activeMirrorTargetId === 'string' ? raw.activeMirrorTargetId : 'default_road';
  const activeMirrorTargetId = gymBikeTargets.some((t) => t.id === rawActiveId)
    ? rawActiveId
    : 'default_road';

  const rawPrefs = isPlainObject(raw.preferences) ? raw.preferences : {};
  const defPrefs = defaults.preferences;
  const preferences: UserPreferences = {
    showGhost: typeof rawPrefs.showGhost === 'boolean' ? rawPrefs.showGhost : defPrefs.showGhost,
    ghostMode:
      rawPrefs.ghostMode === 'track_phase' || rawPrefs.ghostMode === 'tempo_pacer'
        ? rawPrefs.ghostMode
        : defPrefs.ghostMode,
    showPlumbLine:
      typeof rawPrefs.showPlumbLine === 'boolean' ? rawPrefs.showPlumbLine : defPrefs.showPlumbLine,
    showLoadTrail:
      typeof rawPrefs.showLoadTrail === 'boolean' ? rawPrefs.showLoadTrail : defPrefs.showLoadTrail,
    showSegmentationMask:
      typeof rawPrefs.showSegmentationMask === 'boolean'
        ? rawPrefs.showSegmentationMask
        : defPrefs.showSegmentationMask,
    audioCuesEnabled:
      typeof rawPrefs.audioCuesEnabled === 'boolean'
        ? rawPrefs.audioCuesEnabled
        : defPrefs.audioCuesEnabled,
    cameraSide:
      rawPrefs.cameraSide === 'auto' ||
      rawPrefs.cameraSide === 'left' ||
      rawPrefs.cameraSide === 'right'
        ? rawPrefs.cameraSide
        : defPrefs.cameraSide,
    poseModelQuality:
      rawPrefs.poseModelQuality === 'lite' || rawPrefs.poseModelQuality === 'full'
        ? rawPrefs.poseModelQuality
        : defPrefs.poseModelQuality,
    smoothingMode:
      rawPrefs.smoothingMode === 'one_euro' || rawPrefs.smoothingMode === 'ema'
        ? rawPrefs.smoothingMode
        : defPrefs.smoothingMode,
    preferredUnits:
      rawPrefs.preferredUnits === 'metric' || rawPrefs.preferredUnits === 'imperial'
        ? rawPrefs.preferredUnits
        : defPrefs.preferredUnits,
  };

  const mobilityAssessments: MobilityProfile[] = Array.isArray(raw.mobilityAssessments)
    ? raw.mobilityAssessments
        .filter((item) => isPlainObject(item))
        .map((item) => normalizeMobility(item, defaults.riderProfile.mobility))
    : [];

  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt:
      typeof raw.updatedAt === 'string' && raw.updatedAt.length > 0
        ? raw.updatedAt
        : defaults.updatedAt,
    riderProfile,
    mobilityAssessments,
    gymWorkouts: Array.isArray(raw.gymWorkouts)
      ? (deepClone(raw.gymWorkouts.filter(isValidIdRecord)) as SavedGymWorkout[])
      : [],
    bikeFitSessions: Array.isArray(raw.bikeFitSessions)
      ? (deepClone(raw.bikeFitSessions.filter(isValidIdRecord)) as BikeFitSession[])
      : [],
    gymBikeTargets,
    activeMirrorTargetId,
    aeroBaselines: Array.isArray(raw.aeroBaselines)
      ? (deepClone(raw.aeroBaselines.filter(isValidIdRecord)) as AeroBaselineSession[])
      : [],
    preferences,
  };
}

export function loadStore(storage?: StorageLike | null): VeloKineticsStore {
  const resolved = resolveStorage(storage);
  if (!resolved) return createDefaultStore();

  try {
    const raw = resolved.getItem(STORAGE_KEY);
    if (!raw) return createDefaultStore();
    const parsed: unknown = stripDangerousKeys(JSON.parse(raw, safeJsonReviver));
    if (!isPlainObject(parsed) || parsed.schemaVersion !== SCHEMA_VERSION) {
      return createDefaultStore();
    }
    return normalizeStore(parsed);
  } catch {
    return createDefaultStore();
  }
}

function prunePass1(store: VeloKineticsStore): VeloKineticsStore {
  const rawWorkouts = Array.isArray(store.gymWorkouts) ? store.gymWorkouts : [];
  const workouts = rawWorkouts
    .filter((w): w is SavedGymWorkout => isValidIdRecord(w))
    .slice(-PRUNE_PASS1_MAX_WORKOUTS)
    .map((w) => ({
      ...w,
      series: Array.isArray(w.series)
        ? downsampleSeries(w.series, PRUNE_PASS1_MAX_SERIES_POINTS)
        : [],
    }));
  return {
    ...store,
    gymWorkouts: workouts,
  };
}

function prunePass2(store: VeloKineticsStore): VeloKineticsStore {
  const rawWorkouts = Array.isArray(store.gymWorkouts) ? store.gymWorkouts : [];
  const workouts = rawWorkouts
    .filter((w): w is SavedGymWorkout => isValidIdRecord(w))
    .slice(-PRUNE_PASS2_MAX_WORKOUTS)
    .map((w, idx, arr) => {
      const keepSnapshot = idx >= arr.length - 3;
      const base: SavedGymWorkout = {
        ...w,
        series: Array.isArray(w.series)
          ? downsampleSeries(w.series, PRUNE_PASS2_MAX_SERIES_POINTS)
          : [],
      };
      if (!keepSnapshot) {
        delete base.keyFrameSnapshot;
      }
      return base;
    });

  const rawFitSessions = Array.isArray(store.bikeFitSessions) ? store.bikeFitSessions : [];
  const fitSessions = rawFitSessions
    .filter((s): s is BikeFitSession => isValidIdRecord(s))
    .map((s, idx, arr) => {
      const keepImage = idx >= arr.length - 10;
      if (keepImage) return s;
      const copy = { ...s };
      delete copy.keyframeDataUrl;
      return copy;
    });

  return {
    ...store,
    gymWorkouts: workouts,
    bikeFitSessions: fitSessions,
  };
}

function prunePass3(store: VeloKineticsStore): VeloKineticsStore {
  const rawWorkouts = Array.isArray(store.gymWorkouts) ? store.gymWorkouts : [];
  const workouts = rawWorkouts
    .filter((w): w is SavedGymWorkout => isValidIdRecord(w))
    .slice(-3)
    .map((w) => {
      const copy: SavedGymWorkout = { ...w, series: [] };
      delete copy.keyFrameSnapshot;
      return copy;
    });

  const rawFitSessions = Array.isArray(store.bikeFitSessions) ? store.bikeFitSessions : [];
  const fitSessions = rawFitSessions
    .filter((s): s is BikeFitSession => isValidIdRecord(s))
    .slice(-3)
    .map((s) => {
      const copy = { ...s };
      delete copy.keyframeDataUrl;
      delete copy.keyframeLandmarks;
      return copy;
    });

  const rawAeroBaselines = Array.isArray(store.aeroBaselines) ? store.aeroBaselines : [];
  const rawMobilityAssessments = Array.isArray(store.mobilityAssessments)
    ? store.mobilityAssessments
    : [];

  return {
    ...store,
    gymWorkouts: workouts,
    bikeFitSessions: fitSessions,
    aeroBaselines: rawAeroBaselines
      .filter((a): a is AeroBaselineSession => isValidIdRecord(a))
      .slice(-3),
    mobilityAssessments: rawMobilityAssessments.filter((m) => isPlainObject(m)).slice(-10),
  };
}

export function saveStore(
  store: VeloKineticsStore,
  storage?: StorageLike | null
): SaveStoreResult {
  const resolved = resolveStorage(storage);
  if (!resolved) {
    return { ok: false, pruned: false, error: 'Storage unavailable' };
  }

  const basePayload: VeloKineticsStore = {
    ...store,
    schemaVersion: SCHEMA_VERSION,
    gymWorkouts: Array.isArray(store.gymWorkouts)
      ? store.gymWorkouts.slice(-MAX_GYM_WORKOUTS)
      : [],
  };

  try {
    resolved.setItem(STORAGE_KEY, JSON.stringify(basePayload));
    return { ok: true, pruned: false };
  } catch (err) {
    if (!isQuotaExceededError(err)) {
      return {
        ok: false,
        pruned: false,
        error: err instanceof Error ? err.message : 'Storage write failed',
      };
    }
  }

  const pruneAttempts = [prunePass1, prunePass2, prunePass3];
  let lastErr: unknown = null;

  for (const prune of pruneAttempts) {
    try {
      const prunedPayload = prune(basePayload);
      resolved.setItem(STORAGE_KEY, JSON.stringify(prunedPayload));
      return { ok: true, pruned: true };
    } catch (err) {
      lastErr = err;
      if (!isQuotaExceededError(err)) {
        return {
          ok: false,
          pruned: true,
          error: err instanceof Error ? err.message : 'Storage write failed',
        };
      }
    }
  }

  return {
    ok: false,
    pruned: true,
    error: lastErr instanceof Error ? lastErr.message : 'Storage quota exceeded',
  };
}

// ============================================================================
// JSON Backup Export & Validated Import (Replace / Merge)
// ============================================================================

export function exportStoreJson(store: VeloKineticsStore, nowIso?: string): string {
  const exportedAt = nowIso ?? new Date().toISOString();
  return JSON.stringify(
    {
      app: APP_IDENTIFIER,
      exportedAt,
      ...store,
      schemaVersion: SCHEMA_VERSION,
    },
    null,
    2
  );
}

function validateIdCollection(value: unknown, fieldName: string): string | null {
  if (value === undefined) return null;
  if (!Array.isArray(value)) {
    return `Invalid "${fieldName}": expected an array.`;
  }
  for (let i = 0; i < value.length; i += 1) {
    const item = value[i];
    if (!isValidIdRecord(item)) {
      return `Invalid item in "${fieldName}" at index ${i}: missing string id.`;
    }
  }
  return null;
}

export function importStoreJson(
  rawJson: string,
  currentStore: VeloKineticsStore,
  mode: 'replace' | 'merge'
): ImportStoreResult {
  if (typeof rawJson !== 'string' || rawJson.trim().length === 0) {
    return { ok: false, error: 'Backup JSON is empty.' };
  }

  let parsed: unknown;
  try {
    parsed = stripDangerousKeys(JSON.parse(rawJson, safeJsonReviver));
  } catch {
    return { ok: false, error: 'Invalid JSON syntax.' };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, error: 'Backup JSON must be an object.' };
  }

  if ('app' in parsed && parsed.app !== APP_IDENTIFIER) {
    return { ok: false, error: 'Unrecognized backup file: app must be "VeloKinetics".' };
  }

  if (
    typeof parsed.schemaVersion !== 'number' ||
    !Number.isInteger(parsed.schemaVersion) ||
    parsed.schemaVersion !== SCHEMA_VERSION
  ) {
    return { ok: false, error: 'Missing or unsupported schemaVersion (expected 1).' };
  }

  if (!isPlainObject(parsed.riderProfile)) {
    return { ok: false, error: 'Missing or invalid riderProfile object.' };
  }

  const rp = parsed.riderProfile;
  if (typeof rp.name !== 'string') {
    return { ok: false, error: 'Invalid riderProfile.name: expected a string.' };
  }
  if (!isFiniteInRange(rp.heightCm, 80, 260)) {
    return { ok: false, error: 'Invalid riderProfile.heightCm (must be 80..260).' };
  }
  if (!isFiniteInRange(rp.bodyWeightKg, 20, 250)) {
    return { ok: false, error: 'Invalid riderProfile.bodyWeightKg (must be 20..250).' };
  }
  if (rp.bikeWeightKg !== undefined && !isFiniteInRange(rp.bikeWeightKg, 2, 40)) {
    return { ok: false, error: 'Invalid riderProfile.bikeWeightKg (must be 2..40).' };
  }
  if (rp.inseamCm !== undefined && !isFiniteInRange(rp.inseamCm, 40, 140)) {
    return { ok: false, error: 'Invalid riderProfile.inseamCm (must be 40..140).' };
  }
  if (rp.shoulderWidthCm !== undefined && !isFiniteInRange(rp.shoulderWidthCm, 20, 80)) {
    return { ok: false, error: 'Invalid riderProfile.shoulderWidthCm (must be 20..80).' };
  }
  if (!isFiniteInRange(rp.crankLengthMm, 120, 210)) {
    return { ok: false, error: 'Invalid riderProfile.crankLengthMm (must be 120..210).' };
  }
  if (!VALID_BIKE_TYPES.includes(rp.preferredBikeType as BikeType)) {
    return { ok: false, error: 'Invalid riderProfile.preferredBikeType.' };
  }
  if (!VALID_FIT_GOALS.includes(rp.fitGoal as FitGoal)) {
    return { ok: false, error: 'Invalid riderProfile.fitGoal.' };
  }

  if (!isPlainObject(rp.mobility)) {
    return { ok: false, error: 'Missing or invalid riderProfile.mobility object.' };
  }
  const mob = rp.mobility;
  if (
    !isFiniteInRange(mob.overallScore, 0, 100) ||
    !isFiniteInRange(mob.hamstringScore, 0, 100) ||
    !isFiniteInRange(mob.hipFlexionScore, 0, 100) ||
    !isFiniteInRange(mob.ankleDorsiScore, 0, 100) ||
    !isFiniteInRange(mob.thoracicShoulderScore, 0, 100)
  ) {
    return { ok: false, error: 'Invalid riderProfile.mobility scores (must be 0..100).' };
  }
  if (mob.source !== 'gym_assessment' && mob.source !== 'manual') {
    return { ok: false, error: 'Invalid riderProfile.mobility.source.' };
  }

  if (parsed.mobilityAssessments !== undefined) {
    if (!Array.isArray(parsed.mobilityAssessments)) {
      return { ok: false, error: 'Invalid "mobilityAssessments": expected an array.' };
    }
    for (let i = 0; i < parsed.mobilityAssessments.length; i += 1) {
      const entry = parsed.mobilityAssessments[i];
      if (!isPlainObject(entry)) {
        return {
          ok: false,
          error: `Invalid item in "mobilityAssessments" at index ${i}: expected an object.`,
        };
      }
      if (entry.source !== 'gym_assessment' && entry.source !== 'manual') {
        return {
          ok: false,
          error: `Invalid item in "mobilityAssessments" at index ${i}: invalid source.`,
        };
      }
      if (
        !isFiniteInRange(entry.hamstringScore, 0, 100) ||
        !isFiniteInRange(entry.hipFlexionScore, 0, 100) ||
        !isFiniteInRange(entry.ankleDorsiScore, 0, 100) ||
        !isFiniteInRange(entry.thoracicShoulderScore, 0, 100) ||
        (entry.overallScore !== undefined && !isFiniteInRange(entry.overallScore, 0, 100))
      ) {
        return {
          ok: false,
          error: `Invalid item in "mobilityAssessments" at index ${i}: scores must be 0..100.`,
        };
      }
    }
  }

  if (parsed.gymBikeTargets !== undefined) {
    if (!Array.isArray(parsed.gymBikeTargets)) {
      return { ok: false, error: 'Invalid "gymBikeTargets": expected an array.' };
    }
    for (let i = 0; i < parsed.gymBikeTargets.length; i += 1) {
      if (!isValidGymBikeAngleProfile(parsed.gymBikeTargets[i])) {
        return {
          ok: false,
          error: `Invalid item in "gymBikeTargets" at index ${i}: missing required label, bikeType, or angle target bands.`,
        };
      }
    }
  }

  const collectionChecks: Array<[unknown, string]> = [
    [parsed.gymWorkouts, 'gymWorkouts'],
    [parsed.bikeFitSessions, 'bikeFitSessions'],
    [parsed.aeroBaselines, 'aeroBaselines'],
  ];
  for (const [val, field] of collectionChecks) {
    const err = validateIdCollection(val, field);
    if (err) return { ok: false, error: err };
  }

  if (parsed.preferences !== undefined && !isPlainObject(parsed.preferences)) {
    return { ok: false, error: 'Invalid "preferences": expected an object.' };
  }

  const incoming = normalizeStore(deepClone(parsed));
  const nowIso = new Date().toISOString();

  if (mode === 'replace') {
    const nextStore: VeloKineticsStore = {
      ...incoming,
      schemaVersion: SCHEMA_VERSION,
      updatedAt: nowIso,
      gymBikeTargets: ensureDefaultGymBikeTargets(incoming.gymBikeTargets, nowIso),
    };
    if (!nextStore.gymBikeTargets.some((t) => t.id === nextStore.activeMirrorTargetId)) {
      nextStore.activeMirrorTargetId = 'default_road';
    }
    return {
      ok: true,
      store: nextStore,
      stats: {
        gymWorkouts: nextStore.gymWorkouts.length,
        bikeFitSessions: nextStore.bikeFitSessions.length,
        aeroBaselines: nextStore.aeroBaselines.length,
        gymBikeTargets: nextStore.gymBikeTargets.length,
      },
    };
  }

  // Merge mode: non-destructive deduplication by ID
  const currentClone = deepClone(currentStore);
  const mergedTargets = ensureDefaultGymBikeTargets(
    mergeById(currentClone.gymBikeTargets, incoming.gymBikeTargets),
    nowIso
  );
  const mergedWorkouts = mergeById(currentClone.gymWorkouts, incoming.gymWorkouts).slice(
    -MAX_GYM_WORKOUTS
  );
  const mergedFits = mergeById(currentClone.bikeFitSessions, incoming.bikeFitSessions);
  const mergedAero = mergeById(currentClone.aeroBaselines, incoming.aeroBaselines);
  const mergedMobilityLog = mergeMobilityAssessments(
    currentClone.mobilityAssessments,
    incoming.mobilityAssessments
  );

  const shouldAdoptIncomingMobility =
    incoming.riderProfile.mobility.source === 'gym_assessment' &&
    incoming.riderProfile.mobility.updatedAt > currentClone.riderProfile.mobility.updatedAt;

  const mergedRiderProfile: RiderProfile = shouldAdoptIncomingMobility
    ? {
        ...currentClone.riderProfile,
        mobility: deepClone(incoming.riderProfile.mobility),
      }
    : currentClone.riderProfile;

  const activeMirrorTargetId = mergedTargets.some((t) => t.id === currentClone.activeMirrorTargetId)
    ? currentClone.activeMirrorTargetId
    : 'default_road';

  const nextStore: VeloKineticsStore = {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: nowIso,
    riderProfile: mergedRiderProfile,
    mobilityAssessments: mergedMobilityLog,
    gymWorkouts: mergedWorkouts,
    bikeFitSessions: mergedFits,
    gymBikeTargets: mergedTargets,
    activeMirrorTargetId,
    aeroBaselines: mergedAero,
    preferences: currentClone.preferences,
  };

  return {
    ok: true,
    store: nextStore,
    stats: {
      gymWorkouts: nextStore.gymWorkouts.length,
      bikeFitSessions: nextStore.bikeFitSessions.length,
      aeroBaselines: nextStore.aeroBaselines.length,
      gymBikeTargets: nextStore.gymBikeTargets.length,
    },
  };
}
