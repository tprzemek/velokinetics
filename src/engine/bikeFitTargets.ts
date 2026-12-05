import type {
  AngleBand,
  BikeFitMetrics,
  BikeFitProfile,
  BikeFitTargetRanges,
  BikeType,
  FitGoal,
  MobilityProfile,
  RiderProfile,
} from '../types/biomechanics';
import { clamp, cyclingKneeInternal } from './geometry';

export const CRANK_LENGTH_OPTIONS_MM = [160, 162.5, 165, 167.5, 170, 172.5, 175, 177.5] as const;

export const DEFAULT_CRANK_LENGTH_MM = 170;
export const CRANK_TO_INSEAM_MAX_RATIO = 0.215; // 21.5% of inseam (mm)
export const CRANK_HIP_DEG_PER_MM = 0.45; // ~1.125 deg TDC closed-hip change per 2.5 mm crank change

export type CrankInsightReason =
  | 'pinched_hip_long_crank'
  | 'excessive_tdc_knee_flexion_at_max_extension'
  | 'crank_exceeds_inseam_ratio';

export interface CrankLengthInsight {
  triggered: boolean;
  reasons: CrankInsightReason[];
  currentCrankMm: number;
  suggestedCrankMm: number;
  crankDeltaMm: number;
  expectedHipOpeningDeg: number;
  crankToInseamRatio: number;
  proportionalIdealMm: number;
  severity: 'none' | 'yellow' | 'red';
  message: string | null;
}

export interface SafeClosedHipFloor {
  safeMinDeg: number;
  cautionMinDeg: number;
}

interface DisciplineBaseTargets {
  bdcKneeFlexionDeg: AngleBand;
  tdcMaxKneeFlexionDeg: AngleBand;
  tdcClosedHipAngleDeg: AngleBand;
  bdcOpenHipAngleDeg: AngleBand;
  bdcAnkleAngleDeg: AngleBand;
  kopsOffsetMm: AngleBand;
  backAngleDeg: AngleBand;
  shoulderAngleDeg: AngleBand;
  elbowAngleDeg: AngleBand;
  hipVerticalRockMaxMm: number;
  frontWeightPct: AngleBand;
}

const DISCIPLINE_BASE_TARGETS: Record<BikeType, DisciplineBaseTargets> = {
  road: {
    bdcKneeFlexionDeg: { min: 32, max: 40, ideal: 36 },
    tdcMaxKneeFlexionDeg: { min: 104, max: 114, ideal: 109 },
    tdcClosedHipAngleDeg: { min: 55, max: 68, ideal: 61.5 },
    bdcOpenHipAngleDeg: { min: 100, max: 116, ideal: 108 },
    bdcAnkleAngleDeg: { min: 90, max: 110, ideal: 100 },
    kopsOffsetMm: { min: -15, max: 15, ideal: 0 },
    backAngleDeg: { min: 38, max: 46, ideal: 42 },
    shoulderAngleDeg: { min: 78, max: 92, ideal: 85 },
    elbowAngleDeg: { min: 145, max: 165, ideal: 155 },
    hipVerticalRockMaxMm: 14,
    frontWeightPct: { min: 35, max: 45, ideal: 40 },
  },
  gravel: {
    bdcKneeFlexionDeg: { min: 34, max: 42, ideal: 38 },
    tdcMaxKneeFlexionDeg: { min: 104, max: 114, ideal: 109 },
    tdcClosedHipAngleDeg: { min: 58, max: 72, ideal: 65 },
    bdcOpenHipAngleDeg: { min: 104, max: 120, ideal: 112 },
    bdcAnkleAngleDeg: { min: 90, max: 110, ideal: 100 },
    kopsOffsetMm: { min: -20, max: 10, ideal: -5 },
    backAngleDeg: { min: 42, max: 50, ideal: 46 },
    shoulderAngleDeg: { min: 74, max: 88, ideal: 81 },
    elbowAngleDeg: { min: 140, max: 162, ideal: 151 },
    hipVerticalRockMaxMm: 15,
    frontWeightPct: { min: 33, max: 43, ideal: 38 },
  },
  tt_tri: {
    bdcKneeFlexionDeg: { min: 30, max: 38, ideal: 34 },
    tdcMaxKneeFlexionDeg: { min: 100, max: 112, ideal: 106 },
    tdcClosedHipAngleDeg: { min: 46, max: 58, ideal: 52 },
    bdcOpenHipAngleDeg: { min: 90, max: 106, ideal: 98 },
    bdcAnkleAngleDeg: { min: 92, max: 112, ideal: 102 },
    kopsOffsetMm: { min: 15, max: 65, ideal: 40 },
    backAngleDeg: { min: 12, max: 24, ideal: 18 },
    shoulderAngleDeg: { min: 82, max: 96, ideal: 89 },
    elbowAngleDeg: { min: 85, max: 105, ideal: 95 },
    hipVerticalRockMaxMm: 12,
    frontWeightPct: { min: 45, max: 55, ideal: 50 },
  },
};

