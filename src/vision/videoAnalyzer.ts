import type {
  ActiveSide,
  AnalyzedGymFrame,
  AnalyzedGymSession,
  CameraSidePref,
  CaptureSource,
  ExerciseOrMobilityId,
  GymBikeAngleProfile,
  GymCalibration,
  GymSeriesPoint,
  Landmark2D,
  MobilityDrillId,
  PoseFrame,
  RepSummary,
  SavedGymWorkout,
} from '../types/biomechanics';
import { clamp, detectActiveSide, detectFacingDir } from '../engine/geometry';
import {
  EXERCISE_CONFIGS,
  RepStateMachine,
  computeGymFrameAngles,
  evaluateFrameHealth,
  generateCoachingFeedback,
  isExerciseId,
} from '../engine/exerciseRules';
import {
  calibrateCmPerPxFromLandmarks,
  computeGymSetSummary,
  computeKinematicDerivatives,
  computeLoadHeightCm,
  computeVelocityLossPct,
  downsampleGymSeries,
  enrichRepKinematics,
  extractLoadPointNorm,
} from '../engine/kinematicsEngine';
import {
  MOBILITY_DRILL_CONFIGS,
  evaluateMobilityFrame,
  isMobilityDrillId,
} from '../engine/mobilityEngine';
import { generateDemoAnalyzedSession } from '../engine/gymDemoEngine';
import { probeSupportedRecorderMimeType } from './cameraStream';
import {
  MonotonicTimestampClock,
  loadPoseLandmarker,
  type PoseModelQuality,
} from './mediapipeLoader';
import { PoseLandmarkFilterBank, type SmoothingMode } from './oneEuroFilter';

export const MAX_ANALYZED_VIDEO_FRAMES = 600;
export const VIDEO_SEEK_TIMEOUT_MS = 500;
export const MAX_SAVED_SERIES_POINTS = 120;
export const DEFAULT_MAX_RECORDING_SEC = 60;

export interface VideoSamplePlan {
  durationSec: number;
  sampleFps: number;
  frameCount: number;
  timestampsSec: number[];
}

export interface VideoFileValidation {
  ok: boolean;
  error?: string;
}

export interface RecordedClipResult {
  blob: Blob;
  objectUrl: string;
  mimeType: string;
  durationSec: number;
  file: File;
}

export interface GymVideoRecorderController {
  readonly isSupported: boolean;
  readonly mimeType: string | null;
  start(stream: MediaStream, maxDurationSec?: number): void;
  stop(): Promise<RecordedClipResult>;
  cancel(): void;
  isRecording(): boolean;
}

export type VideoAnalysisStage =
  | 'loading_model'
  | 'reading_metadata'
  | 'extracting'
  | 'computing'
  | 'done';

export interface AnalyzePoseFramesOptions {
  exerciseId: ExerciseOrMobilityId;
  calibration: Omit<GymCalibration, 'cmPerPx'> & { cmPerPx?: number };
  cameraSide?: CameraSidePref;
  smoothingMode?: SmoothingMode;
  mirrorTarget?: GymBikeAngleProfile | null;
}

export interface AnalyzeVideoOptions extends AnalyzePoseFramesOptions {
  poseModelQuality?: PoseModelQuality;
  onProgress?: (pct: number, stage: VideoAnalysisStage) => void;
  signal?: AbortSignal;
  allowDemoFallback?: boolean;
}

export interface VideoAnalysisOutcome {
  session: AnalyzedGymSession;
  usedDemoFallback: boolean;
  fallbackReason?: string;
}

