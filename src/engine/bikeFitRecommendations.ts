import type {
  AngleBand,
  BikeFitMetrics,
  BikeFitProfile,
  BikeFitSession,
  BikeFitTargetRanges,
  BikeType,
  FitGoal,
  FitRecommendation,
  GymBikeAngleProfile,
  HealthStatus,
} from '../types/biomechanics';
import { clamp } from './geometry';
import { evaluateCrankLengthInsight, type CrankLengthInsight } from './bikeFitTargets';

export interface BikeFitEvaluationResult {
  recommendations: FitRecommendation[];
  crankInsight: CrankLengthInsight;
  overallScore: number;
  inRangeCount: number;
  priority1Blocked: boolean;
}

export type ComparisonTrend =
  | 'moved_into_range'
  | 'improved'
  | 'unchanged'
  | 'worsened'
  | 'moved_out_of_range';

export interface MetricDeltaRow {
  key: string;
  label: string;
  unit: 'deg' | 'mm';
  beforeValue: number;
  afterValue: number;
  delta: number;
  targetBand: AngleBand;
  beforeInRange: boolean;
  afterInRange: boolean;
  trend: ComparisonTrend;
}

export interface SessionComparisonResult {
  beforeId: string;
  afterId: string;
  scoreDelta: number;
  rows: MetricDeltaRow[];
  improvedCount: number;
  worsenedCount: number;
}

export interface BuildGymProfileInput {
  id?: string;
  sourceSessionId?: string;
  label?: string;
  profile: BikeFitProfile;
  targets: BikeFitTargetRanges;
  measuredShinAngleDeg?: number;
}

const BIKE_TYPE_LABELS: Record<BikeType, string> = {
  road: 'Road',
  gravel: 'Gravel',
  tt_tri: 'TT / Tri',
};

const FIT_GOAL_LABELS: Record<FitGoal, string> = {
  comfort: 'Comfort',
  balanced: 'Balanced',
  performance_aero: 'Performance / Aero',
};

function round1(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

function isInBand(value: number, band: AngleBand): boolean {
  return Number.isFinite(value) && value >= band.min && value <= band.max;
}

function scoreBand(value: number, band: AngleBand, decayPerUnit: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value >= band.min && value <= band.max) {
    const half = Math.max((band.max - band.min) / 2, 0.5);
    const dist = Math.abs(value - band.ideal);
    return 100 - 8 * clamp(dist / half, 0, 1);
  }
  const excess = value < band.min ? band.min - value : value - band.max;
  return clamp(92 - decayPerUnit * excess, 0, 92);
}

function scoreUpperCap(value: number, maxAllowed: number, decayPerUnit: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= maxAllowed) {
    return 100 - 6 * clamp(value / Math.max(maxAllowed, 1), 0, 1);
  }
  return clamp(94 - decayPerUnit * (value - maxAllowed), 0, 94);
}

/**
 * Computes weighted 0..100 Bike Fit overall score across lower-body extension,
 * hip clearance, torso/cockpit alignment, ankle control, and pelvic stability.
 */
export function computeBikeFitScore(
  metrics: BikeFitMetrics,
  targets: BikeFitTargetRanges
): number {
  const weightedSum =
    0.25 * scoreBand(metrics.bdcKneeFlexionDeg, targets.bdcKneeFlexionDeg, 6.5) +
    0.15 * scoreBand(metrics.tdcClosedHipAngleDeg, targets.tdcClosedHipAngleDeg, 7.0) +
    0.14 * scoreBand(metrics.backAngleDeg, targets.backAngleDeg, 5.5) +
    0.12 * scoreBand(metrics.kopsOffsetMm, targets.kopsOffsetMm, 2.2) +
    0.11 * scoreBand(metrics.shoulderAngleDeg, targets.shoulderAngleDeg, 5.0) +
    0.07 * scoreBand(metrics.elbowAngleDeg, targets.elbowAngleDeg, 4.5) +
    0.08 * scoreUpperCap(metrics.hipVerticalRockMm, targets.hipVerticalRockMaxMm, 6.0) +
    0.04 * scoreBand(metrics.bdcAnkleAngleDeg, targets.bdcAnkleAngleDeg, 4.5) +
    0.04 * scoreBand(metrics.tdcMaxKneeFlexionDeg, targets.tdcMaxKneeFlexionDeg, 5.0);

  return Math.round(clamp(weightedSum, 0, 100));
}

