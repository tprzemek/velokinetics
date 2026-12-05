import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  Activity,
  AlertTriangle,
  Camera,
  FlipHorizontal2,
  Pause,
  Play,
  RefreshCw,
  Sliders,
  Upload,
} from 'lucide-react';
import type {
  AeroSideResult,
  BikeFitSession,
  BikeType,
  Landmark2D,
  PoseFrame,
  RiderProfile,
  ToastTone,
} from '../../types/biomechanics';
import type { FrontMaskInput } from '../../engine/aeroSegmentation';
import { analyzeSideAeroPosture, getLatestBikeFitSession } from '../../engine/aeroSidePosture';
import {
  type AeroSideDemoPresetId,
  DEMO_SIDE_HEIGHT,
  DEMO_SIDE_WIDTH,
  generateSideAeroDemo,
  renderSideDemoBackdrop,
  SIDE_DEMO_PRESETS,
} from '../../engine/aeroDemo';
import {
  clamp,
  detectActiveSide,
  detectFacingDir,
  getSideIndices,
  POSE_LANDMARKS,
  toPixelPoint,
} from '../../engine/geometry';
import {
  extractSegmenterConfidenceMask,
  loadImageSegmenter,
  loadPoseLandmarker,
  MonotonicTimestampClock,
} from '../../vision/mediapipeLoader';
import {
  attachStreamToVideo,
  type CameraFacingMode,
  shouldMirrorCamera,
  startCameraStream,
  stopCameraStream,
  toggleCameraFacing,
} from '../../vision/cameraStream';
import { HipGuardrailBanner } from './HipGuardrailBanner';

// Module-level monotonic clock so MediaPipe singleton timestamps never regress across remounts
const sidePoseClock = new MonotonicTimestampClock();

type SideSourceMode = 'demo' | 'photo' | 'camera';

export interface SideAeroPanelProps {
  riderProfile: RiderProfile;
  bikeFitSessions: readonly BikeFitSession[];
  onLoadPostureToSimulator: (result: AeroSideResult) => void;
  onOpenGymMobility: () => void;
  onNotify: (message: string, tone?: ToastTone) => void;
}

function drawAnglePill(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  borderColor: string
): void {
  ctx.save();
  ctx.font = '700 11px "JetBrains Mono", monospace';
  const w = ctx.measureText(text).width + 12;
  const h = 20;
  const rx = clamp(x - w * 0.5, 6, ctx.canvas.width - w - 6);
  const ry = clamp(y - h * 0.5, 6, ctx.canvas.height - h - 6);

  ctx.fillStyle = 'rgba(11, 15, 20, 0.9)';
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.roundRect(rx, ry, w, h, 6);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#F8FAFC';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, rx + w * 0.5, ry + h * 0.5 + 0.5);
  ctx.restore();
}

