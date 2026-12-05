import type {
  ActiveSide,
  FacingDir,
  HealthStatus,
  Landmark2D,
  MobilityDrillId,
  MobilityDrillKey,
  MobilityProfile,
  SegmentStatusMap,
  VeloKineticsStore,
} from '../types/biomechanics';
import {
  POSE_LANDMARKS,
  angle2D,
  clamp,
  detectActiveSide,
  detectFacingDir,
  getSideIndices,
  segmentAngleFromVertical,
  signedSegmentAngleFromVertical,
} from './geometry';
import {
  computeMobilityOverallScore,
  computeMobilityTier,
  updateMobilityDrill,
} from './storage';

export type MobilityDirection = 'lower_is_better' | 'higher_is_better';

export interface MobilityDrillConfig {
  id: MobilityDrillId;
  drillKey: MobilityDrillKey;
  name: string;
  shortName: string;
  instruction: string;
  measuredLabel: string;
  direction: MobilityDirection;
  activeEntryDeg: number;
  holdTargetSec: number;
  scoreKnots: ReadonlyArray<readonly [number, number]>;
  guardrailSummary: string;
  bikeFitSummary: string;
  weightPct: number;
}

export const MOBILITY_DRILL_LIST: readonly MobilityDrillId[] = [
  'mob_hamstring',
  'mob_hip_flexion',
  'mob_ankle',
  'mob_thoracic',
] as const;

export const MOBILITY_DRILL_CONFIGS: Record<MobilityDrillId, MobilityDrillConfig> = {
  mob_hamstring: {
    id: 'mob_hamstring',
    drillKey: 'hamstring',
    name: 'Hamstring / Toe-Touch Hinge',
    shortName: 'Hamstring',
    instruction: 'Stand side-on with straight knees (>=160°), hinge at hips toward toes, and hold end range 3 s.',
    measuredLabel: 'Closed Hip Hinge Angle',
    direction: 'lower_is_better',
    activeEntryDeg: 135,
    holdTargetSec: 3.0,
    scoreKnots: [
      [55, 100],
      [70, 95],
      [85, 75],
      [100, 50],
      [120, 20],
      [140, 0],
    ],
    guardrailSummary: 'Keep knee straight >= 160°',
    bikeFitSummary: 'Governs sustainable pelvic rotation & lower back/torso angle on the bike.',
    weightPct: 30,
  },
  mob_hip_flexion: {
    id: 'mob_hip_flexion',
    drillKey: 'hipFlexion',
    name: 'Hip Flexion (Knee-to-Chest)',
    shortName: 'Hip Flexion',
    instruction: 'Stand upright side-on (torso <=22°), lift knee as high toward chest as possible, and hold 3 s.',
    measuredLabel: 'Closed Hip Flexion Angle',
    direction: 'lower_is_better',
    activeEntryDeg: 110,
    holdTargetSec: 3.0,
    scoreKnots: [
      [40, 100],
      [50, 95],
      [62, 75],
      [75, 50],
      [90, 20],
      [115, 0],
    ],
    guardrailSummary: 'Keep standing torso upright <= 22°',
    bikeFitSummary: 'Sets TDC Closed Hip safe floor & Aero Hip-Angle Guardrail (crank-length coupling).',
    weightPct: 30,
  },
  mob_ankle: {
    id: 'mob_ankle',
    drillKey: 'ankleDorsiflexion',
    name: 'Ankle Dorsiflexion Lunge',
    shortName: 'Ankle Dorsi',
    instruction: 'Drive lead knee forward over toes while keeping heel planted on floor (<=1.5 cm lift) for 3 s.',
    measuredLabel: 'Forward Shin Angle',
    direction: 'higher_is_better',
    activeEntryDeg: 12,
    holdTargetSec: 3.0,
    scoreKnots: [
      [10, 0],
      [18, 20],
      [25, 50],
      [32, 75],
      [38, 95],
      [45, 100],
    ],
    guardrailSummary: 'Keep heel planted (<= 1.5 cm lift)',
    bikeFitSummary: 'Influences BDC ankle range, ankling stability, and conservative saddle height.',
    weightPct: 20,
  },
  mob_thoracic: {
    id: 'mob_thoracic',
    drillKey: 'thoracicShoulder',
    name: 'Thoracic / Overhead Shoulder Reach',
    shortName: 'Thoracic / Shldr',
    instruction: 'Stand tall without arching lower back (|lean| <=8°), raise straight arms (>=155°) overhead and hold 3 s.',
    measuredLabel: 'Shoulder Flexion Angle',
    direction: 'higher_is_better',
    activeEntryDeg: 100,
    holdTargetSec: 3.0,
    scoreKnots: [
      [110, 0],
      [130, 20],
      [145, 50],
      [160, 75],
      [172, 95],
      [180, 100],
    ],
    guardrailSummary: 'Keep elbow >= 155° & neutral torso <= 8°',
    bikeFitSummary: 'Determines comfortable handlebar stack, reach extension, and TT aerobar comfort.',
    weightPct: 20,
  },
};