export interface SaveWorkoutOptions {
  id?: string;
  source: CaptureSource;
  mirrorTargetLabel?: string;
  recordedAt?: string;
  maxSeriesPoints?: number;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function computeVideoSamplePlan(
  durationSec: number,
  maxFrames = MAX_ANALYZED_VIDEO_FRAMES
): VideoSamplePlan {
  if (!Number.isFinite(durationSec) || durationSec <= 0 || maxFrames < 1) {
    return {
      durationSec: 0,
      sampleFps: 20,
      frameCount: 0,
      timestampsSec: [],
    };
  }

  const rawFps = durationSec <= 20 ? 20 : Math.max(10, Math.floor(maxFrames / durationSec));
  const frameCount = Math.min(maxFrames, Math.max(2, Math.floor(durationSec * rawFps) + 1));
  const safeEnd = Math.max(0, durationSec - 0.005);
  const timestampsSec: number[] = new Array(frameCount);

  for (let i = 0; i < frameCount; i += 1) {
    timestampsSec[i] = frameCount === 1 ? 0 : (i / (frameCount - 1)) * safeEnd;
  }

  const sampleFps =
    frameCount > 1 && durationSec > 0 ? round2((frameCount - 1) / durationSec) : rawFps;

  return {
    durationSec: round2(durationSec),
    sampleFps,
    frameCount,
    timestampsSec,
  };
}

const ACCEPTED_VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
const ACCEPTED_VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v)$/i;
const MAX_VIDEO_FILE_BYTES = 300 * 1024 * 1024;

export function validateVideoFile(file: File): VideoFileValidation {
  if (!file) {
    return { ok: false, error: 'No video file selected.' };
  }
  if (file.size <= 0) {
    return { ok: false, error: 'Selected video file is empty.' };
  }
  if (file.size > MAX_VIDEO_FILE_BYTES) {
    return { ok: false, error: 'Video exceeds 300 MB limit. Trim clip to under 60 seconds.' };
  }
  const mimeBase = (file.type || '').split(';')[0].trim().toLowerCase();
  if (!ACCEPTED_VIDEO_MIMES.has(mimeBase) && !ACCEPTED_VIDEO_EXT_RE.test(file.name)) {
    return {
      ok: false,
      error: 'Unsupported format. Please upload an MP4, WebM, or MOV video file.',
    };
  }
  return { ok: true };
}

export function createGymVideoRecorder(
  onAutoStop?: (clip: RecordedClipResult) => void
): GymVideoRecorderController {
  const mimeType = probeSupportedRecorderMimeType();
  const isSupported = mimeType !== null && typeof MediaRecorder !== 'undefined';

  let recorder: MediaRecorder | null = null;
  let chunks: Blob[] = [];
  let startedAtMs = 0;
  let autoStopTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingResolve: ((clip: RecordedClipResult) => void) | null = null;
  let pendingReject: ((err: Error) => void) | null = null;
  let cancelled = false;

  const clearTimer = (): void => {
    if (autoStopTimer !== null) {
      clearTimeout(autoStopTimer);
      autoStopTimer = null;
    }
  };

  const buildClip = (): RecordedClipResult => {
    const resolvedMime = mimeType ?? 'video/webm';
    const blob = new Blob(chunks, { type: resolvedMime });
    const ext = resolvedMime.includes('mp4') ? 'mp4' : 'webm';
    const file = new File([blob], `velokinetics-clip-${Date.now()}.${ext}`, {
      type: resolvedMime,
    });
    const objectUrl = URL.createObjectURL(blob);
    const durationSec = round2(Math.max(0.1, (Date.now() - startedAtMs) / 1000));
    return {
      blob,
      objectUrl,
      mimeType: resolvedMime,
      durationSec,
      file,
    };
  };

  return {
    isSupported,
    mimeType,
    isRecording: (): boolean => recorder !== null && recorder.state === 'recording',

    start(stream: MediaStream, maxDurationSec = DEFAULT_MAX_RECORDING_SEC): void {
      if (!isSupported || !mimeType) {
        throw new Error(
          'In-app video recording is not supported in this browser. Upload a video file or use Demo Mode.'
        );
      }
      chunks = [];
      cancelled = false;
      startedAtMs = Date.now();
      recorder = new MediaRecorder(stream, { mimeType });

      recorder.ondataavailable = (ev: BlobEvent): void => {
        if (ev.data && ev.data.size > 0) {
          chunks.push(ev.data);
        }
      };

      recorder.onstop = (): void => {
        clearTimer();
        const wasCancelled = cancelled;
        const resolve = pendingResolve;
        pendingResolve = null;
        pendingReject = null;
        recorder = null;

        if (wasCancelled) {
          chunks = [];
          return;
        }
        const clip = buildClip();
        chunks = [];
        if (resolve) {
          resolve(clip);
        } else if (onAutoStop) {
          onAutoStop(clip);
        }
      };

      recorder.onerror = (): void => {
        clearTimer();
        const reject = pendingReject;
        pendingResolve = null;
        pendingReject = null;
        recorder = null;
        chunks = [];
        if (reject) {
          reject(new Error('Video recording encountered a browser error.'));
        }
      };

      recorder.start(500);
      const maxMs = Math.max(2000, maxDurationSec * 1000);
      autoStopTimer = setTimeout(() => {
        if (recorder && recorder.state === 'recording') {
          recorder.stop();
        }
      }, maxMs);
    },

    stop(): Promise<RecordedClipResult> {
      return new Promise<RecordedClipResult>((resolve, reject) => {
        if (!recorder || recorder.state !== 'recording') {
          reject(new Error('Recorder is not currently active.'));
          return;
        }
        pendingResolve = resolve;
        pendingReject = reject;
        recorder.stop();
      });
    },

    cancel(): void {
      clearTimer();
      cancelled = true;
      if (recorder && recorder.state === 'recording') {
        try {
          recorder.stop();
        } catch {
          // Ignore stop errors during cancel
        }
      }
      recorder = null;
      chunks = [];
      pendingResolve = null;
      pendingReject = null;
    },
  };
}

