import type {
  BikeFitDemoPresetId,
  BikeFitProfile,
  BikeType,
  FacingDir,
  FitGoal,
  Landmark2D,
  MobilityProfile,
  Point2D,
  PoseFrame,
} from '../types/biomechanics';
import { POSE_LANDMARK_COUNT, POSE_LANDMARKS, clamp } from './geometry';

export type FrontViewDemoVariant = 'stable' | 'valgus' | 'flare';

export interface DemoFrameOptions {
  cadenceRpm?: number;
  frameWidth?: number;
  frameHeight?: number;
  facingDir?: FacingDir;
  frontVariant?: FrontViewDemoVariant;
  mirrored?: boolean;
}

export interface DemoSequenceOptions extends DemoFrameOptions {
  revolutions?: number;
  fps?: number;
}

export interface SchematicBikeGeometry {
  bb: Point2D;
  rearHub: Point2D;
  frontHub: Point2D;
  wheelRadiusXNorm: number;
  wheelRadiusYNorm: number;
  seatCluster: Point2D;
  saddleTail: Point2D;
  saddleCenter: Point2D;
  saddleNose: Point2D;
  headTubeBottom: Point2D;
  headTubeTop: Point2D;
  stemEnd: Point2D;
  handlebarGrip: Point2D;
  dropBarBottom?: Point2D;
  aeroPad?: Point2D;
  aeroExtensionTip?: Point2D;
  crankTipNear: Point2D;
  crankTipFar: Point2D;
  isTT: boolean;
}

export interface BikeFitDemoPresetMeta {
  id: BikeFitDemoPresetId;
  label: string;
  shortLabel: string;
  description: string;
  bikeType: BikeType;
  fitGoal: FitGoal;
  crankLengthMm: number;
  riderHeightCm: number;
  inseamCm: number;
  defaultCadenceRpm: number;
  isFrontView: boolean;
}

interface SidePresetKinematics {
  hipX: number;
  hipY: number;
  backAngleDeg: number;
  crankLengthM: number;
  handWorld?: Point2D;
  isTT: boolean;
  ttForearmTiltDeg?: number;
  hipRockM: number;
  ankleMeanDeg: number;
  ankleAmpDeg: number;
  wheelbaseFrontX: number;
}

// Verified 178 cm cyclist anthropometrics (meters, origin at Bottom Bracket)
const L_FEMUR = 0.46;
const L_TIBIA = 0.455;
const L_FOOT = 0.125;
const L_TORSO = 0.52;
const L_UARM = 0.315;
const L_FARM = 0.275;
const L_NECK = 0.145;
const WHEEL_RADIUS_M = 0.34;

export const BIKE_FIT_DEMO_PRESETS: readonly BikeFitDemoPresetMeta[] = [
  {
    id: 'road_balanced',
    label: 'Road — Balanced (In Range)',
    shortLabel: 'Road Balanced',
    description: 'Well-dialed 42° road posture with 34° BDC knee flexion, neutral KOPS, and minimal hip rock.',
    bikeType: 'road',
    fitGoal: 'balanced',
    crankLengthMm: 170,
    riderHeightCm: 178,
    inseamCm: 83,
    defaultCadenceRpm: 88,
    isFrontView: false,
  },
  {
    id: 'saddle_too_low',
    label: 'Saddle Too Low + Long Reach',
    shortLabel: 'Saddle Low',
    description: '46°+ BDC knee flexion, pinched TDC hip on 175 mm cranks, aft KOPS, and over-extended reach.',
    bikeType: 'road',
    fitGoal: 'balanced',
    crankLengthMm: 175,
    riderHeightCm: 178,
    inseamCm: 83,
    defaultCadenceRpm: 86,
    isFrontView: false,
  },
  {
    id: 'saddle_too_high',
    label: 'Saddle Too High + Hip Rock',
    shortLabel: 'Saddle High',
    description: 'Over-extended 18° BDC knee flexion, 24 mm vertical pelvic rocking, and toe-down ankling.',
    bikeType: 'road',
    fitGoal: 'balanced',
    crankLengthMm: 172.5,
    riderHeightCm: 178,
    inseamCm: 83,
    defaultCadenceRpm: 84,
    isFrontView: false,
  },
  {
    id: 'gravel_comfort',
    label: 'Gravel — Endurance Comfort',
    shortLabel: 'Gravel Comfort',
    description: 'Upright 50° back angle, relaxed elbow bend, and endurance knee extension for rough terrain.',
    bikeType: 'gravel',
    fitGoal: 'comfort',
    crankLengthMm: 170,
    riderHeightCm: 178,
    inseamCm: 83,
    defaultCadenceRpm: 82,
    isFrontView: false,
  },
  {
    id: 'tt_aggressive',
    label: 'TT / Tri — Aero Position',
    shortLabel: 'TT Aggressive',
    description: '17° flat back, forward seat angle (+65 mm KOPS), 90° aero-pad elbows, and 165 mm cranks.',
    bikeType: 'tt_tri',
    fitGoal: 'performance_aero',
    crankLengthMm: 165,
    riderHeightCm: 178,
    inseamCm: 83,
    defaultCadenceRpm: 92,
    isFrontView: false,
  },
  {
    id: 'front_view_tracking',
    label: 'Front-View Knee Tracking',
    shortLabel: 'Front Knee',
    description: 'Head-on capture tracking lateral knee excursion vs Hip-to-Ankle plumb line (Stable vs Valgus).',
    bikeType: 'road',
    fitGoal: 'balanced',
    crankLengthMm: 170,
    riderHeightCm: 178,
    inseamCm: 83,
    defaultCadenceRpm: 88,
    isFrontView: true,
  },
] as const;