export function isMobilityDrillId(id: string): id is MobilityDrillId {
  return Object.prototype.hasOwnProperty.call(MOBILITY_DRILL_CONFIGS, id);
}

/**
 * Piecewise linear scoring from calibration knots sorted ascending by angleDeg.
 */
export function scoreMobilityAngle(drillId: MobilityDrillId, angleDeg: number): number {
  if (!Number.isFinite(angleDeg)) return 0;
  const knots = MOBILITY_DRILL_CONFIGS[drillId].scoreKnots;
  if (knots.length === 0) return 0;
  if (angleDeg <= knots[0][0]) return Math.round(clamp(knots[0][1], 0, 100));
  const last = knots[knots.length - 1];
  if (angleDeg >= last[0]) return Math.round(clamp(last[1], 0, 100));

  for (let i = 0; i < knots.length - 1; i += 1) {
    const [x0, y0] = knots[i];
    const [x1, y1] = knots[i + 1];
    if (angleDeg >= x0 && angleDeg <= x1) {
      const span = x1 - x0;
      const t = span > 1e-6 ? (angleDeg - x0) / span : 0;
      return Math.round(clamp(y0 + (y1 - y0) * t, 0, 100));
    }
  }
  return Math.round(clamp(last[1], 0, 100));
}

export interface MobilityFrameEvaluation {
  drillId: MobilityDrillId;
  angleDeg: number | null;
  liveScore: number;
  inActiveRange: boolean;
  guardrailPassed: boolean;
  guardrailWarnings: string[];
  guardrailValues: {
    kneeDeg?: number | null;
    heelLiftCm?: number | null;
    elbowDeg?: number | null;
    lumbarLeanDeg?: number | null;
  };
  segmentStatuses: SegmentStatusMap;
  status: HealthStatus;
}