function makeAbortError(): Error {
  const err = new Error('Video analysis cancelled');
  err.name = 'AbortError';
  return err;
}

function seekVideoToTime(
  video: HTMLVideoElement,
  targetSec: number,
  timeoutMs = VIDEO_SEEK_TIMEOUT_MS,
  signal?: AbortSignal
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(makeAbortError());
      return;
    }
    if (Math.abs(video.currentTime - targetSec) < 0.002 && video.readyState >= 2) {
      resolve();
      return;
    }

    let settled = false;
    const cleanup = (): void => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
      clearTimeout(timer);
    };

    const onSeeked = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const onError = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const onAbort = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(makeAbortError());
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    }, timeoutMs);

    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });
    video.currentTime = targetSec;
  });
}

function waitForVideoMetadata(
  video: HTMLVideoElement,
  timeoutMs = 8000,
  signal?: AbortSignal
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(makeAbortError());
      return;
    }
    if (video.readyState >= 1 && Number.isFinite(video.duration) && video.duration > 0) {
      resolve();
      return;
    }

    let settled = false;
    const cleanup = (): void => {
      video.removeEventListener('loadedmetadata', onLoaded);
      video.removeEventListener('error', onErr);
      signal?.removeEventListener('abort', onAbort);
      clearTimeout(timer);
    };

    const onLoaded = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const onErr = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Failed to load video metadata.'));
    };

    const onAbort = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(makeAbortError());
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Timed out reading video metadata.'));
    }, timeoutMs);

    video.addEventListener('loadedmetadata', onLoaded, { once: true });
    video.addEventListener('error', onErr, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// ============================================================================
// Pure PoseFrame[] -> AnalyzedGymSession Pipeline (Node-Testable)
// ============================================================================

export function analyzePoseFramesToSession(
  poseFrames: readonly PoseFrame[],
  options: AnalyzePoseFramesOptions
): AnalyzedGymSession {
  const { exerciseId } = options;
  const isEx = isExerciseId(exerciseId);
  const exerciseName = isEx
    ? EXERCISE_CONFIGS[exerciseId].name
    : MOBILITY_DRILL_CONFIGS[exerciseId as MobilityDrillId].name;

  if (poseFrames.length === 0) {
    const emptyCalibration: GymCalibration = {
      heightCm: options.calibration.heightCm,
      bodyWeightKg: options.calibration.bodyWeightKg,
      externalLoadKg: options.calibration.externalLoadKg,
      cmPerPx: options.calibration.cmPerPx ?? 0.2,
      mode: options.calibration.mode ?? 'auto',
    };
    const coaching = isEx
      ? generateCoachingFeedback(exerciseId, [], 0)
      : {
          verdict: 'No frames available for analysis.',
          verdictStatus: 'yellow' as const,
          whatYouDoWell: [],
          whatToImprove: ['Capture or upload a clip with full body visibility.'],
        };
    return {
      exerciseId,
      exerciseName,
      frameWidth: 720,
      frameHeight: 1280,
      durationSec: 0,
      sampleFps: 20,
      calibration: emptyCalibration,
      frames: [],
      reps: [],
      summary: computeGymSetSummary([], [], coaching),
      keyFrameIndex: 0,
    };
  }

  const frameWidth =
    Number.isFinite(poseFrames[0].frameWidth) && poseFrames[0].frameWidth > 0
      ? poseFrames[0].frameWidth
      : 720;
  const frameHeight =
    Number.isFinite(poseFrames[0].frameHeight) && poseFrames[0].frameHeight > 0
      ? poseFrames[0].frameHeight
      : 1280;
  const filterBank = new PoseLandmarkFilterBank({
    mode: options.smoothingMode ?? 'one_euro',
  });

  const firstFiniteTs = poseFrames.find((pf) => Number.isFinite(pf.timestampMs))?.timestampMs;
  const baseTsMs = firstFiniteTs !== undefined ? firstFiniteTs : 0;
  let prevTsMs = baseTsMs - 50;
  const filteredFrames: Array<{ timestampMs: number; timeSec: number; landmarks: Landmark2D[] }> =
    [];

  for (let i = 0; i < poseFrames.length; i += 1) {
    const pf = poseFrames[i];
    const safeTsMs = Number.isFinite(pf.timestampMs) ? pf.timestampMs : prevTsMs + 50;
    prevTsMs = safeTsMs;
    const filtered = filterBank.filter(pf.landmarks, safeTsMs);
    filteredFrames.push({
      timestampMs: safeTsMs,
      timeSec: Math.max(0, (safeTsMs - baseTsMs) / 1000),
      landmarks: filtered,
    });
  }

  const resolveSide = (lms: readonly Landmark2D[], prev?: ActiveSide): ActiveSide => {
    if (options.cameraSide === 'left' || options.cameraSide === 'right') {
      return options.cameraSide;
    }
    return detectActiveSide(lms, prev);
  };

  let runningSide = resolveSide(filteredFrames[0].landmarks);
  const manualCmPerPx =
    options.calibration.mode === 'manual' &&
    options.calibration.cmPerPx !== undefined &&
    Number.isFinite(options.calibration.cmPerPx) &&
    options.calibration.cmPerPx > 0
      ? options.calibration.cmPerPx
      : null;

  const autoCal = calibrateCmPerPxFromLandmarks(
    filteredFrames.map((f) => f.landmarks),
    frameWidth,
    frameHeight,
    options.calibration.heightCm,
    options.cameraSide === 'auto' ? undefined : runningSide
  );
  const cmPerPx = manualCmPerPx ?? autoCal.cmPerPx;

  const calibration: GymCalibration = {
    heightCm: options.calibration.heightCm,
    bodyWeightKg: options.calibration.bodyWeightKg,
    externalLoadKg: options.calibration.externalLoadKg,
    cmPerPx,
    mode: manualCmPerPx !== null ? 'manual' : 'auto',
  };

  const firstLoad = extractLoadPointNorm(filteredFrames[0].landmarks, exerciseId, runningSide) ?? {
    x: 0.5,
    y: 0.9,
  };
  const floorBaseline =
    exerciseId === 'leg_press' ? firstLoad : { x: firstLoad.x, y: 0.9 };

  const rawKinInputs = filteredFrames.map((f) => {
    runningSide = resolveSide(f.landmarks, runningSide);
    const fDir = detectFacingDir(f.landmarks, runningSide);
    const pt = extractLoadPointNorm(f.landmarks, exerciseId, runningSide) ?? floorBaseline;
    const hCm = computeLoadHeightCm(
      pt,
      floorBaseline,
      frameWidth,
      frameHeight,
      cmPerPx,
      exerciseId,
      fDir
    );
    return { timeSec: f.timeSec, heightCm: hCm };
  });

  const kinematics = computeKinematicDerivatives(
    rawKinInputs,
    exerciseId,
    calibration.bodyWeightKg,
    calibration.externalLoadKg
  );

  const viewMode = isEx ? EXERCISE_CONFIGS[exerciseId].view : 'side';
  const fsm = isEx ? new RepStateMachine(exerciseId) : null;
  const analyzedFrames: AnalyzedGymFrame[] = [];
  runningSide = resolveSide(filteredFrames[0].landmarks);

  for (let i = 0; i < filteredFrames.length; i += 1) {
    const f = filteredFrames[i];
    const kin = kinematics[i];
    runningSide = resolveSide(f.landmarks, runningSide);
    const fDir = detectFacingDir(f.landmarks, runningSide);

    const angles = computeGymFrameAngles(f.landmarks, frameWidth, frameHeight, {
      side: runningSide,
      facingDir: fDir,
      cmPerPx,
      view: viewMode,
      seatHipYNorm: fsm?.getSeatHipYNorm() ?? null,
      startHipXNorm: fsm?.getStartHipXNorm() ?? null,
    });

    if (isEx && fsm) {
      const step = fsm.update({
        timeSec: kin.timeSec,
        angles,
        heightCm: kin.smoothedHeightCm,
        velocityMs: kin.velocityMs,
        powerW: kin.powerW,
        landmarks: f.landmarks,
        activeSide: runningSide,
      });
      const health = evaluateFrameHealth(exerciseId, angles, step.phase);
      analyzedFrames.push({
        index: i,
        timestampMs: f.timestampMs,
        timeSec: round2(kin.timeSec),
        landmarks: f.landmarks,
        angles,
        heightCm: round1(kin.smoothedHeightCm),
        velocityMs: round2(kin.velocityMs),
        powerW: Math.round(kin.powerW),
        phase: step.phase,
        segmentStatuses: health.segmentStatuses,
        activeSide: runningSide,
        facingDir: fDir,
        faults: health.faults,
      });
    } else if (isMobilityDrillId(exerciseId)) {
      const mobEval = evaluateMobilityFrame(exerciseId, f.landmarks, frameWidth, frameHeight, {
        side: runningSide,
        facingDir: fDir,
        cmPerPx,
      });
      analyzedFrames.push({
        index: i,
        timestampMs: f.timestampMs,
        timeSec: round2(kin.timeSec),
        landmarks: f.landmarks,
        angles,
        heightCm: round1(kin.smoothedHeightCm),
        velocityMs: round2(kin.velocityMs),
        powerW: 0,
        phase: mobEval.inActiveRange ? 'bottom' : 'top',
        segmentStatuses: mobEval.segmentStatuses,
        activeSide: runningSide,
        facingDir: fDir,
        faults: mobEval.guardrailWarnings,
      });
    }
  }

  let reps: RepSummary[] = [];
  if (isEx && fsm) {
    fsm.flush();
    reps = fsm
      .getCompletedReps()
      .map((r) =>
        enrichRepKinematics(
          r,
          kinematics,
          exerciseId,
          calibration.bodyWeightKg,
          calibration.externalLoadKg
        )
      );
  }

  const series: GymSeriesPoint[] = analyzedFrames.map((f) => ({
    t: f.timeSec,
    hCm: f.heightCm,
    vMs: f.velocityMs,
    powerW: f.powerW,
    hipDeg: f.angles.hipDeg !== null ? round1(f.angles.hipDeg) : null,
    kneeDeg: f.angles.kneeDeg !== null ? round1(f.angles.kneeDeg) : null,
    torsoDeg:
      f.angles.torsoFromVerticalDeg !== null ? round1(f.angles.torsoFromVerticalDeg) : null,
    shinDeg: f.angles.shinFromVerticalDeg !== null ? round1(f.angles.shinFromVerticalDeg) : null,
    phase: f.phase,
  }));

  const vlPct = computeVelocityLossPct(reps);
  const coaching = isEx
    ? generateCoachingFeedback(exerciseId, reps, vlPct)
    : {
        verdict: 'MOBILITY ANALYSIS — Review peak hold angle & posture guardrails.',
        verdictStatus: 'green' as const,
        whatYouDoWell: ['Video clip analyzed cleanly across full mobility hold.'],
        whatToImprove: ['Hold end-range position steadily for 3 seconds to log peak ROM.'],
      };
  const summary = computeGymSetSummary(reps, series, coaching);

  let keyFrameIndex = Math.floor(analyzedFrames.length / 2);
  if (reps.length > 0 && isEx) {
    let bestRep = reps[0];
    for (let i = 1; i < reps.length; i += 1) {
      if (reps[i].score > bestRep.score) {
        bestRep = reps[i];
      }
    }
    const targetSec = EXERCISE_CONFIGS[exerciseId].concentricFirst
      ? bestRep.concentricStartSec + bestRep.concentricSec
      : bestRep.bottomTimeSec;
    let bestDist = Infinity;
    for (let i = 0; i < analyzedFrames.length; i += 1) {
      const dist = Math.abs(analyzedFrames[i].timeSec - targetSec);
      if (dist < bestDist) {
        bestDist = dist;
        keyFrameIndex = i;
      }
    }
  }

  const durationSec =
    analyzedFrames.length > 1
      ? analyzedFrames[analyzedFrames.length - 1].timeSec
      : 0;
  const sampleFps =
    durationSec > 0 && analyzedFrames.length > 1
      ? round2((analyzedFrames.length - 1) / durationSec)
      : 20;

  return {
    exerciseId,
    exerciseName,
    frameWidth,
    frameHeight,
    durationSec: round2(durationSec),
    sampleFps,
    calibration,
    frames: analyzedFrames,
    reps,
    summary,
    keyFrameIndex,
  };
}

// ============================================================================
// Video Source Frame-by-Frame Extractor (Browser + Graceful Demo Fallback)
// ============================================================================

export async function analyzeVideoSource(
  source: File | Blob | string,
  options: AnalyzeVideoOptions
): Promise<VideoAnalysisOutcome> {
  const allowFallback = options.allowDemoFallback !== false;

  const buildDemoFallback = (reason: string): VideoAnalysisOutcome => {
    options.onProgress?.(100, 'done');
    const session = generateDemoAnalyzedSession(options.exerciseId, {
      heightCm: options.calibration.heightCm,
      bodyWeightKg: options.calibration.bodyWeightKg,
      externalLoadKg: options.calibration.externalLoadKg,
      sampleFps: 20,
      totalReps: 5,
    });
    return {
      session,
      usedDemoFallback: true,
      fallbackReason: reason,
    };
  };

  if (options.signal?.aborted) {
    throw makeAbortError();
  }

  options.onProgress?.(2, 'loading_model');

  const loader = await loadPoseLandmarker({
    quality: options.poseModelQuality ?? 'lite',
    runningMode: 'VIDEO',
    outputSegmentationMasks: false,
  });

  if (options.signal?.aborted) {
    throw makeAbortError();
  }

  if (loader.status !== 'ready' || !loader.instance || typeof document === 'undefined') {
    const reason = loader.error ?? 'MediaPipe PoseLandmarker unavailable in this environment';
    if (allowFallback) {
      return buildDemoFallback(reason);
    }
    throw new Error(reason);
  }

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';

  let ownedObjectUrl: string | null = null;
  if (typeof source === 'string') {
    video.src = source;
  } else {
    ownedObjectUrl = URL.createObjectURL(source);
    video.src = ownedObjectUrl;
  }

  const extractedFrames: PoseFrame[] = [];

  try {
    options.onProgress?.(8, 'reading_metadata');
    await waitForVideoMetadata(video, 8000, options.signal);

    const plan = computeVideoSamplePlan(video.duration, MAX_ANALYZED_VIDEO_FRAMES);
    if (plan.frameCount < 2) {
      if (allowFallback) {
        return buildDemoFallback('Video duration too short to analyze');
      }
      throw new Error('Video duration too short to analyze.');
    }

    const clock = new MonotonicTimestampClock();
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;

    for (let i = 0; i < plan.frameCount; i += 1) {
      if (options.signal?.aborted) {
        throw makeAbortError();
      }
      const targetSec = plan.timestampsSec[i];
      await seekVideoToTime(video, targetSec, VIDEO_SEEK_TIMEOUT_MS, options.signal);

      const monoTs = clock.next(targetSec * 1000);
      const result = loader.instance.detectForVideo(video, monoTs);
      try {
        const rawPose = result.landmarks?.[0];
        if (rawPose && rawPose.length >= 33) {
          const landmarks: Landmark2D[] = rawPose.slice(0, 33).map((lm) => ({
            x: lm.x,
            y: lm.y,
            z: lm.z,
            visibility: lm.visibility ?? 1,
          }));
          const rawWorld = result.worldLandmarks?.[0];
          const worldLandmarks =
            rawWorld && rawWorld.length >= 33
              ? rawWorld.slice(0, 33).map((lm) => ({
                  x: lm.x,
                  y: lm.y,
                  z: lm.z,
                  visibility: lm.visibility ?? 1,
                }))
              : undefined;

          extractedFrames.push({
            timestampMs: Math.round(targetSec * 1000),
            frameWidth: width,
            frameHeight: height,
            landmarks,
            worldLandmarks,
            source: 'video',
          });
        }
      } finally {
        try {
          result.close?.();
        } catch {
          // Ignore close errors
        }
      }

      const pct = 10 + Math.round(((i + 1) / plan.frameCount) * 80);
      options.onProgress?.(pct, 'extracting');

      if ((i + 1) % 8 === 0) {
        await new Promise<void>((r) => setTimeout(r, 0));
      }
    }
  } finally {
    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch {
      // Ignore video cleanup errors
    }
    if (ownedObjectUrl !== null) {
      URL.revokeObjectURL(ownedObjectUrl);
    }
  }

  if (extractedFrames.length < 2) {
    if (allowFallback) {
      return buildDemoFallback('No pose landmarks detected in uploaded video — loaded Demo clip');
    }
    throw new Error('No pose landmarks detected in uploaded video.');
  }

  options.onProgress?.(94, 'computing');
  const session = analyzePoseFramesToSession(extractedFrames, options);
  options.onProgress?.(100, 'done');

  return {
    session,
    usedDemoFallback: false,
  };
}

// ============================================================================
// Quota-Safe SavedGymWorkout Conversion (<= 120 Series Points)
// ============================================================================

export function analyzedSessionToSavedWorkout(
  session: AnalyzedGymSession,
  options: SaveWorkoutOptions
): SavedGymWorkout {
  const maxPoints = options.maxSeriesPoints ?? MAX_SAVED_SERIES_POINTS;

  const fullSeries: GymSeriesPoint[] = session.frames.map((f) => ({
    t: round2(f.timeSec),
    hCm: round1(f.heightCm),
    vMs: round2(f.velocityMs),
    powerW: Math.round(f.powerW),
    hipDeg: f.angles.hipDeg !== null ? round1(f.angles.hipDeg) : null,
    kneeDeg: f.angles.kneeDeg !== null ? round1(f.angles.kneeDeg) : null,
    torsoDeg:
      f.angles.torsoFromVerticalDeg !== null ? round1(f.angles.torsoFromVerticalDeg) : null,
    shinDeg: f.angles.shinFromVerticalDeg !== null ? round1(f.angles.shinFromVerticalDeg) : null,
    phase: f.phase,
  }));

  const series = downsampleGymSeries(fullSeries, maxPoints);

  const kfIdx =
    session.frames.length > 0
      ? clamp(session.keyFrameIndex, 0, session.frames.length - 1)
      : -1;
  const kf = kfIdx >= 0 ? session.frames[kfIdx] : undefined;

  const keyFrameSnapshot = kf
    ? {
        timestampSec: round2(kf.timeSec),
        landmarks: kf.landmarks.slice(0, 33).map(
          (lm): [number, number, number] => [
            Math.round(lm.x * 10000) / 10000,
            Math.round(lm.y * 10000) / 10000,
            Math.round(lm.visibility * 100) / 100,
          ]
        ),
      }
    : undefined;

  return {
    id: options.id ?? `wk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    recordedAt: options.recordedAt ?? new Date().toISOString(),
    exerciseId: session.exerciseId,
    exerciseName: session.exerciseName,
    source: options.source,
    calibration: { ...session.calibration },
    ...(options.mirrorTargetLabel ? { mirrorTargetLabel: options.mirrorTargetLabel } : {}),
    summary: { ...session.summary },
    reps: session.reps.map((r) => ({ ...r, subScores: { ...r.subScores }, faults: [...r.faults] })),
    series,
    ...(keyFrameSnapshot ? { keyFrameSnapshot } : {}),
  };
}
