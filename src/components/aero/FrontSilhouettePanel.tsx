import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type PointerEvent,
} from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Crosshair,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Scan,
  Upload,
} from 'lucide-react';
import type {
  AeroCalibrationMode,
  AeroCalibrationSpec,
  AeroFrontResult,
  BikeType,
  Landmark2D,
  Point2D,
  RiderProfile,
  ToastTone,
} from '../../types/biomechanics';
import {
  analyzeFrontSilhouette,
  autoSeedCalibration,
  buildMaskOverlayRgba,
  DEFAULT_BIKE_ALLOWANCE_M2,
  type FrontMaskInput,
  MAX_MASK_THRESHOLD,
  MIN_MASK_THRESHOLD,
  updateCalibrationSpec,
  WHEEL_DIAMETER_PRESETS_MM,
} from '../../engine/aeroSegmentation';
import {
  type AeroFrontDemoPresetId,
  DEMO_FRONT_HEIGHT,
  DEMO_FRONT_WIDTH,
  FRONT_DEMO_PRESETS,
  generateFrontAeroDemo,
  renderFrontDemoBackdrop,
} from '../../engine/aeroDemo';
import { clamp } from '../../engine/geometry';
import {
  extractSegmenterConfidenceMask,
  loadImageSegmenter,
  loadPoseLandmarker,
  MonotonicTimestampClock,
} from '../../vision/mediapipeLoader';
import {
  attachStreamToVideo,
  type CameraFacingMode,
  startCameraStream,
  stopCameraStream,
  toggleCameraFacing,
} from '../../vision/cameraStream';
import { NumericInput } from '../common/NumericInput';

// Module-level monotonic clock so MediaPipe singleton timestamps never regress across remounts
const frontSegmenterClock = new MonotonicTimestampClock();

type FrontSourceMode = 'demo' | 'photo' | 'camera';
type DragTarget = 'A' | 'B' | null;

export interface FrontSilhouettePanelProps {
  riderProfile: RiderProfile;
  onAnchorToSimulator: (result: AeroFrontResult) => void;
  onNotify: (message: string, tone?: ToastTone) => void;
}

const WHEEL_OPTIONS: readonly { label: string; mm: number }[] = [
  { label: '622 Rim', mm: WHEEL_DIAMETER_PRESETS_MM.rim_622 },
  { label: '674 (25c)', mm: WHEEL_DIAMETER_PRESETS_MM.tire_25c },
  { label: '678 (28c)', mm: WHEEL_DIAMETER_PRESETS_MM.tire_28c },
  { label: '686 (32c)', mm: WHEEL_DIAMETER_PRESETS_MM.tire_32c },
];

const BIKE_ALLOWANCE_OPTIONS: readonly { label: string; bikeType: BikeType; m2: number }[] = [
  { label: 'TT 0.085 m²', bikeType: 'tt_tri', m2: DEFAULT_BIKE_ALLOWANCE_M2.tt_tri },
  { label: 'Road 0.095 m²', bikeType: 'road', m2: DEFAULT_BIKE_ALLOWANCE_M2.road },
  { label: 'Gravel 0.105 m²', bikeType: 'gravel', m2: DEFAULT_BIKE_ALLOWANCE_M2.gravel },
];

/**
 * Fallback foreground confidence estimator used only when on-device MediaPipe
 * segmentation is unavailable (e.g., offline without cached .tflite model).
 */
function buildFallbackColorMask(canvas: HTMLCanvasElement): FrontMaskInput {
  const width = canvas.width;
  const height = canvas.height;
  const ctx = canvas.getContext('2d');
  const data = new Float32Array(width * height);
  if (!ctx || width <= 0 || height <= 0) {
    return { data, width, height };
  }
  const img = ctx.getImageData(0, 0, width, height).data;

  // Estimate background color from outer border pixels
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let samples = 0;
  for (let x = 0; x < width; x += 2) {
    for (const y of [0, 1, height - 2, height - 1]) {
      const o = (y * width + x) * 4;
      rSum += img[o];
      gSum += img[o + 1];
      bSum += img[o + 2];
      samples += 1;
    }
  }
  const bgR = samples > 0 ? rSum / samples : 20;
  const bgG = samples > 0 ? gSum / samples : 24;
  const bgB = samples > 0 ? bSum / samples : 32;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      const dist = Math.hypot(img[o] - bgR, img[o + 1] - bgG, img[o + 2] - bgB);
      // Center-weighted foreground likelihood
      const nx = (x / width - 0.5) * 2;
      const centerBias = Math.abs(nx) < 0.72 ? 1.0 : 0.45;
      data[y * width + x] = clamp((dist / 78) * centerBias, 0, 1);
    }
  }
  return { data, width, height };
}