export function evaluateMobilityFrame(
  drillId: MobilityDrillId,
  landmarks: readonly Landmark2D[],
  frameWidth: number,
  frameHeight: number,
  options?: {
    side?: ActiveSide;
    facingDir?: FacingDir;
    cmPerPx?: number;
    baselineHeelYNorm?: number | null;
    minVisibility?: number;
  }
): MobilityFrameEvaluation {
  const defaultStatuses: SegmentStatusMap = {
    torso: 'green',
    thigh: 'green',
    shin: 'green',
    upperArm: 'green',
    forearm: 'green',
    neckHead: 'green',
  };

  if (
    !Array.isArray(landmarks) ||
    landmarks.length < 33 ||
    !Number.isFinite(frameWidth) ||
    !Number.isFinite(frameHeight) ||
    frameWidth <= 0 ||
    frameHeight <= 0
  ) {
    return {
      drillId,
      angleDeg: null,
      liveScore: 0,
      inActiveRange: false,
      guardrailPassed: false,
      guardrailWarnings: ['Step fully into side camera view'],
      guardrailValues: {},
      segmentStatuses: defaultStatuses,
      status: 'red',
    };
  }

  const config = MOBILITY_DRILL_CONFIGS[drillId];
  const minVis = options?.minVisibility ?? 0.45;
  const vis = (i: number): boolean => {
    const lm = landmarks[i];
    return (
      lm !== undefined &&
      Number.isFinite(lm.x) &&
      Number.isFinite(lm.y) &&
      Number.isFinite(lm.visibility) &&
      lm.visibility >= minVis
    );
  };

  const side = options?.side ?? detectActiveSide(landmarks);
  const facingDir = options?.facingDir ?? detectFacingDir(landmarks, side);
  const idx = getSideIndices(side);
  const cmPerPx =
    options?.cmPerPx !== undefined && Number.isFinite(options.cmPerPx) && options.cmPerPx > 0
      ? options.cmPerPx
      : 0.2;

  const warnings: string[] = [];
  const segmentStatuses: SegmentStatusMap = { ...defaultStatuses };
  const guardrailValues: MobilityFrameEvaluation['guardrailValues'] = {};
  let angleDeg: number | null = null;

  switch (drillId) {
    case 'mob_hamstring': {
      if (vis(idx.shoulder) && vis(idx.hip) && vis(idx.knee)) {
        angleDeg = angle2D(
          landmarks[idx.shoulder],
          landmarks[idx.hip],
          landmarks[idx.knee],
          frameWidth,
          frameHeight
        );
      }
      const kneeDeg =
        vis(idx.hip) && vis(idx.knee) && vis(idx.ankle)
          ? angle2D(
              landmarks[idx.hip],
              landmarks[idx.knee],
              landmarks[idx.ankle],
              frameWidth,
              frameHeight
            )
          : null;
      guardrailValues.kneeDeg = kneeDeg;
      if (kneeDeg !== null && kneeDeg < 160) {
        warnings.push(`Keep knee straight >= 160° (currently ${Math.round(kneeDeg)}°)`);
        segmentStatuses.thigh = 'red';
        segmentStatuses.shin = 'red';
      }
      break;
    }

    case 'mob_hip_flexion': {
      const hipL =
        vis(POSE_LANDMARKS.LEFT_SHOULDER) &&
        vis(POSE_LANDMARKS.LEFT_HIP) &&
        vis(POSE_LANDMARKS.LEFT_KNEE)
          ? angle2D(
              landmarks[POSE_LANDMARKS.LEFT_SHOULDER],
              landmarks[POSE_LANDMARKS.LEFT_HIP],
              landmarks[POSE_LANDMARKS.LEFT_KNEE],
              frameWidth,
              frameHeight
            )
          : null;
      const hipR =
        vis(POSE_LANDMARKS.RIGHT_SHOULDER) &&
        vis(POSE_LANDMARKS.RIGHT_HIP) &&
        vis(POSE_LANDMARKS.RIGHT_KNEE)
          ? angle2D(
              landmarks[POSE_LANDMARKS.RIGHT_SHOULDER],
              landmarks[POSE_LANDMARKS.RIGHT_HIP],
              landmarks[POSE_LANDMARKS.RIGHT_KNEE],
              frameWidth,
              frameHeight
            )
          : null;
      if (hipL !== null && hipR !== null) {
        angleDeg = Math.min(hipL, hipR);
      } else {
        angleDeg = hipL ?? hipR;
      }

      const torsoVert =
        vis(idx.hip) && vis(idx.shoulder)
          ? segmentAngleFromVertical(
              landmarks[idx.hip],
              landmarks[idx.shoulder],
              frameWidth,
              frameHeight
            )
          : null;
      guardrailValues.lumbarLeanDeg = torsoVert;
      if (torsoVert !== null && torsoVert > 22) {
        warnings.push(`Keep standing torso upright <= 22° (currently ${Math.round(torsoVert)}°)`);
        segmentStatuses.torso = 'red';
      }
      break;
    }

    case 'mob_ankle': {
      if (vis(idx.ankle) && vis(idx.knee)) {
        const signedShin = signedSegmentAngleFromVertical(
          landmarks[idx.ankle],
          landmarks[idx.knee],
          frameWidth,
          frameHeight,
          facingDir
        );
        if (signedShin !== null) {
          angleDeg = Math.max(0, signedShin);
        }
      }
      const heel = landmarks[idx.heel];
      let heelLiftCm: number | null = null;
      if (
        vis(idx.heel) &&
        options?.baselineHeelYNorm != null &&
        Number.isFinite(options.baselineHeelYNorm)
      ) {
        heelLiftCm = Math.max(0, (options.baselineHeelYNorm - heel.y) * frameHeight * cmPerPx);
      }
      guardrailValues.heelLiftCm = heelLiftCm;
      if (heelLiftCm !== null && heelLiftCm > 1.5) {
        warnings.push(`Keep heel planted within 1.5 cm (lifted ${heelLiftCm.toFixed(1)} cm)`);
        segmentStatuses.shin = 'red';
      }
      break;
    }

    case 'mob_thoracic': {
      if (vis(idx.hip) && vis(idx.shoulder) && vis(idx.elbow)) {
        angleDeg = angle2D(
          landmarks[idx.hip],
          landmarks[idx.shoulder],
          landmarks[idx.elbow],
          frameWidth,
          frameHeight
        );
      }
      const elbowDeg =
        vis(idx.shoulder) && vis(idx.elbow) && vis(idx.wrist)
          ? angle2D(
              landmarks[idx.shoulder],
              landmarks[idx.elbow],
              landmarks[idx.wrist],
              frameWidth,
              frameHeight
            )
          : null;
      const torsoSigned =
        vis(idx.hip) && vis(idx.shoulder)
          ? signedSegmentAngleFromVertical(
              landmarks[idx.hip],
              landmarks[idx.shoulder],
              frameWidth,
              frameHeight,
              facingDir
            )
          : null;

      guardrailValues.elbowDeg = elbowDeg;
      guardrailValues.lumbarLeanDeg = torsoSigned !== null ? Math.abs(torsoSigned) : null;

      if (elbowDeg !== null && elbowDeg < 155) {
        warnings.push(`Keep elbow straight >= 155° (currently ${Math.round(elbowDeg)}°)`);
        segmentStatuses.upperArm = 'red';
        segmentStatuses.forearm = 'red';
      }
      if (torsoSigned !== null && Math.abs(torsoSigned) > 8) {
        warnings.push(`Avoid lumbar arch/lean > 8° (currently ${Math.round(Math.abs(torsoSigned))}°)`);
        segmentStatuses.torso = 'red';
      }
      break;
    }

    default: {
      const _ex: never = drillId;
      void _ex;
    }
  }

  const liveScore = angleDeg !== null ? scoreMobilityAngle(drillId, angleDeg) : 0;
  const inActiveRange =
    angleDeg !== null &&
    (config.direction === 'lower_is_better'
      ? angleDeg <= config.activeEntryDeg
      : angleDeg >= config.activeEntryDeg);

  const guardrailPassed = angleDeg !== null && warnings.length === 0;
  const status: HealthStatus =
    !guardrailPassed || liveScore < 50 ? 'red' : liveScore < 75 ? 'yellow' : 'green';

  if (guardrailPassed && status !== 'green') {
    if (drillId === 'mob_hamstring' || drillId === 'mob_hip_flexion') {
      segmentStatuses.torso = status;
      segmentStatuses.thigh = status;
    } else if (drillId === 'mob_ankle') {
      segmentStatuses.shin = status;
    } else if (drillId === 'mob_thoracic') {
      segmentStatuses.upperArm = status;
      segmentStatuses.forearm = status;
    }
  }

  return {
    drillId,
    angleDeg: angleDeg !== null ? Math.round(angleDeg * 10) / 10 : null,
    liveScore,
    inActiveRange,
    guardrailPassed,
    guardrailWarnings: warnings,
    guardrailValues,
    segmentStatuses,
    status,
  };
}