/**
 * Produces strict Priority 1 -> 4 (+ optional Priority 5 Crank Length) recommendations,
 * overall score /100, and kinematic coupling metadata.
 */
export function evaluateBikeFit(
  profile: BikeFitProfile,
  metrics: BikeFitMetrics,
  targets: BikeFitTargetRanges
): BikeFitEvaluationResult {
  const bdcFlex = round1(metrics.bdcKneeFlexionDeg);
  const bdcInt = round1(metrics.bdcKneeInternalDeg);
  const hipRock = round1(metrics.hipVerticalRockMm);
  const kopsMm = round1(metrics.kopsOffsetMm);
  const backDeg = round1(metrics.backAngleDeg);
  const tdcHipDeg = round1(metrics.tdcClosedHipAngleDeg);
  const shoulderDeg = round1(metrics.shoulderAngleDeg);
  const elbowDeg = round1(metrics.elbowAngleDeg);

  // -------------------------------------------------------------------------
  // Priority 1 — Saddle Height (Foundational)
  // -------------------------------------------------------------------------
  const hipRockExcess = metrics.hipVerticalRockMm > Math.max(18, targets.hipVerticalRockMaxMm + 4);
  let rec1: FitRecommendation;

  if (
    metrics.bdcKneeFlexionDeg < targets.bdcKneeFlexionDeg.min ||
    (hipRockExcess && metrics.bdcKneeFlexionDeg < targets.bdcKneeFlexionDeg.min + 3)
  ) {
    const rawMm = Math.max(0, targets.bdcKneeFlexionDeg.min + 2 - metrics.bdcKneeFlexionDeg) * 2.0;
    const deltaMm = clamp(Math.round(rawMm), 5, 25);
    const excess = Math.max(0, targets.bdcKneeFlexionDeg.min - metrics.bdcKneeFlexionDeg);
    const status: HealthStatus = excess > 4 || metrics.hipVerticalRockMm > 22 ? 'red' : 'yellow';

    const notes: string[] = [
      `BDC knee extension is too straight (${bdcFlex}° flex / ${bdcInt}° int; target ${targets.bdcKneeFlexionDeg.min}–${targets.bdcKneeFlexionDeg.max}°).`,
    ];
    if (hipRockExcess) {
      notes.push(`Excessive pelvic rocking (${hipRock} mm) confirms over-reaching at BDC.`);
    }
    if (metrics.anklingWarning) {
      notes.push('Compensatory toe-down ankling detected at BDC.');
    }

    rec1 = {
      priority: 1,
      target: 'saddle_height',
      title: 'Saddle Height',
      direction: 'lower',
      deltaMm,
      status,
      primaryMetricLabel: 'BDC Knee Flexion',
      measuredValue: bdcFlex,
      measuredUnit: 'deg',
      targetBand: { ...targets.bdcKneeFlexionDeg },
      summary: `${notes.join(' ')} Lower saddle by ~${deltaMm} mm.`,
      couplingNote:
        'Saddle height is Priority 1 (foundational) — lower saddle first and re-test before adjusting fore-aft or handlebars.',
      blockedByPriority1: false,
    };
  } else if (metrics.bdcKneeFlexionDeg > targets.bdcKneeFlexionDeg.max) {
    const rawMm = (metrics.bdcKneeFlexionDeg - (targets.bdcKneeFlexionDeg.max - 2)) * 2.0;
    const deltaMm = clamp(Math.round(rawMm), 5, 25);
    const excess = metrics.bdcKneeFlexionDeg - targets.bdcKneeFlexionDeg.max;
    const status: HealthStatus = excess > 4 ? 'red' : 'yellow';

    rec1 = {
      priority: 1,
      target: 'saddle_height',
      title: 'Saddle Height',
      direction: 'raise',
      deltaMm,
      status,
      primaryMetricLabel: 'BDC Knee Flexion',
      measuredValue: bdcFlex,
      measuredUnit: 'deg',
      targetBand: { ...targets.bdcKneeFlexionDeg },
      summary: `BDC knee remains overly flexed (${bdcFlex}° flex / ${bdcInt}° int; target ${targets.bdcKneeFlexionDeg.min}–${targets.bdcKneeFlexionDeg.max}°). Raise saddle by ~${deltaMm} mm to improve extension power and relieve patellar compression.`,
      couplingNote:
        'Saddle height is Priority 1 (foundational) — raise saddle first and re-test before adjusting fore-aft or handlebars.',
      blockedByPriority1: false,
    };
  } else {
    rec1 = {
      priority: 1,
      target: 'saddle_height',
      title: 'Saddle Height',
      direction: 'in_range',
      deltaMm: 0,
      status: 'green',
      primaryMetricLabel: 'BDC Knee Flexion',
      measuredValue: bdcFlex,
      measuredUnit: 'deg',
      targetBand: { ...targets.bdcKneeFlexionDeg },
      summary: `BDC knee extension (${bdcFlex}° flex / ${bdcInt}° int) and pelvic stability (${hipRock} mm rock) are squarely within target.`,
      couplingNote: metrics.anklingWarning
        ? 'Mild toe-down ankling observed at BDC — monitor calf fatigue and cleat fore-aft.'
        : undefined,
      blockedByPriority1: false,
    };
  }

  const priority1Blocked = rec1.direction !== 'in_range';
  const hipPinched = metrics.tdcClosedHipAngleDeg < targets.tdcClosedHipAngleDeg.min;

  // -------------------------------------------------------------------------
  // Priority 2 — Saddle Fore-Aft (3 o'clock KOPS + TDC Hip Coupling)
  // -------------------------------------------------------------------------
  let rec2: FitRecommendation;
  if (
    metrics.kopsOffsetMm < targets.kopsOffsetMm.min ||
    (hipPinched && metrics.kopsOffsetMm < targets.kopsOffsetMm.max - 5)
  ) {
    const rawMm = Math.max(targets.kopsOffsetMm.ideal - metrics.kopsOffsetMm, 5);
    const deltaMm = clamp(Math.round(rawMm), 5, 20);
    const excess = Math.max(0, targets.kopsOffsetMm.min - metrics.kopsOffsetMm);
    const hipDeficit = Math.max(0, targets.tdcClosedHipAngleDeg.min - metrics.tdcClosedHipAngleDeg);
    const status: HealthStatus = excess > 15 || hipDeficit > 4 ? 'red' : 'yellow';

    const reasonText =
      metrics.kopsOffsetMm < targets.kopsOffsetMm.min
        ? `Knee tracks ${Math.abs(kopsMm)} mm behind pedal spindle at 3 o'clock (target ${targets.kopsOffsetMm.min} to ${targets.kopsOffsetMm.max} mm).`
        : `TDC closed hip angle is pinched (${tdcHipDeg}° < ${targets.tdcClosedHipAngleDeg.min}°) with room to move forward within KOPS.`;

    rec2 = {
      priority: 2,
      target: 'saddle_fore_aft',
      title: 'Saddle Fore-Aft',
      direction: 'move_forward',
      deltaMm,
      status,
      primaryMetricLabel: "3 o'clock KOPS",
      measuredValue: kopsMm,
      measuredUnit: 'mm',
      targetBand: { ...targets.kopsOffsetMm },
      summary: `${reasonText} Slide saddle forward ~${deltaMm} mm to align over the pedal and open the hip.`,
      couplingNote:
        'Moving saddle 10 mm forward reduces effective saddle height by ~3 mm — re-check Priority 1 after adjustment.',
      blockedByPriority1: priority1Blocked,
    };
  } else if (metrics.kopsOffsetMm > targets.kopsOffsetMm.max) {
    const rawMm = metrics.kopsOffsetMm - targets.kopsOffsetMm.ideal;
    const deltaMm = clamp(Math.round(rawMm), 5, 20);
    const excess = metrics.kopsOffsetMm - targets.kopsOffsetMm.max;
    const status: HealthStatus = excess > 15 ? 'red' : 'yellow';

    rec2 = {
      priority: 2,
      target: 'saddle_fore_aft',
      title: 'Saddle Fore-Aft',
      direction: 'move_back',
      deltaMm,
      status,
      primaryMetricLabel: "3 o'clock KOPS",
      measuredValue: kopsMm,
      measuredUnit: 'mm',
      targetBand: { ...targets.kopsOffsetMm },
      summary: `Knee tracks +${kopsMm} mm ahead of pedal spindle at 3 o'clock (target ${targets.kopsOffsetMm.min} to ${targets.kopsOffsetMm.max} mm). Slide saddle rearward ~${deltaMm} mm to balance center of mass and offload the front of the knee.`,
      couplingNote:
        'Moving saddle 10 mm rearward increases effective saddle height by ~3 mm — re-check Priority 1 after adjustment.',
      blockedByPriority1: priority1Blocked,
    };
  } else {
    rec2 = {
      priority: 2,
      target: 'saddle_fore_aft',
      title: 'Saddle Fore-Aft',
      direction: 'in_range',
      deltaMm: 0,
      status: 'green',
      primaryMetricLabel: "3 o'clock KOPS",
      measuredValue: kopsMm,
      measuredUnit: 'mm',
      targetBand: { ...targets.kopsOffsetMm },
      summary: `3 o'clock knee-over-pedal-spindle alignment (${kopsMm >= 0 ? `+${kopsMm}` : kopsMm} mm) is well balanced for your profile.`,
      blockedByPriority1: priority1Blocked,
    };
  }

  // -------------------------------------------------------------------------
  // Priority 3 — Handlebar Height / Stack (Back Angle + Hip Pinch Guard)
  // -------------------------------------------------------------------------
  let rec3: FitRecommendation;
  if (
    metrics.backAngleDeg < targets.backAngleDeg.min ||
    (hipPinched && metrics.backAngleDeg <= targets.backAngleDeg.max)
  ) {
    const rawMm =
      metrics.backAngleDeg < targets.backAngleDeg.min
        ? (targets.backAngleDeg.min + 2 - metrics.backAngleDeg) * 8.5
        : Math.max(targets.tdcClosedHipAngleDeg.min - metrics.tdcClosedHipAngleDeg + 1, 1) * 8.5;
    const deltaMm = clamp(Math.round(rawMm / 5) * 5, 5, 30);
    const excess = Math.max(
      targets.backAngleDeg.min - metrics.backAngleDeg,
      targets.tdcClosedHipAngleDeg.min - metrics.tdcClosedHipAngleDeg,
      0
    );
    const status: HealthStatus = excess > 4 ? 'red' : 'yellow';

    const reasonText =
      metrics.backAngleDeg < targets.backAngleDeg.min
        ? `Torso angle (${backDeg}°) is lower than your ${targets.backAngleDeg.min}–${targets.backAngleDeg.max}° target.`
        : `TDC closed hip (${tdcHipDeg}°) is pinched below ${targets.tdcClosedHipAngleDeg.min}°.`;

    rec3 = {
      priority: 3,
      target: 'handlebar_stack',
      title: 'Handlebar Height (Stack)',
      direction: 'raise',
      deltaMm,
      status,
      primaryMetricLabel: 'Back / Torso Angle',
      measuredValue: backDeg,
      measuredUnit: 'deg',
      targetBand: { ...targets.backAngleDeg },
      summary: `${reasonText} Raise handlebar stack by ~${deltaMm} mm (spacers or higher-rise stem) to open the hip and sustain power comfortably.`,
      couplingNote:
        'Adding 10 mm of spacers slightly shortens effective reach by ~3–4 mm — re-check Priority 4.',
      blockedByPriority1: priority1Blocked,
    };
  } else if (metrics.backAngleDeg > targets.backAngleDeg.max && !hipPinched) {
    const rawMm = (metrics.backAngleDeg - (targets.backAngleDeg.max - 2)) * 8.5;
    const deltaMm = clamp(Math.round(rawMm / 5) * 5, 5, 30);
    const excess = metrics.backAngleDeg - targets.backAngleDeg.max;
    const status: HealthStatus = excess > 4 ? 'red' : 'yellow';

    rec3 = {
      priority: 3,
      target: 'handlebar_stack',
      title: 'Handlebar Height (Stack)',
      direction: 'lower',
      deltaMm,
      status,
      primaryMetricLabel: 'Back / Torso Angle',
      measuredValue: backDeg,
      measuredUnit: 'deg',
      targetBand: { ...targets.backAngleDeg },
      summary: `Torso angle (${backDeg}°) sits more upright than target (${targets.backAngleDeg.min}–${targets.backAngleDeg.max}°). Lower stack by ~${deltaMm} mm if hip clearance remains comfortable.`,
      couplingNote:
        'Removing 10 mm of spacers slightly lengthens effective reach by ~3–4 mm and closes hip angle — verify TDC hip clearance.',
      blockedByPriority1: priority1Blocked,
    };
  } else {
    rec3 = {
      priority: 3,
      target: 'handlebar_stack',
      title: 'Handlebar Height (Stack)',
      direction: 'in_range',
      deltaMm: 0,
      status: 'green',
      primaryMetricLabel: 'Back / Torso Angle',
      measuredValue: backDeg,
      measuredUnit: 'deg',
      targetBand: { ...targets.backAngleDeg },
      summary: hipPinched
        ? `Torso angle (${backDeg}°) is upright, but lowering stack is held due to tight TDC hip angle (${tdcHipDeg}°).`
        : `Back/torso angle (${backDeg}°) matches your target ${targets.backAngleDeg.min}–${targets.backAngleDeg.max}° range.`,
      blockedByPriority1: priority1Blocked,
    };
  }

  // -------------------------------------------------------------------------
  // Priority 4 — Handlebar Reach (Shoulder Angle + Road Locked-Elbow Guard)
  // -------------------------------------------------------------------------
  const lockedElbows = profile.bikeType !== 'tt_tri' && metrics.elbowAngleDeg > 168;
  let rec4: FitRecommendation;

  if (metrics.shoulderAngleDeg > targets.shoulderAngleDeg.max || lockedElbows) {
    const rawMm =
      metrics.shoulderAngleDeg > targets.shoulderAngleDeg.max
        ? (metrics.shoulderAngleDeg - (targets.shoulderAngleDeg.max - 2)) * 5.0
        : (metrics.elbowAngleDeg - 163) * 2.5;
    const deltaMm = clamp(Math.round(rawMm / 5) * 5, 10, 30);
    const excess = Math.max(
      metrics.shoulderAngleDeg - targets.shoulderAngleDeg.max,
      lockedElbows ? metrics.elbowAngleDeg - 168 : 0,
      0
    );
    const status: HealthStatus = excess > 6 ? 'red' : 'yellow';

    const reasonText =
      metrics.shoulderAngleDeg > targets.shoulderAngleDeg.max
        ? `Shoulder angle (${shoulderDeg}°) is over-extended past ${targets.shoulderAngleDeg.max}°${lockedElbows ? ` with locked elbows (${elbowDeg}°)` : ''}.`
        : `Elbows are nearly locked (${elbowDeg}° > 168°), indicating excessive reach.`;

    rec4 = {
      priority: 4,
      target: 'handlebar_reach',
      title: 'Handlebar Reach',
      direction: 'shorten',
      deltaMm,
      status,
      primaryMetricLabel: 'Shoulder Angle',
      measuredValue: shoulderDeg,
      measuredUnit: 'deg',
      targetBand: { ...targets.shoulderAngleDeg },
      summary: `${reasonText} Shorten cockpit reach by ~${deltaMm} mm (shorter stem or compact-reach bar).`,
      couplingNote:
        'Use a shorter stem or compact-reach bars to keep elbows softly bent and relieve neck/hand tension.',
      blockedByPriority1: priority1Blocked,
    };
  } else if (metrics.shoulderAngleDeg < targets.shoulderAngleDeg.min) {
    const rawMm = (targets.shoulderAngleDeg.min + 2 - metrics.shoulderAngleDeg) * 5.0;
    const deltaMm = clamp(Math.round(rawMm / 5) * 5, 10, 30);
    const excess = targets.shoulderAngleDeg.min - metrics.shoulderAngleDeg;
    const status: HealthStatus = excess > 6 ? 'red' : 'yellow';

    rec4 = {
      priority: 4,
      target: 'handlebar_reach',
      title: 'Handlebar Reach',
      direction: 'lengthen',
      deltaMm,
      status,
      primaryMetricLabel: 'Shoulder Angle',
      measuredValue: shoulderDeg,
      measuredUnit: 'deg',
      targetBand: { ...targets.shoulderAngleDeg },
      summary: `Shoulder angle (${shoulderDeg}°) feels cramped below ${targets.shoulderAngleDeg.min}°. Lengthen reach by ~${deltaMm} mm for better steering leverage and chest opening.`,
      couplingNote:
        'Longer reach slightly lowers torso angle — confirm comfort and back angle after stem change.',
      blockedByPriority1: priority1Blocked,
    };
  } else {
    rec4 = {
      priority: 4,
      target: 'handlebar_reach',
      title: 'Handlebar Reach',
      direction: 'in_range',
      deltaMm: 0,
      status: 'green',
      primaryMetricLabel: 'Shoulder Angle',
      measuredValue: shoulderDeg,
      measuredUnit: 'deg',
      targetBand: { ...targets.shoulderAngleDeg },
      summary: `Shoulder (${shoulderDeg}°) and elbow (${elbowDeg}°) angles show relaxed, balanced cockpit reach.`,
      blockedByPriority1: priority1Blocked,
    };
  }

  const recommendations: FitRecommendation[] = [rec1, rec2, rec3, rec4];
  const inRangeCount = recommendations.filter((r) => r.direction === 'in_range').length;

  // -------------------------------------------------------------------------
  // Optional Priority 5 — Crank Length Insight
  // -------------------------------------------------------------------------
  const crankInsight = evaluateCrankLengthInsight(profile, metrics, targets);
  if (crankInsight.triggered && crankInsight.crankDeltaMm > 0 && crankInsight.message) {
    recommendations.push({
      priority: 5,
      target: 'crank_length',
      title: 'Crank Length Insight',
      direction: 'shorter_cranks',
      deltaMm: crankInsight.crankDeltaMm,
      status: crankInsight.severity === 'red' ? 'red' : 'yellow',
      primaryMetricLabel: 'TDC Closed Hip Angle',
      measuredValue: tdcHipDeg,
      measuredUnit: 'deg',
      targetBand: { ...targets.tdcClosedHipAngleDeg },
      summary: crankInsight.message,
      couplingNote:
        'Shortening cranks by 5 mm raises the saddle by ~5 mm to preserve BDC knee extension.',
      blockedByPriority1: priority1Blocked,
    });
  }

  const overallScore = computeBikeFitScore(metrics, targets);

  return {
    recommendations,
    crankInsight,
    overallScore,
    inRangeCount,
    priority1Blocked,
  };
}