interface FitGoalOffsets {
  backDeltaRoadGravel: number;
  backDeltaTt: number;
  bdcKneeDelta: number;
  tdcKneeDelta: number;
  closedHipDelta: number;
  openHipDelta: number;
  shoulderDelta: number;
  kopsDelta: number;
  frontWeightDelta: number;
}

const FIT_GOAL_OFFSETS: Record<FitGoal, FitGoalOffsets> = {
  comfort: {
    backDeltaRoadGravel: 5,
    backDeltaTt: 4,
    bdcKneeDelta: 2,
    tdcKneeDelta: 2,
    closedHipDelta: 4,
    openHipDelta: 3,
    shoulderDelta: -5,
    kopsDelta: -10,
    frontWeightDelta: -2,
  },
  balanced: {
    backDeltaRoadGravel: 0,
    backDeltaTt: 0,
    bdcKneeDelta: 0,
    tdcKneeDelta: 0,
    closedHipDelta: 0,
    openHipDelta: 0,
    shoulderDelta: 0,
    kopsDelta: 0,
    frontWeightDelta: 0,
  },
  performance_aero: {
    backDeltaRoadGravel: -5,
    backDeltaTt: -4,
    bdcKneeDelta: -2,
    tdcKneeDelta: 0,
    closedHipDelta: -3,
    openHipDelta: -3,
    shoulderDelta: 4,
    kopsDelta: 10,
    frontWeightDelta: 2,
  },
};

function round1(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

function roundHalf(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 2) / 2;
}

function snapTo2Point5(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_CRANK_LENGTH_MM;
  return Math.round(value / 2.5) * 2.5;
}

function makeBand(minVal: number, maxVal: number, idealVal?: number): AngleBand {
  const safeMin = round1(Math.min(minVal, maxVal));
  const safeMax = round1(Math.max(minVal, maxVal));
  const rawIdeal = idealVal !== undefined && Number.isFinite(idealVal) ? idealVal : (safeMin + safeMax) / 2;
  const safeIdeal = round1(clamp(rawIdeal, safeMin, safeMax));
  return {
    min: safeMin,
    max: safeMax,
    ideal: safeIdeal,
  };
}

function resolveEffectiveHeightCm(riderHeightCm: number): number {
  if (!Number.isFinite(riderHeightCm) || riderHeightCm <= 0) return 178;
  return round1(clamp(riderHeightCm, 140, 215));
}

function resolveEffectiveInseamCm(inseamCm: number, riderHeightCm: number): number {
  if (Number.isFinite(inseamCm) && inseamCm > 0) {
    return round1(clamp(inseamCm, 55, 115));
  }
  const height = resolveEffectiveHeightCm(riderHeightCm);
  return round1(clamp(height * 0.47, 55, 115));
}

function resolveEffectiveCrankMm(crankLengthMm: number): number {
  if (!Number.isFinite(crankLengthMm) || crankLengthMm <= 0) return DEFAULT_CRANK_LENGTH_MM;
  return round1(clamp(crankLengthMm, 160, 177.5));
}

function sanitizeMobilityScore(score: number | undefined, fallback: number): number {
  if (score === undefined || !Number.isFinite(score)) return clamp(fallback, 0, 100);
  return clamp(score, 0, 100);
}

/**
 * Normalizes a 0..100 mobility score around the balanced baseline (60).
 * 20 -> -1.0, 60 -> 0.0, 100 -> +1.0 (clamped to [-1.5, +1.0]).
 */