// ============================================================================
// 3-Second Hold-Peak Capture Tracker
// ============================================================================

export type MobilityHoldState = 'ready' | 'holding' | 'guardrail_fault' | 'captured';

export interface MobilityCaptureResult {
  drillId: MobilityDrillId;
  drillKey: MobilityDrillKey;
  angleDeg: number;
  score: number;
  recordedAt: string;
  bikeFitImpact: string;
}

export interface MobilityHoldStatus {
  state: MobilityHoldState;
  holdDurationSec: number;
  holdTargetSec: number;
  holdProgress01: number;
  peakAngleDeg: number | null;
  peakScore: number;
  frameEval: MobilityFrameEvaluation;
  capturedResult: MobilityCaptureResult | null;
}

export function describeBikeFitImpact(
  drillId: MobilityDrillId,
  score: number,
  angleDeg: number
): string {
  const s = Math.round(clamp(score, 0, 100));
  const a = Math.round(angleDeg * 10) / 10;
  switch (drillId) {
    case 'mob_hamstring':
      return s < 50
        ? `Limited hamstring (${a}°, ${s}/100): Bike Fit raises back-angle floor +8° to +10° to protect lumbar spine.`
        : s < 75
          ? `Moderate hamstring (${a}°, ${s}/100): Bike Fit shifts back-angle floor +4° to +5° for sustainable pelvis tilt.`
          : `High hamstring mobility (${a}°, ${s}/100): Supports aggressive road drops & low TT aero torso targets.`;
    case 'mob_hip_flexion':
      return s < 50
        ? `Limited hip flexion (${a}°, ${s}/100): Sets TDC closed-hip guardrail >= ${Math.round(a + 6)}° and favors shorter cranks.`
        : s < 75
          ? `Moderate hip flexion (${a}°, ${s}/100): Keeps TDC closed-hip floor >= ${Math.round(a + 6)}° in Bike Fit & Aero Simulator.`
          : `High hip flexion (${a}°, ${s}/100): Unlocks low aero hip angles without top-of-stroke impingement.`;
    case 'mob_ankle':
      return s < 60
        ? `Restricted ankle dorsi (${a}°, ${s}/100): Widens BDC ankle tolerance +4° and favors conservative saddle height (-3 to -5 mm).`
        : `Strong ankle dorsiflexion (${a}°, ${s}/100): Supports crisp heel-level pedaling through bottom dead center.`;
    case 'mob_thoracic':
      return s < 60
        ? `Limited thoracic/shoulder reach (${a}°, ${s}/100): Recommends +10–15 mm handlebar stack & -10–15 mm reach.`
        : `Open thoracic/shoulder reach (${a}°, ${s}/100): Supports lower front-end stack and narrow aero shrug tuck.`;
    default: {
      const _ex: never = drillId;
      void _ex;
      return '';
    }
  }
}