/**
 * Formats a concise directional badge for UI cards and reports.
 */
export function formatRecommendationBadge(rec: FitRecommendation): string {
  switch (rec.direction) {
    case 'in_range':
      return 'IN RANGE';
    case 'raise':
      return `RAISE +${rec.deltaMm} mm`;
    case 'lower':
      return `LOWER -${rec.deltaMm} mm`;
    case 'move_forward':
      return `MOVE FWD +${rec.deltaMm} mm`;
    case 'move_back':
      return `MOVE BACK -${rec.deltaMm} mm`;
    case 'shorten':
      return `SHORTEN -${rec.deltaMm} mm`;
    case 'lengthen':
      return `LENGTHEN +${rec.deltaMm} mm`;
    case 'shorter_cranks':
      return `CRANKS -${rec.deltaMm} mm`;
  }
}

/**
 * Builds a validated GymBikeAngleProfile compatible with Section 1 Bike-Angle Mirror
 * and `isValidGymBikeAngleProfile` in `src/engine/storage.ts`.
 */
export function buildGymBikeAngleProfile(
  input: BuildGymProfileInput,
  nowIso?: string
): GymBikeAngleProfile {
  const { profile, targets } = input;
  const rawId =
    input.id?.trim() ||
    input.sourceSessionId?.trim() ||
    `bikefit_${profile.bikeType}_${profile.fitGoal}`;
  const rawLabel =
    input.label?.trim() ||
    `${BIKE_TYPE_LABELS[profile.bikeType]} — ${FIT_GOAL_LABELS[profile.fitGoal]}`;

  const defaultShinBand: AngleBand =
    profile.bikeType === 'tt_tri'
      ? { min: 10, max: 22, ideal: 16 }
      : { min: 12, max: 24, ideal: 18 };

  let shinBand = defaultShinBand;
  if (
    input.measuredShinAngleDeg !== undefined &&
    Number.isFinite(input.measuredShinAngleDeg) &&
    input.measuredShinAngleDeg >= 4 &&
    input.measuredShinAngleDeg <= 36
  ) {
    const ideal = round1(clamp(input.measuredShinAngleDeg, 8, 28));
    shinBand = {
      min: round1(Math.max(4, ideal - 6)),
      max: round1(Math.min(36, ideal + 6)),
      ideal,
    };
  }

  return {
    id: rawId,
    ...(input.sourceSessionId ? { sourceSessionId: input.sourceSessionId } : {}),
    label: rawLabel,
    bikeType: profile.bikeType,
    updatedAt: nowIso ?? new Date().toISOString(),
    targets: {
      hipClosedDeg: { ...targets.tdcClosedHipAngleDeg },
      hipOpenDeg: { ...targets.bdcOpenHipAngleDeg },
      kneeFlexionTdcDeg: { ...targets.tdcMaxKneeFlexionDeg },
      kneeExtensionBdcFlexDeg: { ...targets.bdcKneeFlexionDeg },
      kneeExtensionBdcIntDeg: { ...targets.bdcKneeInternalDeg },
      torsoBackAngleDeg: { ...targets.backAngleDeg },
      shinAngleDeg: shinBand,
      shoulderAngleDeg: { ...targets.shoulderAngleDeg },
      elbowAngleDeg: { ...targets.elbowAngleDeg },
    },
  };
}

