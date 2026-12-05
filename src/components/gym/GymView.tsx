import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from 'react';
import {
  Activity,
  AlertTriangle,
  Camera,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Dumbbell,
  FileText,
  Film,
  FlipHorizontal,
  Ghost,
  Pause,
  Play,
  RotateCcw,
  Save,
  SlidersHorizontal,
  SwitchCamera,
  Target,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { PoseLandmarker } from '@mediapipe/tasks-vision';
import type {
  ActiveSide,
  AnalyzedGymSession,
  BikeMirrorLiveState,
  CaptureSource,
  ExerciseId,
  FacingDir,
  GymBikeAngleProfile,
  GymFrameAngles,
  GymSeriesPoint,
  GymSubMode,
  HealthStatus,
  Landmark2D,
  LoadPathPoint,
  MobilityDrillId,
  MobilityDrillKey,
  ModuleViewProps,
  Point2D,
  RepPhase,
  RepSummary,
  SavedGymWorkout,
  SegmentStatusMap,
} from '../../types/biomechanics';
import {
  clamp,
  detectActiveSide,
  detectFacingDir,
} from '../../engine/geometry';
import {
  MAX_GYM_WORKOUTS,
  createDefaultGymBikeTargets,
  updateMobilityDrill,
} from '../../engine/storage';
import {
  EXERCISE_CONFIGS,
  EXERCISE_LIST,
  RepStateMachine,
  computeGymFrameAngles,
  evaluateBikeAngleMirror,
  evaluateFrameHealth,
  evaluateMirrorSegmentStatuses,
  generateCoachingFeedback,
  isExerciseId,
} from '../../engine/exerciseRules';
import {
  AutoCalibrator,
  LiveKinematicsTracker,
  calibrateManualTwoPoint,
  computeGymSetSummary,
  computeLoadHeightCm,
  computeVelocityLossPct,
  downsampleGymSeries,
  extractLoadPointNorm,
} from '../../engine/kinematicsEngine';
import {
  MOBILITY_DRILL_CONFIGS,
  MobilityHoldTracker,
} from '../../engine/mobilityEngine';
import {
  AnthropometricSegmentTracker,
  solveGhostSkeleton,
} from '../../engine/ghostSolver';
import {
  generateBikeMirrorDemoFrame,
  generateDemoAnalyzedSession,
  generateDemoPoseFrame,
} from '../../engine/gymDemoEngine';
import {
  attachStreamToVideo,
  probeSupportedRecorderMimeType,
  shouldMirrorCamera,
  startCameraStream,
  stopCameraStream,
  type CameraFacingMode,
} from '../../vision/cameraStream';
import {
  MonotonicTimestampClock,
  extractPoseSegmentationMask,
  loadPoseLandmarker,
  type ExtractedFloatMask,
  type VisionDelegate,
} from '../../vision/mediapipeLoader';
import { PoseLandmarkFilterBank } from '../../vision/oneEuroFilter';
import {
  MaskCanvasCache,
  renderGymHudFrame,
  renderKeyframeSnapshotDataUrl,
} from '../../vision/gymCanvasRenderer';
import {
  analyzeVideoSource,
  analyzedSessionToSavedWorkout,
  createGymVideoRecorder,
  validateVideoFile,
  type GymVideoRecorderController,
} from '../../vision/videoAnalyzer';
import {
  renderDisplacementChartPng,
  renderHipKneeAngleChartPng,
  renderTorsoShinStabilityChartPng,
  renderVelocityPowerChartPng,
} from '../../report/chartCanvasRenderer';
import { downloadGymPdfReport } from '../../report/pdfReportGenerator';
import { NumericInput } from '../common/NumericInput';
import { playGymAudioCue, unlockAudioContext } from './audioCues';
import { DisplacementChart } from './DisplacementChart';
import { RepTable } from './RepTable';
import { BikeAngleMirrorPanel } from './BikeAngleMirrorPanel';
import { MobilityPanel } from './MobilityPanel';
import { VideoScrubberPanel } from './VideoScrubberPanel';
import { PdfReportModal } from './PdfReportModal';

export interface GymViewProps extends ModuleViewProps {
  initialSubMode?: GymSubMode;
  initialMirrorTargetId?: string;
}

interface LiveHudSnapshot {
  angles: GymFrameAngles | null;
  phase: RepPhase;
  reps: RepSummary[];
  series: GymSeriesPoint[];
  liveMcv: number;
  livePowerW: number;
  vlPct: number;
  overallStatus: HealthStatus;
  coachingCue: string;
  cmPerPx: number;
  calibrationMode: 'auto' | 'manual';
  inZone: boolean;
  mirrorState: BikeMirrorLiveState;
  mobilityReading: {
    angleDeg: number | null;
    score: number;
    guardrailOk: boolean;
    guardrailMessage: string;
    holdProgressSec: number;
    peakAngleDeg: number | null;
    peakScore: number;
  };
}

interface PdfModalState {
  workout: SavedGymWorkout;
  keyframeDataUrl: string | null;
  displacementDataUrl: string | null;
  velocityPowerDataUrl: string | null;
  hipKneeDataUrl: string | null;
  torsoShinDataUrl: string | null;
}

interface MutableEngineState {
  filterBank: PoseLandmarkFilterBank;
  clock: MonotonicTimestampClock;
  fsm: RepStateMachine;
  calibrator: AutoCalibrator;
  kinTracker: LiveKinematicsTracker;
  segTracker: AnthropometricSegmentTracker;
  mobilityTracker: MobilityHoldTracker;
  maskCache: MaskCanvasCache;
  activeSide: ActiveSide;
  facingDir: FacingDir;
  baselineLoadPt: Point2D | null;
  loadTrail: LoadPathPoint[];
  series: GymSeriesPoint[];
  demoTimeSec: number;
  lastRafMs: number;
  lastUiFlushMs: number;
  inZoneHoldSec: number;
  wasAllInZone: boolean;
  lastRepCount: number;
  lastCapturedDrillKey: string | null;
  lastLandmarks: Landmark2D[] | null;
  lastAngles: GymFrameAngles | null;
  lastSegmentStatuses: SegmentStatusMap;
  lastFrameWidth: number;
  lastFrameHeight: number;
  lastTimeSec: number;
}

const SUB_MODES: ReadonlyArray<{ id: GymSubMode; label: string }> = [
  { id: 'strength', label: 'Strength HUD' },
  { id: 'mirror', label: 'Bike-Angle Mirror' },
  { id: 'mobility', label: 'Mobility Drills' },
  { id: 'video', label: 'Video & Report' },
];

const FALLBACK_TARGETS = createDefaultGymBikeTargets();

function createInitialMirrorState(profile: GymBikeAngleProfile): BikeMirrorLiveState {
  return {
    profileId: profile.id,
    profileLabel: profile.label,
    bikeType: profile.bikeType,
    matchPct: 0,
    inZoneHoldSec: 0,
    allInZone: false,
    metrics: [
      {
        key: 'torsoBackAngleDeg',
        label: 'Torso / Back',
        currentDeg: null,
        target: profile.targets.torsoBackAngleDeg,
        deltaDeg: null,
        status: 'yellow',
        cue: 'Move into side view',
      },
      {
        key: 'hipOpenDeg',
        label: 'Hip (Open BDC)',
        currentDeg: null,
        target: profile.targets.hipOpenDeg,
        deltaDeg: null,
        status: 'yellow',
        cue: 'Move into side view',
      },
      {
        key: 'kneeExtensionBdcIntDeg',
        label: 'Knee Ext (BDC)',
        currentDeg: null,
        target: profile.targets.kneeExtensionBdcIntDeg,
        deltaDeg: null,
        status: 'yellow',
        cue: 'Move into side view',
      },
      {
        key: 'shinAngleDeg',
        label: 'Shin Angle',
        currentDeg: null,
        target: profile.targets.shinAngleDeg,
        deltaDeg: null,
        status: 'yellow',
        cue: 'Move into side view',
      },
      {
        key: 'shoulderAngleDeg',
        label: 'Shoulder',
        currentDeg: null,
        target: profile.targets.shoulderAngleDeg,
        deltaDeg: null,
        status: 'yellow',
        cue: 'Move into side view',
      },
      {
        key: 'elbowAngleDeg',
        label: 'Elbow',
        currentDeg: null,
        target: profile.targets.elbowAngleDeg,
        deltaDeg: null,
        status: 'yellow',
        cue: 'Move into side view',
      },
    ],
  };
}

function createInitialEngine(
  exerciseId: ExerciseId,
  drillId: MobilityDrillId,
  heightCm: number,
  bodyWeightKg: number,
  externalLoadKg: number
): MutableEngineState {
  return {
    filterBank: new PoseLandmarkFilterBank({ mode: 'one_euro' }),
    clock: new MonotonicTimestampClock(),
    fsm: new RepStateMachine(exerciseId),
    calibrator: new AutoCalibrator(heightCm),
    kinTracker: new LiveKinematicsTracker(exerciseId, bodyWeightKg, externalLoadKg),
    segTracker: new AnthropometricSegmentTracker(),
    mobilityTracker: new MobilityHoldTracker(drillId, 3.0),
    maskCache: new MaskCanvasCache(),
    activeSide: 'right',
    facingDir: 1,
    baselineLoadPt: null,
    loadTrail: [],
    series: [],
    demoTimeSec: 0,
    lastRafMs: 0,
    lastUiFlushMs: 0,
    inZoneHoldSec: 0,
    wasAllInZone: false,
    lastRepCount: 0,
    lastCapturedDrillKey: null,
    lastLandmarks: null,
    lastAngles: null,
    lastSegmentStatuses: {},
    lastFrameWidth: 720,
    lastFrameHeight: 1280,
    lastTimeSec: 0,
  };
}

function phaseBadgeText(phase: RepPhase): string {
  switch (phase) {
    case 'eccentric':
      return 'ECCENTRIC ↓';
    case 'bottom':
      return 'BOTTOM';
    case 'concentric':
      return 'CONCENTRIC ↑';
    case 'top':
      return 'LOCKOUT';
    default:
      return 'READY';
  }
}

// ============================================================================
// Top-Level Helper Subcomponents (Compliant with react-hooks/static-components)
// ============================================================================

interface KpiTileProps {
  label: string;
  value: string;
  sublabel: string;
  valueClass?: string;
}

function KpiTile({ label, value, sublabel, valueClass = 'text-[#F8FAFC]' }: KpiTileProps) {
  return (
    <div className="rounded-xl bg-[#121821] border border-[#1A2332] p-3 min-w-0">
      <div className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8] truncate">
        {label}
      </div>
      <div className={`font-mono-num text-2xl sm:text-3xl font-extrabold leading-none mt-1 truncate ${valueClass}`}>
        {value}
      </div>
      <div className="text-[11px] font-mono-num text-[#94A3B8] mt-1.5 truncate">{sublabel}</div>
    </div>
  );
}

interface SubModeIconProps {
  id: GymSubMode;
}

function SubModeIcon({ id }: SubModeIconProps) {
  switch (id) {
    case 'strength':
      return <Dumbbell className="w-4 h-4 shrink-0" />;
    case 'mirror':
      return <Target className="w-4 h-4 shrink-0" />;
    case 'mobility':
      return <Activity className="w-4 h-4 shrink-0" />;
    case 'video':
      return <Film className="w-4 h-4 shrink-0" />;
    default:
      return null;
  }
}

interface SavedWorkoutRowProps {
  workout: SavedGymWorkout;
  onOpenReport: (workout: SavedGymWorkout) => void;
  onDelete: (workoutId: string) => void;
}