export interface MobilityBikeFitImpactSummary {
  tier: MobilityProfile['tier'];
  overallScore: number;
  torsoFloorShiftDeg: number;
  safeClosedHipFloorDeg: number;
  ankleToleranceShiftDeg: number;
  stackReachNote: string;
  bullets: string[];
}

export function computeMobilityBikeFitImpact(
  profile: MobilityProfile
): MobilityBikeFitImpactSummary {
  const overall = Math.round(clamp(profile.overallScore, 0, 100));
  const tier = computeMobilityTier(overall);

  const torsoFloorShiftDeg =
    profile.hamstringScore < 50 || tier === 'limited'
      ? 10
      : profile.hamstringScore < 75 || tier === 'moderate'
        ? 5
        : 0;

  const baseHipFloor =
    profile.hipFlexionScore < 50 ? 60 : profile.hipFlexionScore < 75 ? 54 : 46;
  const safeClosedHipFloorDeg =
    profile.measuredClosedHipDeg !== undefined && Number.isFinite(profile.measuredClosedHipDeg)
      ? Math.max(baseHipFloor, Math.round(profile.measuredClosedHipDeg + 6))
      : baseHipFloor;

  const ankleToleranceShiftDeg = profile.ankleDorsiScore < 60 ? 4 : 0;

  const stackReachNote =
    profile.thoracicShoulderScore < 60
      ? '+10–15 mm stack / -10–15 mm reach recommended'
      : 'Full aero/performance stack & reach targets unlocked';

  const bullets: string[] = [
    `Torso / Back angle floor shift: +${torsoFloorShiftDeg}° (${tier} mobility tier).`,
    `TDC Closed Hip safe guardrail: >= ${safeClosedHipFloorDeg}°${
      profile.measuredClosedHipDeg !== undefined
        ? ` (measured ${profile.measuredClosedHipDeg.toFixed(1)}° + 6° buffer)`
        : ''
    }.`,
    ankleToleranceShiftDeg > 0
      ? `BDC Ankle tolerance +${ankleToleranceShiftDeg}° with conservative saddle height (-3 to -5 mm).`
      : 'Standard BDC ankle range (90–110°) & full saddle height window active.',
    `Handlebar Stack / Reach: ${stackReachNote}.`,
  ];

  return {
    tier,
    overallScore: overall,
    torsoFloorShiftDeg,
    safeClosedHipFloorDeg,
    ankleToleranceShiftDeg,
    stackReachNote,
    bullets,
  };
}

export class MobilityHoldTracker {
  private readonly drillId: MobilityDrillId;
  private readonly config: MobilityDrillConfig;
  private readonly holdTargetSec: number;

  private holdDurationSec = 0;
  private lastTimeSec: number | null = null;
  private peakAngleDeg: number | null = null;
  private peakScore = 0;
  private baselineHeelYNorm: number | null = null;
  private baselineFrames = 0;
  private capturedResult: MobilityCaptureResult | null = null;

  constructor(drillId: MobilityDrillId, holdTargetSec?: number) {
    this.drillId = drillId;
    this.config = MOBILITY_DRILL_CONFIGS[drillId];
    this.holdTargetSec =
      holdTargetSec !== undefined && Number.isFinite(holdTargetSec) && holdTargetSec > 0
        ? holdTargetSec
        : this.config.holdTargetSec;
  }

