// ============================================================================
// 1. Canonical Primitives, Pose & Geometry Types
// ============================================================================

export interface Point2D {
  x: number;
  y: number;
}

export interface Landmark2D {
  x: number; // normalized [0, 1]
  y: number; // normalized [0, 1]
  z?: number;
  visibility: number; // [0, 1]
}

export type CaptureSource = 'camera' | 'video' | 'demo';
export type ActiveSide = 'left' | 'right';
export type CameraSidePref = 'auto' | 'left' | 'right';
export type FacingDir = 1 | -1; // +1 facing right (+x), -1 facing left (-x)

export interface PoseFrame {
  timestampMs: number;
  frameWidth: number;
  frameHeight: number;
  landmarks: Landmark2D[]; // length 33 (MediaPipe Pose indices 0..32)
  worldLandmarks?: Landmark2D[]; // optional 3D meters hip-centered
  source: CaptureSource;
}

export interface AngleBand {
  min: number;
  max: number;
  ideal: number;
}

export type BikeType = 'road' | 'gravel' | 'tt_tri';
export type FitGoal = 'comfort' | 'balanced' | 'performance_aero';
export type HealthStatus = 'green' | 'yellow' | 'red';
export type AppTab = 'gym' | 'bikefit' | 'aero' | 'profile';
export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface AnthropometricSegments {
  shinPx: number;
  thighPx: number;
  torsoPx: number;
  upperArmPx: number;
  forearmPx: number;
  neckPx: number;
  shoulderWidthPx: number;
  hipWidthPx: number;
  heelToEarPx: number;
  ankleToShoulderPx: number;
}

export interface CenterOfMass2D {
  xNorm: number;
  yNorm: number;
  xPx: number;
  yPx: number;
}

// ============================================================================
// 2. Section 1 — Gym Strength, Mobility, Mirror, Kinematics & Video Types (M2)
// ============================================================================

export type ExerciseId =
  | 'rdl'
  | 'squat_back'
  | 'squat_goblet'
  | 'split_squat'
  | 'step_up'
  | 'leg_press'
  | 'ohp_front'
  | 'ohp_side';

export type MobilityDrillId =
  | 'mob_hamstring'
  | 'mob_hip_flexion'
  | 'mob_ankle'
  | 'mob_thoracic';

export type ExerciseOrMobilityId = ExerciseId | MobilityDrillId;
export type GymViewMode = 'side' | 'front';
export type GymSubMode = 'strength' | 'mobility' | 'mirror' | 'video';
export type RepPhase = 'top' | 'eccentric' | 'bottom' | 'concentric';

export type SkeletonSegmentKey =
  | 'torso'
  | 'thigh'
  | 'shin'
  | 'upperArm'
  | 'forearm'
  | 'neckHead'
  | 'leftArm'
  | 'rightArm';

export type SegmentStatusMap = Partial<Record<SkeletonSegmentKey, HealthStatus>>;

export interface GymFrameAngles {
  hipDeg: number | null;
  kneeDeg: number | null; // internal angle (180 = straight)
  kneeFlexionDeg: number | null; // 180 - kneeDeg
  torsoFromVerticalDeg: number | null;
  torsoSignedDeg: number | null;
  torsoFromHorizontalDeg: number | null;
  shinFromVerticalDeg: number | null;
  ankleDeg: number | null;
  shoulderDeg: number | null;
  elbowDeg: number | null;
  elbowLeftDeg?: number | null;
  elbowRightDeg?: number | null;
  elbowSymmetryDiffDeg?: number | null;
  forearmFlareDeg?: number | null;
  barTiltDeg?: number | null;
  headAlignmentDiffDeg?: number | null;
  barAboveShoulderCm?: number | null;
  kneeOverToeCm?: number | null;
  plumbDriftCm?: number | null;
  lumbarSwayCm?: number | null;
  hipLiftCm?: number | null;
}

export interface LoadPathPoint {
  x: number;
  y: number;
  timestampMs: number;
  phase: RepPhase;
  velocityMs: number;
  driftCm: number;
}

export interface GymCalibration {
  heightCm: number;
  bodyWeightKg: number;
  externalLoadKg: number;
  cmPerPx: number;
  mode?: 'auto' | 'manual';
}

export interface RepSubScores {
  rom: number;
  alignment: number;
  path: number;
  control: number;
}