export function normalizeMobilityDeviation(score: number): number {
  const s = clamp(Number.isFinite(score) ? score : 60, 0, 100);
  return (s - 60) / 40;
}

/**
 * Builds a sanitized BikeFitProfile from the persisted RiderProfile.
 */
export function buildBikeFitProfileFromRider(
  rider: RiderProfile,
  overrides?: Partial<BikeFitProfile>
): BikeFitProfile {
  const rawHeight = overrides?.riderHeightCm ?? rider.heightCm;
  const riderHeightCm = resolveEffectiveHeightCm(rawHeight);
  const rawInseam = overrides?.inseamCm ?? rider.inseamCm;
  const inseamCm = resolveEffectiveInseamCm(rawInseam, riderHeightCm);
  const crankLengthMm = resolveEffectiveCrankMm(overrides?.crankLengthMm ?? rider.crankLengthMm);

  const rawMobility: MobilityProfile | undefined = overrides?.mobility ?? rider.mobility;
  const overallScore = Math.round(sanitizeMobilityScore(rawMobility?.overallScore, 60));
  const hamstringScore = Math.round(
    sanitizeMobilityScore(rawMobility?.hamstringScore, overallScore)
  );
  const hipFlexionScore = Math.round(
    sanitizeMobilityScore(rawMobility?.hipFlexionScore, overallScore)
  );
  const ankleDorsiScore = Math.round(
    sanitizeMobilityScore(rawMobility?.ankleDorsiScore, overallScore)
  );
  const thoracicShoulderScore = Math.round(
    sanitizeMobilityScore(rawMobility?.thoracicShoulderScore, overallScore)
  );
  const tier: MobilityProfile['tier'] =
    overallScore < 50 ? 'limited' : overallScore < 75 ? 'moderate' : 'high';
  const mobility: MobilityProfile = {
    source: rawMobility?.source === 'gym_assessment' ? 'gym_assessment' : 'manual',
    overallScore,
    tier,
    hamstringScore,
    hipFlexionScore,
    ankleDorsiScore,
    thoracicShoulderScore,
    ...(rawMobility?.drills ? { drills: rawMobility.drills } : {}),
    updatedAt:
      typeof rawMobility?.updatedAt === 'string' && rawMobility.updatedAt.length > 0
        ? rawMobility.updatedAt
        : new Date().toISOString(),
  };

  return {
    bikeType: overrides?.bikeType ?? rider.preferredBikeType,
    fitGoal: overrides?.fitGoal ?? rider.fitGoal,
    crankLengthMm,
    riderHeightCm,
    inseamCm,
    mobility,
  };
}

/**
 * Safe TDC closed hip angle floor shared with Section 2B Aero Guardrail.
 * Lower hip-flexion mobility raises the safe minimum floor so aero goals
 * never push an athlete into hip impingement.
 */
export function computeSafeClosedHipFloor(
  bikeType: BikeType,
  hipFlexionScore: number
): SafeClosedHipFloor {
  const baseFloor = bikeType === 'tt_tri' ? 44 : bikeType === 'gravel' ? 55 : 52;
  const mHip = normalizeMobilityDeviation(hipFlexionScore);
  const minFloor = bikeType === 'tt_tri' ? 38 : 46;
  const safeMinDeg = round1(clamp(baseFloor - 4.0 * mHip, minFloor, 68));
  const cautionMinDeg = round1(safeMinDeg + 3);
  return { safeMinDeg, cautionMinDeg };
}

/**
 * Computes proportional cycling crank length (~20.2% of inseam), snapped to 2.5 mm in [160, 175].
 */
export function computeProportionalCrankMm(inseamCm: number): number {
  const safeInseamCm = Number.isFinite(inseamCm) && inseamCm > 0 ? clamp(inseamCm, 55, 115) : 83;
  const rawMm = 0.202 * (safeInseamCm * 10);
  return clamp(snapTo2Point5(rawMm), 160, 175);
}

/**
 * Deterministic target-range calculator coupling Bike Type, Fit Goal,
 * 4-domain Mobility Profile, Crank Length, and Rider Anthropometrics.
 */