const SIDE_PRESET_KINEMATICS: Record<
  Exclude<BikeFitDemoPresetId, 'front_view_tracking'>,
  SidePresetKinematics
> = {
  road_balanced: {
    hipX: -0.195,
    hipY: 0.746,
    backAngleDeg: 42.0,
    crankLengthM: 0.17,
    handWorld: { x: 0.63, y: 0.722 },
    isTT: false,
    hipRockM: 0.005,
    ankleMeanDeg: 90.5,
    ankleAmpDeg: 9.5,
    wheelbaseFrontX: 0.595,
  },
  saddle_too_low: {
    hipX: -0.252,
    hipY: 0.692,
    backAngleDeg: 34.0,
    crankLengthM: 0.175,
    handWorld: { x: 0.7, y: 0.665 },
    isTT: false,
    hipRockM: 0.006,
    ankleMeanDeg: 89.0,
    ankleAmpDeg: 8.0,
    wheelbaseFrontX: 0.595,
  },
  saddle_too_high: {
    hipX: -0.195,
    hipY: 0.799,
    backAngleDeg: 44.0,
    crankLengthM: 0.1725,
    handWorld: { x: 0.605, y: 0.775 },
    isTT: false,
    hipRockM: 0.024,
    ankleMeanDeg: 109.0,
    ankleAmpDeg: 9.0,
    wheelbaseFrontX: 0.595,
  },
  gravel_comfort: {
    hipX: -0.22,
    hipY: 0.732,
    backAngleDeg: 50.0,
    crankLengthM: 0.17,
    handWorld: { x: 0.575, y: 0.808 },
    isTT: false,
    hipRockM: 0.005,
    ankleMeanDeg: 91.0,
    ankleAmpDeg: 8.5,
    wheelbaseFrontX: 0.625,
  },
  tt_aggressive: {
    hipX: -0.12,
    hipY: 0.766,
    backAngleDeg: 17.0,
    crankLengthM: 0.165,
    isTT: true,
    ttForearmTiltDeg: 15.0,
    hipRockM: 0.005,
    ankleMeanDeg: 91.0,
    ankleAmpDeg: 8.5,
    wheelbaseFrontX: 0.595,
  },
};

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Analytical 2-link planar inverse kinematics solver.
 * Returns the joint point between `root` (length `l1`) and `target` (length `l2`).
 */
function solveTwoLinkIK(
  root: Point2D,
  target: Point2D,
  l1: number,
  l2: number,
  bendSign: 1 | -1
): Point2D {
  const dx = target.x - root.x;
  const dy = target.y - root.y;
  const rawD = Math.hypot(dx, dy);
  const minD = Math.abs(l1 - l2) + 1e-4;
  const maxD = l1 + l2 - 1e-4;
  const d = clamp(rawD, minD, maxD);

  const ux = rawD > 1e-6 ? dx / rawD : 0;
  const uy = rawD > 1e-6 ? dy / rawD : -1;

  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const perp = Math.sqrt(Math.max(0, l1 * l1 - along * along));

  return {
    x: root.x + along * ux + bendSign * perp * -uy,
    y: root.y + along * uy + bendSign * perp * ux,
  };
}

interface LegSolution {
  knee: Point2D;
  ankle: Point2D;
  heel: Point2D;
  footIndex: Point2D;
}