export interface RepSummary {
  repNumber: number;
  startTimeSec: number;
  bottomTimeSec: number;
  concentricStartSec: number;
  endTimeSec: number;
  eccentricSec: number;
  concentricSec: number;
  totalTimeSec: number;
  romCm: number;
  minHeightCm: number;
  maxHeightCm: number;
  meanConcentricVelocityMs: number;
  peakConcentricVelocityMs: number;
  meanPowerW: number;
  peakPowerW: number;
  primaryAngleBottomDeg: number;
  primaryAngleTopDeg: number;
  secondaryAngleDeg?: number;
  maxPlumbDriftCm: number;
  score: number; // 0..100
  subScores: RepSubScores;
  status: HealthStatus;
  faults: string[];
}

export interface GymSeriesPoint {
  t: number; // seconds
  hCm: number; // load height cm
  vMs: number; // vertical velocity m/s
  powerW?: number;
  hipDeg: number | null;
  kneeDeg: number | null;
  torsoDeg: number | null;
  shinDeg: number | null;
  phase: RepPhase;
}

export interface GymSetSummary {
  overallScore: number; // 0..100
  verdict: string;
  verdictStatus: HealthStatus;
  totalReps: number;
  avgRepTimeSec: number;
  meanConcentricVelocityMs: number;
  peakConcentricVelocityMs: number;
  peakPowerW: number;
  meanPowerW: number;
  velocityLossPct: number;
  avgEccentricSec: number;
  avgConcentricSec: number;
  avgRomCm: number;
  topHeightCm: number;
  bottomHeightCm: number;
  baselineHeightCm: number;
  whatYouDoWell: string[];
  whatToImprove: string[];
}

export interface SavedGymWorkout {
  id: string;
  recordedAt: string; // ISO UTC
  exerciseId: ExerciseOrMobilityId;
  exerciseName: string;
  source: CaptureSource;
  calibration: GymCalibration;
  mirrorTargetLabel?: string;
  summary: GymSetSummary;
  reps: RepSummary[];
  series: GymSeriesPoint[]; // capped <= 120 samples for localStorage quota safety
  keyFrameSnapshot?: {
    timestampSec: number;
    landmarks: Array<[number, number, number]>; // compact [x, y, vis] x 33
  };
}

export interface AnalyzedGymFrame {
  index: number;
  timestampMs: number;
  timeSec: number;
  landmarks: Landmark2D[];
  angles: GymFrameAngles;
  heightCm: number;
  velocityMs: number;
  powerW: number;
  phase: RepPhase;
  segmentStatuses: SegmentStatusMap;
  activeSide: ActiveSide;
  facingDir: FacingDir;
  faults: string[];
}

export interface AnalyzedGymSession {
  exerciseId: ExerciseOrMobilityId;
  exerciseName: string;
  frameWidth: number;
  frameHeight: number;
  durationSec: number;
  sampleFps: number;
  calibration: GymCalibration;
  frames: AnalyzedGymFrame[];
  reps: RepSummary[];
  summary: GymSetSummary;
  keyFrameIndex: number;
}

export interface GhostSkeleton {
  view: GymViewMode;
  phase01: number;
  joints: Record<'ankle' | 'knee' | 'hip' | 'shoulder' | 'head' | 'elbow' | 'wrist', Point2D>;
  frontJoints?: Record<
    | 'leftHip'
    | 'rightHip'
    | 'leftShoulder'
    | 'rightShoulder'
    | 'leftElbow'
    | 'rightElbow'
    | 'leftWrist'
    | 'rightWrist'
    | 'head',
    Point2D
  >;
}

// ============================================================================
// 3. Cross-Module Mobility & Bike-Angle Mirror Contracts (M1 / M2 / M3 / M4)
// ============================================================================

export type MobilityDrillKey =
  | 'hamstring'
  | 'hipFlexion'
  | 'ankleDorsiflexion'
  | 'thoracicShoulder';

export interface MobilityDrillResult {
  angleDeg: number;
  score: number; // 0..100
  recordedAt: string; // ISO UTC
}

export type MobilityTier = 'limited' | 'moderate' | 'high';

export interface MobilityProfile {
  id?: string; // optional stable ID for history deduplication on merge import
  source: 'gym_assessment' | 'manual';
  overallScore: number; // 0..100 = round(0.30*ham + 0.30*hip + 0.20*ank + 0.20*thor)
  tier: MobilityTier; // <50 limited, 50-74 moderate, >=75 high
  hamstringScore: number; // 0..100
  hipFlexionScore: number; // 0..100
  ankleDorsiScore: number; // 0..100
  thoracicShoulderScore: number; // 0..100
  measuredClosedHipDeg?: number; // optional direct hip-flexion drill angle
  drills?: {
    hamstring?: MobilityDrillResult;
    hipFlexion?: MobilityDrillResult;
    ankleDorsiflexion?: MobilityDrillResult;
    thoracicShoulder?: MobilityDrillResult;
  };
  updatedAt: string; // ISO UTC
}