export function SideAeroPanel({
  riderProfile,
  bikeFitSessions,
  onLoadPostureToSimulator,
  onOpenGymMobility,
  onNotify,
}: SideAeroPanelProps) {
  const [source, setSource] = useState<SideSourceMode>('demo');
  const [demoPresetId, setDemoPresetId] = useState<AeroSideDemoPresetId>('tt_tucked_side');
  const [customFrame, setCustomFrame] = useState<PoseFrame | null>(null);
  const [customMask, setCustomMask] = useState<FrontMaskInput | null>(null);
  const [customBikeType, setCustomBikeType] = useState<BikeType>(riderProfile.preferredBikeType);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  // Camera state
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraFrozen, setCameraFrozen] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<CameraFacingMode>('environment');
  const [mirrorCamera, setMirrorCamera] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [backdropVersion, setBackdropVersion] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const backdropCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastLivePoseMsRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);
  const cameraSessionIdRef = useRef<number>(0);
  const photoRequestIdRef = useRef<number>(0);

  const activeDemo = useMemo(() => generateSideAeroDemo(demoPresetId), [demoPresetId]);
  const activeFrame = source === 'demo' ? activeDemo.frame : customFrame;
  const activeMask = source === 'demo' ? activeDemo.segmentationMask : customMask;
  const activeBikeType = source === 'demo' ? activeDemo.bikeType : customBikeType;

  const latestFitSession = useMemo(
    () => getLatestBikeFitSession(bikeFitSessions, activeBikeType),
    [activeBikeType, bikeFitSessions]
  );

  const sideResult = useMemo<AeroSideResult | null>(() => {
    if (!activeFrame) return null;
    return analyzeSideAeroPosture(activeFrame, {
      bikeType: activeBikeType,
      riderProfile,
      metersPerPx: source === 'demo' ? activeDemo.metersPerPx : null,
      segmentationMask: activeMask,
      activeFitSession: latestFitSession,
    });
  }, [activeBikeType, activeDemo.metersPerPx, activeFrame, activeMask, latestFitSession, riderProfile, source]);

  const stopLiveCamera = (): void => {
    cameraSessionIdRef.current += 1;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    stopCameraStream(streamRef.current, videoRef.current);
    streamRef.current = null;
    if (mountedRef.current) {
      setCameraActive(false);
      setCameraFrozen(false);
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    const videoEl = videoRef.current;
    return () => {
      mountedRef.current = false;
      cameraSessionIdRef.current += 1;
      photoRequestIdRef.current += 1;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      stopCameraStream(streamRef.current, videoEl);
      streamRef.current = null;
    };
  }, []);

  // Draw side posture canvas: backdrop/photo + skeleton + airflow streamlines + angle callout pills
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = activeFrame?.frameWidth ?? DEMO_SIDE_WIDTH;
    const h = activeFrame?.frameHeight ?? DEMO_SIDE_HEIGHT;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    ctx.clearRect(0, 0, w, h);

    if (source === 'demo') {
      renderSideDemoBackdrop(ctx, w, h, activeBikeType);
    } else if (backdropCanvasRef.current) {
      ctx.save();
      if (source === 'camera' && mirrorCamera) {
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(backdropCanvasRef.current, 0, 0, w, h);
      ctx.restore();
      ctx.fillStyle = 'rgba(11, 15, 20, 0.35)';
      ctx.fillRect(0, 0, w, h);
    } else {
      ctx.fillStyle = '#0B0F14';
      ctx.fillRect(0, 0, w, h);
    }

    if (!activeFrame || !sideResult) return;

    const lm = activeFrame.landmarks;
    const side = detectActiveSide(lm);
    const facing = detectFacingDir(lm, side);
    const visualFacing = source === 'camera' && mirrorCamera ? -facing : facing;
    const idx = getSideIndices(side);

    const pt = (index: number) => {
      const p = lm[index];
      if (!p) return null;
      const raw = toPixelPoint(p, w, h);
      if (source === 'camera' && mirrorCamera) {
        return { x: w - raw.x, y: raw.y };
      }
      return raw;
    };

    const ear = pt(idx.ear) ?? pt(POSE_LANDMARKS.NOSE);
    const sh = pt(idx.shoulder);
    const el = pt(idx.elbow);
    const wr = pt(idx.wrist);
    const hip = pt(idx.hip);
    const knee = pt(idx.knee);
    const ankle = pt(idx.ankle);

    if (!sh || !hip) return;

    const guardrailColor =
      sideResult.guardrail.status === 'violation'
        ? '#EF4444'
        : sideResult.guardrail.status === 'caution'
          ? '#F59E0B'
          : '#22C55E';

    const tuckColor =
      sideResult.headTuckScore >= 75
        ? '#22C55E'
        : sideResult.headTuckScore >= 50
          ? '#F59E0B'
          : '#EF4444';

    // 1. Airflow streamlines sweeping over head and upper back
    if (ear) {
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.38)';
      ctx.setLineDash([7, 5]);
      ctx.lineWidth = 1.6;
      const startX = visualFacing > 0 ? w - 18 : 18;
      const endX = visualFacing > 0 ? 18 : w - 18;

      for (const offset of [-18, -32, -46]) {
        ctx.beginPath();
        ctx.moveTo(startX, ear.y + offset);
        ctx.bezierCurveTo(
          ear.x + visualFacing * 55,
          ear.y + offset - 4,
          sh.x,
          Math.min(ear.y, sh.y) + offset - 6,
          endX,
          hip.y + offset - 10
        );
        ctx.stroke();
      }

      // Turbulent air-pocket curl behind neck if head is high
      if (sideResult.headTuckScore < 50) {
        ctx.strokeStyle = '#F59E0B';
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 2;
        const pocketX = (ear.x + sh.x) * 0.5 - visualFacing * 14;
        const pocketY = (ear.y + sh.y) * 0.5;
        ctx.beginPath();
        ctx.arc(pocketX, pocketY, 12, 0, Math.PI * 1.6);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2. Horizontal reference lines at hip (back angle) and elbow (forearm tilt)
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(hip.x, hip.y);
    ctx.lineTo(hip.x + visualFacing * 115, hip.y);
    ctx.stroke();

    if (el) {
      ctx.beginPath();
      ctx.moveTo(el.x, el.y);
      ctx.lineTo(el.x + visualFacing * 75, el.y);
      ctx.stroke();
    }
    ctx.restore();

    // 3. Skeleton Segments
    const drawSeg = (
      a: { x: number; y: number } | null,
      b: { x: number; y: number } | null,
      color: string,
      widthPx = 4.5
    ) => {
      if (!a || !b) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = widthPx;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.restore();
    };

    drawSeg(hip, knee, guardrailColor, 5);
    drawSeg(knee, ankle, '#64748B', 4.5);
    drawSeg(hip, sh, '#38BDF8', 5.5);
    drawSeg(sh, ear, tuckColor, 4);
    drawSeg(sh, el, '#38BDF8', 4.5);
    drawSeg(el, wr, sideResult.uciForearmAdvisory ? '#F59E0B' : '#22C55E', 4.5);

    // Joint circles
    for (const [joint, color] of [
      [hip, guardrailColor],
      [sh, '#38BDF8'],
      [el, '#38BDF8'],
      [wr, sideResult.uciForearmAdvisory ? '#F59E0B' : '#22C55E'],
      [ear, tuckColor],
      [knee, guardrailColor],
      [ankle, '#94A3B8'],
    ] as const) {
      if (!joint) continue;
      ctx.beginPath();
      ctx.arc(joint.x, joint.y, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#0B0F14';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = color;
      ctx.stroke();
    }

    // 4. On-canvas angle & gap callout pills
    drawAnglePill(
      ctx,
      `Back ${sideResult.backAngleDeg.toFixed(1)}°`,
      (hip.x + sh.x) * 0.5,
      (hip.y + sh.y) * 0.5 - 24,
      '#38BDF8'
    );
    drawAnglePill(
      ctx,
      `Hip ${sideResult.guardrail.predictedClosedHipDeg.toFixed(0)}°`,
      hip.x - visualFacing * 44,
      hip.y + 8,
      guardrailColor
    );
    if (el && wr) {
      drawAnglePill(
        ctx,
        `Arm ${sideResult.forearmTiltDeg >= 0 ? '+' : ''}${sideResult.forearmTiltDeg.toFixed(1)}°`,
        (el.x + wr.x) * 0.5,
        (el.y + wr.y) * 0.5 + 22,
        sideResult.uciForearmAdvisory ? '#F59E0B' : '#22C55E'
      );
    }
    if (ear) {
      drawAnglePill(
        ctx,
        `Gap +${sideResult.headAboveShoulderCm.toFixed(1)} cm`,
        ear.x + visualFacing * 12,
        ear.y - 22,
        tuckColor
      );
    }
  }, [activeBikeType, activeFrame, backdropVersion, mirrorCamera, sideResult, source]);

  const handleSelectDemoPreset = (presetId: AeroSideDemoPresetId): void => {
    photoRequestIdRef.current += 1;
    setIsProcessing(false);
    stopLiveCamera();
    setSource('demo');
    setDemoPresetId(presetId);
    setStatusNotice(null);
    setCameraError(null);
  };

  const handleSwitchSource = (next: SideSourceMode): void => {
    if (next === source) return;
    photoRequestIdRef.current += 1;
    setIsProcessing(false);
    if (next !== 'camera') stopLiveCamera();
    setCameraError(null);
    setStatusNotice(null);
    setSource(next);
  };

  const runSideStillAnalysis = async (
    imgEl: HTMLImageElement,
    srcW: number,
    srcH: number,
    requestId: number
  ): Promise<void> => {
    const isCurrentPhotoRequest = (): boolean =>
      mountedRef.current && photoRequestIdRef.current === requestId;

    if (!isCurrentPhotoRequest()) return;
    setIsProcessing(true);
    setStatusNotice(null);

    try {
      const maxDim = 640;
      const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
      const tw = Math.max(128, Math.round(srcW * scale));
      const th = Math.max(128, Math.round(srcH * scale));

      const off = document.createElement('canvas');
      off.width = tw;
      off.height = th;
      const offCtx = off.getContext('2d');
      if (!offCtx) {
        if (isCurrentPhotoRequest()) setIsProcessing(false);
        return;
      }
      offCtx.drawImage(imgEl, 0, 0, tw, th);
      if (!isCurrentPhotoRequest()) return;
      backdropCanvasRef.current = off;
      setBackdropVersion((v) => v + 1);

      const [poseRes, segRes] = await Promise.all([
        loadPoseLandmarker({ quality: 'lite', runningMode: 'IMAGE' }),
        loadImageSegmenter({
          variant: tw > th ? 'landscape' : 'portrait',
          runningMode: 'IMAGE',
          outputConfidenceMasks: true,
        }),
      ]);

      if (!isCurrentPhotoRequest()) return;

      let detectedLandmarks: Landmark2D[] | null = null;
      if (poseRes.status === 'ready' && poseRes.instance) {
        const res = poseRes.instance.detect(off);
        const first = res.landmarks?.[0];
        if (first && first.length === 33) {
          detectedLandmarks = first.map((p) => ({
            x: p.x,
            y: p.y,
            z: p.z,
            visibility: p.visibility ?? 0.9,
          }));
        }
      }

      if (!isCurrentPhotoRequest()) return;

      let mask: FrontMaskInput | null = null;
      if (segRes.status === 'ready' && segRes.instance) {
        const res = segRes.instance.segment(off);
        mask = extractSegmenterConfidenceMask(res);
      }

      if (!isCurrentPhotoRequest()) return;

      if (!detectedLandmarks) {
        setStatusNotice(
          'MediaPipe Pose Landmarker could not detect a rider in this photo (or model is unavailable offline). Try a clear side-view frame or switch to Demo Presets.'
        );
        setCustomFrame(null);
        setCustomMask(null);
      } else {
        setCustomFrame({
          timestampMs: sidePoseClock.next(),
          frameWidth: tw,
          frameHeight: th,
          landmarks: detectedLandmarks,
          source: 'video',
        });
        setCustomMask(mask);
        onNotify('Side aero posture analyzed from photo.', 'success');
      }
    } catch {
      if (!isCurrentPhotoRequest()) return;
      setStatusNotice('Failed to analyze side photo. Switch to Demo Presets to test instantly.');
    } finally {
      if (isCurrentPhotoRequest()) {
        setIsProcessing(false);
      }
    }
  };

  const handlePhotoUpload = (e: ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0];
    if (!file) return;
    stopLiveCamera();
    photoRequestIdRef.current += 1;
    const requestId = photoRequestIdRef.current;
    setSource('photo');

    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      if (!mountedRef.current || photoRequestIdRef.current !== requestId) return;
      void runSideStillAnalysis(img, img.naturalWidth || 640, img.naturalHeight || 360, requestId);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      if (!mountedRef.current || photoRequestIdRef.current !== requestId) return;
      setStatusNotice('Unreadable image file.');
      onNotify('Could not open side aero photo.', 'error');
    };
    img.src = url;
    e.target.value = '';
  };

  const startLiveLoop = async (stream: MediaStream, sessionId: number): Promise<void> => {
    const isCurrentSession = (): boolean =>
      mountedRef.current && cameraSessionIdRef.current === sessionId;

    const videoEl = videoRef.current;
    if (!videoEl || !isCurrentSession()) return;

    try {
      await attachStreamToVideo(videoEl, stream);
    } catch {
      if (isCurrentSession()) {
        setCameraError(
          'Could not start live camera preview. Check permissions or use Demo Presets.'
        );
        stopLiveCamera();
      } else if (streamRef.current !== stream) {
        stopCameraStream(stream);
      }
      return;
    }

    if (!isCurrentSession()) {
      if (streamRef.current !== stream) {
        stopCameraStream(stream, videoEl);
      }
      return;
    }

    setCameraActive(true);
    setCameraFrozen(false);

    const poseRes = await loadPoseLandmarker({
      quality: 'lite',
      runningMode: 'VIDEO',
    });

    if (!isCurrentSession()) {
      return;
    }

    if (poseRes.status !== 'ready' || !poseRes.instance) {
      setStatusNotice(
        'Live camera active, but MediaPipe Pose model is unavailable offline. Switch to Demo Presets for instant side-aero telemetry.'
      );
    }

    const landmarker = poseRes.status === 'ready' ? poseRes.instance : null;

    const tick = (nowMs: number): void => {
      if (!isCurrentSession() || !streamRef.current || !videoRef.current) return;
      if (nowMs - lastLivePoseMsRef.current >= 80 && videoRef.current.readyState >= 2) {
        lastLivePoseMsRef.current = nowMs;
        const vw = videoRef.current.videoWidth || 640;
        const vh = videoRef.current.videoHeight || 360;
        const scale = Math.min(1, 640 / Math.max(vw, vh));
        const tw = Math.max(128, Math.round(vw * scale));
        const th = Math.max(128, Math.round(vh * scale));

        let off = backdropCanvasRef.current;
        if (!off) {
          off = document.createElement('canvas');
          backdropCanvasRef.current = off;
        }
        if (off.width !== tw || off.height !== th) {
          off.width = tw;
          off.height = th;
        }
        const offCtx = off.getContext('2d');
        if (offCtx) {
          offCtx.drawImage(videoRef.current, 0, 0, tw, th);
          setBackdropVersion((v) => v + 1);
        }

        if (landmarker) {
          try {
            const ts = sidePoseClock.next(performance.now());
            const result = landmarker.detectForVideo(videoRef.current, ts);
            const first = result.landmarks?.[0];
            if (first && first.length === 33) {
              setCustomFrame({
                timestampMs: ts,
                frameWidth: tw,
                frameHeight: th,
                landmarks: first.map((p) => ({
                  x: p.x,
                  y: p.y,
                  z: p.z,
                  visibility: p.visibility ?? 0.9,
                })),
                source: 'camera',
              });
            }
          } catch {
            // Keep video running even if a single inference frame fails
          }
        }
      }
      if (isCurrentSession()) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };

    rafRef.current = requestAnimationFrame(tick);
  };

  const handleStartCamera = async (): Promise<void> => {
    photoRequestIdRef.current += 1;
    setIsProcessing(false);
    setSource('camera');
    setCameraError(null);
    setStatusNotice(null);
    setCustomMask(null);
    setCustomFrame(null);
    stopLiveCamera();
    const sessionId = cameraSessionIdRef.current;

    const outcome = await startCameraStream({
      facingMode: cameraFacing,
      idealWidth: 1280,
      idealHeight: 720,
    });

    if (!mountedRef.current || cameraSessionIdRef.current !== sessionId) {
      if (outcome.ok) {
        stopCameraStream(outcome.stream);
      }
      return;
    }

    if (!outcome.ok) {
      setCameraError(outcome.error.userMessage);
      onNotify(outcome.error.userMessage, 'warning');
      return;
    }

    setMirrorCamera(shouldMirrorCamera(outcome.facingMode));
    streamRef.current = outcome.stream;
    await startLiveLoop(outcome.stream, sessionId);
  };

  const handleFlipCamera = async (): Promise<void> => {
    cameraSessionIdRef.current += 1;
    const sessionId = cameraSessionIdRef.current;
    setCustomMask(null);
    setCustomFrame(null);
    setCameraError(null);
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    const prevStream = streamRef.current;
    streamRef.current = null;
    const outcome = await toggleCameraFacing(prevStream, cameraFacing, {
      idealWidth: 1280,
      idealHeight: 720,
    });

    if (!mountedRef.current || cameraSessionIdRef.current !== sessionId) {
      if (outcome.ok) {
        stopCameraStream(outcome.stream);
      }
      return;
    }

    if (!outcome.ok) {
      streamRef.current = null;
      setCameraError(outcome.error.userMessage);
      setCameraActive(false);
      setCameraFrozen(false);
      return;
    }

    setCameraFacing(outcome.facingMode);
    setMirrorCamera(shouldMirrorCamera(outcome.facingMode));
    streamRef.current = outcome.stream;
    await startLiveLoop(outcome.stream, sessionId);
  };

  const handleToggleFreeze = (): void => {
    if (!cameraActive) return;
    if (cameraFrozen) {
      setCameraFrozen(false);
      if (streamRef.current) {
        cameraSessionIdRef.current += 1;
        const sessionId = cameraSessionIdRef.current;
        void startLiveLoop(streamRef.current, sessionId);
      }
    } else {
      cameraSessionIdRef.current += 1;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      setCameraFrozen(true);
      onNotify('Side posture snapshot captured.', 'info');
    }
  };

  const flatnessColor =
    (sideResult?.backFlatnessIndex ?? 0) >= 80
      ? 'bg-[#22C55E]'
      : (sideResult?.backFlatnessIndex ?? 0) >= 60
        ? 'bg-[#38BDF8]'
        : 'bg-[#F59E0B]';

  const tuckPillStyle =
    sideResult?.headTuckLabel === 'Tucked — Clean Airflow'
      ? 'bg-[#22C55E]/15 border-[#22C55E]/40 text-[#86EFAC]'
      : sideResult?.headTuckLabel === 'Moderate Gap'
        ? 'bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#FDE68A]'
        : 'bg-[#EF4444]/15 border-[#EF4444]/40 text-[#FCA5A5]';

  return (
    <div className="space-y-4">
      <video ref={videoRef} className="hidden" playsInline muted />
      <input
        ref={fileInputRef}
        type="file"
        data-testid="aero-side-photo-input"
        aria-label="Upload side aero posture photo"
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        onChange={handlePhotoUpload}
        className="hidden"
      />

      {/* Capture Source & Presets Card */}
      <div className="rounded-2xl bg-[#121821] border border-[#1A2332] p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className="grid grid-cols-3 gap-1.5 w-full sm:w-auto"
            role="group"
            aria-label="Side aero capture source"
          >
            <button
              type="button"
              data-testid="aero-side-source-demo"
              aria-pressed={source === 'demo'}
              onClick={() => handleSwitchSource('demo')}
              className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                source === 'demo'
                  ? 'bg-[#38BDF8]/15 border-[#38BDF8] text-[#38BDF8]'
                  : 'bg-[#0B0F14] border-[#1A2332] text-[#CBD5E1] hover:border-[#263449]'
              }`}
            >
              <Activity className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Demo</span>
            </button>
            <button
              type="button"
              data-testid="aero-side-source-photo"
              aria-pressed={source === 'photo'}
              onClick={() => fileInputRef.current?.click()}
              className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                source === 'photo'
                  ? 'bg-[#38BDF8]/15 border-[#38BDF8] text-[#38BDF8]'
                  : 'bg-[#0B0F14] border-[#1A2332] text-[#CBD5E1] hover:border-[#263449]'
              }`}
            >
              <Upload className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Photo</span>
            </button>
            <button
              type="button"
              data-testid="aero-side-source-camera"
              aria-pressed={source === 'camera'}
              onClick={() => void handleStartCamera()}
              className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                source === 'camera'
                  ? 'bg-[#38BDF8]/15 border-[#38BDF8] text-[#38BDF8]'
                  : 'bg-[#0B0F14] border-[#1A2332] text-[#CBD5E1] hover:border-[#263449]'
              }`}
            >
              <Camera className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Camera</span>
            </button>
          </div>

          {source !== 'demo' && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Bike type for side guardrail"
                value={customBikeType}
                onChange={(e) => setCustomBikeType(e.target.value as BikeType)}
                className="min-h-[40px] rounded-xl bg-[#0B0F14] border border-[#263449] px-2.5 py-1.5 text-xs text-[#F8FAFC]"
              >
                <option value="road">Road Bike</option>
                <option value="gravel">Gravel Bike</option>
                <option value="tt_tri">TT / Triathlon</option>
              </select>

              {source === 'camera' && cameraActive && (
                <>
                  <button
                    type="button"
                    onClick={handleToggleFreeze}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[#17202D] border border-[#263449] px-3 py-1.5 text-xs font-semibold text-[#F8FAFC] cursor-pointer"
                  >
                    {cameraFrozen ? (
                      <>
                        <Play className="w-3.5 h-3.5 text-[#22C55E]" aria-hidden="true" />
                        <span>Resume</span>
                      </>
                    ) : (
                      <>
                        <Pause className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
                        <span>Capture Snapshot</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMirrorCamera((m) => !m)}
                    aria-pressed={mirrorCamera}
                    className="min-h-[40px] inline-flex items-center gap-1 rounded-xl bg-[#0B0F14] border border-[#263449] px-2.5 py-1.5 text-xs text-[#CBD5E1] cursor-pointer"
                  >
                    <FlipHorizontal2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Mirror</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleFlipCamera()}
                    className="min-h-[40px] inline-flex items-center gap-1 rounded-xl bg-[#0B0F14] border border-[#263449] px-2.5 py-1.5 text-xs text-[#CBD5E1] cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Flip</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {/* Side Demo Preset Selector */}
        {source === 'demo' && (
          <div
            className="grid grid-cols-2 lg:grid-cols-4 gap-2"
            role="group"
            aria-label="Side aero posture demo presets"
          >
            {SIDE_DEMO_PRESETS.map((preset) => {
              const active = demoPresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`aero-side-demo-${preset.id}`}
                  aria-pressed={active}
                  onClick={() => handleSelectDemoPreset(preset.id)}
                  className={`min-h-[44px] flex flex-col items-start justify-center rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#38BDF8]/15 border-[#38BDF8] text-[#F8FAFC]'
                      : 'bg-[#0B0F14] border-[#1A2332] text-[#CBD5E1] hover:border-[#263449]'
                  }`}
                >
                  <span className="text-xs font-semibold leading-tight">{preset.shortLabel}</span>
                  <span className="text-[10px] text-[#94A3B8] line-clamp-1">
                    {preset.description}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {(cameraError || statusNotice) && (
          <div className="rounded-xl bg-[#F59E0B]/12 border border-[#F59E0B]/40 px-3 py-2 text-xs text-[#FDE68A] flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-[#F59E0B]" aria-hidden="true" />
            <span>{cameraError ?? statusNotice}</span>
          </div>
        )}
      </div>

      {/* Side Canvas Overlay */}
      <div className="rounded-2xl bg-[#121821] border border-[#1A2332] p-3.5 space-y-2.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-[#F8FAFC]">
            Side Aero Posture &amp; Airflow Overlay
          </span>
          <span className="font-mono-num text-[11px] text-[#94A3B8]">
            {activeBikeType === 'tt_tri' ? 'TT / Triathlon Spec' : 'Road / Gravel Spec'}
          </span>
        </div>

        <div className="relative w-full aspect-[16/9] rounded-xl overflow-hidden bg-[#0B0F14] border border-[#263449]">
          <canvas
            ref={canvasRef}
            data-testid="aero-side-canvas"
            aria-label="Side aerodynamic posture overlay"
            className="w-full h-full block"
          />
          {isProcessing && (
            <div className="absolute inset-0 bg-[#0B0F14]/75 flex items-center justify-center text-xs font-semibold text-[#38BDF8]">
              Analyzing side aero posture...
            </div>
          )}
        </div>
      </div>

      {/* 4 Side Aero Metric Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {/* 1. Back / Torso Angle */}
        <div className="rounded-2xl bg-[#121821] border border-[#1A2332] p-3.5 space-y-1">
          <div className="text-[11px] uppercase tracking-wider text-[#94A3B8]">
            Back / Torso Angle
          </div>
          <div
            data-testid="aero-side-back-angle"
            className="font-mono-num text-2xl font-bold text-[#38BDF8]"
          >
            {(sideResult?.backAngleDeg ?? 0).toFixed(1)}°
          </div>
          <div className="text-[11px] text-[#94A3B8]">
            Target: {activeBikeType === 'tt_tri' ? '8–20° TT' : '24–38° Road'}
          </div>
        </div>

        {/* 2. Back Flatness Index */}
        <div className="rounded-2xl bg-[#121821] border border-[#1A2332] p-3.5 space-y-1.5">
          <div className="text-[11px] uppercase tracking-wider text-[#94A3B8]">
            Back Flatness Index
          </div>
          <div
            data-testid="aero-side-back-flatness"
            className="font-mono-num text-2xl font-bold text-[#F8FAFC]"
          >
            {Math.round(sideResult?.backFlatnessIndex ?? 0)}%
          </div>
          <div className="h-1.5 rounded-full bg-[#0B0F14] overflow-hidden">
            <div
              className={`h-full rounded-full ${flatnessColor} transition-all`}
              style={{ width: `${clamp(sideResult?.backFlatnessIndex ?? 0, 0, 100)}%` }}
            />
          </div>
        </div>

        {/* 3. Head / Helmet Gap & Tuck */}
        <div className="rounded-2xl bg-[#121821] border border-[#1A2332] p-3.5 space-y-1.5">
          <div className="text-[11px] uppercase tracking-wider text-[#94A3B8]">
            Head / Helmet Tuck
          </div>
          <div
            data-testid="aero-side-head-tuck"
            className="font-mono-num text-2xl font-bold text-[#F8FAFC]"
          >
            {Math.round(sideResult?.headTuckScore ?? 0)}%
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${tuckPillStyle}`}
            >
              {sideResult?.headTuckLabel ?? 'Moderate Gap'}
            </span>
          </div>
        </div>

        {/* 4. Forearm Tilt Angle */}
        <div className="rounded-2xl bg-[#121821] border border-[#1A2332] p-3.5 space-y-1.5">
          <div className="text-[11px] uppercase tracking-wider text-[#94A3B8]">
            Forearm Tilt
          </div>
          <div
            data-testid="aero-side-forearm-tilt"
            className="font-mono-num text-2xl font-bold text-[#F8FAFC]"
          >
            {(sideResult?.forearmTiltDeg ?? 0) >= 0 ? '+' : ''}
            {(sideResult?.forearmTiltDeg ?? 0).toFixed(1)}°
          </div>
          <div className="text-[11px]">
            {sideResult?.uciForearmAdvisory ? (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#F59E0B]/15 border border-[#F59E0B]/40 text-[#FDE68A] text-[10px] font-semibold">
                UCI Advisory (&gt;20°)
              </span>
            ) : (
              <span className="text-[#94A3B8]">High-hands sweet spot +10° to +20°</span>
            )}
          </div>
        </div>
      </div>

      {/* Live Bike Fit Hip-Angle Guardrail */}
      {sideResult && (
        <HipGuardrailBanner
          guardrail={sideResult.guardrail}
          crankLengthMm={riderProfile.crankLengthMm}
          hipFlexionScore={riderProfile.mobility.hipFlexionScore}
          coupledFitSessionName={latestFitSession?.name ?? null}
          onOpenGymMobility={onOpenGymMobility}
        />
      )}

      {/* Load Posture into Simulator CTA */}
      <button
        type="button"
        data-testid="aero-side-load-sim-cta"
        disabled={!sideResult}
        onClick={() => {
          if (sideResult) onLoadPostureToSimulator(sideResult);
        }}
        className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-2xl bg-[#38BDF8] hover:bg-[#0EA5E9] disabled:opacity-50 text-[#0B0F14] px-4 py-3 text-sm font-bold transition-colors cursor-pointer"
      >
        <Sliders className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>Load Posture into Simulator</span>
      </button>
    </div>
  );
}