/**
 * 8-iteration fixed-point solver coupling pedal spindle circular trajectory,
 * realistic cycling ankling (dorsiflexed at TDC, slightly plantarflexed at BDC),
 * and 2-link femur-tibia IK.
 */
function solveLegWithAnkling(
  hip: Point2D,
  phiRad: number,
  crankLengthM: number,
  ankleMeanDeg: number,
  ankleAmpDeg: number
): LegSolution {
  const footIndex: Point2D = {
    x: crankLengthM * Math.sin(phiRad),
    y: crankLengthM * Math.cos(phiRad),
  };

  const alphaDesDeg = ankleMeanDeg - ankleAmpDeg * Math.cos(phiRad);
  const alphaDesRad = degToRad(alphaDesDeg);

  let shinFromVert = 0.15;
  let ankle: Point2D = { x: footIndex.x - L_FOOT, y: footIndex.y + 0.02 };
  let knee: Point2D = { x: hip.x + 0.2, y: hip.y - 0.35 };
  let angAP = 0;

  for (let iter = 0; iter < 8; iter += 1) {
    angAP = Math.PI / 2 - shinFromVert - alphaDesRad;
    ankle = {
      x: footIndex.x - L_FOOT * Math.cos(angAP),
      y: footIndex.y - L_FOOT * Math.sin(angAP),
    };
    knee = solveTwoLinkIK(hip, ankle, L_FEMUR, L_TIBIA, 1);
    shinFromVert = Math.atan2(knee.x - ankle.x, knee.y - ankle.y);
  }

  const heel: Point2D = {
    x: ankle.x - 0.055 * Math.cos(angAP),
    y: ankle.y - 0.055 * Math.sin(angAP) - 0.02,
  };

  return { knee, ankle, heel, footIndex };
}

function worldToNorm(
  wx: number,
  wy: number,
  frameWidth: number,
  frameHeight: number,
  facingDir: FacingDir
): Point2D {
  const pxPerMeter = 0.54 * frameHeight;
  const bbNormX = facingDir === 1 ? 0.44 : 0.56;
  const bbNormY = 0.72;
  return {
    x: bbNormX + (wx * facingDir * pxPerMeter) / frameWidth,
    y: bbNormY - (wy * pxPerMeter) / frameHeight,
  };
}

function createEmptyLandmarks(): Landmark2D[] {
  return Array.from({ length: POSE_LANDMARK_COUNT }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
    visibility: 0.1,
  }));
}

