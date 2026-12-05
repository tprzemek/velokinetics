import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bike, Dumbbell } from 'lucide-react';
import type {
  BikeFitDemoPresetId,
  BikeFitProfile,
  BikeFitSession,
  BikeType,
  CaptureSource,
  FitGoal,
  Landmark2D,
  ModuleViewProps,
  PoseFrame,
} from '../../types/biomechanics';
import { setManualMobility, upsertGymBikeTarget } from '../../engine/storage';
import {
  buildBikeFitProfileFromRider,
  computeBikeFitTargetRanges,
} from '../../engine/bikeFitTargets';
import {
  BikeFitLiveAnalyzer,
  analyzeBikeFitSequence,
  analyzeFrontViewKneeTracking,
  classifyCrankPhaseKey,
  mergeFrontViewIntoMetrics,
  type BikeFitAnalysisResult,
  type BikeFitPhaseKey,
  type FrontViewKneeResult,
} from '../../engine/bikeFitAnalyzer';
import {
  buildGymBikeAngleProfile,
  evaluateBikeFit,
} from '../../engine/bikeFitRecommendations';
import {
  generateBikeFitDemoFrame,
  generateBikeFitDemoSequence,
  getDemoPresetMeta,
  getDemoSchematicBike,
  type FrontViewDemoVariant,
} from '../../engine/bikeFitDemo';
import {
  attachStreamToVideo,
  shouldMirrorCamera,
  startCameraStream,
  stopCameraStream,
  toggleCameraFacing,
  type CameraFacingMode,
} from '../../vision/cameraStream';
import {
  MonotonicTimestampClock,
  loadPoseLandmarker,
} from '../../vision/mediapipeLoader';
import { clamp, getSideIndices } from '../../engine/geometry';
import {
  renderFitHudCanvas,
  type FitOverlayToggles,
} from './FitCanvasRenderer';
import { RiderProfileBar } from './RiderProfileBar';
import { FitCaptureHud } from './FitCaptureHud';
import { AdjustmentsPanel } from './AdjustmentsPanel';
import { PhaseAnalysisSection } from './PhaseAnalysisSection';
import { SessionHistoryPanel } from './SessionHistoryPanel';
import { SessionCompareOverlay } from './SessionCompareOverlay';

const BIKE_TYPE_NAMES: Record<BikeType, string> = {
  road: 'Road',
  gravel: 'Gravel',
  tt_tri: 'TT / Tri',
};

const FIT_GOAL_NAMES: Record<FitGoal, string> = {
  comfort: 'Comfort',
  balanced: 'Balanced',
  performance_aero: 'Perf / Aero',
};

// Never-reset monotonic clock shared across Live Camera and Upload Video calls
// to MediaPipe's cached singleton PoseLandmarker in VIDEO mode.
const sharedPoseDetectClock = new MonotonicTimestampClock();