export interface GymBikeAngleTargets {
  hipClosedDeg: AngleBand; // TDC closed hip angle
  hipOpenDeg: AngleBand; // BDC open hip angle
  kneeFlexionTdcDeg: AngleBand; // TDC cycling knee flexion (180 - internal)
  kneeExtensionBdcFlexDeg: AngleBand; // BDC cycling knee flexion (30-40 deg)
  kneeExtensionBdcIntDeg: AngleBand; // BDC internal knee angle (140-150 deg)
  torsoBackAngleDeg: AngleBand; // Angle above horizontal (Road ~42, Gravel ~46, TT ~18)
  shinAngleDeg: AngleBand; // Reference shin angle from vertical
  shoulderAngleDeg: AngleBand; // Hip-Shoulder-Elbow
  elbowAngleDeg: AngleBand; // Shoulder-Elbow-Wrist
}

export interface GymBikeAngleProfile {
  id: string; // 'default_road' | 'default_gravel' | 'default_tt' | fitSession.id
  sourceSessionId?: string;
  label: string; // e.g. "Road — Balanced"
  bikeType: BikeType;
  updatedAt: string;
  targets: GymBikeAngleTargets;
}

export interface BikeMirrorMetricMatch {
  key: keyof GymBikeAngleTargets;
  label: string;
  currentDeg: number | null;
  target: AngleBand;
  deltaDeg: number | null;
  status: HealthStatus;
  cue: string;
}

export interface BikeMirrorLiveState {
  profileId: string;
  profileLabel: string;
  bikeType: BikeType;
  matchPct: number; // 0..100
  inZoneHoldSec: number;
  allInZone: boolean;
  metrics: BikeMirrorMetricMatch[];
}

// ============================================================================
// 4. Section 2A — Dynamic Bike Fit Types (M3)
// ============================================================================

export interface BikeFitProfile {
  bikeType: BikeType;
  fitGoal: FitGoal;
  crankLengthMm: number; // 160..177.5
  riderHeightCm: number; // 140..215
  inseamCm: number; // default ~0.47 * riderHeightCm
  mobility: MobilityProfile;
}

export interface BikeFitTargetRanges {
  bdcKneeFlexionDeg: AngleBand; // 180 - internal (e.g. 32..40)
  bdcKneeInternalDeg: AngleBand; // internal (e.g. 140..148)
  tdcMaxKneeFlexionDeg: AngleBand; // 180 - internal (e.g. 104..114)
  tdcClosedHipAngleDeg: AngleBand; // e.g. 55..68
  bdcOpenHipAngleDeg: AngleBand; // e.g. 100..116
  bdcAnkleAngleDeg: AngleBand; // e.g. 90..110
  kopsOffsetMm: AngleBand; // e.g. -15..+15 mm
  backAngleDeg: AngleBand; // above horizontal (e.g. 38..46)
  shoulderAngleDeg: AngleBand; // e.g. 78..92
  elbowAngleDeg: AngleBand; // e.g. 145..165
  hipVerticalRockMaxMm: number; // e.g. 14 mm
  frontWeightPct: AngleBand; // e.g. Road 35..45%, TT 45..55%
}

export interface BikeFitMetrics {
  // Phase 1: TDC
  tdcClosedHipAngleDeg: number;
  tdcMaxKneeFlexionDeg: number;
  tdcKneeInternalDeg: number;
  // Phase 2: BDC
  bdcKneeFlexionDeg: number;
  bdcKneeInternalDeg: number;
  bdcOpenHipAngleDeg: number;
  bdcAnkleAngleDeg: number;
  ankleRomDeg: number;
  anklingWarning: boolean;
  // Phase 3: 3 o'clock
  kopsOffsetMm: number;
  shinAngle3OClockDeg: number;
  // Phase 4: Overall Positioning
  backAngleDeg: number;
  shoulderAngleDeg: number;
  elbowAngleDeg: number;
  // Joint Tracking Stability & Center of Mass
  hipVerticalRockMm: number;
  shoulderVerticalBobMm: number;
  kneeTrackingConsistencyMm: number;
  comForwardOffsetMm: number;
  frontWeightPct: number;
  rearWeightPct: number;
  // Optional Front-View Knee Tracking
  frontViewLateralKneeDevMm?: number;
  frontViewKneeStatus?: 'stable' | 'medial_valgus' | 'lateral_flare';
  // Normalized trajectory loops for canvas rendering
  trajectories?: {
    hip: Point2D[];
    knee: Point2D[];
    shoulder: Point2D[];
    pedal: Point2D[];
  };
  consistencySd?: {
    bdcKneeFlexionDeg: number;
    tdcClosedHipAngleDeg: number;
    backAngleDeg: number;
  };
  mmPerPx: number;
  crankCenterNorm: Point2D;
  crankRadiusPx: number;
  activeSide: ActiveSide;
  facingDir: FacingDir;
  confidence: 'low' | 'medium' | 'high';
}