export function computeBikeFitTargetRanges(profile: BikeFitProfile): BikeFitTargetRanges {
  const base = DISCIPLINE_BASE_TARGETS[profile.bikeType] ?? DISCIPLINE_BASE_TARGETS.road;
  const goal = FIT_GOAL_OFFSETS[profile.fitGoal] ?? FIT_GOAL_OFFSETS.balanced;

  const overallFallback = sanitizeMobilityScore(profile.mobility?.overallScore, 60);
  const hamScore = sanitizeMobilityScore(profile.mobility?.hamstringScore, overallFallback);
  const hipScore = sanitizeMobilityScore(profile.mobility?.hipFlexionScore, overallFallback);
  const ankScore = sanitizeMobilityScore(profile.mobility?.ankleDorsiScore, overallFallback);
  const thorScore = sanitizeMobilityScore(profile.mobility?.thoracicShoulderScore, overallFallback);

  const mHam = normalizeMobilityDeviation(hamScore);
  const mHip = normalizeMobilityDeviation(hipScore);
  const mAnk = normalizeMobilityDeviation(ankScore);
  const mThor = normalizeMobilityDeviation(thorScore);

  const effectiveHeightCm = resolveEffectiveHeightCm(profile.riderHeightCm);
  const effectiveInseamCm = resolveEffectiveInseamCm(profile.inseamCm, effectiveHeightCm);
  const effectiveCrankMm = resolveEffectiveCrankMm(profile.crankLengthMm);

  const inseamScale = clamp(effectiveInseamCm / 83, 0.85, 1.15);
  const crankDeltaMm = effectiveCrankMm - DEFAULT_CRANK_LENGTH_MM;

  // 1. BDC Knee Flexion (+ exact internal mirror)
  const bdcKneeShift = goal.bdcKneeDelta - 2.5 * mHam;
  const bdcMinRaw = clamp(base.bdcKneeFlexionDeg.min + bdcKneeShift, 28, 42);
  const bdcMaxRaw = clamp(Math.max(base.bdcKneeFlexionDeg.max + bdcKneeShift, bdcMinRaw + 6), 34, 48);
  const bdcKneeFlexionDeg = makeBand(
    bdcMinRaw,
    bdcMaxRaw,
    base.bdcKneeFlexionDeg.ideal + bdcKneeShift
  );
  const bdcKneeInternalDeg = makeBand(
    cyclingKneeInternal(bdcKneeFlexionDeg.max),
    cyclingKneeInternal(bdcKneeFlexionDeg.min),
    cyclingKneeInternal(bdcKneeFlexionDeg.ideal)
  );

  // 2. TDC Max Knee Flexion (anchored to anatomical limits so long-crank compression is caught)
  const tdcKneeMin = clamp(base.tdcMaxKneeFlexionDeg.min + goal.tdcKneeDelta, 95, 112);
  const tdcKneeMax = clamp(base.tdcMaxKneeFlexionDeg.max + goal.tdcKneeDelta, tdcKneeMin + 8, 120);
  const tdcMaxKneeFlexionDeg = makeBand(
    tdcKneeMin,
    tdcKneeMax,
    base.tdcMaxKneeFlexionDeg.ideal + goal.tdcKneeDelta
  );

  // 3. TDC Closed Hip Angle (never lowered for longer cranks; floored by mobility guardrail)
  const safeHipFloor = computeSafeClosedHipFloor(profile.bikeType, hipScore).safeMinDeg;
  const closedHipShift = goal.closedHipDelta - 4.0 * mHip;
  const closedHipMin = Math.max(base.tdcClosedHipAngleDeg.min + closedHipShift, safeHipFloor);
  const closedHipMax = Math.max(base.tdcClosedHipAngleDeg.max + closedHipShift, closedHipMin + 8);
  const tdcClosedHipAngleDeg = makeBand(
    closedHipMin,
    closedHipMax,
    base.tdcClosedHipAngleDeg.ideal + closedHipShift
  );

  // 4. BDC Open Hip Angle (scales slightly with crank stroke arc)
  const openHipShift = goal.openHipDelta + 0.25 * crankDeltaMm;
  const bdcOpenHipAngleDeg = makeBand(
    clamp(base.bdcOpenHipAngleDeg.min + openHipShift, 82, 124),
    clamp(base.bdcOpenHipAngleDeg.max + openHipShift, 94, 136),
    base.bdcOpenHipAngleDeg.ideal + openHipShift
  );

  // 5. BDC Ankle Angle (tighter ankle dorsiflexion shifts acceptable plantarflexion higher)
  const ankleShift = -4.0 * mAnk;
  const ankleMin = clamp(base.bdcAnkleAngleDeg.min + ankleShift, 80, 112);
  const ankleMax = clamp(Math.max(base.bdcAnkleAngleDeg.max + ankleShift, ankleMin + 10), 92, 122);
  const bdcAnkleAngleDeg = makeBand(ankleMin, ankleMax, base.bdcAnkleAngleDeg.ideal + ankleShift);

  // 6. 3 o'clock KOPS Fore-Aft (midpoint shifts by goal, half-width scales subtly with inseam)
  const baseKopsHalf = (base.kopsOffsetMm.max - base.kopsOffsetMm.min) / 2;
  const scaledKopsHalf = roundHalf(baseKopsHalf * inseamScale);
  const kopsIdeal = base.kopsOffsetMm.ideal + goal.kopsDelta;
  const kopsOffsetMm = makeBand(kopsIdeal - scaledKopsHalf, kopsIdeal + scaledKopsHalf, kopsIdeal);

  // 7. Back / Torso Angle
  const backGoalDelta = profile.bikeType === 'tt_tri' ? goal.backDeltaTt : goal.backDeltaRoadGravel;
  const backFloor = profile.bikeType === 'tt_tri' ? 8 : 24;
  const backMinRaw = Math.max(
    base.backAngleDeg.min + backGoalDelta - 3.0 * mHam - 2.5 * mThor,
    backFloor
  );
  const backMaxRaw = Math.max(base.backAngleDeg.max + backGoalDelta - 2.5 * mThor, backMinRaw + 6);
  const backAngleDeg = makeBand(backMinRaw, backMaxRaw, (backMinRaw + backMaxRaw) / 2);

  // 8. Shoulder Angle
  const shMin = clamp(base.shoulderAngleDeg.min + goal.shoulderDelta, 65, 96);
  const shMax = clamp(
    Math.max(base.shoulderAngleDeg.max + goal.shoulderDelta + 4.0 * mThor, shMin + 8),
    75,
    108
  );
  const shoulderAngleDeg = makeBand(shMin, shMax, (shMin + shMax) / 2);

  // 9. Elbow Angle
  const elbowAngleDeg = makeBand(
    base.elbowAngleDeg.min,
    base.elbowAngleDeg.max,
    base.elbowAngleDeg.ideal
  );

  // 10. Front Weight %
  const fwMin = clamp(base.frontWeightPct.min + goal.frontWeightDelta, 26, 56);
  const fwMax = clamp(base.frontWeightPct.max + goal.frontWeightDelta, fwMin + 6, 62);
  const frontWeightPct = makeBand(fwMin, fwMax, base.frontWeightPct.ideal + goal.frontWeightDelta);

  return {
    bdcKneeFlexionDeg,
    bdcKneeInternalDeg,
    tdcMaxKneeFlexionDeg,
    tdcClosedHipAngleDeg,
    bdcOpenHipAngleDeg,
    bdcAnkleAngleDeg,
    kopsOffsetMm,
    backAngleDeg,
    shoulderAngleDeg,
    elbowAngleDeg,
    hipVerticalRockMaxMm: base.hipVerticalRockMaxMm,
    frontWeightPct,
  };
}