/**
 * Convenience wrapper converting a saved BikeFitSession into a GymBikeAngleProfile.
 */
export function sessionToGymBikeAngleProfile(
  session: BikeFitSession,
  nowIso?: string
): GymBikeAngleProfile {
  return buildGymBikeAngleProfile(
    {
      id: session.id,
      sourceSessionId: session.id,
      label: session.name,
      profile: session.profile,
      targets: session.targetRanges,
      measuredShinAngleDeg: session.metrics.shinAngle3OClockDeg,
    },
    nowIso
  );
}

/**
 * Compares two BikeFitSessions across 9 core biomechanical metrics against the After
 * session's target ranges, classifying each delta by clinical trend.
 */
export function compareBikeFitSessions(
  before: BikeFitSession,
  after: BikeFitSession
): SessionComparisonResult {
  const specs: Array<{
    key: string;
    label: string;
    unit: 'deg' | 'mm';
    beforeValue: number;
    afterValue: number;
    targetBand: AngleBand;
  }> = [
    {
      key: 'bdcKneeFlexionDeg',
      label: 'BDC Knee Flexion',
      unit: 'deg',
      beforeValue: before.metrics.bdcKneeFlexionDeg,
      afterValue: after.metrics.bdcKneeFlexionDeg,
      targetBand: after.targetRanges.bdcKneeFlexionDeg,
    },
    {
      key: 'tdcClosedHipAngleDeg',
      label: 'TDC Closed Hip',
      unit: 'deg',
      beforeValue: before.metrics.tdcClosedHipAngleDeg,
      afterValue: after.metrics.tdcClosedHipAngleDeg,
      targetBand: after.targetRanges.tdcClosedHipAngleDeg,
    },
    {
      key: 'tdcMaxKneeFlexionDeg',
      label: 'TDC Max Knee Flexion',
      unit: 'deg',
      beforeValue: before.metrics.tdcMaxKneeFlexionDeg,
      afterValue: after.metrics.tdcMaxKneeFlexionDeg,
      targetBand: after.targetRanges.tdcMaxKneeFlexionDeg,
    },
    {
      key: 'bdcOpenHipAngleDeg',
      label: 'BDC Open Hip',
      unit: 'deg',
      beforeValue: before.metrics.bdcOpenHipAngleDeg,
      afterValue: after.metrics.bdcOpenHipAngleDeg,
      targetBand: after.targetRanges.bdcOpenHipAngleDeg,
    },
    {
      key: 'bdcAnkleAngleDeg',
      label: 'BDC Ankle Angle',
      unit: 'deg',
      beforeValue: before.metrics.bdcAnkleAngleDeg,
      afterValue: after.metrics.bdcAnkleAngleDeg,
      targetBand: after.targetRanges.bdcAnkleAngleDeg,
    },
    {
      key: 'kopsOffsetMm',
      label: "3 o'clock KOPS",
      unit: 'mm',
      beforeValue: before.metrics.kopsOffsetMm,
      afterValue: after.metrics.kopsOffsetMm,
      targetBand: after.targetRanges.kopsOffsetMm,
    },
    {
      key: 'backAngleDeg',
      label: 'Back / Torso Angle',
      unit: 'deg',
      beforeValue: before.metrics.backAngleDeg,
      afterValue: after.metrics.backAngleDeg,
      targetBand: after.targetRanges.backAngleDeg,
    },
    {
      key: 'shoulderAngleDeg',
      label: 'Shoulder Angle',
      unit: 'deg',
      beforeValue: before.metrics.shoulderAngleDeg,
      afterValue: after.metrics.shoulderAngleDeg,
      targetBand: after.targetRanges.shoulderAngleDeg,
    },
    {
      key: 'elbowAngleDeg',
      label: 'Elbow Angle',
      unit: 'deg',
      beforeValue: before.metrics.elbowAngleDeg,
      afterValue: after.metrics.elbowAngleDeg,
      targetBand: after.targetRanges.elbowAngleDeg,
    },
  ];

  let improvedCount = 0;
  let worsenedCount = 0;

  const rows: MetricDeltaRow[] = specs.map((spec) => {
    const beforeVal = round1(spec.beforeValue);
    const afterVal = round1(spec.afterValue);
    const delta = round1(afterVal - beforeVal);
    const beforeInRange = isInBand(beforeVal, spec.targetBand);
    const afterInRange = isInBand(afterVal, spec.targetBand);

    let trend: ComparisonTrend;
    if (!beforeInRange && afterInRange) {
      trend = 'moved_into_range';
      improvedCount += 1;
    } else if (beforeInRange && !afterInRange) {
      trend = 'moved_out_of_range';
      worsenedCount += 1;
    } else if (Math.abs(delta) < 0.25) {
      trend = 'unchanged';
    } else {
      const beforeDist = Math.abs(beforeVal - spec.targetBand.ideal);
      const afterDist = Math.abs(afterVal - spec.targetBand.ideal);
      if (Math.abs(afterDist - beforeDist) < 1e-6) {
        trend = 'unchanged';
      } else if (afterDist < beforeDist) {
        trend = 'improved';
        improvedCount += 1;
      } else {
        trend = 'worsened';
        worsenedCount += 1;
      }
    }

    return {
      key: spec.key,
      label: spec.label,
      unit: spec.unit,
      beforeValue: beforeVal,
      afterValue: afterVal,
      delta,
      targetBand: { ...spec.targetBand },
      beforeInRange,
      afterInRange,
      trend,
    };
  });

  const beforeScore = Number.isFinite(before.overallScore) ? before.overallScore : 0;
  const afterScore = Number.isFinite(after.overallScore) ? after.overallScore : 0;

  return {
    beforeId: before.id,
    afterId: after.id,
    scoreDelta: Math.round(afterScore - beforeScore),
    rows,
    improvedCount,
    worsenedCount,
  };
}