function SavedWorkoutRow({ workout, onOpenReport, onDelete }: SavedWorkoutRowProps) {
  const scoreClass =
    workout.summary.verdictStatus === 'green'
      ? 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/40'
      : workout.summary.verdictStatus === 'yellow'
        ? 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/40'
        : 'bg-[#EF4444]/15 text-[#EF4444] border-[#EF4444]/40';

  return (
    <div className="rounded-xl bg-[#17202D]/80 border border-[#263449] p-3 flex items-center justify-between gap-3 flex-wrap">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-bold text-[#F8FAFC] truncate">{workout.exerciseName}</span>
          <span className={`px-2 py-0.5 rounded-full text-[11px] font-mono-num font-bold border ${scoreClass}`}>
            {workout.summary.overallScore}/100
          </span>
          {workout.mirrorTargetLabel ? (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#38BDF8]/15 text-[#38BDF8]">
              {workout.mirrorTargetLabel}
            </span>
          ) : null}
        </div>
        <div className="text-[11px] font-mono-num text-[#94A3B8] mt-1">
          {workout.recordedAt.slice(0, 10)} · {workout.summary.totalReps} reps ·{' '}
          {workout.summary.meanConcentricVelocityMs.toFixed(2)} m/s ·{' '}
          {Math.round(workout.summary.peakPowerW)} W · VL {workout.summary.velocityLossPct.toFixed(0)}%
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => onOpenReport(workout)}
          className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#0B0F14] hover:bg-[#121821] border border-[#38BDF8]/40 text-xs font-bold text-[#38BDF8] inline-flex items-center gap-1.5"
        >
          <FileText className="w-3.5 h-3.5" />
          PDF Report
        </button>
        <button
          type="button"
          aria-label={`Delete ${workout.exerciseName} workout`}
          onClick={() => onDelete(workout.id)}
          className="min-h-[38px] min-w-[38px] rounded-xl bg-[#0B0F14] hover:bg-[#EF4444]/15 border border-[#263449] hover:border-[#EF4444]/40 text-[#94A3B8] hover:text-[#EF4444] inline-flex items-center justify-center"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

// ============================================================================
// Root Section 1 Component: GymView
// ============================================================================

export function GymView({
  store,
  onUpdateStore,
  onNotify,
  onNavigateTab,
  initialSubMode,
  initialMirrorTargetId,
}: GymViewProps) {
  const [subMode, setSubMode] = useState<GymSubMode>(initialSubMode ?? 'strength');
  const [source, setSource] = useState<CaptureSource>('demo');
  const [exerciseId, setExerciseId] = useState<ExerciseId>('rdl');
  const [activeDrillId, setActiveDrillId] = useState<MobilityDrillId>('mob_hamstring');
  const [externalLoadKg, setExternalLoadKg] = useState<number>(EXERCISE_CONFIGS.rdl.defaultLoadKg);
  const [isPaused, setIsPaused] = useState(false);
  const [injectFault, setInjectFault] = useState(false);
  const [lockGhostToMirror, setLockGhostToMirror] = useState(true);
  const [autoCaptureMobility, setAutoCaptureMobility] = useState(true);
  const [facingMode, setFacingMode] = useState<CameraFacingMode>('environment');
  const [isMirrored, setIsMirrored] = useState(false);
  const [cameraDelegate, setCameraDelegate] = useState<VisionDelegate | null>(null);
  const [cameraStatusBanner, setCameraStatusBanner] = useState<string | null>(null);
  const [showControlsMobile, setShowControlsMobile] = useState(false);

  // 2-Point Manual Calibration UI state
  const [isCalibratingTwoPt, setIsCalibratingTwoPt] = useState(false);
  const [calReferenceCm, setCalReferenceCm] = useState(45);
  const [calPoints, setCalPoints] = useState<Point2D[]>([]);

  // Video Analysis & Scrubber state
  const [analyzedSession, setAnalyzedSession] = useState<AnalyzedGymSession | null>(null);
  const [videoFrameIndex, setVideoFrameIndex] = useState(0);
  const [isVideoPlaying, setIsVideoPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<0.25 | 0.5 | 1>(1);
  const [isExtracting, setIsExtracting] = useState(false);
  const [extractionProgress, setExtractionProgress] = useState(0);
  const [extractionStatusText, setExtractionStatusText] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [recordingElapsedSec, setRecordingElapsedSec] = useState(0);
  const [canRecordInApp] = useState<boolean>(() => probeSupportedRecorderMimeType() !== null);

  // PDF Report Modal state
  const [pdfModal, setPdfModal] = useState<PdfModalState | null>(null);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);

  // Resolve active Bike-Angle Mirror profile (B1: treat initialMirrorTargetId as initial/prop-change seed only)
  const [mirrorOverrideId, setMirrorOverrideId] = useState<string | null>(
    initialMirrorTargetId ?? null
  );
  const [prevInitialMirrorId, setPrevInitialMirrorId] = useState<string | undefined>(
    initialMirrorTargetId
  );
  if (initialMirrorTargetId !== prevInitialMirrorId) {
    setPrevInitialMirrorId(initialMirrorTargetId);
    setMirrorOverrideId(initialMirrorTargetId ?? null);
  }

  const mirrorProfiles =
    store.gymBikeTargets.length > 0 ? store.gymBikeTargets : FALLBACK_TARGETS;
  const resolvedTargetId = mirrorOverrideId ?? store.activeMirrorTargetId;
  const activeMirrorTarget = useMemo(
    () => mirrorProfiles.find((t) => t.id === resolvedTargetId) ?? mirrorProfiles[0],
    [mirrorProfiles, resolvedTargetId]
  );

  const [hud, setHud] = useState<LiveHudSnapshot>(() => ({
    angles: null,
    phase: 'top',
    reps: [],
    series: [],
    liveMcv: 0,
    livePowerW: 0,
    vlPct: 0,
    overallStatus: 'green',
    coachingCue: 'Ready — press Play or perform a controlled rep.',
    cmPerPx: 0.2,
    calibrationMode: 'auto',
    inZone: false,
    mirrorState: createInitialMirrorState(activeMirrorTarget),
    mobilityReading: {
      angleDeg: null,
      score: 0,
      guardrailOk: true,
      guardrailMessage: '',
      holdProgressSec: 0,
      peakAngleDeg: null,
      peakScore: 0,
    },
  }));

  // DOM & Mutable Refs (never read/written during render!)
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const poseLandmarkerRef = useRef<PoseLandmarker | null>(null);
  const extractionAbortRef = useRef<AbortController | null>(null);
  const recorderRef = useRef<GymVideoRecorderController | null>(null);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const engineRef = useRef<MutableEngineState | null>(null);

  // Latest config mirror ref updated strictly in useEffect
  const configRef = useRef({
    subMode,
    source,
    exerciseId,
    activeDrillId,
    externalLoadKg,
    isPaused,
    injectFault,
    lockGhostToMirror,
    autoCaptureMobility,
    isMirrored,
    calPoints,
    activeMirrorTarget,
    riderProfile: store.riderProfile,
    preferences: store.preferences,
    analyzedSession,
    videoFrameIndex,
    isVideoPlaying,
    playbackSpeed,
  });

  useEffect(() => {
    configRef.current = {
      subMode,
      source,
      exerciseId,
      activeDrillId,
      externalLoadKg,
      isPaused,
      injectFault,
      lockGhostToMirror,
      autoCaptureMobility,
      isMirrored,
      calPoints,
      activeMirrorTarget,
      riderProfile: store.riderProfile,
      preferences: store.preferences,
      analyzedSession,
      videoFrameIndex,
      isVideoPlaying,
      playbackSpeed,
    };
    const eng = engineRef.current;
    if (eng) {
      eng.calibrator.setHeightCm(store.riderProfile.heightCm);
      eng.kinTracker.updateConfig(exerciseId, store.riderProfile.bodyWeightKg, externalLoadKg);
      eng.filterBank.setMode(store.preferences.smoothingMode);
    }
  }, [
    subMode,
    source,
    exerciseId,
    activeDrillId,
    externalLoadKg,
    isPaused,
    injectFault,
    lockGhostToMirror,
    autoCaptureMobility,
    isMirrored,
    calPoints,
    activeMirrorTarget,
    store.riderProfile,
    store.preferences,
    analyzedSession,
    videoFrameIndex,
    isVideoPlaying,
    playbackSpeed,
  ]);

  const ensureEngine = useCallback((): MutableEngineState => {
    if (engineRef.current === null) {
      engineRef.current = createInitialEngine(
        configRef.current.exerciseId,
        configRef.current.activeDrillId,
        configRef.current.riderProfile.heightCm,
        configRef.current.riderProfile.bodyWeightKg,
        configRef.current.externalLoadKg
      );
    }
    return engineRef.current;
  }, []);

  const resetLiveTrackers = useCallback(
    (nextExId?: ExerciseId, nextDrillId?: MobilityDrillId, nextLoadKg?: number) => {
      const eng = ensureEngine();
      const ex = nextExId ?? configRef.current.exerciseId;
      const dr = nextDrillId ?? configRef.current.activeDrillId;
      const load = nextLoadKg ?? configRef.current.externalLoadKg;
      eng.fsm = new RepStateMachine(ex);
      eng.mobilityTracker = new MobilityHoldTracker(dr, 3.0);
      eng.kinTracker = new LiveKinematicsTracker(ex, configRef.current.riderProfile.bodyWeightKg, load);
      eng.filterBank.reset();
      eng.segTracker.reset();
      eng.baselineLoadPt = null;
      eng.loadTrail = [];
      eng.series = [];
      eng.demoTimeSec = 0;
      eng.inZoneHoldSec = 0;
      eng.wasAllInZone = false;
      eng.lastRepCount = 0;
      eng.lastCapturedDrillKey = null;

      setHud((prev) => ({
        ...prev,
        reps: [],
        series: [],
        liveMcv: 0,
        livePowerW: 0,
        vlPct: 0,
        inZone: false,
        coachingCue: 'Set reset — ready for rep 1.',
      }));
    },
    [ensureEngine]
  );

  // Cleanup camera, abort controller, object URLs & mask cache on unmount
  useEffect(() => {
    const videoEl = videoRef.current;
    return () => {
      stopCameraStream(cameraStreamRef.current, videoEl);
      cameraStreamRef.current = null;
      extractionAbortRef.current?.abort();
      recorderRef.current?.cancel();
      if (recordingTimerRef.current !== null) {
        clearInterval(recordingTimerRef.current);
      }
      engineRef.current?.maskCache.dispose();
    };
  }, []);

  // Camera Lifecycle Effect (only runs when source === 'camera')
  useEffect(() => {
    const videoEl = videoRef.current;
    if (source !== 'camera') {
      stopCameraStream(cameraStreamRef.current, videoEl);
      cameraStreamRef.current = null;
      return;
    }

    let cancelled = false;
    const initCamera = async (): Promise<void> => {
      setCameraStatusBanner('Starting live camera & MediaPipe Pose...');
      const streamRes = await startCameraStream({ facingMode });
      if (cancelled) {
        if (streamRes.ok) stopCameraStream(streamRes.stream);
        return;
      }
      if (!streamRes.ok) {
        setCameraStatusBanner(streamRes.error.userMessage);
        onNotify(streamRes.error.userMessage, 'warning');
        setSource('demo');
        return;
      }

      cameraStreamRef.current = streamRes.stream;
      setIsMirrored(streamRes.shouldMirror);
      if (videoEl) {
        try {
          await attachStreamToVideo(videoEl, streamRes.stream);
        } catch {
          // Ignore autoplay block on headless
        }
      }

      const poseRes = await loadPoseLandmarker({
        quality: store.preferences.poseModelQuality,
        runningMode: 'VIDEO',
        outputSegmentationMasks: store.preferences.showSegmentationMask,
      });
      if (cancelled) return;

      if (poseRes.status !== 'ready' || !poseRes.instance) {
        const msg =
          poseRes.error ??
          'On-device Pose runtime unavailable (offline/no WebGL). Reverted to Demo Mode.';
        stopCameraStream(cameraStreamRef.current, videoEl);
        cameraStreamRef.current = null;
        setCameraStatusBanner(msg);
        onNotify(msg, 'warning');
        setSource('demo');
        return;
      }

      poseLandmarkerRef.current = poseRes.instance;
      setCameraDelegate(poseRes.delegate ?? 'CPU');
      setCameraStatusBanner(null);
    };

    void initCamera();

    return () => {
      cancelled = true;
      stopCameraStream(cameraStreamRef.current, videoEl);
      cameraStreamRef.current = null;
    };
  }, [
    source,
    facingMode,
    store.preferences.poseModelQuality,
    store.preferences.showSegmentationMask,
    onNotify,
  ]);

  // Mobility Capture Commit Handler (callable from both button and 3s auto-capture)
  const commitMobilityResult = useCallback(
    (drillKey: MobilityDrillKey, angleDeg: number, score: number): void => {
      onUpdateStore((prev) => updateMobilityDrill(prev, drillKey, angleDeg, score));
      const drillCfg = Object.values(MOBILITY_DRILL_CONFIGS).find((c) => c.drillKey === drillKey);
      if (configRef.current.preferences.audioCuesEnabled) {
        playGymAudioCue('drill_captured');
      }
      onNotify(
        `Saved ${drillCfg?.shortName ?? drillKey}: ${Math.round(score)}/100 (${angleDeg.toFixed(1)}°). Bike Fit targets updated.`,
        'success'
      );
    },
    [onUpdateStore, onNotify]
  );

  // Main 60 fps Animation Loop (Demo Mode, Live Camera, & Synced Video Playback)
  useEffect(() => {
    let rafId = 0;
    let videoPlayAccumSec = 0;

    const tick = (nowMs: number): void => {
      rafId = requestAnimationFrame(tick);
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const cfg = configRef.current;
      const eng = ensureEngine();
      const dtSec =
        eng.lastRafMs > 0 ? clamp((nowMs - eng.lastRafMs) / 1000, 0, 0.1) : 1 / 60;
      eng.lastRafMs = nowMs;

      // Sync backing canvas pixel size cleanly to container aspect
      const rect = canvas.getBoundingClientRect();
      const targetW = Math.max(320, Math.round(rect.width || 640));
      const targetH = Math.max(240, Math.round(rect.height || 420));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      // VIDEO SUB-MODE: render analyzed video frame & optional playback advance
      if (cfg.subMode === 'video' || cfg.source === 'video') {
        const session = cfg.analyzedSession;
        if (session && session.frames.length > 0) {
          let frameIdx = clamp(cfg.videoFrameIndex, 0, session.frames.length - 1);
          if (cfg.isVideoPlaying) {
            videoPlayAccumSec += dtSec * cfg.playbackSpeed;
            const frameStepSec = 1 / Math.max(session.sampleFps, 1);
            if (videoPlayAccumSec >= frameStepSec) {
              const advance = Math.floor(videoPlayAccumSec / frameStepSec);
              videoPlayAccumSec -= advance * frameStepSec;
              const nextIdx = (frameIdx + advance) % session.frames.length;
              frameIdx = nextIdx;
              configRef.current.videoFrameIndex = nextIdx;
              setVideoFrameIndex(nextIdx);
            }
          }

          const frame = session.frames[frameIdx];
          const viewMode = isExerciseId(session.exerciseId)
            ? EXERCISE_CONFIGS[session.exerciseId].view
            : 'side';
          const segs = eng.segTracker.update(
            frame.landmarks,
            targetW,
            targetH,
            frame.activeSide,
            true
          );
          const primaryKey = isExerciseId(session.exerciseId)
            ? EXERCISE_CONFIGS[session.exerciseId].primaryAngleKey
            : 'hipDeg';
          const livePrimary = frame.angles[primaryKey];
          const ghost = cfg.preferences.showGhost
            ? solveGhostSkeleton({
                exerciseId: session.exerciseId,
                landmarks: frame.landmarks,
                frameWidth: targetW,
                frameHeight: targetH,
                activeSide: frame.activeSide,
                facingDir: frame.facingDir,
                segments: segs,
                mode: cfg.preferences.ghostMode,
                livePrimaryAngleDeg: livePrimary,
                timeSec: frame.timeSec,
              })
            : null;

          // Build trailing path up to current frameIdx
          const trailStart = Math.max(0, frameIdx - 70);
          const trail: LoadPathPoint[] = [];
          for (let i = trailStart; i <= frameIdx; i += 1) {
            const f = session.frames[i];
            const lp = extractLoadPointNorm(f.landmarks, session.exerciseId, f.activeSide);
            if (lp) {
              trail.push({
                x: lp.x,
                y: lp.y,
                timestampMs: f.timestampMs,
                phase: f.phase,
                velocityMs: f.velocityMs,
                driftCm: f.angles.plumbDriftCm ?? 0,
              });
            }
          }

          renderGymHudFrame(ctx, {
            width: targetW,
            height: targetH,
            exerciseId: session.exerciseId,
            viewMode,
            landmarks: frame.landmarks,
            angles: frame.angles,
            segmentStatuses: frame.segmentStatuses,
            activeSide: frame.activeSide,
            facingDir: frame.facingDir,
            cmPerPx: session.calibration.cmPerPx,
            isDemoMode: true,
            mirrored: cfg.isMirrored,
            showGhost: cfg.preferences.showGhost,
            ghost,
            showPlumbLine: cfg.preferences.showPlumbLine,
            showLoadTrail: cfg.preferences.showLoadTrail,
            loadTrail: trail,
            externalLoadKg: session.calibration.externalLoadKg,
            calibrationPoints: cfg.calPoints,
          });
          return;
        }
      }

      // LIVE CAMERA OR DEMO MODE
      const activeModeId =
        cfg.subMode === 'mobility' ? cfg.activeDrillId : cfg.exerciseId;
      const viewMode =
        cfg.subMode === 'strength' && cfg.exerciseId === 'ohp_front' ? 'front' : 'side';

      let rawLandmarks: Landmark2D[] | null = null;
      let segMask: ExtractedFloatMask | null = null;
      let frameTimeSec = eng.demoTimeSec;
      let sourceMedia: CanvasImageSource | null = null;

      if (cfg.source === 'camera') {
        const videoEl = videoRef.current;
        const landmarker = poseLandmarkerRef.current;
        if (videoEl && videoEl.readyState >= 2) {
          sourceMedia = videoEl;
          if (landmarker && !cfg.isPaused) {
            const monoTs = eng.clock.next(nowMs);
            try {
              const res = landmarker.detectForVideo(videoEl, monoTs);
              const firstPose = res.landmarks?.[0];
              if (firstPose && firstPose.length >= 33) {
                rawLandmarks = firstPose.slice(0, 33).map((lm) => ({
                  x: lm.x,
                  y: lm.y,
                  z: lm.z,
                  visibility: lm.visibility ?? 1,
                }));
              }
              if (cfg.preferences.showSegmentationMask) {
                segMask = extractPoseSegmentationMask(res);
              } else {
                res.close?.();
              }
            } catch {
              // Keep rendering video cleanly on transient frame errors
            }
          }
          frameTimeSec = nowMs / 1000;
        }
      } else {
        if (!cfg.isPaused) {
          eng.demoTimeSec += dtSec;
        }
        frameTimeSec = eng.demoTimeSec;
        const demoFrame =
          cfg.subMode === 'mirror'
            ? generateBikeMirrorDemoFrame(cfg.activeMirrorTarget, frameTimeSec, {
                heightCm: cfg.riderProfile.heightCm,
                bodyWeightKg: cfg.riderProfile.bodyWeightKg,
                frameWidth: targetW,
                frameHeight: targetH,
                injectFault: cfg.injectFault,
                loop: true,
              })
            : generateDemoPoseFrame(activeModeId, frameTimeSec, {
                heightCm: cfg.riderProfile.heightCm,
                bodyWeightKg: cfg.riderProfile.bodyWeightKg,
                externalLoadKg: cfg.externalLoadKg,
                frameWidth: targetW,
                frameHeight: targetH,
                injectFault: cfg.injectFault,
                loop: true,
              });
        rawLandmarks = demoFrame.landmarks;
      }

      if (!rawLandmarks) {
        renderGymHudFrame(ctx, {
          width: targetW,
          height: targetH,
          exerciseId: activeModeId,
          viewMode,
          landmarks: null,
          activeSide: eng.activeSide,
          facingDir: eng.facingDir,
          cmPerPx: eng.calibrator.getEstimate().cmPerPx,
          sourceMedia,
          isDemoMode: cfg.source === 'demo',
          mirrored: cfg.isMirrored,
          showGhost: false,
          showPlumbLine: false,
          showLoadTrail: false,
          calibrationPoints: cfg.calPoints,
        });
        return;
      }

      const filtered =
        cfg.source === 'camera'
          ? eng.filterBank.filter(rawLandmarks, nowMs)
          : rawLandmarks;

      const resolvedSide: ActiveSide =
        cfg.preferences.cameraSide === 'left' || cfg.preferences.cameraSide === 'right'
          ? cfg.preferences.cameraSide
          : detectActiveSide(filtered, eng.activeSide);
      eng.activeSide = resolvedSide;
      eng.facingDir = detectFacingDir(filtered, resolvedSide);

      const quickAngles = computeGymFrameAngles(filtered, targetW, targetH, {
        side: resolvedSide,
        facingDir: eng.facingDir,
        cmPerPx: eng.calibrator.getEstimate().cmPerPx,
        view: viewMode,
        seatHipYNorm: eng.fsm.getSeatHipYNorm(),
        startHipXNorm: eng.fsm.getStartHipXNorm(),
      });

      const isUpright =
        quickAngles.hipDeg !== null &&
        quickAngles.kneeDeg !== null &&
        quickAngles.hipDeg > 158 &&
        quickAngles.kneeDeg > 158;

      const calEst = eng.calibrator.pushFrame(filtered, targetW, targetH, resolvedSide, isUpright);
      const cmPerPx = calEst.cmPerPx;
      const angles = computeGymFrameAngles(filtered, targetW, targetH, {
        side: resolvedSide,
        facingDir: eng.facingDir,
        cmPerPx,
        view: viewMode,
        seatHipYNorm: eng.fsm.getSeatHipYNorm(),
        startHipXNorm: eng.fsm.getStartHipXNorm(),
      });

      const segments = eng.segTracker.update(filtered, targetW, targetH, resolvedSide, isUpright);

      // Load displacement & streaming kinematics
      const loadPt = extractLoadPointNorm(filtered, activeModeId, resolvedSide);
      if (loadPt && eng.baselineLoadPt === null) {
        eng.baselineLoadPt =
          activeModeId === 'leg_press' ? loadPt : { x: loadPt.x, y: 0.9 };
      }
      const heightCm =
        loadPt && eng.baselineLoadPt
          ? computeLoadHeightCm(
              loadPt,
              eng.baselineLoadPt,
              targetW,
              targetH,
              cmPerPx,
              activeModeId,
              eng.facingDir
            )
          : 0;
      const kin = cfg.isPaused
        ? { heightCm, velocityMs: 0, accelerationMs2: 0, powerW: 0 }
        : eng.kinTracker.push(frameTimeSec, heightCm);

      let phase: RepPhase = eng.fsm.getPhase();
      let segmentStatuses: SegmentStatusMap;
      let overallStatus: HealthStatus;
      let coachingCue: string;
      let inZone: boolean;
      let repJustCompleted = false;
      const mirrorState = evaluateBikeAngleMirror(angles, cfg.activeMirrorTarget, {
        prevInZoneHoldSec: eng.inZoneHoldSec,
        dtSec: cfg.isPaused ? 0 : dtSec,
      });
      let mobilityReading = {
        angleDeg: null as number | null,
        score: 0,
        guardrailOk: true,
        guardrailMessage: '',
        holdProgressSec: 0,
        peakAngleDeg: null as number | null,
        peakScore: 0,
      };

      if (cfg.subMode === 'mirror') {
        eng.inZoneHoldSec = mirrorState.inZoneHoldSec;
        segmentStatuses = evaluateMirrorSegmentStatuses(mirrorState);
        inZone = mirrorState.allInZone;
        overallStatus = inZone ? 'green' : mirrorState.matchPct >= 65 ? 'yellow' : 'red';
        if (inZone && !eng.wasAllInZone && cfg.preferences.audioCuesEnabled) {
          playGymAudioCue('zone_lock');
        }
        eng.wasAllInZone = inZone;
        const worstMetric =
          mirrorState.metrics.find((m) => m.status === 'red') ??
          mirrorState.metrics.find((m) => m.status === 'yellow');
        coachingCue = inZone
          ? `IN BIKE ZONE (${mirrorState.matchPct}%) — Hold ${mirrorState.inZoneHoldSec.toFixed(1)}s`
          : worstMetric
            ? `${worstMetric.label}: ${worstMetric.cue}`
            : `Aligning to ${cfg.activeMirrorTarget.label}`;
      } else if (cfg.subMode === 'mobility') {
        const mobStatus = eng.mobilityTracker.update(
          filtered,
          targetW,
          targetH,
          frameTimeSec,
          { side: resolvedSide, facingDir: eng.facingDir, cmPerPx }
        );
        segmentStatuses = mobStatus.frameEval.segmentStatuses;
        overallStatus = mobStatus.frameEval.status;
        inZone = mobStatus.state === 'holding' || mobStatus.state === 'captured';
        mobilityReading = {
          angleDeg: mobStatus.frameEval.angleDeg,
          score: mobStatus.frameEval.liveScore,
          guardrailOk: mobStatus.frameEval.guardrailPassed,
          guardrailMessage:
            mobStatus.frameEval.guardrailWarnings[0] ?? 'Step into side camera view',
          holdProgressSec: mobStatus.holdDurationSec,
          peakAngleDeg: mobStatus.peakAngleDeg,
          peakScore: mobStatus.peakScore,
        };
        if (
          mobStatus.capturedResult &&
          cfg.autoCaptureMobility &&
          eng.lastCapturedDrillKey !== mobStatus.capturedResult.recordedAt
        ) {
          eng.lastCapturedDrillKey = mobStatus.capturedResult.recordedAt;
          commitMobilityResult(
            mobStatus.capturedResult.drillKey,
            mobStatus.capturedResult.angleDeg,
            mobStatus.capturedResult.score
          );
        }
        coachingCue =
          mobStatus.state === 'guardrail_fault'
            ? mobStatus.frameEval.guardrailWarnings[0] ?? 'Correct posture guardrail'
            : mobStatus.state === 'captured'
              ? `Peak Captured: ${mobStatus.peakAngleDeg?.toFixed(1)}° (${mobStatus.peakScore}/100)`
              : mobStatus.state === 'holding'
                ? `Hold steady: ${mobStatus.holdDurationSec.toFixed(1)}s / 3.0s`
                : MOBILITY_DRILL_CONFIGS[cfg.activeDrillId].guardrailSummary;
      } else {
        // Strength HUD
        if (!cfg.isPaused) {
          const step = eng.fsm.update({
            timeSec: frameTimeSec,
            angles,
            heightCm: kin.heightCm,
            velocityMs: kin.velocityMs,
            powerW: kin.powerW,
            landmarks: filtered,
            activeSide: resolvedSide,
          });
          phase = step.phase;
          if (step.completedRep) {
            repJustCompleted = true;
            if (cfg.preferences.audioCuesEnabled) {
              playGymAudioCue('rep_complete');
            }
          }
        }
        const health = evaluateFrameHealth(cfg.exerciseId, angles, phase);
        segmentStatuses = health.segmentStatuses;
        overallStatus = health.overallStatus;
        inZone = overallStatus === 'green';
        if (health.criticalFaults.length > 0 && cfg.preferences.audioCuesEnabled) {
          playGymAudioCue('form_fault');
        }
        coachingCue =
          health.criticalFaults[0] ??
          health.faults[0] ??
          `${EXERCISE_CONFIGS[cfg.exerciseId].shortName}: Clean alignment · ${phaseBadgeText(phase)}`;

        // Append trail & series points
        if (!cfg.isPaused && loadPt) {
          eng.loadTrail.push({
            x: loadPt.x,
            y: loadPt.y,
            timestampMs: Math.round(frameTimeSec * 1000),
            phase,
            velocityMs: kin.velocityMs,
            driftCm: angles.plumbDriftCm ?? 0,
          });
          if (eng.loadTrail.length > 120) {
            eng.loadTrail.shift();
          }

          const lastPt = eng.series[eng.series.length - 1];
          if (!lastPt || frameTimeSec - lastPt.t >= 0.08) {
            eng.series.push({
              t: Math.round(frameTimeSec * 100) / 100,
              hCm: Math.round(kin.heightCm * 10) / 10,
              vMs: Math.round(kin.velocityMs * 100) / 100,
              powerW: Math.round(kin.powerW),
              hipDeg: angles.hipDeg !== null ? Math.round(angles.hipDeg * 10) / 10 : null,
              kneeDeg: angles.kneeDeg !== null ? Math.round(angles.kneeDeg * 10) / 10 : null,
              torsoDeg:
                angles.torsoFromVerticalDeg !== null
                  ? Math.round(angles.torsoFromVerticalDeg * 10) / 10
                  : null,
              shinDeg:
                angles.shinFromVerticalDeg !== null
                  ? Math.round(angles.shinFromVerticalDeg * 10) / 10
                  : null,
              phase,
            });
            if (eng.series.length > 360) {
              eng.series.shift();
            }
          }
        }
      }

      // Solve Ghost Skeleton
      const isMirrorGhostLocked = cfg.subMode === 'mirror' && cfg.lockGhostToMirror;
      const primaryAngleKey = isExerciseId(activeModeId)
        ? EXERCISE_CONFIGS[activeModeId].primaryAngleKey
        : 'hipDeg';
      const ghost = cfg.preferences.showGhost
        ? solveGhostSkeleton({
            exerciseId: activeModeId,
            landmarks: filtered,
            frameWidth: targetW,
            frameHeight: targetH,
            activeSide: resolvedSide,
            facingDir: eng.facingDir,
            segments,
            mode: cfg.preferences.ghostMode,
            livePrimaryAngleDeg: angles[primaryAngleKey],
            timeSec: frameTimeSec,
            mirrorTarget: isMirrorGhostLocked ? cfg.activeMirrorTarget : null,
          })
        : null;

      // Render 60 fps Sports-Lab Canvas HUD
      renderGymHudFrame(ctx, {
        width: targetW,
        height: targetH,
        exerciseId: activeModeId,
        viewMode,
        landmarks: filtered,
        angles,
        segmentStatuses,
        activeSide: resolvedSide,
        facingDir: eng.facingDir,
        cmPerPx,
        sourceMedia,
        isDemoMode: cfg.source === 'demo',
        mirrored: cfg.isMirrored,
        showGhost: cfg.preferences.showGhost,
        ghost,
        isMirrorTargetActive: cfg.subMode === 'mirror',
        showPlumbLine: cfg.preferences.showPlumbLine,
        showLoadTrail: cfg.preferences.showLoadTrail && cfg.subMode === 'strength',
        loadTrail: eng.loadTrail,
        showSegmentationMask: cfg.preferences.showSegmentationMask,
        segmentationMask: segMask,
        maskCache: eng.maskCache,
        inZoneGlow: inZone && (cfg.subMode === 'mirror' || cfg.subMode === 'mobility'),
        externalLoadKg: cfg.externalLoadKg,
        calibrationPoints: cfg.calPoints,
      });

      // Cache latest frame for Save Workout / PDF snapshot
      eng.lastLandmarks = filtered;
      eng.lastAngles = angles;
      eng.lastSegmentStatuses = segmentStatuses;
      eng.lastFrameWidth = targetW;
      eng.lastFrameHeight = targetH;
      eng.lastTimeSec = frameTimeSec;

      // Throttle React state updates to ~10 Hz (or immediate on rep completion)
      if (repJustCompleted || nowMs - eng.lastUiFlushMs >= 95) {
        eng.lastUiFlushMs = nowMs;
        const completedReps = [...eng.fsm.getCompletedReps()];
        const vlPct = computeVelocityLossPct(completedReps);
        const latestRep = completedReps[completedReps.length - 1];
        const liveMcv = latestRep
          ? latestRep.meanConcentricVelocityMs
          : Math.max(0, kin.velocityMs);
        const livePowerW = latestRep ? latestRep.meanPowerW : kin.powerW;

        setHud({
          angles,
          phase,
          reps: completedReps,
          series: eng.series.slice(-180),
          liveMcv,
          livePowerW,
          vlPct,
          overallStatus,
          coachingCue,
          cmPerPx,
          calibrationMode: calEst.method === 'manual' ? 'manual' : 'auto',
          inZone,
          mirrorState,
          mobilityReading,
        });
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [ensureEngine, commitMobilityResult]);

  // ==========================================================================
  // Event Handlers (No synchronous setState in useEffect!)
  // ==========================================================================

  const cancelActiveRecording = useCallback((): void => {
    if (recordingTimerRef.current !== null) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (recorderRef.current) {
      recorderRef.current.cancel();
      recorderRef.current = null;
    }
    if (isRecording) {
      stopCameraStream(cameraStreamRef.current, videoRef.current);
      cameraStreamRef.current = null;
      setIsRecording(false);
      setRecordingElapsedSec(0);
    }
  }, [isRecording]);

  const handleSelectSubMode = (nextMode: GymSubMode): void => {
    if (subMode === 'video' && nextMode !== 'video') {
      cancelActiveRecording();
    }
    setSubMode(nextMode);
    if (nextMode === 'mobility') {
      resetLiveTrackers(exerciseId, activeDrillId, externalLoadKg);
      ensureEngine().demoTimeSec = 1.8;
    }
    if (nextMode === 'video') {
      setSource('video');
      if (!analyzedSession) {
        const demoClip = generateDemoAnalyzedSession(exerciseId, {
          heightCm: store.riderProfile.heightCm,
          bodyWeightKg: store.riderProfile.bodyWeightKg,
          externalLoadKg,
          injectFault,
          sampleFps: 20,
          totalReps: 5,
        });
        setAnalyzedSession(demoClip);
        setVideoFrameIndex(demoClip.keyFrameIndex);
        setIsVideoPlaying(false);
      }
    } else if (source === 'video') {
      setSource('demo');
      setIsVideoPlaying(false);
    }
  };

  const handleSelectExercise = (nextEx: ExerciseId): void => {
    const nextLoad = EXERCISE_CONFIGS[nextEx].defaultLoadKg;
    setExerciseId(nextEx);
    setExternalLoadKg(nextLoad);
    resetLiveTrackers(nextEx, activeDrillId, nextLoad);
    if (subMode === 'video') {
      const demoClip = generateDemoAnalyzedSession(nextEx, {
        heightCm: store.riderProfile.heightCm,
        bodyWeightKg: store.riderProfile.bodyWeightKg,
        externalLoadKg: nextLoad,
        injectFault,
        sampleFps: 20,
        totalReps: 5,
      });
      setAnalyzedSession(demoClip);
      setVideoFrameIndex(demoClip.keyFrameIndex);
      setIsVideoPlaying(false);
    }
  };

  const handleSelectDrill = (nextDrill: MobilityDrillId): void => {
    setActiveDrillId(nextDrill);
    resetLiveTrackers(exerciseId, nextDrill, externalLoadKg);
    ensureEngine().demoTimeSec = 1.8;
  };

  const handleSelectSource = (nextSource: CaptureSource): void => {
    if (source === 'video' && nextSource !== 'video') {
      cancelActiveRecording();
    }
    setSource(nextSource);
    setCameraStatusBanner(null);
    if (nextSource === 'video') {
      setSubMode('video');
      if (!analyzedSession) {
        const demoClip = generateDemoAnalyzedSession(exerciseId, {
          heightCm: store.riderProfile.heightCm,
          bodyWeightKg: store.riderProfile.bodyWeightKg,
          externalLoadKg,
          injectFault,
          sampleFps: 20,
          totalReps: 5,
        });
        setAnalyzedSession(demoClip);
        setVideoFrameIndex(demoClip.keyFrameIndex);
      }
    } else if (subMode === 'video') {
      setSubMode('strength');
    }
  };

  const handleToggleCameraFacing = (): void => {
    const nextFacing: CameraFacingMode = facingMode === 'user' ? 'environment' : 'user';
    setFacingMode(nextFacing);
    setIsMirrored(shouldMirrorCamera(nextFacing));
  };

  const handleToggleAudio = (): void => {
    const next = !store.preferences.audioCuesEnabled;
    if (next) {
      unlockAudioContext();
      playGymAudioCue('rep_complete');
    }
    onUpdateStore((prev) => ({
      ...prev,
      preferences: { ...prev.preferences, audioCuesEnabled: next },
    }));
  };

  const handleTogglePreference = (
    key: 'showGhost' | 'showPlumbLine' | 'showLoadTrail' | 'showSegmentationMask'
  ): void => {
    onUpdateStore((prev) => ({
      ...prev,
      preferences: { ...prev.preferences, [key]: !prev.preferences[key] },
    }));
  };

  const handleStageCanvasClick = (e: MouseEvent<HTMLCanvasElement>): void => {
    if (!isCalibratingTwoPt) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const pt: Point2D = {
      x: clamp((e.clientX - rect.left) / rect.width, 0, 1),
      y: clamp((e.clientY - rect.top) / rect.height, 0, 1),
    };

    if (calPoints.length === 0) {
      setCalPoints([pt]);
      onNotify('Tap a second reference point on the canvas to complete calibration.', 'info');
      return;
    }

    const p1 = calPoints[0];
    const canvasW = e.currentTarget.width > 0 ? e.currentTarget.width : rect.width;
    const canvasH = e.currentTarget.height > 0 ? e.currentTarget.height : rect.height;
    const computed = calibrateManualTwoPoint(p1, pt, canvasW, canvasH, calReferenceCm);
    if (computed === null) {
      onNotify('Calibration points are too close — tap two distinct points.', 'warning');
      setCalPoints([]);
      return;
    }

    ensureEngine().calibrator.setManualOverride(computed);
    setCalPoints([]);
    setIsCalibratingTwoPt(false);
    setHud((prev) => ({ ...prev, cmPerPx: computed, calibrationMode: 'manual' }));
    onNotify(
      `Manual calibration applied: ${computed.toFixed(4)} cm/px (${calReferenceCm} cm span).`,
      'success'
    );
  };

  const handleResetAutoCalibration = (): void => {
    ensureEngine().calibrator.setManualOverride(null);
    setCalPoints([]);
    setIsCalibratingTwoPt(false);
    const est = ensureEngine().calibrator.getEstimate();
    setHud((prev) => ({ ...prev, cmPerPx: est.cmPerPx, calibrationMode: 'auto' }));
    onNotify('Switched back to Auto Anthropometric height calibration.', 'info');
  };

  // Build SavedGymWorkout from either Analyzed Video Session or Live/Demo HUD
  const buildCurrentWorkout = useCallback((): SavedGymWorkout => {
    if (subMode === 'video' && analyzedSession) {
      return analyzedSessionToSavedWorkout(analyzedSession, {
        source: 'video',
        mirrorTargetLabel: undefined,
      });
    }

    const eng = ensureEngine();
    const reps = hud.reps.length > 0 ? hud.reps : [...eng.fsm.getCompletedReps()];
    const series = downsampleGymSeries(hud.series.length > 0 ? hud.series : eng.series, 120);
    const vlPct = computeVelocityLossPct(reps);
    const coaching = generateCoachingFeedback(exerciseId, reps, vlPct);
    const summary = computeGymSetSummary(reps, series, coaching);

    const keyFrameSnapshot = eng.lastLandmarks
      ? {
          timestampSec: Math.round(eng.lastTimeSec * 100) / 100,
          landmarks: eng.lastLandmarks.slice(0, 33).map(
            (lm): [number, number, number] => [
              Math.round(lm.x * 10000) / 10000,
              Math.round(lm.y * 10000) / 10000,
              Math.round(lm.visibility * 100) / 100,
            ]
          ),
        }
      : undefined;

    return {
      id: `wk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      recordedAt: new Date().toISOString(),
      exerciseId,
      exerciseName: EXERCISE_CONFIGS[exerciseId].name,
      source,
      calibration: {
        heightCm: store.riderProfile.heightCm,
        bodyWeightKg: store.riderProfile.bodyWeightKg,
        externalLoadKg,
        cmPerPx: hud.cmPerPx,
        mode: hud.calibrationMode,
      },
      ...(subMode === 'mirror' ? { mirrorTargetLabel: activeMirrorTarget.label } : {}),
      summary,
      reps,
      series,
      ...(keyFrameSnapshot ? { keyFrameSnapshot } : {}),
    };
  }, [
    subMode,
    analyzedSession,
    ensureEngine,
    hud,
    exerciseId,
    source,
    store.riderProfile.heightCm,
    store.riderProfile.bodyWeightKg,
    externalLoadKg,
    activeMirrorTarget.label,
  ]);

  const handleSaveWorkout = (): void => {
    const workout = buildCurrentWorkout();
    onUpdateStore((prev) => ({
      ...prev,
      gymWorkouts: [...prev.gymWorkouts, workout].slice(-MAX_GYM_WORKOUTS),
    }));
    onNotify(
      `Saved ${workout.exerciseName} (${workout.summary.totalReps} reps, ${workout.summary.overallScore}/100) to history.`,
      'success'
    );
  };

  const handleDeleteWorkout = (workoutId: string): void => {
    onUpdateStore((prev) => ({
      ...prev,
      gymWorkouts: prev.gymWorkouts.filter((w) => w.id !== workoutId),
    }));
    onNotify('Workout removed from history.', 'info');
  };

  const openReportPreviewForWorkout = (workout: SavedGymWorkout): void => {
    const eng = ensureEngine();
    let keyframeDataUrl: string | null = null;
    if (workout.keyFrameSnapshot && workout.keyFrameSnapshot.landmarks.length >= 33) {
      const lms: Landmark2D[] = workout.keyFrameSnapshot.landmarks.map(([x, y, vis]) => ({
        x,
        y,
        visibility: vis,
      }));
      const side = detectActiveSide(lms);
      const fDir = detectFacingDir(lms, side);
      const viewMode = workout.exerciseId === 'ohp_front' ? 'front' : 'side';
      const angles = computeGymFrameAngles(lms, 640, 420, {
        side,
        facingDir: fDir,
        cmPerPx: workout.calibration.cmPerPx,
        view: viewMode,
      });
      const segStatuses = isExerciseId(workout.exerciseId)
        ? evaluateFrameHealth(workout.exerciseId, angles, 'bottom').segmentStatuses
        : {};
      keyframeDataUrl = renderKeyframeSnapshotDataUrl({
        exerciseId: workout.exerciseId,
        viewMode,
        landmarks: lms,
        angles,
        segmentStatuses: segStatuses,
        activeSide: side,
        facingDir: fDir,
        cmPerPx: workout.calibration.cmPerPx,
        externalLoadKg: workout.calibration.externalLoadKg,
      });
    } else if (eng.lastLandmarks && eng.lastAngles) {
      keyframeDataUrl = renderKeyframeSnapshotDataUrl({
        exerciseId: workout.exerciseId,
        landmarks: eng.lastLandmarks,
        angles: eng.lastAngles,
        segmentStatuses: eng.lastSegmentStatuses,
        activeSide: eng.activeSide,
        facingDir: eng.facingDir,
        cmPerPx: workout.calibration.cmPerPx,
        externalLoadKg: workout.calibration.externalLoadKg,
      });
    }

    const mirrorProfile = workout.mirrorTargetLabel
      ? mirrorProfiles.find((p) => p.label === workout.mirrorTargetLabel) ?? activeMirrorTarget
      : undefined;

    const displacementDataUrl = renderDisplacementChartPng({
      series: workout.series,
      reps: workout.reps,
      topHeightCm: workout.summary.topHeightCm,
      bottomHeightCm: workout.summary.bottomHeightCm,
      baselineHeightCm: workout.summary.baselineHeightCm,
      avgRepTimeSec: workout.summary.avgRepTimeSec,
      avgRomCm: workout.summary.avgRomCm,
    });
    const velocityPowerDataUrl = renderVelocityPowerChartPng({
      reps: workout.reps,
      velocityLossPct: workout.summary.velocityLossPct,
    });
    const hipKneeDataUrl = renderHipKneeAngleChartPng({
      series: workout.series,
      mirrorTarget: mirrorProfile ?? null,
    });
    const torsoShinDataUrl = renderTorsoShinStabilityChartPng({
      series: workout.series,
      mirrorTarget: mirrorProfile ?? null,
    });

    setPdfModal({
      workout,
      keyframeDataUrl,
      displacementDataUrl,
      velocityPowerDataUrl,
      hipKneeDataUrl,
      torsoShinDataUrl,
    });
  };

  const handleDownloadModalPdf = async (): Promise<void> => {
    if (!pdfModal) return;
    setIsGeneratingPdf(true);
    try {
      const mirrorProfile = pdfModal.workout.mirrorTargetLabel
        ? mirrorProfiles.find((p) => p.label === pdfModal.workout.mirrorTargetLabel) ??
          activeMirrorTarget
        : undefined;
      const res = downloadGymPdfReport({
        workout: pdfModal.workout,
        riderProfile: store.riderProfile,
        mirrorTarget: mirrorProfile ?? null,
        keyframeImageDataUrl: pdfModal.keyframeDataUrl,
      });
      if (res.ok) {
        onNotify(`Downloaded ${res.filename}`, 'success');
      } else {
        onNotify('Use Print (Save as PDF) to save the report on this device.', 'info');
      }
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const handleDownloadDirectPdf = (): void => {
    const workout = buildCurrentWorkout();
    const eng = ensureEngine();
    let keyframeDataUrl: string | null = null;
    if (workout.keyFrameSnapshot && workout.keyFrameSnapshot.landmarks.length >= 33) {
      const lms: Landmark2D[] = workout.keyFrameSnapshot.landmarks.map(([x, y, vis]) => ({
        x,
        y,
        visibility: vis,
      }));
      const side = detectActiveSide(lms);
      const fDir = detectFacingDir(lms, side);
      const viewMode = workout.exerciseId === 'ohp_front' ? 'front' : 'side';
      const angles = computeGymFrameAngles(lms, 640, 420, {
        side,
        facingDir: fDir,
        cmPerPx: workout.calibration.cmPerPx,
        view: viewMode,
      });
      const segStatuses = isExerciseId(workout.exerciseId)
        ? evaluateFrameHealth(workout.exerciseId, angles, 'bottom').segmentStatuses
        : {};
      keyframeDataUrl = renderKeyframeSnapshotDataUrl({
        exerciseId: workout.exerciseId,
        viewMode,
        landmarks: lms,
        angles,
        segmentStatuses: segStatuses,
        activeSide: side,
        facingDir: fDir,
        cmPerPx: workout.calibration.cmPerPx,
        externalLoadKg: workout.calibration.externalLoadKg,
      });
    } else if (eng.lastLandmarks && eng.lastAngles) {
      keyframeDataUrl = renderKeyframeSnapshotDataUrl({
        exerciseId: workout.exerciseId,
        landmarks: eng.lastLandmarks,
        angles: eng.lastAngles,
        segmentStatuses: eng.lastSegmentStatuses,
        activeSide: eng.activeSide,
        facingDir: eng.facingDir,
        cmPerPx: workout.calibration.cmPerPx,
        externalLoadKg: workout.calibration.externalLoadKg,
      });
    }
    const mirrorProfile = workout.mirrorTargetLabel
      ? mirrorProfiles.find((p) => p.label === workout.mirrorTargetLabel) ?? activeMirrorTarget
      : undefined;
    const res = downloadGymPdfReport({
      workout,
      riderProfile: store.riderProfile,
      mirrorTarget: mirrorProfile ?? null,
      keyframeImageDataUrl: keyframeDataUrl,
    });
    if (res.ok) {
      onNotify(`Downloaded ${res.filename}`, 'success');
    } else {
      onNotify('Use Print Preview (Save as PDF) to save the report on this device.', 'info');
    }
  };

  // Video Upload / Record / Demo Clip Handlers
  const runVideoExtraction = async (file: File): Promise<void> => {
    const check = validateVideoFile(file);
    if (!check.ok) {
      onNotify(check.error ?? 'Invalid video file.', 'error');
      return;
    }

    extractionAbortRef.current?.abort();
    const controller = new AbortController();
    extractionAbortRef.current = controller;

    setIsExtracting(true);
    setExtractionProgress(0.02);
    setExtractionStatusText('Initializing on-device PoseLandmarker...');
    setIsVideoPlaying(false);

    try {
      const outcome = await analyzeVideoSource(file, {
        exerciseId,
        calibration: {
          heightCm: store.riderProfile.heightCm,
          bodyWeightKg: store.riderProfile.bodyWeightKg,
          externalLoadKg,
          mode: 'auto',
        },
        cameraSide: store.preferences.cameraSide,
        smoothingMode: store.preferences.smoothingMode,
        poseModelQuality: store.preferences.poseModelQuality,
        signal: controller.signal,
        allowDemoFallback: true,
        onProgress: (pct, stage) => {
          setExtractionProgress(pct / 100);
          const labels: Record<typeof stage, string> = {
            loading_model: 'Loading MediaPipe Pose model...',
            reading_metadata: 'Reading video metadata...',
            extracting: 'Extracting 33-point pose landmarks...',
            computing: 'Computing kinematics & rep scores...',
            done: 'Analysis complete',
          };
          setExtractionStatusText(labels[stage]);
        },
      });

      setAnalyzedSession(outcome.session);
      setVideoFrameIndex(outcome.session.keyFrameIndex);
      if (outcome.usedDemoFallback) {
        onNotify(
          outcome.fallbackReason ??
            'Loaded 5-Rep Demo Clip fallback for immediate analysis.',
          'warning'
        );
      } else {
        onNotify(
          `Analyzed ${outcome.session.frames.length} frames (${outcome.session.reps.length} reps detected).`,
          'success'
        );
      }
    } catch (err: unknown) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      if (isAbort) {
        onNotify('Video analysis cancelled.', 'info');
      } else {
        onNotify('Could not analyze video clip. Try Demo Clip or MP4/WebM format.', 'error');
      }
    } finally {
      setIsExtracting(false);
    }
  };

  const handleLoadDemoClip = (): void => {
    const clip = generateDemoAnalyzedSession(exerciseId, {
      heightCm: store.riderProfile.heightCm,
      bodyWeightKg: store.riderProfile.bodyWeightKg,
      externalLoadKg,
      injectFault,
      sampleFps: 20,
      totalReps: 5,
    });
    setAnalyzedSession(clip);
    setVideoFrameIndex(clip.keyFrameIndex);
    setIsVideoPlaying(false);
    onNotify(
      `Loaded 5-Rep ${EXERCISE_CONFIGS[exerciseId].shortName} Demo Clip (${clip.summary.overallScore}/100, VL ${clip.summary.velocityLossPct.toFixed(1)}%).`,
      'success'
    );
  };

  const handleStartRecording = async (): Promise<void> => {
    const rec = createGymVideoRecorder((autoClip) => {
      setIsRecording(false);
      if (recordingTimerRef.current !== null) {
        clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
      }
      recorderRef.current = null;
      stopCameraStream(cameraStreamRef.current, videoRef.current);
      cameraStreamRef.current = null;
      if (autoClip.objectUrl) {
        URL.revokeObjectURL(autoClip.objectUrl);
      }
      void runVideoExtraction(autoClip.file);
    });
    if (!rec.isSupported) {
      onNotify('In-app recording is unsupported in this browser. Upload a video file instead.', 'warning');
      return;
    }

    const streamRes = await startCameraStream({ facingMode });
    if (!streamRes.ok) {
      onNotify(streamRes.error.userMessage, 'warning');
      return;
    }
    cameraStreamRef.current = streamRes.stream;
    recorderRef.current = rec;
    setRecordingElapsedSec(0);
    setIsRecording(true);
    try {
      rec.start(streamRes.stream, 60);
    } catch (err: unknown) {
      stopCameraStream(streamRes.stream, videoRef.current);
      cameraStreamRef.current = null;
      recorderRef.current = null;
      setIsRecording(false);
      if (recordingTimerRef.current !== null) {
        clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
      }
      const message =
        err instanceof Error ? err.message : 'Unable to start in-app video recording.';
      onNotify(message, 'warning');
      return;
    }
    recordingTimerRef.current = setInterval(() => {
      setRecordingElapsedSec((s) => s + 1);
    }, 1000);
  };

  const handleStopRecording = async (): Promise<void> => {
    if (recordingTimerRef.current !== null) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    setIsRecording(false);
    try {
      const clip = await recorderRef.current?.stop();
      recorderRef.current = null;
      stopCameraStream(cameraStreamRef.current, videoRef.current);
      cameraStreamRef.current = null;
      if (clip) {
        if (clip.objectUrl) {
          URL.revokeObjectURL(clip.objectUrl);
        }
        void runVideoExtraction(clip.file);
      }
    } catch {
      recorderRef.current = null;
      stopCameraStream(cameraStreamRef.current, videoRef.current);
      cameraStreamRef.current = null;
    }
  };

  const handleSeekVideoTime = (timeSec: number): void => {
    if (!analyzedSession || analyzedSession.frames.length === 0) return;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < analyzedSession.frames.length; i += 1) {
      const dist = Math.abs(analyzedSession.frames[i].timeSec - timeSec);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    setVideoFrameIndex(bestIdx);
    setIsVideoPlaying(false);
  };

  // Derived Telemetry for Display (Video vs Live/Demo)
  const isVideoMode = subMode === 'video';
  const activeVideoFrame =
    isVideoMode && analyzedSession && analyzedSession.frames.length > 0
      ? analyzedSession.frames[clamp(videoFrameIndex, 0, analyzedSession.frames.length - 1)]
      : null;

  const displayedReps = isVideoMode && analyzedSession ? analyzedSession.reps : hud.reps;
  const activeRepNumber = useMemo(() => {
    if (!activeVideoFrame || displayedReps.length === 0) return null;
    const t = activeVideoFrame.timeSec;
    const match = displayedReps.find((r) => t >= r.startTimeSec && t <= r.endTimeSec);
    return match ? match.repNumber : null;
  }, [activeVideoFrame, displayedReps]);
  const displayedSeries: GymSeriesPoint[] = useMemo(() => {
    if (isVideoMode && analyzedSession) {
      return analyzedSession.frames.map((f) => ({
        t: f.timeSec,
        hCm: f.heightCm,
        vMs: f.velocityMs,
        powerW: f.powerW,
        hipDeg: f.angles.hipDeg,
        kneeDeg: f.angles.kneeDeg,
        torsoDeg: f.angles.torsoFromVerticalDeg,
        shinDeg: f.angles.shinFromVerticalDeg,
        phase: f.phase,
      }));
    }
    return hud.series;
  }, [isVideoMode, analyzedSession, hud.series]);

  const activeExCfg = EXERCISE_CONFIGS[exerciseId];
  const latestRep = displayedReps[displayedReps.length - 1];
  const kpiScore = isVideoMode && analyzedSession
    ? analyzedSession.summary.overallScore
    : latestRep
      ? latestRep.score
      : null;
  const kpiMcv = isVideoMode && analyzedSession
    ? analyzedSession.summary.meanConcentricVelocityMs
    : hud.liveMcv;
  const kpiPower = isVideoMode && analyzedSession
    ? analyzedSession.summary.peakPowerW
    : hud.livePowerW;
  const kpiVl = isVideoMode && analyzedSession
    ? analyzedSession.summary.velocityLossPct
    : hud.vlPct;
  const displayedAngles = activeVideoFrame ? activeVideoFrame.angles : hud.angles;
  const primaryAngleVal = displayedAngles ? displayedAngles[activeExCfg.primaryAngleKey] : null;
  const displayedPhase: RepPhase = activeVideoFrame ? activeVideoFrame.phase : hud.phase;
  const displayedStatus: HealthStatus = activeVideoFrame
    ? activeVideoFrame.faults.length > 0
      ? 'red'
      : 'green'
    : hud.overallStatus;
  const displayedCue = activeVideoFrame
    ? activeVideoFrame.faults[0] ??
      `Frame ${activeVideoFrame.index + 1} · ${phaseBadgeText(activeVideoFrame.phase)} · ${activeVideoFrame.velocityMs.toFixed(2)} m/s`
    : hud.coachingCue;

  const scoreColorClass =
    kpiScore === null
      ? 'text-[#94A3B8]'
      : kpiScore >= 85
        ? 'text-[#22C55E]'
        : kpiScore >= 70
          ? 'text-[#F59E0B]'
          : 'text-[#EF4444]';

  const stageRingClass =
    displayedStatus === 'red'
      ? 'ring-2 ring-[#EF4444]/80 shadow-[0_0_20px_rgba(239,68,68,0.28)]'
      : hud.inZone && (subMode === 'mirror' || subMode === 'mobility')
        ? 'ring-2 ring-[#22C55E]/75 shadow-[0_0_24px_rgba(34,197,94,0.28)]'
        : 'border border-[#1A2332]';

  const sourceBadgeText =
    source === 'camera'
      ? `LIVE · ${cameraDelegate ?? 'POSE'}`
      : isVideoMode
        ? 'VIDEO LAB'
        : 'DEMO · 60 FPS';

  const newestWorkouts = useMemo(
    () => [...store.gymWorkouts].reverse(),
    [store.gymWorkouts]
  );

  // Reusable Calibration Controls Block
  const calibrationBlock = (
    <div className="rounded-2xl bg-[#121821] border border-[#1A2332] p-3.5 space-y-3 min-w-0">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-xs font-bold text-[#F8FAFC] uppercase tracking-wider">
          Load & Scale Calibration
        </span>
        <span className="text-[11px] font-mono-num px-2 py-0.5 rounded-full bg-[#17202D] border border-[#263449] text-[#38BDF8]">
          {hud.cmPerPx.toFixed(3)} cm/px · {hud.calibrationMode === 'manual' ? 'Manual' : 'Auto'}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <NumericInput
          label="Height"
          unit="cm"
          min={130}
          max={220}
          value={store.riderProfile.heightCm}
          onChange={(val) =>
            onUpdateStore((prev) => ({
              ...prev,
              riderProfile: { ...prev.riderProfile, heightCm: val },
            }))
          }
        />
        <NumericInput
          label="Body Weight"
          unit="kg"
          min={35}
          max={160}
          value={store.riderProfile.bodyWeightKg}
          onChange={(val) =>
            onUpdateStore((prev) => ({
              ...prev,
              riderProfile: { ...prev.riderProfile, bodyWeightKg: val },
            }))
          }
        />
        <NumericInput
          label="External Load"
          unit="kg"
          min={0}
          max={350}
          value={externalLoadKg}
          onChange={(val) => setExternalLoadKg(val)}
        />
      </div>

      {/* 2-Point Manual Calibration Bar */}
      <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-[#1A2332]">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            aria-pressed={isCalibratingTwoPt}
            onClick={() => {
              const next = !isCalibratingTwoPt;
              setIsCalibratingTwoPt(next);
              setCalPoints([]);
              if (next) {
                onNotify(`Tap 2 points on canvas matching ${calReferenceCm} cm reference.`, 'info');
              }
            }}
            className={`min-h-[36px] px-2.5 py-1 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 ${
              isCalibratingTwoPt
                ? 'bg-[#38BDF8]/20 border-[#38BDF8] text-[#38BDF8]'
                : 'bg-[#17202D] border-[#263449] text-[#CBD5E1]'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" />
            2-Pt Calibrate
          </button>

          {isCalibratingTwoPt ? (
            <>
              <button
                type="button"
                onClick={() => setCalReferenceCm(45)}
                className={`min-h-[32px] px-2 rounded-lg text-[11px] font-mono-num border ${
                  calReferenceCm === 45
                    ? 'bg-[#38BDF8]/20 border-[#38BDF8] text-[#38BDF8]'
                    : 'bg-[#17202D] border-[#263449] text-[#94A3B8]'
                }`}
              >
                45cm Plate
              </button>
              <button
                type="button"
                onClick={() => setCalReferenceCm(100)}
                className={`min-h-[32px] px-2 rounded-lg text-[11px] font-mono-num border ${
                  calReferenceCm === 100
                    ? 'bg-[#38BDF8]/20 border-[#38BDF8] text-[#38BDF8]'
                    : 'bg-[#17202D] border-[#263449] text-[#94A3B8]'
                }`}
              >
                100cm Span
              </button>
            </>
          ) : null}
        </div>

        {hud.calibrationMode === 'manual' ? (
          <button
            type="button"
            onClick={handleResetAutoCalibration}
            className="min-h-[32px] px-2.5 rounded-lg bg-[#17202D] border border-[#263449] text-[11px] font-semibold text-[#94A3B8] hover:text-[#F8FAFC]"
          >
            Reset Auto
          </button>
        ) : null}
      </div>
    </div>
  );

  // Reusable Overlay & Source Controls Strip
  const hudControlsBar = (
    <div className="rounded-2xl bg-[#121821] border border-[#1A2332] p-3 space-y-2.5 min-w-0">
      <div className="flex items-center gap-1.5 flex-wrap">
        <button
          type="button"
          onClick={() => setIsPaused((p) => !p)}
          className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#38BDF8] hover:bg-[#0EA5E9] text-[#0B0F14] font-bold text-xs inline-flex items-center gap-1.5"
        >
          {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
          {isPaused ? 'Resume' : 'Pause'}
        </button>

        <button
          type="button"
          onClick={() => resetLiveTrackers()}
          className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#17202D] hover:bg-[#1E2A3B] border border-[#263449] text-[#F8FAFC] font-semibold text-xs inline-flex items-center gap-1.5"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Reset Set
        </button>

        <button
          type="button"
          onClick={handleToggleCameraFacing}
          className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#17202D] hover:bg-[#1E2A3B] border border-[#263449] text-[#CBD5E1] font-semibold text-xs inline-flex items-center gap-1.5"
          title="Switch Front/Rear Camera"
        >
          <SwitchCamera className="w-3.5 h-3.5 text-[#38BDF8]" />
          {facingMode === 'user' ? 'Front' : 'Rear'}
        </button>

        <button
          type="button"
          aria-pressed={isMirrored}
          onClick={() => setIsMirrored((m) => !m)}
          className={`min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 ${
            isMirrored
              ? 'bg-[#38BDF8]/15 border-[#38BDF8] text-[#38BDF8]'
              : 'bg-[#17202D] border-[#263449] text-[#CBD5E1]'
          }`}
        >
          <FlipHorizontal className="w-3.5 h-3.5" />
          Mirror
        </button>

        <button
          type="button"
          aria-pressed={store.preferences.audioCuesEnabled}
          onClick={handleToggleAudio}
          className={`min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 ${
            store.preferences.audioCuesEnabled
              ? 'bg-[#22C55E]/15 border-[#22C55E] text-[#22C55E]'
              : 'bg-[#17202D] border-[#263449] text-[#94A3B8]'
          }`}
        >
          {store.preferences.audioCuesEnabled ? (
            <Volume2 className="w-3.5 h-3.5" />
          ) : (
            <VolumeX className="w-3.5 h-3.5" />
          )}
          Chimes
        </button>
      </div>

      {/* Overlay Toggles */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <button
          type="button"
          aria-pressed={store.preferences.showGhost}
          onClick={() => handleTogglePreference('showGhost')}
          className={`min-h-[36px] px-2.5 py-1 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 ${
            store.preferences.showGhost
              ? 'bg-[#38BDF8]/15 border-[#38BDF8] text-[#38BDF8]'
              : 'bg-[#17202D] border-[#263449] text-[#94A3B8]'
          }`}
        >
          <Ghost className="w-3.5 h-3.5" />
          Ghost
        </button>

        {store.preferences.showGhost ? (
          <div className="inline-flex rounded-xl bg-[#0B0F14] border border-[#263449] p-0.5">
            <button
              type="button"
              aria-pressed={store.preferences.ghostMode === 'track_phase'}
              onClick={() =>
                onUpdateStore((prev) => ({
                  ...prev,
                  preferences: { ...prev.preferences, ghostMode: 'track_phase' },
                }))
              }
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                store.preferences.ghostMode === 'track_phase'
                  ? 'bg-[#38BDF8] text-[#0B0F14]'
                  : 'text-[#94A3B8]'
              }`}
            >
              Track Phase
            </button>
            <button
              type="button"
              aria-pressed={store.preferences.ghostMode === 'tempo_pacer'}
              onClick={() =>
                onUpdateStore((prev) => ({
                  ...prev,
                  preferences: { ...prev.preferences, ghostMode: 'tempo_pacer' },
                }))
              }
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                store.preferences.ghostMode === 'tempo_pacer'
                  ? 'bg-[#38BDF8] text-[#0B0F14]'
                  : 'text-[#94A3B8]'
              }`}
            >
              Tempo Pacer
            </button>
          </div>
        ) : null}

        <button
          type="button"
          aria-pressed={store.preferences.showPlumbLine}
          onClick={() => handleTogglePreference('showPlumbLine')}
          className={`min-h-[36px] px-2.5 py-1 rounded-xl border text-xs font-semibold ${
            store.preferences.showPlumbLine
              ? 'bg-[#38BDF8]/15 border-[#38BDF8] text-[#38BDF8]'
              : 'bg-[#17202D] border-[#263449] text-[#94A3B8]'
          }`}
        >
          Plumb
        </button>

        <button
          type="button"
          aria-pressed={store.preferences.showLoadTrail}
          onClick={() => handleTogglePreference('showLoadTrail')}
          className={`min-h-[36px] px-2.5 py-1 rounded-xl border text-xs font-semibold ${
            store.preferences.showLoadTrail
              ? 'bg-[#38BDF8]/15 border-[#38BDF8] text-[#38BDF8]'
              : 'bg-[#17202D] border-[#263449] text-[#94A3B8]'
          }`}
        >
          Load Trail
        </button>

        <button
          type="button"
          aria-pressed={store.preferences.showSegmentationMask}
          onClick={() => handleTogglePreference('showSegmentationMask')}
          className={`min-h-[36px] px-2.5 py-1 rounded-xl border text-xs font-semibold ${
            store.preferences.showSegmentationMask
              ? 'bg-[#38BDF8]/15 border-[#38BDF8] text-[#38BDF8]'
              : 'bg-[#17202D] border-[#263449] text-[#94A3B8]'
          }`}
        >
          Mask
        </button>

        {source === 'demo' || isVideoMode ? (
          <button
            type="button"
            aria-pressed={injectFault}
            onClick={() => {
              const nextFault = !injectFault;
              setInjectFault(nextFault);
              if (isVideoMode) {
                const clip = generateDemoAnalyzedSession(exerciseId, {
                  heightCm: store.riderProfile.heightCm,
                  bodyWeightKg: store.riderProfile.bodyWeightKg,
                  externalLoadKg,
                  injectFault: nextFault,
                  sampleFps: 20,
                  totalReps: 5,
                });
                setAnalyzedSession(clip);
                setVideoFrameIndex(clip.keyFrameIndex);
              }
            }}
            className={`min-h-[36px] px-2.5 py-1 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 ${
              injectFault
                ? 'bg-[#EF4444]/20 border-[#EF4444] text-[#FCA5A5]'
                : 'bg-[#17202D] border-[#263449] text-[#94A3B8]'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            Simulate Form Fault
          </button>
        ) : null}
      </div>
    </div>
  );

  // High-contrast 2-3 m Gym Stand KPI Grid
  const kpiGrid = (
    <div className="grid grid-cols-2 gap-2.5 min-w-0" data-testid="gym-kpi-grid">
      <KpiTile
        label="REPS"
        value={String(displayedReps.length)}
        sublabel={
          latestRep
            ? `↓${latestRep.eccentricSec.toFixed(1)}s / ↑${latestRep.concentricSec.toFixed(1)}s`
            : activeExCfg.shortName
        }
      />
      <KpiTile
        label="SCORE"
        value={kpiScore !== null ? `${kpiScore}/100` : '--/100'}
        sublabel={
          latestRep
            ? `ROM ${latestRep.subScores.rom} · Align ${latestRep.subScores.alignment}`
            : 'Weighted /100'
        }
        valueClass={scoreColorClass}
      />
      <KpiTile
        label="VELOCITY"
        value={`${kpiMcv.toFixed(2)} m/s`}
        sublabel={`VL ${kpiVl.toFixed(1)}%`}
        valueClass="text-[#38BDF8]"
      />
      <KpiTile
        label="POWER"
        value={`${Math.round(kpiPower)} W`}
        sublabel={
          primaryAngleVal !== null
            ? `${activeExCfg.primaryAngleLabel} ${Math.round(primaryAngleVal)}°`
            : activeExCfg.primaryAngleLabel
        }
        valueClass="text-[#22C55E]"
      />
    </div>
  );

  return (
    <section
      className="space-y-4 w-full min-w-0 max-w-full"
      aria-label="Gym Strength and Mobility Studio"
      data-testid="gym-view"
    >
      {/* Hidden video element for live camera stream */}
      <video ref={videoRef} playsInline muted autoPlay className="hidden" />

      <div className={pdfModal ? 'space-y-4 no-print print:hidden' : 'space-y-4'}>
      {/* Sub-Mode Tab Strip (2x2 mobile, 4-col desktop, zero horizontal scroll) */}
      <div
        role="tablist"
        aria-label="Gym mode"
        className="grid grid-cols-2 sm:grid-cols-4 gap-2 w-full min-w-0"
      >
        {SUB_MODES.map((tab) => {
          const active = subMode === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => handleSelectSubMode(tab.id)}
              className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors min-w-0 ${
                active
                  ? 'bg-[#38BDF8] border-[#38BDF8] text-[#0B0F14] shadow-[0_0_16px_rgba(56,189,248,0.3)]'
                  : 'bg-[#121821] border-[#1A2332] text-[#CBD5E1] hover:border-[#263449]'
              }`}
            >
              <SubModeIcon id={tab.id} />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Quick Source Switcher + Exercise Selector Row */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 min-w-0">
        <div
          className="inline-flex rounded-xl bg-[#121821] border border-[#1A2332] p-1 gap-1 shrink-0"
          role="group"
          aria-label="Capture source"
        >
          {(
            [
              { id: 'demo', label: 'Demo Mode' },
              { id: 'camera', label: 'Live Camera' },
              { id: 'video', label: 'Video Clip' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={source === item.id}
              onClick={() => handleSelectSource(item.id)}
              className={`flex-1 sm:flex-none min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors ${
                source === item.id
                  ? 'bg-[#17202D] text-[#38BDF8] border border-[#38BDF8]/40'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              {item.id === 'camera' ? <Camera className="w-3.5 h-3.5" /> : null}
              <span className="truncate">{item.label}</span>
            </button>
          ))}
        </div>

        {subMode !== 'mobility' ? (
          <div className="flex-1 min-w-0 sm:max-w-[340px]">
            <select
              aria-label="Select Gym Exercise"
              value={exerciseId}
              onChange={(e) => handleSelectExercise(e.target.value as ExerciseId)}
              className="w-full min-h-[44px] rounded-xl bg-[#121821] border border-[#263449] px-3 text-sm font-bold text-[#F8FAFC] outline-none focus:border-[#38BDF8]"
            >
              {EXERCISE_LIST.map((id) => {
                const c = EXERCISE_CONFIGS[id];
                return (
                  <option key={id} value={id}>
                    {c.name} · {c.view === 'front' ? 'Front' : 'Side'}
                  </option>
                );
              })}
            </select>
          </div>
        ) : null}
      </div>

      {/* Non-blocking Camera Fallback Warning Banner */}
      {cameraStatusBanner ? (
        <div className="rounded-xl bg-[#F59E0B]/15 border border-[#F59E0B]/40 px-3.5 py-2.5 text-xs text-[#FDE68A] flex items-center justify-between gap-2">
          <span>{cameraStatusBanner}</span>
          <button
            type="button"
            onClick={() => setCameraStatusBanner(null)}
            className="text-xs font-bold underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {/* Responsive Portrait Stack / Landscape Stand 2-Column Split */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.42fr)_minmax(340px,1fr)] gap-4 items-start min-w-0">
        {/* LEFT COLUMN: Pose Stage Canvas + Desktop Controls + DisplacementChart + RepTable */}
        <div className="space-y-4 min-w-0">
          {/* Live / Demo / Video Pose Stage */}
          <div
            className={`relative w-full aspect-[4/3] sm:aspect-video rounded-2xl overflow-hidden bg-[#0B0F14] transition-shadow ${stageRingClass}`}
            data-testid="gym-stage"
          >
            <canvas
              ref={canvasRef}
              onClick={handleStageCanvasClick}
              className={`w-full h-full block ${isCalibratingTwoPt ? 'cursor-crosshair' : ''}`}
            />

            {/* Floating Top-Left Source Badge */}
            <div className="absolute top-3 left-3 flex items-center gap-1.5 pointer-events-none">
              <span className="px-2.5 py-1 rounded-lg bg-[#0B0F14]/85 backdrop-blur-sm border border-[#263449] font-mono-num text-[11px] font-bold text-[#38BDF8]">
                {sourceBadgeText}
              </span>
              {injectFault && (source === 'demo' || isVideoMode) ? (
                <span className="px-2 py-1 rounded-lg bg-[#EF4444]/85 text-white font-mono-num text-[10px] font-extrabold">
                  FAULT SIM
                </span>
              ) : null}
            </div>

            {/* Floating Top-Right Phase Badge */}
            <div className="absolute top-3 right-3 pointer-events-none">
              <span className="px-2.5 py-1 rounded-lg bg-[#0B0F14]/85 backdrop-blur-sm border border-[#263449] font-mono-num text-[11px] font-extrabold text-[#F8FAFC]">
                {subMode === 'mirror'
                  ? `MATCH ${hud.mirrorState.matchPct}%`
                  : subMode === 'mobility'
                    ? `ROM ${hud.mobilityReading.score}/100`
                    : phaseBadgeText(displayedPhase)}
              </span>
            </div>

            {/* Bottom High-Contrast Coaching Banner (2-3 m legible) */}
            <div className="absolute inset-x-3 bottom-3 pointer-events-none">
              <div
                className={`rounded-xl px-3.5 py-2 backdrop-blur-sm border text-xs sm:text-sm font-bold leading-snug ${
                  displayedStatus === 'red'
                    ? 'bg-[#EF4444]/90 border-[#FCA5A5]/60 text-white'
                    : displayedStatus === 'yellow'
                      ? 'bg-[#0B0F14]/88 border-[#F59E0B]/60 text-[#FDE68A]'
                      : 'bg-[#0B0F14]/85 border-[#22C55E]/50 text-[#F8FAFC]'
                }`}
              >
                {displayedCue}
              </div>
            </div>
          </div>

          {/* Mobile Above-the-Fold 2x2 KPI Grid (hidden on lg where it sits in sticky right column) */}
          <div className="lg:hidden">{kpiGrid}</div>

          {/* Primary HUD Transport & Overlay Controls (always accessible on phone stand & desktop) */}
          <div>{hudControlsBar}</div>

          {/* Mobile Collapsible Load & Scale Calibration Accordion */}
          <div className="lg:hidden space-y-2.5">
            <button
              type="button"
              aria-expanded={showControlsMobile}
              onClick={() => setShowControlsMobile((v) => !v)}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#121821] border border-[#263449] text-xs font-bold text-[#F8FAFC] flex items-center justify-between"
            >
              <span className="inline-flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-[#38BDF8]" />
                Load &amp; Scale Calibration
              </span>
              {showControlsMobile ? (
                <ChevronUp className="w-4 h-4 text-[#94A3B8]" />
              ) : (
                <ChevronDown className="w-4 h-4 text-[#94A3B8]" />
              )}
            </button>
            {showControlsMobile ? <div className="space-y-3">{calibrationBlock}</div> : null}
          </div>

          {/* @jeremyparkphd-style Displacement Chart + RepTable (Strength & Video modes) */}
          {subMode === 'strength' || subMode === 'video' ? (
            <>
              <DisplacementChart
                series={displayedSeries}
                reps={displayedReps}
                topHeightCm={analyzedSession && isVideoMode ? analyzedSession.summary.topHeightCm : undefined}
                bottomHeightCm={
                  analyzedSession && isVideoMode ? analyzedSession.summary.bottomHeightCm : undefined
                }
                baselineHeightCm={
                  analyzedSession && isVideoMode
                    ? analyzedSession.summary.baselineHeightCm
                    : undefined
                }
                currentTimeSec={activeVideoFrame ? activeVideoFrame.timeSec : null}
                onSeek={isVideoMode ? handleSeekVideoTime : undefined}
              />

              <RepTable
                reps={displayedReps}
                primaryAngleLabel={activeExCfg.primaryAngleLabel}
                activeRepNumber={activeRepNumber}
                onSelectRep={
                  isVideoMode ? (rep) => handleSeekVideoTime(rep.bottomTimeSec) : undefined
                }
              />
            </>
          ) : null}

          {/* Saved Workouts History Strip */}
          <div className="rounded-2xl bg-[#121821] border border-[#1A2332] p-4 space-y-3 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[#F8FAFC]">Saved Gym Workouts</h3>
              <span className="text-xs font-mono-num text-[#94A3B8]">
                {newestWorkouts.length} saved
              </span>
            </div>
            {newestWorkouts.length === 0 ? (
              <p className="text-xs text-[#94A3B8]">
                No workouts saved yet. Complete a set or load a 5-Rep Demo Clip and tap{' '}
                <strong className="text-[#CBD5E1]">Save Workout to History</strong>.
              </p>
            ) : (
              <div className="space-y-2">
                {newestWorkouts.slice(0, 6).map((wk) => (
                  <SavedWorkoutRow
                    key={wk.id}
                    workout={wk}
                    onOpenReport={openReportPreviewForWorkout}
                    onDelete={handleDeleteWorkout}
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN (Sticky on Landscape Stand / Desktop) */}
        <div className="space-y-3.5 lg:sticky lg:top-16 min-w-0">
          <div className="hidden lg:block">{kpiGrid}</div>

          {subMode === 'mirror' ? (
            <BikeAngleMirrorPanel
              profiles={mirrorProfiles}
              activeProfile={activeMirrorTarget}
              onSelectProfile={(profileId) => {
                setMirrorOverrideId(null);
                onUpdateStore((prev) => ({ ...prev, activeMirrorTargetId: profileId }));
              }}
              liveState={hud.mirrorState}
              lockGhostToMirror={lockGhostToMirror}
              onToggleLockGhost={setLockGhostToMirror}
              onNavigateToBikeFit={() => onNavigateTab('bikefit')}
            />
          ) : null}

          {subMode === 'mobility' ? (
            <MobilityPanel
              activeDrillId={activeDrillId}
              onSelectDrill={handleSelectDrill}
              mobilityProfile={store.riderProfile.mobility}
              liveReading={hud.mobilityReading}
              autoCaptureEnabled={autoCaptureMobility}
              onToggleAutoCapture={setAutoCaptureMobility}
              onCaptureDrill={commitMobilityResult}
              onNavigateToBikeFit={() => onNavigateTab('bikefit')}
            />
          ) : null}

          {subMode === 'video' ? (
            <VideoScrubberPanel
              exerciseId={exerciseId}
              calibration={{
                heightCm: store.riderProfile.heightCm,
                bodyWeightKg: store.riderProfile.bodyWeightKg,
                externalLoadKg,
                cmPerPx: analyzedSession?.calibration.cmPerPx ?? hud.cmPerPx,
                mode: hud.calibrationMode,
              }}
              injectFault={injectFault}
              analyzedSession={analyzedSession}
              currentFrameIndex={videoFrameIndex}
              isPlaying={isVideoPlaying}
              playbackSpeed={playbackSpeed}
              isExtracting={isExtracting}
              extractionProgress={extractionProgress}
              extractionStatusText={extractionStatusText}
              isRecording={isRecording}
              recordingElapsedSec={recordingElapsedSec}
              canRecordInApp={canRecordInApp}
              onUploadVideoFile={(file) => void runVideoExtraction(file)}
              onStartRecording={() => void handleStartRecording()}
              onStopRecording={() => void handleStopRecording()}
              onLoadDemoClip={handleLoadDemoClip}
              onCancelExtraction={() => extractionAbortRef.current?.abort()}
              onTogglePlay={() => setIsVideoPlaying((p) => !p)}
              onChangeSpeed={setPlaybackSpeed}
              onStepFrame={(delta) => {
                if (!analyzedSession) return;
                setIsVideoPlaying(false);
                setVideoFrameIndex((idx) =>
                  clamp(idx + delta, 0, Math.max(0, analyzedSession.frames.length - 1))
                );
              }}
              onSeekFrame={(idx) => {
                setIsVideoPlaying(false);
                setVideoFrameIndex(idx);
              }}
              onSeekTime={handleSeekVideoTime}
              onOpenPdfModal={() => openReportPreviewForWorkout(buildCurrentWorkout())}
              onDownloadPdf={handleDownloadDirectPdf}
              onSaveWorkout={handleSaveWorkout}
            />
          ) : null}

          {subMode === 'strength' ? (
            <div className="rounded-2xl bg-[#121821] border border-[#1A2332] p-4 space-y-3 min-w-0">
              <div>
                <h3 className="text-sm font-bold text-[#F8FAFC]">
                  Live Joint Telemetry · {activeExCfg.shortName}
                </h3>
                <p className="text-xs text-[#94A3B8] mt-0.5">{activeExCfg.cyclingTransferCue}</p>
              </div>

              <div className="grid grid-cols-2 gap-2 font-mono-num text-xs">
                <div className="rounded-xl bg-[#0B0F14] border border-[#1A2332] p-2.5 flex justify-between">
                  <span className="text-[#94A3B8]">Hip</span>
                  <span className="font-bold text-[#F8FAFC]">
                    {displayedAngles?.hipDeg != null ? `${Math.round(displayedAngles.hipDeg)}°` : '--'}
                  </span>
                </div>
                <div className="rounded-xl bg-[#0B0F14] border border-[#1A2332] p-2.5 flex justify-between">
                  <span className="text-[#94A3B8]">Knee</span>
                  <span className="font-bold text-[#F8FAFC]">
                    {displayedAngles?.kneeDeg != null
                      ? `${Math.round(displayedAngles.kneeDeg)}°`
                      : '--'}
                  </span>
                </div>
                <div className="rounded-xl bg-[#0B0F14] border border-[#1A2332] p-2.5 flex justify-between">
                  <span className="text-[#94A3B8]">Torso</span>
                  <span className="font-bold text-[#F8FAFC]">
                    {displayedAngles?.torsoFromVerticalDeg != null
                      ? `${Math.round(displayedAngles.torsoFromVerticalDeg)}°`
                      : '--'}
                  </span>
                </div>
                <div className="rounded-xl bg-[#0B0F14] border border-[#1A2332] p-2.5 flex justify-between">
                  <span className="text-[#94A3B8]">Shin</span>
                  <span className="font-bold text-[#F8FAFC]">
                    {displayedAngles?.shinFromVerticalDeg != null
                      ? `${Math.round(displayedAngles.shinFromVerticalDeg)}°`
                      : '--'}
                  </span>
                </div>
                <div className="rounded-xl bg-[#0B0F14] border border-[#1A2332] p-2.5 flex justify-between">
                  <span className="text-[#94A3B8]">Elbow</span>
                  <span className="font-bold text-[#F8FAFC]">
                    {displayedAngles?.elbowDeg != null
                      ? `${Math.round(displayedAngles.elbowDeg)}°`
                      : '--'}
                  </span>
                </div>
                <div className="rounded-xl bg-[#0B0F14] border border-[#1A2332] p-2.5 flex justify-between">
                  <span className="text-[#94A3B8]">Bar Drift</span>
                  <span className="font-bold text-[#38BDF8]">
                    {displayedAngles?.plumbDriftCm != null
                      ? `${displayedAngles.plumbDriftCm.toFixed(1)} cm`
                      : '--'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleSaveWorkout}
                  className="min-h-[44px] px-3 py-2 rounded-xl bg-[#38BDF8] hover:bg-[#0EA5E9] text-[#0B0F14] font-bold text-xs inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Save className="w-4 h-4" />
                  Save Workout
                </button>

                <button
                  type="button"
                  data-testid="btn-download-pdf"
                  onClick={handleDownloadDirectPdf}
                  className="min-h-[44px] px-3 py-2 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-[#0B0F14] font-bold text-xs inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <FileText className="w-4 h-4" />
                  Download PDF
                </button>

                <button
                  type="button"
                  data-testid="btn-print-preview"
                  onClick={() => openReportPreviewForWorkout(buildCurrentWorkout())}
                  className="min-h-[44px] px-3 py-2 rounded-xl bg-[#17202D] hover:bg-[#1E2A3B] border border-[#263449] text-[#F8FAFC] font-bold text-xs inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <FileText className="w-4 h-4 text-[#38BDF8]" />
                  Print Preview
                </button>
              </div>
            </div>
          ) : null}

          {/* Desktop Calibration Card */}
          <div className="hidden lg:block">{calibrationBlock}</div>
        </div>
      </div>
      </div>

      {/* Light-Mode 3-Page Printable & Downloadable PDF Report Modal */}
      {pdfModal ? (
        <PdfReportModal
          isOpen={true}
          onClose={() => setPdfModal(null)}
          workout={pdfModal.workout}
          riderProfile={store.riderProfile}
          activeMirrorTarget={activeMirrorTarget}
          keyframeImageDataUrl={pdfModal.keyframeDataUrl}
          displacementChartDataUrl={pdfModal.displacementDataUrl}
          velocityPowerChartDataUrl={pdfModal.velocityPowerDataUrl}
          angleChartDataUrl={pdfModal.hipKneeDataUrl}
          torsoShinChartDataUrl={pdfModal.torsoShinDataUrl}
          onDownloadPdf={handleDownloadModalPdf}
          isGeneratingPdf={isGeneratingPdf}
        />
      ) : null}
    </section>
  );
}