function makeSessionId(): string {
  return `fit_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function captureCanvasThumbnail(canvas: HTMLCanvasElement | null): string | undefined {
  if (!canvas || canvas.width === 0 || canvas.height === 0) return undefined;
  try {
    const maxW = 480;
    const scale = Math.min(1, maxW / canvas.width);
    const outW = Math.max(160, Math.round(canvas.width * scale));
    const outH = Math.max(90, Math.round(canvas.height * scale));
    const offscreen = document.createElement('canvas');
    offscreen.width = outW;
    offscreen.height = outH;
    const octx = offscreen.getContext('2d');
    if (!octx) return undefined;
    octx.drawImage(canvas, 0, 0, outW, outH);
    return offscreen.toDataURL('image/jpeg', 0.65);
  } catch {
    return undefined;
  }
}

function waitForVideoSeek(video: HTMLVideoElement, targetSec: number): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      video.removeEventListener('seeked', finish);
      resolve();
    };
    video.addEventListener('seeked', finish, { once: true });
    window.setTimeout(finish, 1200);
    video.currentTime = targetSec;
  });
}

export function BikeFitView({
  store,
  onUpdateStore,
  onNotify,
  onNavigateTab,
}: ModuleViewProps) {
  // Capture source & demo state
  const [captureSource, setCaptureSource] = useState<CaptureSource>('demo');
  const [demoPresetId, setDemoPresetId] = useState<BikeFitDemoPresetId>('road_balanced');
  const [frontVariant, setFrontVariant] = useState<FrontViewDemoVariant>('stable');
  const [demoPlaying, setDemoPlaying] = useState(true);
  const [demoPhaseDeg, setDemoPhaseDeg] = useState(90);
  const [cameraIsFrontView, setCameraIsFrontView] = useState(false);

  // Loaded saved session override (optional — cleared when user changes source/preset)
  const [loadedSession, setLoadedSession] = useState<BikeFitSession | null>(null);
  const [lastSentMirrorTargetId, setLastSentMirrorTargetId] = useState<string | null>(null);

  // Overlay toggles
  const [toggles, setToggles] = useState<FitOverlayToggles>({
    showTrajectories: true,
    showKopsPlumb: true,
    showAnglePills: true,
    showBikeFrame: true,
  });

  // Live camera state
  const [cameraRunning, setCameraRunning] = useState(false);
  const [cameraLoading, setCameraLoading] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<CameraFacingMode>('environment');
  const [cameraMirrored, setCameraMirrored] = useState(false);
  const [cameraFallbackMsg, setCameraFallbackMsg] = useState<string | null>(null);
  const [liveAnalysis, setLiveAnalysis] = useState<BikeFitAnalysisResult | null>(null);
  const [liveFrontResult, setLiveFrontResult] = useState<FrontViewKneeResult | null>(null);
  const [livePhaseKey, setLivePhaseKey] = useState<BikeFitPhaseKey>('front3');

  // Uploaded video state
  const [videoFileName, setVideoFileName] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoAnalyzing, setVideoAnalyzing] = useState(false);
  const [videoProgressPct, setVideoProgressPct] = useState(0);
  const [videoFrames, setVideoFrames] = useState<PoseFrame[]>([]);
  const [videoAnalysis, setVideoAnalysis] = useState<BikeFitAnalysisResult | null>(null);
  const [videoScrubIdx, setVideoScrubIdx] = useState(0);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [videoFallbackMsg, setVideoFallbackMsg] = useState<string | null>(null);

  // Refs (only accessed in effects / RAF / event handlers — never during render)
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const liveAnalyzerRef = useRef<BikeFitLiveAnalyzer | null>(null);
  const liveFrontBufferRef = useRef<PoseFrame[]>([]);
  const videoAbortRef = useRef(false);
  const demoPhaseRef = useRef(demoPhaseDeg);
  const isMountedRef = useRef(true);
  const cameraRequestIdRef = useRef(0);

  // 1. Derive BikeFitProfile & deterministic TargetRanges directly from unified store
  const bikeFitProfile: BikeFitProfile = useMemo(
    () => buildBikeFitProfileFromRider(store.riderProfile),
    [store.riderProfile]
  );

  const targetRanges = useMemo(
    () => computeBikeFitTargetRanges(bikeFitProfile),
    [bikeFitProfile]
  );

  const isFrontView =
    (captureSource === 'demo' && demoPresetId === 'front_view_tracking') ||
    (captureSource === 'camera' && cameraIsFrontView);

  // 2. Instant deterministic batch analysis for Demo Mode (runs the EXACT production analyzer!)
  const demoBatch = useMemo(() => {
    const sidePresetId: BikeFitDemoPresetId =
      demoPresetId === 'front_view_tracking' ? 'road_balanced' : demoPresetId;
    const sideFrames = generateBikeFitDemoSequence(sidePresetId, {
      revolutions: 5,
      fps: 60,
    });
    const sideAnalysis = analyzeBikeFitSequence(sideFrames, bikeFitProfile, {
      cameraSide: store.preferences.cameraSide,
    });

    let frontRes: FrontViewKneeResult | null = null;
    if (demoPresetId === 'front_view_tracking') {
      const frontFrames = generateBikeFitDemoSequence('front_view_tracking', {
        revolutions: 3,
        fps: 60,
        frontVariant,
      });
      frontRes = analyzeFrontViewKneeTracking(frontFrames, {
        crankLengthMm: bikeFitProfile.crankLengthMm,
        riderHeightCm: bikeFitProfile.riderHeightCm,
        shoulderWidthCm: store.riderProfile.shoulderWidthCm,
      });
    }

    if (sideAnalysis && frontRes) {
      return {
        analysis: {
          ...sideAnalysis,
          metrics: mergeFrontViewIntoMetrics(sideAnalysis.metrics, frontRes),
        },
        frontResult: frontRes,
      };
    }

    return {
      analysis: sideAnalysis,
      frontResult: frontRes,
    };
  }, [
    demoPresetId,
    frontVariant,
    bikeFitProfile,
    store.preferences.cameraSide,
    store.riderProfile.shoulderWidthCm,
  ]);

  // 3. Resolve active analysis (loaded session -> camera live -> video -> demo fallback)
  const activeSourceAnalysis = useMemo<BikeFitAnalysisResult | null>(() => {
    if (captureSource === 'camera' && liveAnalysis) {
      if (liveFrontResult) {
        return {
          ...liveAnalysis,
          metrics: mergeFrontViewIntoMetrics(liveAnalysis.metrics, liveFrontResult),
        };
      }
      return liveAnalysis;
    }
    if (captureSource === 'video' && videoAnalysis) {
      return videoAnalysis;
    }
    return demoBatch.analysis;
  }, [captureSource, liveAnalysis, liveFrontResult, videoAnalysis, demoBatch.analysis]);

  const activeMetrics = loadedSession ? loadedSession.metrics : activeSourceAnalysis!.metrics;
  const activeRevs = loadedSession
    ? loadedSession.revolutionsAnalyzed
    : activeSourceAnalysis?.revolutionsAnalyzed ?? 0;
  const activeCadence = loadedSession
    ? loadedSession.cadenceRpm
    : activeSourceAnalysis?.cadenceRpm ?? 0;
  const activeKeyframes = loadedSession
    ? loadedSession.keyframeLandmarks
    : activeSourceAnalysis?.keyframeLandmarks;

  const activeFrontResult =
    captureSource === 'demo'
      ? demoBatch.frontResult
      : captureSource === 'camera'
        ? liveFrontResult
        : null;

  // 4. Evaluate Priority 1–4 (+ optional 5) recommendations & fit score live
  const evaluation = useMemo(
    () => evaluateBikeFit(bikeFitProfile, activeMetrics, targetRanges),
    [bikeFitProfile, activeMetrics, targetRanges]
  );

  const defaultSessionName = useMemo(() => {
    const presetTag =
      captureSource === 'demo' ? ` (${getDemoPresetMeta(demoPresetId).shortLabel})` : '';
    return `${BIKE_TYPE_NAMES[bikeFitProfile.bikeType]} — ${FIT_GOAL_NAMES[bikeFitProfile.fitGoal]}${presetTag}`;
  }, [captureSource, demoPresetId, bikeFitProfile.bikeType, bikeFitProfile.fitGoal]);

  // Build synthetic current live session snapshot for Compare overlay
  const currentLiveSession = useMemo<BikeFitSession>(
    () => ({
      id: '__current_live__',
      name: loadedSession ? loadedSession.name : defaultSessionName,
      createdAt: loadedSession ? loadedSession.createdAt : '2026-01-01T00:00:00.000Z',
      profile: bikeFitProfile,
      captureSource,
      demoPresetId: captureSource === 'demo' ? demoPresetId : undefined,
      revolutionsAnalyzed: activeRevs,
      cadenceRpm: activeCadence,
      metrics: activeMetrics,
      targetRanges,
      recommendations: evaluation.recommendations,
      crankInsight: evaluation.crankInsight.message,
      overallScore: evaluation.overallScore,
      keyframeLandmarks: activeKeyframes,
    }),
    [
      loadedSession,
      defaultSessionName,
      bikeFitProfile,
      captureSource,
      demoPresetId,
      activeRevs,
      activeCadence,
      activeMetrics,
      targetRanges,
      evaluation,
      activeKeyframes,
    ]
  );

  // Cleanup camera stream and async guards on unmount
  useEffect(() => {
    isMountedRef.current = true;
    const videoEl = videoRef.current;
    return () => {
      isMountedRef.current = false;
      cameraRequestIdRef.current += 1;
      videoAbortRef.current = true;
      stopCameraStream(streamRef.current, videoEl);
      streamRef.current = null;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (videoUrl) {
        URL.revokeObjectURL(videoUrl);
      }
    };
  }, [videoUrl]);

  // Helper: draw frame on DPR-scaled canvas
  const drawHud = useCallback(
    (
      landmarks: readonly Landmark2D[] | null,
      schematicBike: ReturnType<typeof getDemoSchematicBike>,
      videoEl: HTMLVideoElement | null,
      mirrorVid: boolean
    ) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const rect = canvas.getBoundingClientRect();
      const cssW = Math.max(320, Math.round(rect.width || 640));
      const cssH = Math.max(180, Math.round(rect.height || 360));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      renderFitHudCanvas({
        ctx,
        width: cssW,
        height: cssH,
        video: videoEl,
        mirrorVideo: mirrorVid,
        landmarks,
        metrics: activeMetrics,
        targetRanges,
        schematicBike,
        frontResult: activeFrontResult,
        isFrontView,
        toggles,
      });
      ctx.restore();
    },
    [activeMetrics, targetRanges, activeFrontResult, isFrontView, toggles]
  );

  // Keep latest render/camera/profile state in refs so the Live Camera RAF loop
  // never tears down or wipes BikeFitLiveAnalyzer on UI commits or profile tweaks.
  const drawHudRef = useRef(drawHud);
  const cameraMirroredRef = useRef(cameraMirrored);
  const cameraIsFrontViewRef = useRef(cameraIsFrontView);
  const bikeFitProfileRef = useRef(bikeFitProfile);
  const shoulderWidthCmRef = useRef(store.riderProfile.shoulderWidthCm);

  useEffect(() => {
    drawHudRef.current = drawHud;
  }, [drawHud]);

  useEffect(() => {
    cameraMirroredRef.current = cameraMirrored;
  }, [cameraMirrored]);

  useEffect(() => {
    cameraIsFrontViewRef.current = cameraIsFrontView;
    liveFrontBufferRef.current = [];
  }, [cameraIsFrontView]);

  useEffect(() => {
    bikeFitProfileRef.current = bikeFitProfile;
    liveAnalyzerRef.current?.updateProfile(bikeFitProfile);
  }, [bikeFitProfile]);

  useEffect(() => {
    shoulderWidthCmRef.current = store.riderProfile.shoulderWidthCm;
  }, [store.riderProfile.shoulderWidthCm]);

  // Paused Demo Mode (or loaded non-demo session keyframe) draw + resize listener
  useEffect(() => {
    if (captureSource !== 'demo' || demoPlaying) return;

    const drawPausedDemo = (): void => {
      demoPhaseRef.current = demoPhaseDeg;
      if (loadedSession && !loadedSession.demoPresetId && loadedSession.keyframeLandmarks) {
        const key = classifyCrankPhaseKey(demoPhaseDeg);
        const kfKey: 'tdc' | 'front3' | 'bdc' =
          key === 'tdc' ? 'tdc' : key === 'front3' ? 'front3' : 'bdc';
        const kf = loadedSession.keyframeLandmarks[kfKey] ?? loadedSession.keyframeLandmarks.bdc;
        drawHud(kf, null, null, false);
        return;
      }

      const meta = getDemoPresetMeta(demoPresetId);
      const cadence = meta.defaultCadenceRpm;
      const fakeTimeMs = (demoPhaseDeg / 360) * (60000 / cadence);
      const frame = generateBikeFitDemoFrame(demoPresetId, fakeTimeMs, {
        cadenceRpm: cadence,
        frontVariant,
      });
      const bike = getDemoSchematicBike(demoPresetId, fakeTimeMs, {
        cadenceRpm: cadence,
      });
      drawHud(frame.landmarks, bike, null, false);
    };

    drawPausedDemo();
    window.addEventListener('resize', drawPausedDemo);
    return () => {
      window.removeEventListener('resize', drawPausedDemo);
    };
  }, [captureSource, demoPresetId, frontVariant, demoPlaying, demoPhaseDeg, loadedSession, drawHud]);

  // Playing Demo Mode 60 fps animation loop (pure canvas draw + throttled UI phase pill updates)
  useEffect(() => {
    if (captureSource !== 'demo' || !demoPlaying) return;

    const meta = getDemoPresetMeta(demoPresetId);
    const cadence = meta.defaultCadenceRpm;
    const degPerMs = (cadence / 60) * 0.36;
    let rafId = 0;
    let lastTs = performance.now();
    let lastUiSyncTs = 0;

    const loop = (now: number): void => {
      const dt = Math.min(now - lastTs, 80);
      lastTs = now;
      demoPhaseRef.current = (demoPhaseRef.current + dt * degPerMs) % 360;

      const fakeTimeMs = (demoPhaseRef.current / 360) * (60000 / cadence);
      const frame = generateBikeFitDemoFrame(demoPresetId, fakeTimeMs, {
        cadenceRpm: cadence,
        frontVariant,
      });
      const bike = getDemoSchematicBike(demoPresetId, fakeTimeMs, {
        cadenceRpm: cadence,
      });
      drawHud(frame.landmarks, bike, null, false);

      if (now - lastUiSyncTs >= 90) {
        lastUiSyncTs = now;
        setDemoPhaseDeg(Math.round(demoPhaseRef.current));
      }

      rafId = window.requestAnimationFrame(loop);
    };

    rafId = window.requestAnimationFrame(loop);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [captureSource, demoPresetId, frontVariant, demoPlaying, drawHud]);

  // Live Camera RAF pose loop (strictly lifecycle-scoped so multi-rev buffer persists)
  useEffect(() => {
    if (captureSource !== 'camera' || !cameraRunning) return;

    let cancelled = false;
    let rafId = 0;
    let lastUiCommit = 0;

    const runLoop = async (): Promise<void> => {
      const loaderRes = await loadPoseLandmarker({
        quality: store.preferences.poseModelQuality,
        runningMode: 'VIDEO',
        outputSegmentationMasks: false,
      });

      if (cancelled || !isMountedRef.current) return;

      if (loaderRes.status === 'demo' || !loaderRes.instance) {
        setCameraFallbackMsg(
          loaderRes.error ??
            'On-device Pose Landmarker could not initialize on this device — switching to Demo Mode or Video Upload is available below.'
        );
        return;
      }

      const landmarker = loaderRes.instance;
      const analyzer = new BikeFitLiveAnalyzer(bikeFitProfileRef.current, {
        cameraSide: store.preferences.cameraSide,
        smoothingMode: store.preferences.smoothingMode,
      });
      liveAnalyzerRef.current = analyzer;
      liveFrontBufferRef.current = [];

      const step = (now: number): void => {
        if (cancelled || !isMountedRef.current) return;
        const video = videoRef.current;
        if (video && video.readyState >= 2 && video.videoWidth > 0) {
          const detectTsMs = sharedPoseDetectClock.next(now);
          const mirrored = cameraMirroredRef.current;
          let rawLandmarks: Landmark2D[] | null = null;
          try {
            const result = landmarker.detectForVideo(video, detectTsMs);
            if (result.landmarks && result.landmarks.length > 0) {
              rawLandmarks = result.landmarks[0].map((lm) => ({
                x: mirrored ? 1 - lm.x : lm.x,
                y: lm.y,
                z: lm.z,
                visibility: lm.visibility ?? 0.85,
              }));
            }
            if (typeof result.close === 'function') {
              result.close();
            }
          } catch {
            // Skip transient frame error safely
          }

          if (rawLandmarks) {
            const poseFrame: PoseFrame = {
              timestampMs: detectTsMs,
              frameWidth: video.videoWidth,
              frameHeight: video.videoHeight,
              landmarks: rawLandmarks,
              source: 'camera',
            };

            if (cameraIsFrontViewRef.current) {
              liveFrontBufferRef.current.push(poseFrame);
              if (liveFrontBufferRef.current.length > 180) {
                liveFrontBufferRef.current.shift();
              }
              drawHudRef.current(rawLandmarks, null, video, mirrored);
              if (now - lastUiCommit >= 450 && liveFrontBufferRef.current.length >= 12) {
                lastUiCommit = now;
                const currentProfile = bikeFitProfileRef.current;
                const fr = analyzeFrontViewKneeTracking(liveFrontBufferRef.current, {
                  crankLengthMm: currentProfile.crankLengthMm,
                  riderHeightCm: currentProfile.riderHeightCm,
                  shoulderWidthCm: shoulderWidthCmRef.current,
                });
                if (fr) setLiveFrontResult(fr);
              }
            } else {
              const snap = analyzer.pushFrame(poseFrame);
              drawHudRef.current(snap.displayLandmarks, null, video, mirrored);
              if (now - lastUiCommit >= 250) {
                lastUiCommit = now;
                setLivePhaseKey(snap.phaseKey);
                if (snap.analysis) {
                  setLiveAnalysis(snap.analysis);
                }
              }
            }
          } else {
            drawHudRef.current(null, null, video, mirrored);
          }
        }
        rafId = window.requestAnimationFrame(step);
      };

      rafId = window.requestAnimationFrame(step);
    };

    void runLoop();

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [
    captureSource,
    cameraRunning,
    store.preferences.poseModelQuality,
    store.preferences.cameraSide,
    store.preferences.smoothingMode,
  ]);

  // Idle Live Camera draw (shows loaded non-demo keyframe or clean telemetry grid) + resize listener
  useEffect(() => {
    if (captureSource !== 'camera' || cameraRunning) return;

    const drawIdleCamera = (): void => {
      if (loadedSession && !loadedSession.demoPresetId && loadedSession.keyframeLandmarks) {
        drawHud(loadedSession.keyframeLandmarks.bdc, null, null, false);
        return;
      }
      drawHud(null, null, null, false);
    };

    drawIdleCamera();
    window.addEventListener('resize', drawIdleCamera);
    return () => {
      window.removeEventListener('resize', drawIdleCamera);
    };
  }, [captureSource, cameraRunning, loadedSession, drawHud]);

  // Uploaded Video paused/scrub draw + resize listener
  useEffect(() => {
    if (captureSource !== 'video' || videoPlaying) return;

    const drawPausedVideo = (): void => {
      if (loadedSession && !loadedSession.demoPresetId && loadedSession.keyframeLandmarks) {
        drawHud(loadedSession.keyframeLandmarks.bdc, null, null, false);
        return;
      }

      if (videoFrames.length === 0) {
        drawHud(null, null, videoRef.current, false);
        return;
      }

      const frameIdx = clamp(videoScrubIdx, 0, videoFrames.length - 1);
      const frame = videoFrames[frameIdx];
      const video = videoRef.current;

      if (video && video.readyState >= 1) {
        const targetSec = frame.timestampMs / 1000;
        if (Math.abs(video.currentTime - targetSec) > 0.04) {
          video.currentTime = targetSec;
        }
      }
      drawHud(frame.landmarks, null, video, false);
    };

    drawPausedVideo();
    window.addEventListener('resize', drawPausedVideo);
    return () => {
      window.removeEventListener('resize', drawPausedVideo);
    };
  }, [captureSource, videoFrames, videoScrubIdx, videoPlaying, loadedSession, drawHud]);

  // Uploaded Video playback loop
  useEffect(() => {
    if (captureSource !== 'video' || !videoPlaying || videoFrames.length === 0) return;

    const timer = window.setInterval(() => {
      setVideoScrubIdx((prev) => {
        const nextIdx = (prev + 1) % videoFrames.length;
        const nextFrame = videoFrames[nextIdx];
        const video = videoRef.current;
        if (video && video.readyState >= 1) {
          video.currentTime = nextFrame.timestampMs / 1000;
        }
        drawHud(nextFrame.landmarks, null, video, false);
        return nextIdx;
      });
    }, 66);

    return () => {
      window.clearInterval(timer);
    };
  }, [captureSource, videoFrames, videoPlaying, drawHud]);

  // Profile update handlers
  const handleChangeBikeType = (bikeType: BikeType): void => {
    setLoadedSession(null);
    onUpdateStore((prev) => ({
      ...prev,
      riderProfile: { ...prev.riderProfile, preferredBikeType: bikeType },
    }));
  };

  const handleChangeFitGoal = (fitGoal: FitGoal): void => {
    setLoadedSession(null);
    onUpdateStore((prev) => ({
      ...prev,
      riderProfile: { ...prev.riderProfile, fitGoal },
    }));
  };

  const handleChangeCrankLength = (crankLengthMm: number): void => {
    setLoadedSession(null);
    onUpdateStore((prev) => ({
      ...prev,
      riderProfile: { ...prev.riderProfile, crankLengthMm },
    }));
  };

  const handleChangeHeight = (heightCm: number): void => {
    onUpdateStore((prev) => ({
      ...prev,
      riderProfile: { ...prev.riderProfile, heightCm },
    }));
  };

  const handleChangeInseam = (inseamCm: number): void => {
    onUpdateStore((prev) => ({
      ...prev,
      riderProfile: { ...prev.riderProfile, inseamCm },
    }));
  };

  const handleChangeOverallMobility = (score: number): void => {
    onUpdateStore((prev) => setManualMobility(prev, score));
  };

  const handleChangeDomainMobility = (
    domain: 'hamstringScore' | 'hipFlexionScore' | 'ankleDorsiScore' | 'thoracicShoulderScore',
    score: number
  ): void => {
    onUpdateStore((prev) =>
      setManualMobility(prev, prev.riderProfile.mobility.overallScore, { [domain]: score })
    );
  };

  // Source switching
  const stopActiveCamera = (): void => {
    cameraRequestIdRef.current += 1;
    stopCameraStream(streamRef.current, videoRef.current);
    streamRef.current = null;
    setCameraRunning(false);
    setCameraLoading(false);
  };

  const handleSelectSource = (next: CaptureSource): void => {
    if (next !== 'camera' && (cameraRunning || cameraLoading)) {
      stopActiveCamera();
    }
    if (next !== 'video') {
      videoAbortRef.current = true;
      setVideoPlaying(false);
      setVideoAnalyzing(false);
    }
    setLoadedSession(null);
    setCaptureSource(next);
  };

  const handleSelectDemoPreset = (presetId: BikeFitDemoPresetId): void => {
    setLoadedSession(null);
    setDemoPresetId(presetId);
    const meta = getDemoPresetMeta(presetId);
    onUpdateStore((prev) => ({
      ...prev,
      riderProfile: {
        ...prev.riderProfile,
        preferredBikeType: meta.bikeType,
        fitGoal: meta.fitGoal,
        crankLengthMm: meta.crankLengthMm,
      },
    }));
  };

  // Camera handlers (guarded against unmount, stale request races, and attach rejections)
  const handleStartCamera = async (): Promise<void> => {
    const reqId = ++cameraRequestIdRef.current;
    setCameraLoading(true);
    setCameraFallbackMsg(null);
    const outcome = await startCameraStream({ facingMode: cameraFacing });

    if (!isMountedRef.current || cameraRequestIdRef.current !== reqId) {
      if (outcome.ok) {
        stopCameraStream(outcome.stream);
      }
      return;
    }

    setCameraLoading(false);

    if (!outcome.ok) {
      setCameraFallbackMsg(outcome.error.userMessage);
      onNotify(outcome.error.userMessage, 'warning');
      return;
    }

    streamRef.current = outcome.stream;
    setCameraMirrored(outcome.shouldMirror);
    if (videoRef.current) {
      try {
        await attachStreamToVideo(videoRef.current, outcome.stream);
      } catch {
        stopCameraStream(outcome.stream, videoRef.current);
        streamRef.current = null;
        if (!isMountedRef.current || cameraRequestIdRef.current !== reqId) return;
        setCameraRunning(false);
        setCameraFallbackMsg(
          'Could not start camera video playback in this browser. Try starting again or switch to Demo Mode.'
        );
        return;
      }

      if (!isMountedRef.current || cameraRequestIdRef.current !== reqId) {
        stopCameraStream(outcome.stream, videoRef.current);
        streamRef.current = null;
        return;
      }
    }

    setCameraRunning(true);
    onNotify('Camera started — pedal 3–5 revolutions for 4-phase analysis.', 'info');
  };

  const handleFlipCamera = async (): Promise<void> => {
    if (!cameraRunning) {
      const next: CameraFacingMode = cameraFacing === 'environment' ? 'user' : 'environment';
      setCameraFacing(next);
      setCameraMirrored(shouldMirrorCamera(next));
      return;
    }
    const reqId = ++cameraRequestIdRef.current;
    setCameraLoading(true);
    const outcome = await toggleCameraFacing(streamRef.current, cameraFacing);

    if (!isMountedRef.current || cameraRequestIdRef.current !== reqId) {
      if (outcome.ok) {
        stopCameraStream(outcome.stream);
      }
      return;
    }

    setCameraLoading(false);
    if (!outcome.ok) {
      streamRef.current = null;
      setCameraRunning(false);
      setCameraFallbackMsg(outcome.error.userMessage);
      return;
    }

    streamRef.current = outcome.stream;
    setCameraFacing(outcome.facingMode);
    setCameraMirrored(outcome.shouldMirror);
    if (videoRef.current) {
      try {
        await attachStreamToVideo(videoRef.current, outcome.stream);
      } catch {
        stopCameraStream(outcome.stream, videoRef.current);
        streamRef.current = null;
        if (!isMountedRef.current || cameraRequestIdRef.current !== reqId) return;
        setCameraRunning(false);
        setCameraFallbackMsg(
          'Could not attach switched camera lens. Try restarting the live camera or switch to Demo Mode.'
        );
        return;
      }

      if (!isMountedRef.current || cameraRequestIdRef.current !== reqId) {
        stopCameraStream(outcome.stream, videoRef.current);
        streamRef.current = null;
      }
    }
  };

  // Video upload & frame-by-frame MediaPipe analysis
  const handleVideoFileSelected = (file: File): void => {
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    const nextUrl = URL.createObjectURL(file);
    setVideoUrl(nextUrl);
    setVideoFileName(file.name);
    setVideoFrames([]);
    setVideoAnalysis(null);
    setVideoScrubIdx(0);
    setVideoPlaying(false);
    setVideoFallbackMsg(null);
    setLoadedSession(null);

    if (videoRef.current) {
      videoRef.current.srcObject = null;
      videoRef.current.src = nextUrl;
      videoRef.current.load();
    }
  };

  const handleAnalyzeVideo = async (): Promise<void> => {
    const video = videoRef.current;
    if (!video || !videoUrl) return;

    videoAbortRef.current = false;
    setVideoAnalyzing(true);
    setVideoProgressPct(0);
    setVideoFallbackMsg(null);
    setVideoPlaying(false);

    const loaderRes = await loadPoseLandmarker({
      quality: store.preferences.poseModelQuality,
      runningMode: 'VIDEO',
      outputSegmentationMasks: false,
    });

    if (!isMountedRef.current) return;

    if (loaderRes.status === 'demo' || !loaderRes.instance) {
      setVideoAnalyzing(false);
      const msg =
        loaderRes.error ??
        'MediaPipe Pose Landmarker is unavailable offline/headless. Switch to Demo Mode to explore full 4-phase analysis.';
      setVideoFallbackMsg(msg);
      onNotify(msg, 'warning');
      return;
    }

    if (video.readyState < 1) {
      await new Promise<void>((resolve) => {
        video.addEventListener('loadedmetadata', () => resolve(), { once: true });
        window.setTimeout(resolve, 2500);
      });
    }

    if (!isMountedRef.current) return;

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (duration <= 0) {
      setVideoAnalyzing(false);
      setVideoFallbackMsg('Could not read video duration. Try an MP4 or WebM trainer clip.');
      return;
    }

    const landmarker = loaderRes.instance;
    const sampleFps = 18;
    const analyzeDur = Math.min(duration, 10);
    const startSec = duration > 10 ? (duration - 10) / 2 : 0;
    const spanSec = Math.max(analyzeDur - 0.05, 0.05);
    const totalSamples = clamp(Math.floor(analyzeDur * sampleFps), 12, 180);
    const extracted: PoseFrame[] = [];

    for (let i = 0; i < totalSamples; i += 1) {
      if (videoAbortRef.current || !isMountedRef.current) break;
      const targetSec = startSec + (i / Math.max(totalSamples - 1, 1)) * spanSec;
      await waitForVideoSeek(video, targetSec);
      if (videoAbortRef.current || !isMountedRef.current) break;

      const detectTsMs = sharedPoseDetectClock.next();
      const mediaTsMs = Math.round(targetSec * 1000);
      try {
        const res = landmarker.detectForVideo(video, detectTsMs);
        if (res.landmarks && res.landmarks.length > 0) {
          extracted.push({
            timestampMs: mediaTsMs,
            frameWidth: video.videoWidth || 1280,
            frameHeight: video.videoHeight || 720,
            landmarks: res.landmarks[0].map((lm) => ({
              x: lm.x,
              y: lm.y,
              z: lm.z,
              visibility: lm.visibility ?? 0.85,
            })),
            source: 'video',
          });
        }
        if (typeof res.close === 'function') {
          res.close();
        }
      } catch {
        // Continue past malformed frame
      }
      if (isMountedRef.current) {
        setVideoProgressPct(Math.round(((i + 1) / totalSamples) * 100));
      }
    }

    if (!isMountedRef.current) return;

    setVideoAnalyzing(false);
    if (videoAbortRef.current) {
      onNotify('Video analysis canceled.', 'info');
      return;
    }

    setVideoFrames(extracted);
    const result = analyzeBikeFitSequence(extracted, bikeFitProfileRef.current, {
      cameraSide: store.preferences.cameraSide,
      trimEdgeSec: 0.4,
    });

    if (!result) {
      setVideoFallbackMsg(
        'Not enough full-body cycling frames detected. Ensure side view shows head, hip, knee, and foot clearly.'
      );
      return;
    }

    setVideoAnalysis(result);
    setVideoScrubIdx(result.keyframeIndices.bdc);
    onNotify(
      `Analyzed ${result.revolutionsAnalyzed} revolutions (${Math.round(result.cadenceRpm)} RPM).`,
      'success'
    );
  };

  // Session History & Gym Mirror Sync handlers
  const handleSaveSession = (name: string): void => {
    const id = makeSessionId();
    const thumbnail = captureCanvasThumbnail(canvasRef.current);
    const session: BikeFitSession = {
      id,
      name,
      createdAt: new Date().toISOString(),
      profile: {
        ...bikeFitProfile,
        mobility: { ...bikeFitProfile.mobility },
      },
      captureSource,
      demoPresetId: captureSource === 'demo' ? demoPresetId : undefined,
      revolutionsAnalyzed: activeRevs,
      cadenceRpm: activeCadence,
      metrics: activeMetrics,
      targetRanges,
      recommendations: evaluation.recommendations,
      crankInsight: evaluation.crankInsight.message,
      overallScore: evaluation.overallScore,
      keyframeDataUrl: thumbnail,
      keyframeLandmarks: activeKeyframes,
    };

    onUpdateStore((prev) => ({
      ...prev,
      bikeFitSessions: [...prev.bikeFitSessions, session],
    }));
    onNotify(`Saved bike fit "${name}".`, 'success');
  };

  const handleLoadSession = (session: BikeFitSession): void => {
    if (cameraRunning || cameraLoading) {
      stopActiveCamera();
    }
    if (session.demoPresetId) {
      setCaptureSource('demo');
      setDemoPresetId(session.demoPresetId);
    } else if (session.keyframeLandmarks) {
      setDemoPlaying(false);
      setVideoPlaying(false);
    }
    setLoadedSession(session);
    onUpdateStore((prev) => ({
      ...prev,
      riderProfile: {
        ...prev.riderProfile,
        preferredBikeType: session.profile.bikeType,
        fitGoal: session.profile.fitGoal,
        crankLengthMm: session.profile.crankLengthMm,
        heightCm: session.profile.riderHeightCm,
        inseamCm: session.profile.inseamCm,
      },
    }));
    onNotify(`Loaded fit session "${session.name}".`, 'info');
  };

  const handleDeleteSession = (sessionId: string): void => {
    if (loadedSession?.id === sessionId) {
      setLoadedSession(null);
    }
    onUpdateStore((prev) => ({
      ...prev,
      bikeFitSessions: prev.bikeFitSessions.filter((s) => s.id !== sessionId),
    }));
    onNotify('Deleted saved fit session.', 'info');
  };

  const handleSendAnglesToGym = (): void => {
    const gymProfile = buildGymBikeAngleProfile({
      id: loadedSession
        ? loadedSession.id
        : `fit_${bikeFitProfile.bikeType}_${bikeFitProfile.fitGoal}`,
      sourceSessionId: loadedSession?.id,
      label: loadedSession ? loadedSession.name : defaultSessionName,
      profile: bikeFitProfile,
      targets: targetRanges,
      measuredShinAngleDeg: activeMetrics.shinAngle3OClockDeg,
    });

    onUpdateStore((prev) => upsertGymBikeTarget(prev, gymProfile, true));
    setLastSentMirrorTargetId(gymProfile.id);
    onNotify(`Sent "${gymProfile.label}" angles to Gym Bike-Angle Mirror.`, 'success');
  };

  const handleOpenGymMirror = (mirrorTargetId: string): void => {
    onNavigateTab('gym', { subMode: 'mirror', mirrorTargetId });
  };

  const videoPhaseKey = useMemo<BikeFitPhaseKey>(() => {
    if (captureSource !== 'video' || !videoAnalysis || videoFrames.length === 0) {
      return 'bdc';
    }
    const idx = clamp(videoScrubIdx, 0, videoFrames.length - 1);
    const frame = videoFrames[idx];
    const sideIdx = getSideIndices(videoAnalysis.metrics.activeSide);
    const foot = frame.landmarks[sideIdx.footIndex];
    const ankle = frame.landmarks[sideIdx.ankle];
    const proxy =
      foot && Number.isFinite(foot.x) && Number.isFinite(foot.y) && foot.visibility >= 0.45
        ? foot
        : ankle && Number.isFinite(ankle.x) && Number.isFinite(ankle.y)
          ? ankle
          : null;
    if (!proxy) return 'bdc';
    const cx = videoAnalysis.metrics.crankCenterNorm.x * frame.frameWidth;
    const cy = videoAnalysis.metrics.crankCenterNorm.y * frame.frameHeight;
    const px = proxy.x * frame.frameWidth;
    const py = proxy.y * frame.frameHeight;
    const dxFwd = (px - cx) * videoAnalysis.metrics.facingDir;
    const dyUp = -(py - cy);
    const deg = ((Math.atan2(dxFwd, dyUp) * 180) / Math.PI + 360) % 360;
    return classifyCrankPhaseKey(deg);
  }, [captureSource, videoAnalysis, videoFrames, videoScrubIdx]);

  const activePhaseKey: BikeFitPhaseKey =
    captureSource === 'camera'
      ? livePhaseKey
      : captureSource === 'video'
        ? videoPhaseKey
        : classifyCrankPhaseKey(demoPhaseDeg);

  return (
    <div data-testid="bikefit-view" className="space-y-5 min-w-0">
      {/* Page Header */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[#38BDF8]/15 border border-[#38BDF8]/35 flex items-center justify-center shrink-0">
            <Bike className="w-5 h-5 text-[#38BDF8]" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold text-[#F8FAFC] tracking-tight truncate">
              Dynamic Bike Fit
            </h1>
            <p className="text-xs sm:text-sm text-[#94A3B8]">
              4-phase pedal-stroke kinematics, priority adjustments &amp; gym angle sync
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-mono-num text-xs font-bold px-3 py-1.5 rounded-xl bg-[#121821] border border-[#263449] text-[#F8FAFC]">
            Fit Score{' '}
            <span
              className={
                evaluation.overallScore >= 80
                  ? 'text-[#22C55E]'
                  : evaluation.overallScore >= 55
                    ? 'text-[#F59E0B]'
                    : 'text-[#EF4444]'
              }
            >
              {evaluation.overallScore}/100
            </span>
          </span>
          <button
            type="button"
            onClick={handleSendAnglesToGym}
            className="min-h-[44px] px-3 py-1.5 rounded-xl bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 text-[#38BDF8] border border-[#38BDF8]/40 text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
          >
            <Dumbbell className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Send to Gym</span>
          </button>
        </div>
      </header>

      {/* 1. Rider Profile & Mobility Integration */}
      <RiderProfileBar
        profile={bikeFitProfile}
        onChangeBikeType={handleChangeBikeType}
        onChangeFitGoal={handleChangeFitGoal}
        onChangeCrankLength={handleChangeCrankLength}
        onChangeHeight={handleChangeHeight}
        onChangeInseam={handleChangeInseam}
        onChangeOverallMobility={handleChangeOverallMobility}
        onChangeDomainMobility={handleChangeDomainMobility}
        onOpenMobilityDrills={() => onNavigateTab('gym', { subMode: 'mobility' })}
      />

      {/* 2. Capture HUD & Canvas */}
      <FitCaptureHud
        captureSource={captureSource}
        onSelectSource={handleSelectSource}
        demoPresetId={demoPresetId}
        onSelectDemoPreset={handleSelectDemoPreset}
        frontVariant={frontVariant}
        onSelectFrontVariant={setFrontVariant}
        isFrontView={isFrontView}
        onToggleCameraViewAxis={setCameraIsFrontView}
        demoPlaying={demoPlaying}
        onToggleDemoPlaying={() => setDemoPlaying((p) => !p)}
        demoPhaseDeg={demoPhaseDeg}
        onScrubDemoPhase={(deg) => {
          setDemoPlaying(false);
          setDemoPhaseDeg(deg);
        }}
        onFreezePhase={(deg) => {
          setDemoPlaying(false);
          setDemoPhaseDeg(deg);
        }}
        cameraRunning={cameraRunning}
        cameraLoading={cameraLoading}
        cameraFacing={cameraFacing}
        cameraMirrored={cameraMirrored}
        cameraFallbackMsg={cameraFallbackMsg}
        onStartCamera={() => void handleStartCamera()}
        onStopCamera={stopActiveCamera}
        onFlipCamera={() => void handleFlipCamera()}
        onToggleMirror={() => setCameraMirrored((m) => !m)}
        videoFileName={videoFileName}
        videoHasUrl={videoUrl !== null}
        videoAnalyzing={videoAnalyzing}
        videoProgressPct={videoProgressPct}
        videoFrameCount={videoFrames.length}
        videoScrubIdx={videoScrubIdx}
        videoPlaying={videoPlaying}
        videoFallbackMsg={videoFallbackMsg}
        onVideoFileSelected={handleVideoFileSelected}
        onAnalyzeVideo={() => void handleAnalyzeVideo()}
        onCancelVideoAnalysis={() => {
          videoAbortRef.current = true;
        }}
        onToggleVideoPlaying={() => setVideoPlaying((p) => !p)}
        onScrubVideoFrame={(i) => {
          setVideoPlaying(false);
          setVideoScrubIdx(i);
        }}
        canvasRef={canvasRef}
        videoRef={videoRef}
        activePhaseKey={activePhaseKey}
        cadenceRpm={activeCadence}
        revolutionsAnalyzed={activeRevs}
        confidence={activeMetrics.confidence}
        frontResult={activeFrontResult}
        toggles={toggles}
        onToggleOverlay={(key) =>
          setToggles((prev) => ({
            ...prev,
            [key]: !prev[key],
          }))
        }
      />

      {/* 3. Priority 1–4 Recommended Adjustments + Crank-Length Insight */}
      <AdjustmentsPanel
        recommendations={evaluation.recommendations}
        crankInsight={evaluation.crankInsight}
        overallScore={evaluation.overallScore}
        inRangeCount={evaluation.inRangeCount}
        priority1Blocked={evaluation.priority1Blocked}
        metrics={activeMetrics}
        onPreviewCrankLength={(mm) => {
          handleChangeCrankLength(mm);
          onNotify(`Updated crank length to ${mm} mm to preview target ranges.`, 'info');
        }}
      />

      {/* 4. 4-Phase Position Analysis, Stability & CoM */}
      <PhaseAnalysisSection
        metrics={activeMetrics}
        targetRanges={targetRanges}
        crankInsight={evaluation.crankInsight}
      />

      {/* 5. Saved Sessions & Gym Mirror Sync */}
      <SessionHistoryPanel
        sessions={store.bikeFitSessions}
        activeLoadedSessionId={loadedSession?.id ?? null}
        defaultSessionName={defaultSessionName}
        targetRanges={targetRanges}
        lastSentMirrorTargetId={lastSentMirrorTargetId}
        onSaveSession={handleSaveSession}
        onLoadSession={handleLoadSession}
        onDeleteSession={handleDeleteSession}
        onSendAnglesToGym={handleSendAnglesToGym}
        onOpenGymMirror={handleOpenGymMirror}
      />

      {/* 6. Before / After Session Compare */}
      <SessionCompareOverlay
        sessions={store.bikeFitSessions}
        currentLiveSession={currentLiveSession}
      />
    </div>
  );
}