  reset(): void {
    this.holdDurationSec = 0;
    this.lastTimeSec = null;
    this.peakAngleDeg = null;
    this.peakScore = 0;
    this.baselineHeelYNorm = null;
    this.baselineFrames = 0;
    this.capturedResult = null;
  }

  getCapturedResult(): MobilityCaptureResult | null {
    return this.capturedResult;
  }

  private isBetterAngle(candidate: number, currentPeak: number): boolean {
    return this.config.direction === 'lower_is_better'
      ? candidate < currentPeak
      : candidate > currentPeak;
  }

  update(
    landmarks: readonly Landmark2D[],
    frameWidth: number,
    frameHeight: number,
    timeSec: number,
    options?: { side?: ActiveSide; facingDir?: FacingDir; cmPerPx?: number }
  ): MobilityHoldStatus {
    const side = options?.side ?? detectActiveSide(landmarks);
    const idx = getSideIndices(side);

    // Track baseline floor heel Y for ankle dorsiflexion heel-lift guardrail
    if (this.drillId === 'mob_ankle' && landmarks.length >= 33) {
      const heel = landmarks[idx.heel];
      if (heel && heel.visibility >= 0.45 && Number.isFinite(heel.y)) {
        if (this.baselineHeelYNorm === null) {
          this.baselineHeelYNorm = heel.y;
          this.baselineFrames = 1;
        } else if (this.baselineFrames < 5 || (this.holdDurationSec === 0 && heel.y > this.baselineHeelYNorm)) {
          this.baselineHeelYNorm = Math.max(this.baselineHeelYNorm, heel.y);
          this.baselineFrames += 1;
        }
      }
    }

    const frameEval = evaluateMobilityFrame(
      this.drillId,
      landmarks,
      frameWidth,
      frameHeight,
      {
        ...options,
        side,
        baselineHeelYNorm: this.baselineHeelYNorm,
      }
    );

    const dtSec =
      this.lastTimeSec !== null && Number.isFinite(timeSec)
        ? clamp(timeSec - this.lastTimeSec, 0, 0.5)
        : 0;
    if (Number.isFinite(timeSec)) {
      this.lastTimeSec = timeSec;
    }

    let state: MobilityHoldState;

    if (this.capturedResult !== null) {
      state = 'captured';
    } else if (!frameEval.guardrailPassed) {
      this.holdDurationSec = 0;
      this.peakAngleDeg = null;
      this.peakScore = 0;
      state = frameEval.guardrailWarnings.length > 0 ? 'guardrail_fault' : 'ready';
    } else if (frameEval.inActiveRange && frameEval.angleDeg !== null) {
      this.holdDurationSec = Math.round((this.holdDurationSec + dtSec) * 1000) / 1000;
      if (this.peakAngleDeg === null || this.isBetterAngle(frameEval.angleDeg, this.peakAngleDeg)) {
        this.peakAngleDeg = frameEval.angleDeg;
        this.peakScore = scoreMobilityAngle(this.drillId, frameEval.angleDeg);
      }

      if (this.holdDurationSec >= this.holdTargetSec && this.peakAngleDeg !== null) {
        this.capturedResult = {
          drillId: this.drillId,
          drillKey: this.config.drillKey,
          angleDeg: this.peakAngleDeg,
          score: this.peakScore,
          recordedAt: new Date().toISOString(),
          bikeFitImpact: describeBikeFitImpact(this.drillId, this.peakScore, this.peakAngleDeg),
        };
        state = 'captured';
      } else {
        state = 'holding';
      }
    } else {
      this.holdDurationSec = 0;
      this.peakAngleDeg = null;
      this.peakScore = 0;
      state = 'ready';
    }

    return {
      state,
      holdDurationSec: Math.round(this.holdDurationSec * 100) / 100,
      holdTargetSec: this.holdTargetSec,
      holdProgress01: clamp(this.holdDurationSec / this.holdTargetSec, 0, 1),
      peakAngleDeg: this.peakAngleDeg,
      peakScore: this.peakScore,
      frameEval,
      capturedResult: this.capturedResult,
    };
  }
}

export function commitMobilityCapture(
  store: VeloKineticsStore,
  capture: MobilityCaptureResult,
  nowIso?: string
): VeloKineticsStore {
  return updateMobilityDrill(
    store,
    capture.drillKey,
    capture.angleDeg,
    capture.score,
    nowIso ?? capture.recordedAt
  );
}

export { computeMobilityOverallScore, computeMobilityTier };