/**
 * Evaluates all 3 biomechanical Crank-Length Insight trigger conditions and quantifies
 * the expected TDC closed-hip opening (+deg) from moving to a shorter crank arm.
 */
export function evaluateCrankLengthInsight(
  profile: BikeFitProfile,
  metrics: Pick<
    BikeFitMetrics,
    'tdcClosedHipAngleDeg' | 'tdcMaxKneeFlexionDeg' | 'bdcKneeFlexionDeg'
  >,
  targets: BikeFitTargetRanges
): CrankLengthInsight {
  const effectiveHeightCm = resolveEffectiveHeightCm(profile.riderHeightCm);
  const effectiveInseamCm = resolveEffectiveInseamCm(profile.inseamCm, effectiveHeightCm);
  const currentCrankMm = resolveEffectiveCrankMm(profile.crankLengthMm);
  const crankToInseamRatio = Number((currentCrankMm / (effectiveInseamCm * 10)).toFixed(4));
  const proportionalIdealMm = computeProportionalCrankMm(effectiveInseamCm);

  const reasons: CrankInsightReason[] = [];

  // Trigger 1: Pinched TDC closed hip on >= 170 mm cranks
  if (
    Number.isFinite(metrics.tdcClosedHipAngleDeg) &&
    metrics.tdcClosedHipAngleDeg < targets.tdcClosedHipAngleDeg.min &&
    currentCrankMm >= 170
  ) {
    reasons.push('pinched_hip_long_crank');
  }

  // Trigger 2: Excessive TDC knee flexion while BDC knee is already near max safe extension
  if (
    Number.isFinite(metrics.tdcMaxKneeFlexionDeg) &&
    Number.isFinite(metrics.bdcKneeFlexionDeg) &&
    metrics.tdcMaxKneeFlexionDeg > targets.tdcMaxKneeFlexionDeg.max &&
    metrics.bdcKneeFlexionDeg <= targets.bdcKneeFlexionDeg.max
  ) {
    reasons.push('excessive_tdc_knee_flexion_at_max_extension');
  }

  // Trigger 3: Crank length exceeds 21.5% of rider inseam
  if (crankToInseamRatio > CRANK_TO_INSEAM_MAX_RATIO) {
    reasons.push('crank_exceeds_inseam_ratio');
  }

  if (reasons.length === 0 || currentCrankMm <= 160) {
    return {
      triggered: false,
      reasons: [],
      currentCrankMm,
      suggestedCrankMm: currentCrankMm,
      crankDeltaMm: 0,
      expectedHipOpeningDeg: 0,
      crankToInseamRatio,
      proportionalIdealMm,
      severity: 'none',
      message: null,
    };
  }

  const hipDeficit = Number.isFinite(metrics.tdcClosedHipAngleDeg)
    ? Math.max(0, targets.tdcClosedHipAngleDeg.min - metrics.tdcClosedHipAngleDeg)
    : 0;
  const deficitDrivenReduction =
    hipDeficit > 0
      ? clamp(Math.ceil(hipDeficit / CRANK_HIP_DEG_PER_MM / 2.5) * 2.5, 5, 10)
      : 5;

  const targetFromDeficit = currentCrankMm - deficitDrivenReduction;
  const desiredLower = Math.min(targetFromDeficit, proportionalIdealMm);
  const candidate = Math.min(currentCrankMm - 5, Math.max(160, desiredLower));
  const maxSuggested = Math.max(160, currentCrankMm - 2.5);
  const suggestedCrankMm = clamp(snapTo2Point5(candidate), 160, maxSuggested);
  const crankDeltaMm = round1(Math.max(0, currentCrankMm - suggestedCrankMm));
  const expectedHipOpeningDeg = round1(crankDeltaMm * CRANK_HIP_DEG_PER_MM);

  const severity: 'yellow' | 'red' =
    hipDeficit >= 4 || reasons.length >= 2 || crankToInseamRatio > 0.225 ? 'red' : 'yellow';

  const ratioPct = round1(crankToInseamRatio * 100);
  const reasonSuffix =
    reasons.includes('crank_exceeds_inseam_ratio') && !reasons.includes('pinched_hip_long_crank')
      ? ` (${currentCrankMm} mm is ${ratioPct}% of your ${effectiveInseamCm} cm inseam, above the 21.5% guideline).`
      : ' and reduces top-of-stroke knee compression.';

  const message = `Switching from ${currentCrankMm} mm to ${suggestedCrankMm} mm cranks opens your TDC closed hip angle by ~+${expectedHipOpeningDeg}°${reasonSuffix}`;

  return {
    triggered: true,
    reasons,
    currentCrankMm,
    suggestedCrankMm,
    crankDeltaMm,
    expectedHipOpeningDeg,
    crankToInseamRatio,
    proportionalIdealMm,
    severity,
    message,
  };
}