export type FitAdjustmentTarget =
  | 'saddle_height'
  | 'saddle_fore_aft'
  | 'handlebar_stack'
  | 'handlebar_reach'
  | 'crank_length';

export type FitAdjustmentDirection =
  | 'in_range'
  | 'raise'
  | 'lower'
  | 'move_forward'
  | 'move_back'
  | 'shorten'
  | 'lengthen'
  | 'shorter_cranks';

export interface FitRecommendation {
  priority: 1 | 2 | 3 | 4 | 5;
  target: FitAdjustmentTarget;
  title: string;
  direction: FitAdjustmentDirection;
  deltaMm: number; // 0 when in_range
  status: HealthStatus;
  primaryMetricLabel: string;
  measuredValue: number;
  measuredUnit: 'deg' | 'mm';
  targetBand: AngleBand;
  summary: string;
  couplingNote?: string;
  blockedByPriority1?: boolean;
}

export type BikeFitDemoPresetId =
  | 'road_balanced'
  | 'saddle_too_low'
  | 'saddle_too_high'
  | 'gravel_comfort'
  | 'tt_aggressive'
  | 'front_view_tracking';

export interface BikeFitSession {
  id: string;
  name: string;
  createdAt: string; // ISO UTC
  profile: BikeFitProfile;
  captureSource: CaptureSource;
  demoPresetId?: BikeFitDemoPresetId;
  revolutionsAnalyzed: number;
  cadenceRpm: number;
  metrics: BikeFitMetrics;
  targetRanges: BikeFitTargetRanges;
  recommendations: FitRecommendation[];
  crankInsight?: string | null;
  overallScore: number; // 0..100
  keyframeDataUrl?: string;
  keyframeLandmarks?: {
    tdc: Landmark2D[];
    bdc: Landmark2D[];
    front3: Landmark2D[];
  };
}

// ============================================================================
// 5. Section 2B — Aerodynamic Fit & Digital-Twin Simulator Types (M4)
// ============================================================================

export type HelmetProfile = 'road_vented' | 'aero_road' | 'tt_tail';
export type KitDragTier = 'club_jersey' | 'race_jersey' | 'aero_skinsuit' | 'pro_ribbed_suit';
export type AeroCalibrationMode = 'wheel_700c' | 'shoulder_width' | 'athlete_height';
export type AeroPresetId =
  | 'endurance_hoods'
  | 'road_race_hoods'
  | 'road_aero_drops'
  | 'tt_baseline'
  | 'tt_optimized'
  | 'pro_tt_tunnel';

export interface AeroSimParams {
  torsoAngleDeg: number; // 6..50
  reachDeltaMm: number; // -30..+40
  barWidthCm: number; // 20..46
  forearmTiltDeg: number; // -10..+25
  headTuckPct: number; // 0..100
  helmetType: HelmetProfile;
  kitTier: KitDragTier;
  bikeType?: BikeType;
  anchorMeasuredAreaM2?: number | null;
}

export interface AeroEnvironmentParams {
  speedKmh: number; // default 40 (presets 35/40/45, custom 20..60)
  airDensityKgM3: number; // default 1.225 (0.95..1.35)
  crr: number; // default 0.0040 (0.0025..0.0080)
  riderMassKg: number; // default 72
  bikeMassKg: number; // default 8
  riderHeightCm: number; // default 178
  drivetrainEfficiency?: number; // default 1.0 (optional 0.975 crank power mode)
}

export interface AeroDistanceSaving {
  distanceKm: 20 | 40 | 90 | 180;
  label: string;
  baselineTimeSec: number;
  optimizedTimeSec: number;
  timeSavedSec: number;
  newSpeedKmh: number;
}

export interface AeroTelemetry {
  frontalAreaM2: number; // Total A (m²)
  riderAreaM2: number; // Rider A (m²)
  bikeAreaM2: number; // Bike allowance (m²)
  cd: number; // Dimensionless Cd
  cdaM2: number; // CdA (m²)
  deltaCdaM2: number; // optimized - baseline (negative = improvement)
  aeroPowerW: number;
  rollingPowerW: number;
  totalPowerW: number;
  baselinePowerW: number;
  wattsSaved: number; // P_baseline - P_optimized
  distanceSavings: AeroDistanceSaving[];
}