function drawRoundedPill(
  ctx: CanvasRenderingContext2D,
  text: string,
  centerX: number,
  centerY: number,
  accentColor: string
): void {
  ctx.save();
  ctx.font = '600 10px "JetBrains Mono", monospace';
  const metrics = ctx.measureText(text);
  const padX = 6;
  const boxW = metrics.width + padX * 2;
  const boxH = 18;
  const x = clamp(centerX - boxW * 0.5, 4, ctx.canvas.width - boxW - 4);
  const y = clamp(centerY - boxH * 0.5, 4, ctx.canvas.height - boxH - 4);

  ctx.fillStyle = 'rgba(11, 15, 20, 0.88)';
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x, y, boxW, boxH, 5);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#F8FAFC';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + boxW * 0.5, y + boxH * 0.5 + 0.5);
  ctx.restore();
}

export function FrontSilhouettePanel({
  riderProfile,
  onAnchorToSimulator,
  onNotify,
}: FrontSilhouettePanelProps) {
  const [source, setSource] = useState<FrontSourceMode>('demo');
  const [demoPresetId, setDemoPresetId] = useState<AeroFrontDemoPresetId>('road_hoods');
  const [showMaskOverlay, setShowMaskOverlay] = useState(true);

  const initialDemo = useMemo(() => generateFrontAeroDemo('road_hoods'), []);
  const [calibration, setCalibration] = useState<AeroCalibrationSpec>(
    () => initialDemo.defaultCalibration
  );

  // Uploaded photo / frozen snapshot state
  const [customMask, setCustomMask] = useState<FrontMaskInput | null>(null);
  const [customLandmarks, setCustomLandmarks] = useState<Landmark2D[] | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  // Camera state
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraFrozen, setCameraFrozen] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<CameraFacingMode>('user');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [backdropVersion, setBackdropVersion] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const backdropCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskBufferCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragTargetRef = useRef<DragTarget>(null);
  const lastLiveSegmentMsRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);
  const cameraSessionIdRef = useRef<number>(0);
  const photoRequestIdRef = useRef<number>(0);
  const lastLiveMaskDimsRef = useRef<{ width: number; height: number } | null>(null);

  const activeDemo = useMemo(() => generateFrontAeroDemo(demoPresetId), [demoPresetId]);

  const activeMask = source === 'demo' ? activeDemo.mask : customMask;
  const activeLandmarks = source === 'demo' ? activeDemo.landmarks : customLandmarks;
  const canvasW = activeMask?.width ?? DEMO_FRONT_WIDTH;
  const canvasH = activeMask?.height ?? DEMO_FRONT_HEIGHT;

  const frontResult = useMemo<AeroFrontResult | null>(() => {
    if (!activeMask) return null;
    return analyzeFrontSilhouette(activeMask, calibration, activeLandmarks);
  }, [activeMask, calibration, activeLandmarks]);

  const stopLiveCamera = (): void => {
    cameraSessionIdRef.current += 1;
    lastLiveMaskDimsRef.current = null;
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

  // Cleanup camera stream and animation frames on unmount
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

  // Render canvas whenever mask, calibration, overlay toggle, preset, or backdrop updates
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (canvas.width !== canvasW || canvas.height !== canvasH) {
      canvas.width = canvasW;
      canvas.height = canvasH;
    }

    ctx.clearRect(0, 0, canvasW, canvasH);

    // 1. Background layer (dimmed to 40% brightness for high-contrast cyan mask)
    if (source === 'demo') {
      renderFrontDemoBackdrop(ctx, canvasW, canvasH, demoPresetId);
    } else if (backdropCanvasRef.current) {
      ctx.drawImage(backdropCanvasRef.current, 0, 0, canvasW, canvasH);
      ctx.fillStyle = 'rgba(11, 15, 20, 0.58)';
      ctx.fillRect(0, 0, canvasW, canvasH);
    } else {
      ctx.fillStyle = '#0B0F14';
      ctx.fillRect(0, 0, canvasW, canvasH);
    }

    // 2. Neon cyan segmentation mask + 2px glowing contour
    if (showMaskOverlay && activeMask && activeMask.width > 0 && activeMask.height > 0) {
      const rgba = buildMaskOverlayRgba(activeMask, {
        threshold: calibration.maskThreshold,
        contourThicknessPx: 2,
      });
      if (rgba.length === activeMask.width * activeMask.height * 4) {
        if (!maskBufferCanvasRef.current) {
          maskBufferCanvasRef.current = document.createElement('canvas');
        }
        const off = maskBufferCanvasRef.current;
        if (off.width !== activeMask.width || off.height !== activeMask.height) {
          off.width = activeMask.width;
          off.height = activeMask.height;
        }
        const offCtx = off.getContext('2d');
        if (offCtx) {
          const imgData = new ImageData(
            new Uint8ClampedArray(rgba),
            activeMask.width,
            activeMask.height
          );
          offCtx.putImageData(imgData, 0, 0);
          ctx.drawImage(off, 0, 0, canvasW, canvasH);
        }
      }
    }

    // 3. Zonal horizontal guides (Head / Shoulders / Elbows)
    if (frontResult && frontResult.foregroundPixels > 0) {
      const { headBottomY, shoulderY, elbowY } = frontResult.zoneYBoundsNorm;
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;

      const drawZoneLine = (yNorm: number, color: string, label: string, alignRight: boolean) => {
        const y = clamp(yNorm * canvasH, 12, canvasH - 12);
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(14, y);
        ctx.lineTo(canvasW - 14, y);
        ctx.stroke();
        drawRoundedPill(ctx, label, alignRight ? canvasW - 58 : 58, y - 10, color);
      };

      drawZoneLine(
        headBottomY,
        '#38BDF8',
        `Head +${frontResult.headProtrusionCm.toFixed(1)}cm`,
        false
      );
      drawZoneLine(
        shoulderY,
        '#22C55E',
        `Sh ${frontResult.shoulderWidthCm.toFixed(1)}cm`,
        true
      );
      drawZoneLine(
        elbowY,
        frontResult.elbowFlareFlag ? '#EF4444' : '#38BDF8',
        `Elb ${frontResult.elbowWidthCm.toFixed(1)}cm`,
        false
      );
      ctx.restore();
    }

    // 4. Interactive 2-Point Calibration Caliper (A <-> B)
    const ax = calibration.pointA.x * canvasW;
    const ay = calibration.pointA.y * canvasH;
    const bx = calibration.pointB.x * canvasW;
    const by = calibration.pointB.y * canvasH;

    ctx.save();
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([5, 3]);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
    ctx.setLineDash([]);

    const drawHandle = (x: number, y: number, tag: string) => {
      ctx.beginPath();
      ctx.arc(x, y, 10, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(245, 158, 11, 0.25)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#F59E0B';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(x, y, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = '#F8FAFC';
      ctx.fill();

      ctx.font = '700 9px "JetBrains Mono", monospace';
      ctx.fillStyle = '#FDE68A';
      ctx.textAlign = 'center';
      ctx.fillText(tag, x, y - 14);
    };

    drawHandle(ax, ay, 'A');
    drawHandle(bx, by, 'B');

    const midX = 0.5 * (ax + bx);
    const midY = 0.5 * (ay + by);
    drawRoundedPill(ctx, `${Math.round(calibration.referenceMm)} mm`, midX + 34, midY, '#F59E0B');
    ctx.restore();
  }, [
    activeMask,
    backdropVersion,
    calibration,
    canvasH,
    canvasW,
    demoPresetId,
    frontResult,
    showMaskOverlay,
    source,
  ]);

  const handleSelectDemoPreset = (presetId: AeroFrontDemoPresetId): void => {
    photoRequestIdRef.current += 1;
    setIsProcessing(false);
    stopLiveCamera();
    setSource('demo');
    setDemoPresetId(presetId);
    setStatusNotice(null);
    setCameraError(null);
    const demo = generateFrontAeroDemo(presetId);
    setCalibration((prev) => ({
      ...demo.defaultCalibration,
      includeBikeAllowance: prev.includeBikeAllowance,
      maskThreshold: prev.maskThreshold,
    }));
  };

  const handleSwitchSource = (next: FrontSourceMode): void => {
    if (next === source) return;
    photoRequestIdRef.current += 1;
    setIsProcessing(false);
    if (next !== 'camera') {
      stopLiveCamera();
    }
    setCameraError(null);
    setStatusNotice(null);
    setSource(next);

    if (next === 'demo') {
      const demo = generateFrontAeroDemo(demoPresetId);
      setCalibration((prev) => ({
        ...demo.defaultCalibration,
        includeBikeAllowance: prev.includeBikeAllowance,
        maskThreshold: prev.maskThreshold,
      }));
    }
  };

  const runStillSegmentation = async (
    sourceEl: HTMLImageElement | HTMLCanvasElement,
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
      // Scale to max 480px longest side for fast, accurate on-device segmentation
      const maxDim = 480;
      const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
      const targetW = Math.max(64, Math.round(srcW * scale));
      const targetH = Math.max(64, Math.round(srcH * scale));

      const off = document.createElement('canvas');
      off.width = targetW;
      off.height = targetH;
      const offCtx = off.getContext('2d');
      if (!offCtx) {
        if (isCurrentPhotoRequest()) setIsProcessing(false);
        return;
      }
      offCtx.drawImage(sourceEl, 0, 0, targetW, targetH);
      if (!isCurrentPhotoRequest()) return;
      backdropCanvasRef.current = off;
      setBackdropVersion((v) => v + 1);

      const [segRes, poseRes] = await Promise.all([
        loadImageSegmenter({
          variant: targetW > targetH ? 'landscape' : 'portrait',
          runningMode: 'IMAGE',
          outputConfidenceMasks: true,
          outputCategoryMask: false,
        }),
        loadPoseLandmarker({
          quality: 'lite',
          runningMode: 'IMAGE',
          outputSegmentationMasks: false,
        }),
      ]);

      if (!isCurrentPhotoRequest()) return;

      let extractedMask: FrontMaskInput | null = null;
      if (segRes.status === 'ready' && segRes.instance) {
        const result = segRes.instance.segment(off);
        extractedMask = extractSegmenterConfidenceMask(result);
      }

      if (!isCurrentPhotoRequest()) return;

      if (!extractedMask) {
        extractedMask = buildFallbackColorMask(off);
        setStatusNotice(
          'MediaPipe model unavailable offline — using border-contrast fallback mask. You can also test Demo Presets.'
        );
      }

      let detectedLandmarks: Landmark2D[] | null = null;
      if (poseRes.status === 'ready' && poseRes.instance) {
        const poseResult = poseRes.instance.detect(off);
        const first = poseResult.landmarks?.[0];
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

      setCustomMask(extractedMask);
      setCustomLandmarks(detectedLandmarks);
      const seeded = autoSeedCalibration(
        calibration.mode,
        extractedMask,
        riderProfile,
        detectedLandmarks,
        calibration.maskThreshold
      );
      setCalibration((prev) => ({
        ...seeded,
        includeBikeAllowance: prev.includeBikeAllowance,
        bikeAllowanceM2: prev.bikeAllowanceM2,
      }));
      onNotify('Front silhouette segmented and calibrated.', 'success');
    } catch {
      if (!isCurrentPhotoRequest()) return;
      setStatusNotice('Could not segment this image. Try another photo or switch to Demo Presets.');
      onNotify('Front photo analysis fell back to demo guidance.', 'warning');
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

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      if (!mountedRef.current || photoRequestIdRef.current !== requestId) return;
      void runStillSegmentation(img, img.naturalWidth || 320, img.naturalHeight || 400, requestId);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      if (!mountedRef.current || photoRequestIdRef.current !== requestId) return;
      setStatusNotice('Unsupported or unreadable image file.');
      onNotify('Failed to load front photo.', 'error');
    };
    img.src = objectUrl;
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

    const segRes = await loadImageSegmenter({
      variant: 'portrait',
      runningMode: 'VIDEO',
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    });

    if (!isCurrentSession()) {
      return;
    }

    if (segRes.status !== 'ready' || !segRes.instance) {
      setStatusNotice(
        'Live camera active (MediaPipe model unavailable offline — using border-contrast mask).'
      );
    }

    const segmenter = segRes.status === 'ready' ? segRes.instance : null;

    const tick = (nowMs: number): void => {
      if (!isCurrentSession() || !streamRef.current || !videoRef.current) return;
      if (nowMs - lastLiveSegmentMsRef.current >= 100 && videoRef.current.readyState >= 2) {
        lastLiveSegmentMsRef.current = nowMs;
        const vw = videoRef.current.videoWidth || 320;
        const vh = videoRef.current.videoHeight || 400;
        const scale = Math.min(1, 360 / Math.max(vw, vh));
        const tw = Math.max(64, Math.round(vw * scale));
        const th = Math.max(64, Math.round(vh * scale));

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

          let mask: FrontMaskInput | null = null;
          if (segmenter) {
            try {
              const ts = frontSegmenterClock.next(performance.now());
              const res = segmenter.segmentForVideo(videoRef.current, ts);
              mask = extractSegmenterConfidenceMask(res);
            } catch {
              mask = null;
            }
          }
          const resolvedMask = mask ?? buildFallbackColorMask(off);
          setCustomMask(resolvedMask);

          const prevDims = lastLiveMaskDimsRef.current;
          if (
            !prevDims ||
            prevDims.width !== resolvedMask.width ||
            prevDims.height !== resolvedMask.height
          ) {
            lastLiveMaskDimsRef.current = {
              width: resolvedMask.width,
              height: resolvedMask.height,
            };
            setCalibration((prev) =>
              updateCalibrationSpec(
                prev,
                { pointA: prev.pointA, pointB: prev.pointB },
                resolvedMask.width,
                resolvedMask.height
              )
            );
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
    setCustomLandmarks(null);
    stopLiveCamera();
    const sessionId = cameraSessionIdRef.current;

    const outcome = await startCameraStream({
      facingMode: cameraFacing,
      idealWidth: 720,
      idealHeight: 960,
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

    streamRef.current = outcome.stream;
    await startLiveLoop(outcome.stream, sessionId);
  };

  const handleFlipCamera = async (): Promise<void> => {
    cameraSessionIdRef.current += 1;
    const sessionId = cameraSessionIdRef.current;
    lastLiveMaskDimsRef.current = null;
    setCustomLandmarks(null);
    setCameraError(null);
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    const prevStream = streamRef.current;
    streamRef.current = null;
    const outcome = await toggleCameraFacing(prevStream, cameraFacing, {
      idealWidth: 720,
      idealHeight: 960,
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
      onNotify('Snapshot frozen — drag caliper handles A & B to calibrate.', 'info');
    }
  };

  // Interactive 2-Point Caliper Pointer Events
  const getNormalizedPoint = (e: PointerEvent<HTMLCanvasElement>): Point2D => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0.02, 0.98);
    const y = clamp((e.clientY - rect.top) / Math.max(1, rect.height), 0.02, 0.98);
    return { x, y };
  };

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>): void => {
    const pt = getNormalizedPoint(e);
    const distA = Math.hypot(pt.x - calibration.pointA.x, pt.y - calibration.pointA.y);
    const distB = Math.hypot(pt.x - calibration.pointB.x, pt.y - calibration.pointB.y);
    const target: DragTarget = distA <= distB ? 'A' : 'B';
    dragTargetRef.current = target;
    e.currentTarget.setPointerCapture(e.pointerId);

    setCalibration((prev) =>
      updateCalibrationSpec(
        prev,
        target === 'A' ? { pointA: pt } : { pointB: pt },
        canvasW,
        canvasH
      )
    );
  };

  const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>): void => {
    const target = dragTargetRef.current;
    if (!target) return;
    const pt = getNormalizedPoint(e);
    setCalibration((prev) =>
      updateCalibrationSpec(
        prev,
        target === 'A' ? { pointA: pt } : { pointB: pt },
        canvasW,
        canvasH
      )
    );
  };

  const handlePointerUp = (e: PointerEvent<HTMLCanvasElement>): void => {
    if (dragTargetRef.current !== null) {
      dragTargetRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  const handleSelectCalibrationMode = (mode: AeroCalibrationMode): void => {
    if (!activeMask) return;
    const seeded = autoSeedCalibration(
      mode,
      activeMask,
      riderProfile,
      activeLandmarks,
      calibration.maskThreshold
    );
    setCalibration((prev) => ({
      ...seeded,
      includeBikeAllowance: prev.includeBikeAllowance,
      bikeAllowanceM2: prev.bikeAllowanceM2,
    }));
  };

  const handleResetCaliper = (): void => {
    if (source === 'demo') {
      setCalibration((prev) => ({
        ...activeDemo.defaultCalibration,
        includeBikeAllowance: prev.includeBikeAllowance,
        bikeAllowanceM2: prev.bikeAllowanceM2,
        maskThreshold: prev.maskThreshold,
      }));
    } else if (activeMask) {
      handleSelectCalibrationMode(calibration.mode);
    }
  };

  return (
    <div className="space-y-4">
      {/* Hidden video element for live camera */}
      <video ref={videoRef} className="hidden" playsInline muted />
      <input
        ref={fileInputRef}
        type="file"
        data-testid="aero-front-photo-input"
        aria-label="Upload front silhouette photo"
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        onChange={handlePhotoUpload}
        className="hidden"
      />

      {/* Top Capture Source Bar */}
      <div className="rounded-2xl bg-[#121821] border border-[#1A2332] p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className="grid grid-cols-3 gap-1.5 w-full sm:w-auto"
            role="group"
            aria-label="Front silhouette capture source"
          >
            <button
              type="button"
              data-testid="aero-front-source-demo"
              aria-pressed={source === 'demo'}
              onClick={() => handleSwitchSource('demo')}
              className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                source === 'demo'
                  ? 'bg-[#38BDF8]/15 border-[#38BDF8] text-[#38BDF8]'
                  : 'bg-[#0B0F14] border-[#1A2332] text-[#CBD5E1] hover:border-[#263449]'
              }`}
            >
              <Scan className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Demo</span>
            </button>
            <button
              type="button"
              data-testid="aero-front-source-photo"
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
              data-testid="aero-front-source-camera"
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

          {source === 'camera' && cameraActive && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleToggleFreeze}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[#17202D] border border-[#263449] px-3 py-1.5 text-xs font-semibold text-[#F8FAFC] cursor-pointer"
              >
                {cameraFrozen ? (
                  <>
                    <Play className="w-3.5 h-3.5 text-[#22C55E]" aria-hidden="true" />
                    <span>Resume Live</span>
                  </>
                ) : (
                  <>
                    <Pause className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
                    <span>Freeze Snapshot</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => void handleFlipCamera()}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[#0B0F14] border border-[#263449] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Flip Lens</span>
              </button>
            </div>
          )}
        </div>

        {/* Demo Preset Buttons */}
        {source === 'demo' && (
          <div
            className="grid grid-cols-3 gap-2"
            role="group"
            aria-label="Front silhouette demo presets"
          >
            {FRONT_DEMO_PRESETS.map((preset) => {
              const active = demoPresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`aero-front-demo-${preset.id}`}
                  aria-pressed={active}
                  onClick={() => handleSelectDemoPreset(preset.id)}
                  className={`min-h-[44px] flex flex-col items-start justify-center rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#38BDF8]/15 border-[#38BDF8] text-[#F8FAFC]'
                      : 'bg-[#0B0F14] border-[#1A2332] text-[#CBD5E1] hover:border-[#263449]'
                  }`}
                >
                  <span className="text-xs font-semibold leading-tight">{preset.label}</span>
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

      {/* Main Split: Left Canvas + Right Calibration & Results */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left 5 Cols: Silhouette Canvas + Interactive 2-pt Caliper */}
        <div className="lg:col-span-5 min-w-0 rounded-2xl bg-[#121821] border border-[#1A2332] p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#F8FAFC]">
              Silhouette Mask &amp; 2-Point Caliper
            </span>
            <button
              type="button"
              onClick={handleResetCaliper}
              className="inline-flex items-center gap-1 text-[11px] text-[#94A3B8] hover:text-[#38BDF8] cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              <span>Reset Caliper</span>
            </button>
          </div>

          <div
            style={{ aspectRatio: `${canvasW} / ${canvasH}` }}
            className="relative w-full max-w-[420px] mx-auto rounded-2xl overflow-hidden bg-[#0B0F14] border border-[#263449] touch-none select-none"
          >
            <canvas
              ref={canvasRef}
              data-testid="aero-front-canvas"
              aria-label="Front aerodynamic silhouette overlay"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="w-full h-full block cursor-crosshair"
            />
            {isProcessing && (
              <div className="absolute inset-0 bg-[#0B0F14]/75 flex items-center justify-center text-xs font-semibold text-[#38BDF8]">
                Running on-device segmentation...
              </div>
            )}
          </div>

          <p className="text-[11px] text-[#94A3B8] text-center">
            Drag amber handles <span className="text-[#FDE68A] font-semibold">A</span> &amp;{' '}
            <span className="text-[#FDE68A] font-semibold">B</span> across your reference object
            (700c wheel, shoulders, or full height) to calibrate real-world m².
          </p>
        </div>

        {/* Right 7 Cols: Calibration Controls + Area Readouts + Zonal Cards + CTA */}
        <div className="lg:col-span-7 min-w-0 space-y-4">
          {/* Primary Frontal Area KPIs */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-[#121821] border border-[#1A2332] p-3.5">
              <div className="text-[11px] uppercase tracking-wider text-[#94A3B8]">
                Rider Frontal Area (A)
              </div>
              <div
                data-testid="aero-front-rider-area"
                className="font-mono-num text-2xl font-bold text-[#38BDF8] mt-0.5"
              >
                {(frontResult?.riderAreaM2 ?? 0).toFixed(3)}{' '}
                <span className="text-xs font-normal text-[#94A3B8]">m²</span>
              </div>
              <div className="font-mono-num text-[11px] text-[#94A3B8] mt-1">
                {(frontResult?.foregroundPixels ?? 0).toLocaleString()} px ·{' '}
                {((frontResult?.metersPerPx ?? 0) * 1000).toFixed(2)} mm/px
              </div>
            </div>

            <div
              data-testid="aero-front-total-area"
              className="rounded-2xl bg-[#121821] border border-[#1A2332] p-3.5"
            >
              <div className="text-[11px] uppercase tracking-wider text-[#94A3B8]">
                Total System Area
              </div>
              <div
                data-testid="aero-front-area"
                className="font-mono-num text-2xl font-bold text-[#F8FAFC] mt-0.5"
              >
                {(frontResult?.totalAreaM2 ?? 0).toFixed(3)}{' '}
                <span className="text-xs font-normal text-[#94A3B8]">m²</span>
              </div>
              <div className="font-mono-num text-[11px] text-[#94A3B8] mt-1">
                {calibration.includeBikeAllowance
                  ? `Includes +${(frontResult?.bikeAllowanceM2 ?? 0).toFixed(3)} m² bike`
                  : 'Rider silhouette only'}
              </div>
            </div>
          </div>

          {/* 3 Zonal Exposure Breakdown Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {/* Zone 1: Head / Helmet */}
            <div
              data-testid="aero-front-zone-head"
              className="rounded-2xl bg-[#121821] border border-[#1A2332] p-3.5 space-y-1.5"
            >
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                Head / Helmet
              </div>
              <div className="font-mono-num text-lg font-bold text-[#F8FAFC]">
                {Math.round(frontResult?.headExposureCm2 ?? 0)} cm²
              </div>
              <div className="font-mono-num text-[11px] text-[#38BDF8]">
                {(frontResult?.headExposurePct ?? 0).toFixed(1)}% of Rider A
              </div>
              <div className="font-mono-num text-[11px] text-[#94A3B8]">
                Protrusion: +{(frontResult?.headProtrusionCm ?? 0).toFixed(1)} cm
              </div>
            </div>

            {/* Zone 2: Shoulders & Shrug */}
            <div
              data-testid="aero-front-zone-shoulder"
              className="rounded-2xl bg-[#121821] border border-[#1A2332] p-3.5 space-y-1.5"
            >
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                Shoulders &amp; Shrug
              </div>
              <div className="font-mono-num text-lg font-bold text-[#F8FAFC]">
                {(frontResult?.shoulderWidthCm ?? 0).toFixed(1)} cm
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#94A3B8]">Shrug Index</span>
                <span className="font-mono-num font-semibold text-[#22C55E]">
                  {Math.round(frontResult?.shrugIndexPct ?? 0)}%
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-[#0B0F14] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#22C55E] transition-all"
                  style={{ width: `${clamp(frontResult?.shrugIndexPct ?? 0, 0, 100)}%` }}
                />
              </div>
            </div>

            {/* Zone 3: Arm / Elbow Width */}
            <div
              data-testid="aero-front-zone-elbow"
              className="rounded-2xl bg-[#121821] border border-[#1A2332] p-3.5 space-y-1.5"
            >
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                Arm / Elbow Width
              </div>
              <div className="font-mono-num text-lg font-bold text-[#F8FAFC]">
                {(frontResult?.elbowWidthCm ?? 0).toFixed(1)} cm
              </div>
              <div
                data-testid="aero-front-elbow-flare-badge"
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold border ${
                  frontResult?.elbowFlareFlag
                    ? 'bg-[#EF4444]/15 border-[#EF4444]/40 text-[#FCA5A5]'
                    : 'bg-[#22C55E]/15 border-[#22C55E]/40 text-[#86EFAC]'
                }`}
              >
                {frontResult?.elbowFlareFlag ? (
                  <>
                    <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>Elbow Flare Detected</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>Tucked Inside</span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Calibration & Mask Controls Card */}
          <div className="rounded-2xl bg-[#121821] border border-[#1A2332] p-4 space-y-4">
            {/* Mask Toggle + Confidence Threshold Slider */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
              <button
                type="button"
                role="switch"
                aria-checked={showMaskOverlay}
                data-testid="aero-front-mask-toggle"
                onClick={() => setShowMaskOverlay((prev) => !prev)}
                className={`min-h-[44px] flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                  showMaskOverlay
                    ? 'bg-[#38BDF8]/15 border-[#38BDF8]/50 text-[#38BDF8]'
                    : 'bg-[#0B0F14] border-[#1A2332] text-[#94A3B8]'
                }`}
              >
                <span>Cyan Silhouette Mask</span>
                <span className="font-mono-num text-[11px]">
                  {showMaskOverlay ? 'ON' : 'OFF'}
                </span>
              </button>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="aero-front-threshold-input" className="text-[#CBD5E1] font-medium">
                    Mask Threshold
                  </label>
                  <span className="font-mono-num text-[#38BDF8] font-semibold">
                    {calibration.maskThreshold.toFixed(2)}
                  </span>
                </div>
                <input
                  id="aero-front-threshold-input"
                  data-testid="aero-front-threshold-slider"
                  aria-label="Mask confidence threshold"
                  type="range"
                  min={MIN_MASK_THRESHOLD}
                  max={MAX_MASK_THRESHOLD}
                  step={0.01}
                  value={calibration.maskThreshold}
                  onChange={(e) =>
                    setCalibration((prev) =>
                      updateCalibrationSpec(
                        prev,
                        { maskThreshold: Number(e.target.value) },
                        canvasW,
                        canvasH
                      )
                    )
                  }
                  className="lab-slider w-full"
                />
              </div>
            </div>

            {/* 3-Mode Calibration Reference */}
            <div className="space-y-2.5 border-t border-[#1A2332] pt-3.5">
              <div className="text-xs font-semibold text-[#F8FAFC]">
                3-Mode Pixel-to-Meter Calibration
              </div>
              <div className="grid grid-cols-3 gap-2" role="group" aria-label="Calibration mode">
                {(
                  [
                    { id: 'wheel_700c', label: '700c Wheel' },
                    { id: 'shoulder_width', label: 'Shoulders' },
                    { id: 'athlete_height', label: 'Height' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    data-testid={`aero-cal-mode-${m.id}`}
                    aria-pressed={calibration.mode === m.id}
                    onClick={() => handleSelectCalibrationMode(m.id)}
                    className={`min-h-[42px] rounded-xl border px-2 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                      calibration.mode === m.id
                        ? 'bg-[#F59E0B]/15 border-[#F59E0B] text-[#FDE68A]'
                        : 'bg-[#0B0F14] border-[#1A2332] text-[#CBD5E1] hover:border-[#263449]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {calibration.mode === 'wheel_700c' ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {WHEEL_OPTIONS.map((wOpt) => (
                      <button
                        key={wOpt.mm}
                        type="button"
                        onClick={() =>
                          setCalibration((prev) =>
                            updateCalibrationSpec(
                              prev,
                              { referenceMm: wOpt.mm },
                              canvasW,
                              canvasH
                            )
                          )
                        }
                        className={`min-h-[36px] rounded-lg border font-mono-num text-[11px] font-medium transition-colors cursor-pointer ${
                          Math.round(calibration.referenceMm) === wOpt.mm
                            ? 'bg-[#38BDF8]/15 border-[#38BDF8] text-[#38BDF8]'
                            : 'bg-[#0B0F14] border-[#1A2332] text-[#94A3B8] hover:text-[#F8FAFC]'
                        }`}
                      >
                        {wOpt.label}
                      </button>
                    ))}
                  </div>
                  <NumericInput
                    id="aero-cal-wheel-mm"
                    label="Custom Wheel Diameter"
                    unit="mm"
                    value={calibration.referenceMm}
                    min={500}
                    max={760}
                    step={1}
                    decimals={0}
                    onChange={(mm) =>
                      setCalibration((prev) =>
                        updateCalibrationSpec(prev, { referenceMm: mm }, canvasW, canvasH)
                      )
                    }
                  />
                </div>
              ) : calibration.mode === 'shoulder_width' ? (
                <NumericInput
                  id="aero-cal-shoulder-cm"
                  label="Athlete Shoulder Width"
                  unit="cm"
                  value={calibration.referenceMm / 10}
                  min={28}
                  max={60}
                  step={0.5}
                  decimals={1}
                  onChange={(cm) =>
                    setCalibration((prev) =>
                      updateCalibrationSpec(prev, { referenceMm: cm * 10 }, canvasW, canvasH)
                    )
                  }
                />
              ) : (
                <NumericInput
                  id="aero-cal-height-cm"
                  label="Athlete Standing Height"
                  unit="cm"
                  value={calibration.referenceMm / 10}
                  min={140}
                  max={215}
                  step={1}
                  decimals={0}
                  onChange={(cm) =>
                    setCalibration((prev) =>
                      updateCalibrationSpec(prev, { referenceMm: cm * 10 }, canvasW, canvasH)
                    )
                  }
                />
              )}
            </div>

            {/* Bike Frontal Allowance Toggle */}
            <div className="border-t border-[#1A2332] pt-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#F8FAFC]">
                  Include Bike Frontal Allowance
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={calibration.includeBikeAllowance}
                  data-testid="aero-front-bike-allowance-toggle"
                  onClick={() =>
                    setCalibration((prev) =>
                      updateCalibrationSpec(
                        prev,
                        { includeBikeAllowance: !prev.includeBikeAllowance },
                        canvasW,
                        canvasH
                      )
                    )
                  }
                  className={`min-h-[36px] px-3 rounded-xl border font-mono-num text-xs font-semibold transition-colors cursor-pointer ${
                    calibration.includeBikeAllowance
                      ? 'bg-[#22C55E]/15 border-[#22C55E]/50 text-[#22C55E]'
                      : 'bg-[#0B0F14] border-[#263449] text-[#94A3B8]'
                  }`}
                >
                  {calibration.includeBikeAllowance ? 'Included' : 'Excluded'}
                </button>
              </div>

              {calibration.includeBikeAllowance && (
                <div className="grid grid-cols-3 gap-2">
                  {BIKE_ALLOWANCE_OPTIONS.map((opt) => (
                    <button
                      key={opt.bikeType}
                      type="button"
                      onClick={() =>
                        setCalibration((prev) =>
                          updateCalibrationSpec(
                            prev,
                            { bikeAllowanceM2: opt.m2 },
                            canvasW,
                            canvasH
                          )
                        )
                      }
                      className={`min-h-[38px] rounded-xl border font-mono-num text-[11px] font-medium transition-colors cursor-pointer ${
                        Math.abs(calibration.bikeAllowanceM2 - opt.m2) < 0.001
                          ? 'bg-[#38BDF8]/15 border-[#38BDF8] text-[#38BDF8]'
                          : 'bg-[#0B0F14] border-[#1A2332] text-[#94A3B8] hover:text-[#F8FAFC]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Primary Cross-Subview CTA */}
          <button
            type="button"
            data-testid="aero-front-anchor-cta"
            disabled={!frontResult || frontResult.totalAreaM2 <= 0}
            onClick={() => {
              if (frontResult) onAnchorToSimulator(frontResult);
            }}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-2xl bg-[#38BDF8] hover:bg-[#0EA5E9] disabled:opacity-50 text-[#0B0F14] px-4 py-3 text-sm font-bold transition-colors cursor-pointer"
          >
            <Crosshair className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              Anchor Simulator to Measured A (
              {(frontResult?.totalAreaM2 ?? 0).toFixed(3)} m²)
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