function defaultMobilityProfile(): MobilityProfile {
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

export function getDemoPresetMeta(presetId: BikeFitDemoPresetId): BikeFitDemoPresetMeta {
  return (
    BIKE_FIT_DEMO_PRESETS.find((p) => p.id === presetId) ?? BIKE_FIT_DEMO_PRESETS[0]
  );
}

export function getDemoPresetProfile(
  presetId: BikeFitDemoPresetId,
  baseMobility?: MobilityProfile
): BikeFitProfile {
  const meta = getDemoPresetMeta(presetId);
  return {
    bikeType: meta.bikeType,
    fitGoal: meta.fitGoal,
    crankLengthMm: meta.crankLengthMm,
    riderHeightCm: meta.riderHeightCm,
    inseamCm: meta.inseamCm,
    mobility: baseMobility ?? defaultMobilityProfile(),
  };
}

function generateFrontViewDemoFrame(
  timestampMs: number,
  options: DemoFrameOptions
): PoseFrame {
  const W = options.frameWidth ?? 1280;
  const H = options.frameHeight ?? 720;
  const cadenceRpm = options.cadenceRpm ?? 88;
  const variant: FrontViewDemoVariant = options.frontVariant ?? 'stable';
  const mirrored = options.mirrored ?? false;

  const pxPerMeter = 0.54 * H;
  const bbX = 0.5;
  const bbY = 0.72;

  const toNorm = (wx: number, wy: number): Point2D => {
    const rawX = bbX + (wx * pxPerMeter) / W;
    return {
      x: mirrored ? 1 - rawX : rawX,
      y: bbY - (wy * pxPerMeter) / H,
    };
  };

  const phiRad = (timestampMs / 1000) * (cadenceRpm / 60) * 2 * Math.PI;
  const crankM = 0.17;

  // Front-view bilateral geometry (+X = image right, rider's anatomical left in unmirrored camera)
  // Rider's right leg is at -X, rider's left leg is at +X
  const hipHalfWidth = 0.105;
  const shHalfWidth = 0.18; // 360 mm acromion span
  const ankleHalfWidth = 0.095;
  const hipY = 0.74;
  const shY = 1.12;
  const headY = 1.28;

  const rAnkleY = crankM * Math.cos(phiRad) + 0.05;
  const lAnkleY = crankM * Math.cos(phiRad + Math.PI) + 0.05;

  const rKneeY = 0.5 * (hipY + rAnkleY) + 0.06 * Math.cos(phiRad);
  const lKneeY = 0.5 * (hipY + lAnkleY) + 0.06 * Math.cos(phiRad + Math.PI);

  // Downstroke power phase (sin(phi) > 0 for right leg, sin(phi + pi) > 0 for left leg)
  const rPower = Math.max(0, Math.sin(phiRad));
  const lPower = Math.max(0, Math.sin(phiRad + Math.PI));

  // Signed lateral excursion in meters (negative = medial valgus toward midline, positive = flare outward)
  let rLatDevM = 0.004 * Math.sin(phiRad);
  let lLatDevM = 0.003 * Math.sin(phiRad + Math.PI);
  if (variant === 'valgus') {
    rLatDevM = -0.022 * rPower - 0.003;
    lLatDevM = -0.008 * lPower;
  } else if (variant === 'flare') {
    rLatDevM = 0.021 * rPower + 0.003;
    lLatDevM = 0.006 * lPower;
  }

  const rPlumbT = clamp((rKneeY - hipY) / (rAnkleY - hipY), 0, 1);
  const rPlumbX = -hipHalfWidth + rPlumbT * (-ankleHalfWidth - -hipHalfWidth);
  // For right leg (at -X), outward direction is -1
  const rKneeX = rPlumbX - rLatDevM;

  const lPlumbT = clamp((lKneeY - hipY) / (lAnkleY - hipY), 0, 1);
  const lPlumbX = hipHalfWidth + lPlumbT * (ankleHalfWidth - hipHalfWidth);
  // For left leg (at +X), outward direction is +1
  const lKneeX = lPlumbX + lLatDevM;

  const lms = createEmptyLandmarks();
  const setLm = (index: number, wx: number, wy: number, z = 0, vis = 0.96): void => {
    const pt = toNorm(wx, wy);
    lms[index] = { x: pt.x, y: pt.y, z, visibility: vis };
  };

  setLm(POSE_LANDMARKS.NOSE, 0, headY, -0.15, 0.97);
  setLm(POSE_LANDMARKS.LEFT_EYE, 0.032, headY + 0.025, -0.13, 0.95);
  setLm(POSE_LANDMARKS.RIGHT_EYE, -0.032, headY + 0.025, -0.13, 0.95);
  setLm(POSE_LANDMARKS.LEFT_EYE_INNER, 0.018, headY + 0.025, -0.13, 0.92);
  setLm(POSE_LANDMARKS.LEFT_EYE_OUTER, 0.044, headY + 0.025, -0.12, 0.92);
  setLm(POSE_LANDMARKS.RIGHT_EYE_INNER, -0.018, headY + 0.025, -0.13, 0.92);
  setLm(POSE_LANDMARKS.RIGHT_EYE_OUTER, -0.044, headY + 0.025, -0.12, 0.92);
  setLm(POSE_LANDMARKS.LEFT_EAR, 0.075, headY + 0.015, -0.05, 0.9);
  setLm(POSE_LANDMARKS.RIGHT_EAR, -0.075, headY + 0.015, -0.05, 0.9);
  setLm(POSE_LANDMARKS.MOUTH_LEFT, 0.025, headY - 0.028, -0.14, 0.9);
  setLm(POSE_LANDMARKS.MOUTH_RIGHT, -0.025, headY - 0.028, -0.14, 0.9);

  setLm(POSE_LANDMARKS.LEFT_SHOULDER, shHalfWidth, shY, -0.04, 0.97);
  setLm(POSE_LANDMARKS.RIGHT_SHOULDER, -shHalfWidth, shY, -0.04, 0.97);
  setLm(POSE_LANDMARKS.LEFT_ELBOW, shHalfWidth + 0.025, shY - 0.16, -0.14, 0.95);
  setLm(POSE_LANDMARKS.RIGHT_ELBOW, -(shHalfWidth + 0.025), shY - 0.16, -0.14, 0.95);
  setLm(POSE_LANDMARKS.LEFT_WRIST, shHalfWidth + 0.01, shY - 0.30, -0.24, 0.94);
  setLm(POSE_LANDMARKS.RIGHT_WRIST, -(shHalfWidth + 0.01), shY - 0.30, -0.24, 0.94);
  setLm(POSE_LANDMARKS.LEFT_PINKY, shHalfWidth + 0.02, shY - 0.33, -0.25, 0.85);
  setLm(POSE_LANDMARKS.RIGHT_PINKY, -(shHalfWidth + 0.02), shY - 0.33, -0.25, 0.85);
  setLm(POSE_LANDMARKS.LEFT_INDEX, shHalfWidth, shY - 0.33, -0.26, 0.85);
  setLm(POSE_LANDMARKS.RIGHT_INDEX, -shHalfWidth, shY - 0.33, -0.26, 0.85);
  setLm(POSE_LANDMARKS.LEFT_THUMB, shHalfWidth - 0.015, shY - 0.32, -0.25, 0.85);
  setLm(POSE_LANDMARKS.RIGHT_THUMB, -(shHalfWidth - 0.015), shY - 0.32, -0.25, 0.85);

  setLm(POSE_LANDMARKS.LEFT_HIP, hipHalfWidth, hipY, 0.0, 0.97);
  setLm(POSE_LANDMARKS.RIGHT_HIP, -hipHalfWidth, hipY, 0.0, 0.97);
  setLm(POSE_LANDMARKS.LEFT_KNEE, lKneeX, lKneeY, -0.18, 0.98);
  setLm(POSE_LANDMARKS.RIGHT_KNEE, rKneeX, rKneeY, -0.18, 0.98);
  setLm(POSE_LANDMARKS.LEFT_ANKLE, ankleHalfWidth, lAnkleY, -0.08, 0.96);
  setLm(POSE_LANDMARKS.RIGHT_ANKLE, -ankleHalfWidth, rAnkleY, -0.08, 0.96);
  setLm(POSE_LANDMARKS.LEFT_HEEL, ankleHalfWidth, lAnkleY - 0.03, 0.02, 0.9);
  setLm(POSE_LANDMARKS.RIGHT_HEEL, -ankleHalfWidth, rAnkleY - 0.03, 0.02, 0.9);
  setLm(POSE_LANDMARKS.LEFT_FOOT_INDEX, ankleHalfWidth, lAnkleY - 0.04, -0.16, 0.94);
  setLm(POSE_LANDMARKS.RIGHT_FOOT_INDEX, -ankleHalfWidth, rAnkleY - 0.04, -0.16, 0.94);

  return {
    timestampMs,
    frameWidth: W,
    frameHeight: H,
    landmarks: lms,
    source: 'demo',
  };
}

/**
 * Synthesizes a physically grounded 33-point MediaPipe PoseFrame at `timestampMs`
 * using 2-link analytical IK + realistic cycling ankling.
 */
export function generateBikeFitDemoFrame(
  presetId: BikeFitDemoPresetId,
  timestampMs: number,
  options: DemoFrameOptions = {}
): PoseFrame {
  if (presetId === 'front_view_tracking') {
    return generateFrontViewDemoFrame(timestampMs, options);
  }

  const meta = getDemoPresetMeta(presetId);
  const spec = SIDE_PRESET_KINEMATICS[presetId];
  const W = options.frameWidth ?? 1280;
  const H = options.frameHeight ?? 720;
  const cadenceRpm = options.cadenceRpm ?? meta.defaultCadenceRpm;
  const facingDir: FacingDir = options.facingDir ?? 1;

  const phiRad = (timestampMs / 1000) * (cadenceRpm / 60) * 2 * Math.PI;
  const hipRockOffsetY = 0.5 * spec.hipRockM * Math.cos(phiRad);
  const shoulderBobOffsetY = 0.25 * spec.hipRockM * Math.cos(phiRad);

  const hip: Point2D = {
    x: spec.hipX,
    y: spec.hipY + hipRockOffsetY,
  };

  const backRad = degToRad(spec.backAngleDeg);
  const shoulder: Point2D = {
    x: hip.x + L_TORSO * Math.cos(backRad),
    y: hip.y + L_TORSO * Math.sin(backRad) + shoulderBobOffsetY,
  };

  let elbow: Point2D;
  let wrist: Point2D;
  if (spec.isTT) {
    const shToElRad = backRad + Math.PI + degToRad(90);
    elbow = {
      x: shoulder.x + L_UARM * Math.cos(shToElRad),
      y: shoulder.y + L_UARM * Math.sin(shToElRad),
    };
    const forearmRad = degToRad(spec.ttForearmTiltDeg ?? 15);
    wrist = {
      x: elbow.x + L_FARM * Math.cos(forearmRad),
      y: elbow.y + L_FARM * Math.sin(forearmRad),
    };
  } else {
    wrist = spec.handWorld ?? { x: 0.63, y: 0.722 };
    elbow = solveTwoLinkIK(shoulder, wrist, L_UARM, L_FARM, -1);
  }

  const nearLeg = solveLegWithAnkling(
    hip,
    phiRad,
    spec.crankLengthM,
    spec.ankleMeanDeg,
    spec.ankleAmpDeg
  );
  const farLeg = solveLegWithAnkling(
    hip,
    phiRad + Math.PI,
    spec.crankLengthM,
    spec.ankleMeanDeg,
    spec.ankleAmpDeg
  );

  // Head/face landmarks forward of ear so detectFacingDir resolves cleanly
  const headAngleRad = degToRad(spec.isTT ? Math.max(spec.backAngleDeg - 6, 8) : spec.backAngleDeg + 12);
  const ear: Point2D = {
    x: shoulder.x + L_NECK * Math.cos(headAngleRad),
    y: shoulder.y + L_NECK * Math.sin(headAngleRad),
  };
  const nose: Point2D = {
    x: ear.x + 0.115,
    y: ear.y - 0.015,
  };
  const eye: Point2D = {
    x: ear.x + 0.082,
    y: ear.y + 0.022,
  };
  const mouth: Point2D = {
    x: ear.x + 0.095,
    y: ear.y - 0.048,
  };

  const lms = createEmptyLandmarks();
  const put = (index: number, pt: Point2D, z: number, vis: number): void => {
    const norm = worldToNorm(pt.x, pt.y, W, H, facingDir);
    lms[index] = { x: norm.x, y: norm.y, z, visibility: vis };
  };

  // Near side = right when facing right (+1), left when facing left (-1)
  const nearIsRight = facingDir === 1;
  const nearVis = 0.96;
  const farVis = 0.72;
  const nearZ = -0.1;
  const farZ = 0.1;

  const farOffset: Point2D = { x: -0.015, y: 0.012 };
  const shiftFar = (p: Point2D): Point2D => ({ x: p.x + farOffset.x, y: p.y + farOffset.y });

  // Head
  put(POSE_LANDMARKS.NOSE, nose, -0.05, 0.95);
  put(POSE_LANDMARKS.LEFT_EYE_INNER, eye, nearIsRight ? 0.04 : -0.06, nearIsRight ? 0.76 : 0.94);
  put(POSE_LANDMARKS.LEFT_EYE, eye, nearIsRight ? 0.05 : -0.07, nearIsRight ? 0.74 : 0.95);
  put(POSE_LANDMARKS.LEFT_EYE_OUTER, eye, nearIsRight ? 0.06 : -0.08, nearIsRight ? 0.72 : 0.93);
  put(POSE_LANDMARKS.RIGHT_EYE_INNER, eye, nearIsRight ? -0.06 : 0.04, nearIsRight ? 0.94 : 0.76);
  put(POSE_LANDMARKS.RIGHT_EYE, eye, nearIsRight ? -0.07 : 0.05, nearIsRight ? 0.95 : 0.74);
  put(POSE_LANDMARKS.RIGHT_EYE_OUTER, eye, nearIsRight ? -0.08 : 0.06, nearIsRight ? 0.93 : 0.72);
  put(POSE_LANDMARKS.LEFT_EAR, nearIsRight ? shiftFar(ear) : ear, nearIsRight ? farZ : nearZ, nearIsRight ? farVis : nearVis);
  put(POSE_LANDMARKS.RIGHT_EAR, nearIsRight ? ear : shiftFar(ear), nearIsRight ? nearZ : farZ, nearIsRight ? nearVis : farVis);
  put(POSE_LANDMARKS.MOUTH_LEFT, mouth, nearIsRight ? 0.03 : -0.05, 0.85);
  put(POSE_LANDMARKS.MOUTH_RIGHT, mouth, nearIsRight ? -0.05 : 0.03, 0.85);

  const assignLimbSet = (
    isRight: boolean,
    isNear: boolean,
    leg: LegSolution
  ): void => {
    const vis = isNear ? nearVis : farVis;
    const z = isNear ? nearZ : farZ;
    const shPt = isNear ? shoulder : shiftFar(shoulder);
    const elPt = isNear ? elbow : shiftFar(elbow);
    const wrPt = isNear ? wrist : shiftFar(wrist);
    const hipPt = isNear ? hip : shiftFar(hip);

    if (isRight) {
      put(POSE_LANDMARKS.RIGHT_SHOULDER, shPt, z, vis);
      put(POSE_LANDMARKS.RIGHT_ELBOW, elPt, z, vis);
      put(POSE_LANDMARKS.RIGHT_WRIST, wrPt, z, vis);
      put(POSE_LANDMARKS.RIGHT_PINKY, { x: wrPt.x + 0.035, y: wrPt.y - 0.025 }, z, vis * 0.9);
      put(POSE_LANDMARKS.RIGHT_INDEX, { x: wrPt.x + 0.045, y: wrPt.y - 0.01 }, z, vis * 0.9);
      put(POSE_LANDMARKS.RIGHT_THUMB, { x: wrPt.x + 0.025, y: wrPt.y + 0.015 }, z, vis * 0.9);
      put(POSE_LANDMARKS.RIGHT_HIP, hipPt, z, vis);
      put(POSE_LANDMARKS.RIGHT_KNEE, leg.knee, z, vis);
      put(POSE_LANDMARKS.RIGHT_ANKLE, leg.ankle, z, vis);
      put(POSE_LANDMARKS.RIGHT_HEEL, leg.heel, z, vis);
      put(POSE_LANDMARKS.RIGHT_FOOT_INDEX, leg.footIndex, z, vis);
    } else {
      put(POSE_LANDMARKS.LEFT_SHOULDER, shPt, z, vis);
      put(POSE_LANDMARKS.LEFT_ELBOW, elPt, z, vis);
      put(POSE_LANDMARKS.LEFT_WRIST, wrPt, z, vis);
      put(POSE_LANDMARKS.LEFT_PINKY, { x: wrPt.x + 0.035, y: wrPt.y - 0.025 }, z, vis * 0.9);
      put(POSE_LANDMARKS.LEFT_INDEX, { x: wrPt.x + 0.045, y: wrPt.y - 0.01 }, z, vis * 0.9);
      put(POSE_LANDMARKS.LEFT_THUMB, { x: wrPt.x + 0.025, y: wrPt.y + 0.015 }, z, vis * 0.9);
      put(POSE_LANDMARKS.LEFT_HIP, hipPt, z, vis);
      put(POSE_LANDMARKS.LEFT_KNEE, leg.knee, z, vis);
      put(POSE_LANDMARKS.LEFT_ANKLE, leg.ankle, z, vis);
      put(POSE_LANDMARKS.LEFT_HEEL, leg.heel, z, vis);
      put(POSE_LANDMARKS.LEFT_FOOT_INDEX, leg.footIndex, z, vis);
    }
  };

  assignLimbSet(true, nearIsRight, nearIsRight ? nearLeg : farLeg);
  assignLimbSet(false, !nearIsRight, nearIsRight ? farLeg : nearLeg);

  return {
    timestampMs,
    frameWidth: W,
    frameHeight: H,
    landmarks: lms,
    source: 'demo',
  };
}

/**
 * Generates a deterministic multi-revolution PoseFrame sequence at `fps` (default 60 fps, 5 revs).
 */
export function generateBikeFitDemoSequence(
  presetId: BikeFitDemoPresetId,
  options: DemoSequenceOptions = {}
): PoseFrame[] {
  const meta = getDemoPresetMeta(presetId);
  const cadenceRpm = options.cadenceRpm ?? meta.defaultCadenceRpm;
  const revolutions = options.revolutions ?? 5;
  const fps = options.fps ?? 60;

  // Add +0.35 rev buffer so N full 0->360 revolutions cleanly trigger N+1 TDC crossings
  const totalRevs = revolutions + 0.35;
  const durationSec = (totalRevs * 60) / cadenceRpm;
  const totalFrames = Math.max(12, Math.ceil(durationSec * fps));
  const dtMs = 1000 / fps;

  const frames: PoseFrame[] = [];
  for (let i = 0; i < totalFrames; i += 1) {
    frames.push(generateBikeFitDemoFrame(presetId, i * dtMs, options));
  }
  return frames;
}

/**
 * Generates schematic road/gravel/TT bike frame coordinates in the exact same
 * worldToNorm projection as the IK rider so the frame stays locked behind the skeleton.
 */
export function getDemoSchematicBike(
  presetId: BikeFitDemoPresetId,
  timestampMs: number,
  options: DemoFrameOptions = {}
): SchematicBikeGeometry | null {
  if (presetId === 'front_view_tracking') return null;

  const meta = getDemoPresetMeta(presetId);
  const spec = SIDE_PRESET_KINEMATICS[presetId];
  const W = options.frameWidth ?? 1280;
  const H = options.frameHeight ?? 720;
  const cadenceRpm = options.cadenceRpm ?? meta.defaultCadenceRpm;
  const facingDir: FacingDir = options.facingDir ?? 1;

  const pxPerMeter = 0.54 * H;
  const toNorm = (wx: number, wy: number): Point2D => worldToNorm(wx, wy, W, H, facingDir);

  const phiRad = (timestampMs / 1000) * (cadenceRpm / 60) * 2 * Math.PI;
  const saddleCenterW: Point2D = { x: spec.hipX, y: spec.hipY - 0.072 };
  const seatClusterW: Point2D = { x: spec.hipX * 0.72, y: Math.max(0.45, saddleCenterW.y - 0.16) };

  const backRad = degToRad(spec.backAngleDeg);
  const shoulderW: Point2D = {
    x: spec.hipX + L_TORSO * Math.cos(backRad),
    y: spec.hipY + L_TORSO * Math.sin(backRad),
  };

  let gripW: Point2D;
  let aeroPadW: Point2D | undefined;
  let aeroTipW: Point2D | undefined;

  if (spec.isTT) {
    const shToElRad = backRad + Math.PI + degToRad(90);
    const elbowW: Point2D = {
      x: shoulderW.x + L_UARM * Math.cos(shToElRad),
      y: shoulderW.y + L_UARM * Math.sin(shToElRad),
    };
    const forearmRad = degToRad(spec.ttForearmTiltDeg ?? 15);
    const wristW: Point2D = {
      x: elbowW.x + L_FARM * Math.cos(forearmRad),
      y: elbowW.y + L_FARM * Math.sin(forearmRad),
    };
    aeroPadW = { x: elbowW.x, y: elbowW.y - 0.025 };
    aeroTipW = { x: wristW.x + 0.05, y: wristW.y + 0.01 };
    gripW = { x: elbowW.x + 0.06, y: elbowW.y - 0.06 };
  } else {
    gripW = spec.handWorld ?? { x: 0.63, y: 0.722 };
  }

  const headTubeTopW: Point2D = {
    x: spec.wheelbaseFrontX - 0.175,
    y: Math.min(gripW.y - 0.03, 0.68),
  };
  const headTubeBottomW: Point2D = {
    x: spec.wheelbaseFrontX - 0.135,
    y: 0.44,
  };
  const stemEndW: Point2D = {
    x: gripW.x - (spec.isTT ? 0.08 : 0.065),
    y: gripW.y - 0.015,
  };

  const crankNearW: Point2D = {
    x: spec.crankLengthM * Math.sin(phiRad),
    y: spec.crankLengthM * Math.cos(phiRad),
  };
  const crankFarW: Point2D = {
    x: spec.crankLengthM * Math.sin(phiRad + Math.PI),
    y: spec.crankLengthM * Math.cos(phiRad + Math.PI),
  };

  return {
    bb: toNorm(0, 0),
    rearHub: toNorm(-0.415, 0.068),
    frontHub: toNorm(spec.wheelbaseFrontX, 0.068),
    wheelRadiusXNorm: (WHEEL_RADIUS_M * pxPerMeter) / W,
    wheelRadiusYNorm: (WHEEL_RADIUS_M * pxPerMeter) / H,
    seatCluster: toNorm(seatClusterW.x, seatClusterW.y),
    saddleTail: toNorm(saddleCenterW.x - 0.11, saddleCenterW.y + 0.005),
    saddleCenter: toNorm(saddleCenterW.x, saddleCenterW.y),
    saddleNose: toNorm(saddleCenterW.x + 0.13, saddleCenterW.y),
    headTubeBottom: toNorm(headTubeBottomW.x, headTubeBottomW.y),
    headTubeTop: toNorm(headTubeTopW.x, headTubeTopW.y),
    stemEnd: toNorm(stemEndW.x, stemEndW.y),
    handlebarGrip: toNorm(gripW.x, gripW.y),
    dropBarBottom: spec.isTT ? undefined : toNorm(gripW.x - 0.02, gripW.y - 0.125),
    aeroPad: aeroPadW ? toNorm(aeroPadW.x, aeroPadW.y) : undefined,
    aeroExtensionTip: aeroTipW ? toNorm(aeroTipW.x, aeroTipW.y) : undefined,
    crankTipNear: toNorm(crankNearW.x, crankNearW.y),
    crankTipFar: toNorm(crankFarW.x, crankFarW.y),
    isTT: spec.isTT,
  };
}