export interface AeroCalibrationSpec {
  mode: AeroCalibrationMode;
  referenceMm: number; // 678 wheel / 420 shoulder / 1780 height
  pointA: Point2D; // normalized [0,1]
  pointB: Point2D; // normalized [0,1]
  metersPerPx: number;
  includeBikeAllowance: boolean;
  bikeAllowanceM2: number;
  maskThreshold: number; // 0.45..0.65, default 0.50
}

export interface AeroFrontResult {
  riderAreaM2: number;
  bikeAllowanceM2: number;
  totalAreaM2: number;
  foregroundPixels: number;
  metersPerPx: number;
  headExposureCm2: number;
  headExposurePct: number;
  headProtrusionCm: number;
  shoulderWidthCm: number;
  shrugIndexPct: number; // 0..100
  elbowWidthCm: number;
  elbowFlareFlag: boolean;
  maskWidth: number;
  maskHeight: number;
  calibrationMode: AeroCalibrationMode;
  zoneYBoundsNorm: {
    headBottomY: number;
    shoulderY: number;
    elbowY: number;
  };
}

export interface HipGuardrailResult {
  status: 'safe' | 'caution' | 'violation';
  healthStatus: HealthStatus; // 'green' | 'yellow' | 'red'
  predictedClosedHipDeg: number;
  safeMinClosedHipDeg: number;
  marginDeg: number; // predicted - safeMin
  message: string;
  suggestions: string[];
}

export interface AeroSideResult {
  backAngleDeg: number;
  backFlatnessIndex: number; // 0..100
  headAboveShoulderCm: number;
  headTuckScore: number; // 0..100
  headTuckLabel: 'Tucked — Clean Airflow' | 'Moderate Gap' | 'High Head — Air Pocket Drag';
  forearmTiltDeg: number;
  uciForearmAdvisory: boolean;
  guardrail: HipGuardrailResult;
}

export interface AeroBaselineSession {
  id: string;
  name: string;
  createdAt: string; // ISO UTC
  simParams: AeroSimParams;
  environment: AeroEnvironmentParams;
  telemetry: Pick<AeroTelemetry, 'frontalAreaM2' | 'cd' | 'cdaM2' | 'totalPowerW'>;
  frontResult?: AeroFrontResult;
  sideResult?: AeroSideResult;
  source: CaptureSource;
}

// ============================================================================
// 6. Unified Store, Rider Profile, Preferences & App Shell Props (M1 / M5)
// ============================================================================

export interface RiderProfile {
  name: string;
  heightCm: number; // default 178
  bodyWeightKg: number; // default 72
  bikeWeightKg: number; // default 8
  inseamCm: number; // default 83
  shoulderWidthCm: number; // default 42
  crankLengthMm: number; // default 170
  preferredBikeType: BikeType;
  fitGoal: FitGoal;
  mobility: MobilityProfile;
}

export interface UserPreferences {
  showGhost: boolean; // default true
  ghostMode: 'track_phase' | 'tempo_pacer'; // default 'track_phase'
  showPlumbLine: boolean; // default true
  showLoadTrail: boolean; // default true
  showSegmentationMask: boolean; // default false
  audioCuesEnabled: boolean; // default false
  cameraSide: CameraSidePref; // default 'auto'
  poseModelQuality: 'lite' | 'full'; // default 'lite'
  smoothingMode: 'one_euro' | 'ema'; // default 'one_euro'
  preferredUnits: 'metric' | 'imperial'; // default 'metric'
}

export interface VeloKineticsStore {
  schemaVersion: 1;
  updatedAt: string;
  riderProfile: RiderProfile;
  mobilityAssessments: MobilityProfile[];
  gymWorkouts: SavedGymWorkout[];
  bikeFitSessions: BikeFitSession[];
  gymBikeTargets: GymBikeAngleProfile[];
  activeMirrorTargetId: string;
  aeroBaselines: AeroBaselineSession[];
  preferences: UserPreferences;
}

export interface ImportStoreStats {
  gymWorkouts: number;
  bikeFitSessions: number;
  aeroBaselines: number;
  gymBikeTargets: number;
}

export type StoreImportResult =
  | { ok: true; store: VeloKineticsStore; stats: ImportStoreStats }
  | { ok: false; error: string };

export interface ModuleViewProps {
  store: VeloKineticsStore;
  onUpdateStore: (updater: (prev: VeloKineticsStore) => VeloKineticsStore) => void;
  onNotify: (message: string, tone?: ToastTone) => void;
  onNavigateTab: (tab: AppTab, context?: { mirrorTargetId?: string; subMode?: string }) => void;
}
