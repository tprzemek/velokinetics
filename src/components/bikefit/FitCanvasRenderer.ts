import type {
  ActiveSide,
  BikeFitMetrics,
  BikeFitSession,
  BikeFitTargetRanges,
  HealthStatus,
  Landmark2D,
  Point2D,
} from '../../types/biomechanics';
import {
  POSE_LANDMARKS,
  angle2D,
  clamp,
  cyclingKneeFlexion,
  getSideIndices,
  segmentAngleFromHorizontal,
} from '../../engine/geometry';
import type { FrontViewKneeResult } from '../../engine/bikeFitAnalyzer';
import type { SchematicBikeGeometry } from '../../engine/bikeFitDemo';
import { evaluateTargetRange } from '../common/TargetRangeSlider';

export interface FitOverlayToggles {
  showTrajectories: boolean;
  showKopsPlumb: boolean;
  showAnglePills: boolean;
  showBikeFrame: boolean;
}

export interface RenderFitHudParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  video?: HTMLVideoElement | null;
  mirrorVideo?: boolean;
  landmarks: readonly Landmark2D[] | null;
  metrics: BikeFitMetrics | null;
  targetRanges: BikeFitTargetRanges;
  schematicBike: SchematicBikeGeometry | null;
  frontResult?: FrontViewKneeResult | null;
  isFrontView: boolean;
  toggles: FitOverlayToggles;
}

export interface RenderCompareOverlayParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  sessionA: BikeFitSession;
  sessionB: BikeFitSession;
  phase: 'tdc' | 'front3' | 'bdc';
  mode: 'fader' | 'split';
  sliderPct: number; // 0..100
  imageA?: HTMLImageElement | null;
  imageB?: HTMLImageElement | null;
}

const STATUS_COLORS: Record<HealthStatus, string> = {
  green: '#22C55E',
  yellow: '#F59E0B',
  red: '#EF4444',
};

function isUsableLandmark(lm: Landmark2D | undefined): lm is Landmark2D {
  return (
    lm != null &&
    Number.isFinite(lm.x) &&
    Number.isFinite(lm.y) &&
    lm.visibility >= 0.25
  );
}

function drawGridBackground(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, '#0D131D');
  grad.addColorStop(1, '#090D12');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 1;
  const step = Math.max(28, Math.round(height / 12));
  for (let x = step; x < width; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = step; y < height; y += step) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawSchematicBike(
  ctx: CanvasRenderingContext2D,
  bike: SchematicBikeGeometry,
  W: number,
  H: number
): void {
  const px = (p: Point2D): Point2D => ({ x: p.x * W, y: p.y * H });
  const bb = px(bike.bb);
  const rear = px(bike.rearHub);
  const front = px(bike.frontHub);
  const seatCluster = px(bike.seatCluster);
  const saddleTail = px(bike.saddleTail);
  const saddleCenter = px(bike.saddleCenter);
  const saddleNose = px(bike.saddleNose);
  const htBot = px(bike.headTubeBottom);
  const htTop = px(bike.headTubeTop);
  const stemEnd = px(bike.stemEnd);
  const grip = px(bike.handlebarGrip);
  const crankNear = px(bike.crankTipNear);
  const crankFar = px(bike.crankTipFar);

  const rX = bike.wheelRadiusXNorm * W;
  const rY = bike.wheelRadiusYNorm * H;
  const scale = Math.max(0.65, Math.min(1.2, H / 420));

  ctx.save();

  // Trainer rear wheel riser / floor line
  const floorY = Math.max(rear.y + rY, front.y + rY);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(W * 0.06, floorY);
  ctx.lineTo(W * 0.94, floorY);
  ctx.stroke();

  // Wheels
  const drawWheel = (hub: Point2D): void => {
    ctx.strokeStyle = 'rgba(71, 85, 105, 0.72)';
    ctx.lineWidth = Math.max(3, 5 * scale);
    ctx.beginPath();
    ctx.ellipse(hub.x, hub.y, rX, rY, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.ellipse(hub.x, hub.y, rX * 0.88, rY * 0.88, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#64748B';
    ctx.beginPath();
    ctx.arc(hub.x, hub.y, 4 * scale, 0, Math.PI * 2);
    ctx.fill();
  };

  drawWheel(rear);
  drawWheel(front);

  // Far crank arm
  ctx.strokeStyle = 'rgba(100, 116, 139, 0.45)';
  ctx.lineWidth = 3 * scale;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(bb.x, bb.y);
  ctx.lineTo(crankFar.x, crankFar.y);
  ctx.stroke();

  // Frame main triangle & stays
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 4 * scale;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(rear.x, rear.y);
  ctx.lineTo(bb.x, bb.y);
  ctx.lineTo(htBot.x, htBot.y);
  ctx.lineTo(htTop.x, htTop.y);
  ctx.lineTo(seatCluster.x, seatCluster.y);
  ctx.lineTo(rear.x, rear.y);
  ctx.moveTo(bb.x, bb.y);
  ctx.lineTo(seatCluster.x, seatCluster.y);
  // Fork
  ctx.moveTo(htBot.x, htBot.y);
  ctx.lineTo(front.x, front.y);
  ctx.stroke();

  // Seatpost & saddle
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 3.2 * scale;
  ctx.beginPath();
  ctx.moveTo(seatCluster.x, seatCluster.y);
  ctx.lineTo(saddleCenter.x, saddleCenter.y);
  ctx.stroke();

  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 5 * scale;
  ctx.beginPath();
  ctx.moveTo(saddleTail.x, saddleTail.y);
  ctx.lineTo(saddleNose.x, saddleNose.y);
  ctx.stroke();

  // Stem & cockpit
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 3.5 * scale;
  ctx.beginPath();
  ctx.moveTo(htTop.x, htTop.y);
  ctx.lineTo(stemEnd.x, stemEnd.y);
  ctx.lineTo(grip.x, grip.y);
  ctx.stroke();

  if (bike.isTT && bike.aeroPad && bike.aeroExtensionTip) {
    const pad = px(bike.aeroPad);
    const tip = px(bike.aeroExtensionTip);
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 3 * scale;
    ctx.beginPath();
    ctx.moveTo(stemEnd.x, stemEnd.y);
    ctx.lineTo(pad.x, pad.y);
    ctx.lineTo(tip.x, tip.y);
    ctx.stroke();

    ctx.fillStyle = '#94A3B8';
    ctx.fillRect(pad.x - 10 * scale, pad.y - 3 * scale, 20 * scale, 5 * scale);
  } else if (bike.dropBarBottom) {
    const drop = px(bike.dropBarBottom);
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 3 * scale;
    ctx.beginPath();
    ctx.moveTo(grip.x, grip.y);
    ctx.quadraticCurveTo(grip.x + (grip.x - stemEnd.x) * 0.45, (grip.y + drop.y) * 0.5, drop.x, drop.y);
    ctx.stroke();
  }

  // Chainring & near crank arm
  const ringR = Math.max(12, Math.hypot(crankNear.x - bb.x, crankNear.y - bb.y) * 0.34);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(bb.x, bb.y, ringR, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 3.5 * scale;
  ctx.beginPath();
  ctx.moveTo(bb.x, bb.y);
  ctx.lineTo(crankNear.x, crankNear.y);
  ctx.stroke();

  ctx.fillStyle = '#38BDF8';
  ctx.beginPath();
  ctx.arc(bb.x, bb.y, 4.5 * scale, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawTrajectoryLoop(
  ctx: CanvasRenderingContext2D,
  points: readonly Point2D[],
  W: number,
  H: number,
  color: string,
  lineWidth: number,
  dashed = false
): void {
  if (points.length < 3) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  if (dashed) ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(points[0].x * W, points[0].y * H);
  for (let i = 1; i < points.length; i += 1) {
    ctx.lineTo(points[i].x * W, points[i].y * H);
  }
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  accent: string,
  W: number,
  H: number
): void {
  ctx.save();
  const fontSize = Math.max(10, Math.min(13, Math.round(H * 0.032)));
  ctx.font = `700 ${fontSize}px "JetBrains Mono", ui-monospace, monospace`;
  const metrics = ctx.measureText(text);
  const padX = 7;
  const boxW = metrics.width + padX * 2;
  const boxH = fontSize + 8;

  const bx = clamp(x - boxW / 2, 6, Math.max(6, W - boxW - 6));
  const by = clamp(y - boxH / 2, 6, Math.max(6, H - boxH - 6));

  ctx.fillStyle = 'rgba(11, 15, 20, 0.88)';
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(bx, by, boxW, boxH, 6);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#F8FAFC';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText(text, bx + boxW / 2, by + boxH / 2 + 0.5);
  ctx.restore();
}

function drawBone(
  ctx: CanvasRenderingContext2D,
  a: Landmark2D | undefined,
  b: Landmark2D | undefined,
  W: number,
  H: number,
  color: string,
  lineWidth: number
): void {
  if (!isUsableLandmark(a) || !isUsableLandmark(b)) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(a.x * W, a.y * H);
  ctx.lineTo(b.x * W, b.y * H);
  ctx.stroke();
}

function drawJointNode(
  ctx: CanvasRenderingContext2D,
  lm: Landmark2D | undefined,
  W: number,
  H: number,
  strokeColor: string,
  radius: number
): void {
  if (!isUsableLandmark(lm)) return;
  ctx.fillStyle = '#0B0F14';
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(lm.x * W, lm.y * H, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function drawFrontViewOverlay(
  ctx: CanvasRenderingContext2D,
  landmarks: readonly Landmark2D[],
  frontResult: FrontViewKneeResult | null | undefined,
  W: number,
  H: number
): void {
  const lHip = landmarks[POSE_LANDMARKS.LEFT_HIP];
  const rHip = landmarks[POSE_LANDMARKS.RIGHT_HIP];
  const lKnee = landmarks[POSE_LANDMARKS.LEFT_KNEE];
  const rKnee = landmarks[POSE_LANDMARKS.RIGHT_KNEE];
  const lAnkle = landmarks[POSE_LANDMARKS.LEFT_ANKLE];
  const rAnkle = landmarks[POSE_LANDMARKS.RIGHT_ANKLE];

  ctx.save();

  const corridorHalfNorm =
    frontResult && Number.isFinite(frontResult.corridorHalfNorm) && frontResult.corridorHalfNorm > 0
      ? frontResult.corridorHalfNorm
      : 15 / Math.max((frontResult?.mmPerPx ?? 2.6) * (frontResult?.frameWidth ?? 1280), 1);
  const corridorHalfPx = corridorHalfNorm * W;

  const drawLegPlumb = (
    hip: Landmark2D | undefined,
    knee: Landmark2D | undefined,
    ankle: Landmark2D | undefined,
    status: 'stable' | 'medial_valgus' | 'lateral_flare' | undefined
  ): void => {
    if (!isUsableLandmark(hip) || !isUsableLandmark(ankle)) return;
    const hx = hip.x * W;
    const hy = hip.y * H;
    const ax = ankle.x * W;
    const ay = ankle.y * H;

    // Safe ±15 mm tracking corridor
    ctx.fillStyle = 'rgba(34, 197, 94, 0.12)';
    ctx.beginPath();
    ctx.moveTo(hx - corridorHalfPx, hy);
    ctx.lineTo(hx + corridorHalfPx, hy);
    ctx.lineTo(ax + corridorHalfPx, ay);
    ctx.lineTo(ax - corridorHalfPx, ay);
    ctx.closePath();
    ctx.fill();

    // Hip -> Ankle plumb line
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 1.75;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(ax, ay);
    ctx.stroke();
    ctx.setLineDash([]);

    if (isUsableLandmark(knee)) {
      const kx = knee.x * W;
      const ky = knee.y * H;
      const denom = ay - hy;
      const t = Math.abs(denom) > 1 ? clamp((ky - hy) / denom, 0, 1) : 0.5;
      const pxAtKnee = hx + t * (ax - hx);
      const color =
        status === 'medial_valgus' ? '#EF4444' : status === 'lateral_flare' ? '#F59E0B' : '#22C55E';

      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(pxAtKnee, ky);
      ctx.lineTo(kx, ky);
      ctx.stroke();
    }
  };

  drawLegPlumb(lHip, lKnee, lAnkle, frontResult?.leftStatus);
  drawLegPlumb(rHip, rKnee, rAnkle, frontResult?.rightStatus);

  if (frontResult) {
    drawTrajectoryLoop(ctx, frontResult.leftKneeTrail, W, H, 'rgba(56, 189, 248, 0.6)', 2);
    drawTrajectoryLoop(ctx, frontResult.rightKneeTrail, W, H, 'rgba(245, 158, 11, 0.75)', 2);

    const pillColor =
      frontResult.status === 'stable'
        ? '#22C55E'
        : frontResult.status === 'medial_valgus'
          ? '#EF4444'
          : '#F59E0B';
    const labelText =
      frontResult.status === 'stable'
        ? `KNEE TRACKING ${frontResult.maxAbsDevMm.toFixed(1)} mm STABLE`
        : frontResult.status === 'medial_valgus'
          ? `VALGUS ${frontResult.maxAbsDevMm.toFixed(1)} mm`
          : `FLARE +${frontResult.maxAbsDevMm.toFixed(1)} mm`;
    drawPill(ctx, W * 0.5, H * 0.88, labelText, pillColor, W, H);
  }

  // Bilateral front skeleton
  const legColor =
    frontResult?.status === 'medial_valgus'
      ? '#EF4444'
      : frontResult?.status === 'lateral_flare'
        ? '#F59E0B'
        : '#22C55E';

  const boneW = Math.max(2.5, H * 0.009);
  drawBone(ctx, landmarks[POSE_LANDMARKS.LEFT_SHOULDER], landmarks[POSE_LANDMARKS.RIGHT_SHOULDER], W, H, '#38BDF8', boneW);
  drawBone(ctx, landmarks[POSE_LANDMARKS.LEFT_HIP], landmarks[POSE_LANDMARKS.RIGHT_HIP], W, H, '#38BDF8', boneW);
  drawBone(ctx, landmarks[POSE_LANDMARKS.LEFT_SHOULDER], landmarks[POSE_LANDMARKS.LEFT_HIP], W, H, '#38BDF8', boneW);
  drawBone(ctx, landmarks[POSE_LANDMARKS.RIGHT_SHOULDER], landmarks[POSE_LANDMARKS.RIGHT_HIP], W, H, '#38BDF8', boneW);
  drawBone(ctx, landmarks[POSE_LANDMARKS.LEFT_SHOULDER], landmarks[POSE_LANDMARKS.LEFT_ELBOW], W, H, '#94A3B8', boneW * 0.85);
  drawBone(ctx, landmarks[POSE_LANDMARKS.LEFT_ELBOW], landmarks[POSE_LANDMARKS.LEFT_WRIST], W, H, '#94A3B8', boneW * 0.85);
  drawBone(ctx, landmarks[POSE_LANDMARKS.RIGHT_SHOULDER], landmarks[POSE_LANDMARKS.RIGHT_ELBOW], W, H, '#94A3B8', boneW * 0.85);
  drawBone(ctx, landmarks[POSE_LANDMARKS.RIGHT_ELBOW], landmarks[POSE_LANDMARKS.RIGHT_WRIST], W, H, '#94A3B8', boneW * 0.85);

  drawBone(ctx, lHip, lKnee, W, H, frontResult?.leftStatus === 'stable' ? '#22C55E' : legColor, boneW * 1.15);
  drawBone(ctx, lKnee, lAnkle, W, H, frontResult?.leftStatus === 'stable' ? '#22C55E' : legColor, boneW * 1.15);
  drawBone(ctx, rHip, rKnee, W, H, frontResult?.rightStatus === 'stable' ? '#22C55E' : legColor, boneW * 1.15);
  drawBone(ctx, rKnee, rAnkle, W, H, frontResult?.rightStatus === 'stable' ? '#22C55E' : legColor, boneW * 1.15);

  const jointIndices = [
    POSE_LANDMARKS.LEFT_SHOULDER,
    POSE_LANDMARKS.RIGHT_SHOULDER,
    POSE_LANDMARKS.LEFT_HIP,
    POSE_LANDMARKS.RIGHT_HIP,
    POSE_LANDMARKS.LEFT_KNEE,
    POSE_LANDMARKS.RIGHT_KNEE,
    POSE_LANDMARKS.LEFT_ANKLE,
    POSE_LANDMARKS.RIGHT_ANKLE,
  ];
  const nodeR = Math.max(4, H * 0.013);
  for (const j of jointIndices) {
    drawJointNode(ctx, landmarks[j], W, H, '#F8FAFC', nodeR);
  }

  ctx.restore();
}

/**
 * Renders the main Dynamic Bike Fit HUD canvas (video or dark telemetry grid,
 * schematic bike, trajectory loops, 3 o'clock KOPS plumb, color-coded 33-pt skeleton,
 * and live angle callout pills).
 */
export function renderFitHudCanvas(params: RenderFitHudParams): void {
  const {
    ctx,
    width: W,
    height: H,
    video,
    mirrorVideo = false,
    landmarks,
    metrics,
    targetRanges,
    schematicBike,
    frontResult,
    isFrontView,
    toggles,
  } = params;

  ctx.clearRect(0, 0, W, H);

  if (video && video.readyState >= 2 && video.videoWidth > 0) {
    ctx.save();
    if (mirrorVideo) {
      ctx.translate(W, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, W, H);
    ctx.restore();
    ctx.fillStyle = 'rgba(11, 15, 20, 0.28)';
    ctx.fillRect(0, 0, W, H);
  } else {
    drawGridBackground(ctx, W, H);
  }

  if (isFrontView && landmarks) {
    drawFrontViewOverlay(ctx, landmarks, frontResult, W, H);
    return;
  }

  if (toggles.showBikeFrame && schematicBike) {
    drawSchematicBike(ctx, schematicBike, W, H);
  }

  // Trajectory loops
  if (toggles.showTrajectories && metrics?.trajectories) {
    drawTrajectoryLoop(ctx, metrics.trajectories.pedal, W, H, 'rgba(148, 163, 184, 0.45)', 1.5, true);
    drawTrajectoryLoop(ctx, metrics.trajectories.knee, W, H, 'rgba(56, 189, 248, 0.65)', 2);
    const hipColor =
      metrics.hipVerticalRockMm > targetRanges.hipVerticalRockMaxMm + 4
        ? 'rgba(239, 68, 68, 0.85)'
        : 'rgba(245, 158, 11, 0.78)';
    drawTrajectoryLoop(ctx, metrics.trajectories.hip, W, H, hipColor, 2.2);
    drawTrajectoryLoop(ctx, metrics.trajectories.shoulder, W, H, 'rgba(34, 197, 94, 0.55)', 1.8);
  }

  if (!landmarks || landmarks.length < 33) return;

  const activeSide: ActiveSide = metrics?.activeSide ?? 'right';
  const farSide: ActiveSide = activeSide === 'right' ? 'left' : 'right';
  const nearIdx = getSideIndices(activeSide);
  const farIdx = getSideIndices(farSide);
  const facingDir = metrics?.facingDir ?? 1;

  // Color-code near-side bones by clinical target health
  const kneeHealth = metrics
    ? evaluateTargetRange(
        metrics.bdcKneeFlexionDeg,
        targetRanges.bdcKneeFlexionDeg.min,
        targetRanges.bdcKneeFlexionDeg.max
      ).health
    : 'green';
  const backHealth = metrics
    ? evaluateTargetRange(
        metrics.backAngleDeg,
        targetRanges.backAngleDeg.min,
        targetRanges.backAngleDeg.max
      ).health
    : 'green';
  const shHealth = metrics
    ? evaluateTargetRange(
        metrics.shoulderAngleDeg,
        targetRanges.shoulderAngleDeg.min,
        targetRanges.shoulderAngleDeg.max
      ).health
    : 'green';
  const elHealth = metrics
    ? evaluateTargetRange(
        metrics.elbowAngleDeg,
        targetRanges.elbowAngleDeg.min,
        targetRanges.elbowAngleDeg.max
      ).health
    : 'green';

  const boneW = Math.max(3, H * 0.01);

  // Dimmed far-side limbs (30% opacity)
  ctx.save();
  ctx.globalAlpha = 0.28;
  drawBone(ctx, landmarks[farIdx.hip], landmarks[farIdx.knee], W, H, '#94A3B8', boneW * 0.85);
  drawBone(ctx, landmarks[farIdx.knee], landmarks[farIdx.ankle], W, H, '#94A3B8', boneW * 0.85);
  drawBone(ctx, landmarks[farIdx.ankle], landmarks[farIdx.footIndex], W, H, '#94A3B8', boneW * 0.75);
  drawBone(ctx, landmarks[farIdx.shoulder], landmarks[farIdx.elbow], W, H, '#94A3B8', boneW * 0.75);
  drawBone(ctx, landmarks[farIdx.elbow], landmarks[farIdx.wrist], W, H, '#94A3B8', boneW * 0.75);
  ctx.restore();

  // 3 o'clock KOPS vertical plumb line
  if (toggles.showKopsPlumb) {
    const kneeLm = landmarks[nearIdx.knee];
    const footLm = landmarks[nearIdx.footIndex];
    if (isUsableLandmark(kneeLm) && isUsableLandmark(footLm)) {
      const kx = kneeLm.x * W;
      const ky = kneeLm.y * H;
      const fx = footLm.x * W;
      const fy = footLm.y * H;
      const kopsHealth = metrics
        ? evaluateTargetRange(
            metrics.kopsOffsetMm,
            targetRanges.kopsOffsetMm.min,
            targetRanges.kopsOffsetMm.max
          ).health
        : 'green';
      const kopsColor = STATUS_COLORS[kopsHealth];

      ctx.save();
      ctx.strokeStyle = kopsColor;
      ctx.lineWidth = 1.75;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(kx, ky);
      ctx.lineTo(kx, fy + 10);
      ctx.stroke();
      ctx.setLineDash([]);

      // Horizontal offset bracket at pedal level
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(kx, fy);
      ctx.lineTo(fx, fy);
      ctx.stroke();

      if (metrics) {
        const sign = metrics.kopsOffsetMm >= 0 ? '+' : '';
        drawPill(
          ctx,
          (kx + fx) * 0.5,
          fy + 22,
          `KOPS ${sign}${metrics.kopsOffsetMm.toFixed(0)} mm`,
          kopsColor,
          W,
          H
        );
      }
      ctx.restore();
    }
  }

  // Active near-side bones
  const torsoColor = STATUS_COLORS[backHealth];
  const legColor = STATUS_COLORS[kneeHealth];
  const uArmColor = STATUS_COLORS[shHealth];
  const fArmColor = STATUS_COLORS[elHealth];

  drawBone(ctx, landmarks[nearIdx.hip], landmarks[nearIdx.shoulder], W, H, torsoColor, boneW * 1.15);
  drawBone(ctx, landmarks[nearIdx.shoulder], landmarks[nearIdx.ear], W, H, '#CBD5E1', boneW * 0.85);
  drawBone(ctx, landmarks[nearIdx.ear], landmarks[POSE_LANDMARKS.NOSE], W, H, '#CBD5E1', boneW * 0.7);
  drawBone(ctx, landmarks[nearIdx.shoulder], landmarks[nearIdx.elbow], W, H, uArmColor, boneW);
  drawBone(ctx, landmarks[nearIdx.elbow], landmarks[nearIdx.wrist], W, H, fArmColor, boneW);
  drawBone(ctx, landmarks[nearIdx.hip], landmarks[nearIdx.knee], W, H, legColor, boneW * 1.15);
  drawBone(ctx, landmarks[nearIdx.knee], landmarks[nearIdx.ankle], W, H, legColor, boneW * 1.15);
  drawBone(ctx, landmarks[nearIdx.ankle], landmarks[nearIdx.footIndex], W, H, '#38BDF8', boneW * 0.9);
  drawBone(ctx, landmarks[nearIdx.heel], landmarks[nearIdx.footIndex], W, H, '#38BDF8', boneW * 0.7);

  // Near-side joint nodes
  const nodeR = Math.max(4, H * 0.014);
  drawJointNode(ctx, landmarks[nearIdx.ear], W, H, '#CBD5E1', nodeR * 0.8);
  drawJointNode(ctx, landmarks[nearIdx.shoulder], W, H, torsoColor, nodeR);
  drawJointNode(ctx, landmarks[nearIdx.elbow], W, H, fArmColor, nodeR * 0.9);
  drawJointNode(ctx, landmarks[nearIdx.wrist], W, H, fArmColor, nodeR * 0.8);
  drawJointNode(ctx, landmarks[nearIdx.hip], W, H, torsoColor, nodeR * 1.1);
  drawJointNode(ctx, landmarks[nearIdx.knee], W, H, legColor, nodeR * 1.1);
  drawJointNode(ctx, landmarks[nearIdx.ankle], W, H, '#38BDF8', nodeR * 0.95);
  drawJointNode(ctx, landmarks[nearIdx.footIndex], W, H, '#38BDF8', nodeR * 0.85);

  // Live angle callout pills
  if (toggles.showAnglePills) {
    const hipLm = landmarks[nearIdx.hip];
    const kneeLm = landmarks[nearIdx.knee];
    const shLm = landmarks[nearIdx.shoulder];
    const ankleLm = landmarks[nearIdx.ankle];

    const hipDeg = angle2D(shLm, hipLm, kneeLm, W, H);
    const kneeInt = angle2D(hipLm, kneeLm, ankleLm, W, H);
    const backDeg = segmentAngleFromHorizontal(hipLm, shLm, W, H, facingDir);

    if (hipDeg !== null && isUsableLandmark(hipLm)) {
      drawPill(ctx, hipLm.x * W - 36 * facingDir, hipLm.y * H - 16, `Hip ${Math.round(hipDeg)}°`, torsoColor, W, H);
    }
    if (kneeInt !== null && isUsableLandmark(kneeLm)) {
      const flex = cyclingKneeFlexion(kneeInt);
      drawPill(
        ctx,
        kneeLm.x * W + 44 * facingDir,
        kneeLm.y * H - 12,
        `Knee ${Math.round(flex)}°`,
        legColor,
        W,
        H
      );
    }
    if (backDeg !== null && isUsableLandmark(shLm) && isUsableLandmark(hipLm)) {
      drawPill(
        ctx,
        (shLm.x + hipLm.x) * 0.5 * W - 12 * facingDir,
        (shLm.y + hipLm.y) * 0.5 * H - 24,
        `Back ${Math.round(backDeg)}°`,
        torsoColor,
        W,
        H
      );
    }
  }
}

function getAlignmentAnchor(
  session: BikeFitSession,
  landmarks: readonly Landmark2D[] | undefined
): Point2D {
  if (
    session.metrics.crankCenterNorm &&
    Number.isFinite(session.metrics.crankCenterNorm.x) &&
    Number.isFinite(session.metrics.crankCenterNorm.y)
  ) {
    return session.metrics.crankCenterNorm;
  }
  if (landmarks && landmarks.length >= 33) {
    const idx = getSideIndices(session.metrics.activeSide);
    const hip = landmarks[idx.hip];
    if (isUsableLandmark(hip)) return { x: hip.x, y: hip.y };
  }
  return { x: 0.46, y: 0.72 };
}

function drawAlignedSessionSkeleton(
  ctx: CanvasRenderingContext2D,
  landmarks: readonly Landmark2D[],
  side: ActiveSide,
  offset: Point2D,
  W: number,
  H: number,
  color: string,
  alpha: number
): void {
  const idx = getSideIndices(side);
  const shifted = (lm: Landmark2D | undefined): Landmark2D | undefined =>
    isUsableLandmark(lm) ? { ...lm, x: lm.x + offset.x, y: lm.y + offset.y } : undefined;

  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 1);
  const boneW = Math.max(3, H * 0.012);
  drawBone(ctx, shifted(landmarks[idx.hip]), shifted(landmarks[idx.shoulder]), W, H, color, boneW * 1.15);
  drawBone(ctx, shifted(landmarks[idx.shoulder]), shifted(landmarks[idx.ear]), W, H, color, boneW * 0.85);
  drawBone(ctx, shifted(landmarks[idx.shoulder]), shifted(landmarks[idx.elbow]), W, H, color, boneW);
  drawBone(ctx, shifted(landmarks[idx.elbow]), shifted(landmarks[idx.wrist]), W, H, color, boneW);
  drawBone(ctx, shifted(landmarks[idx.hip]), shifted(landmarks[idx.knee]), W, H, color, boneW * 1.15);
  drawBone(ctx, shifted(landmarks[idx.knee]), shifted(landmarks[idx.ankle]), W, H, color, boneW * 1.15);
  drawBone(ctx, shifted(landmarks[idx.ankle]), shifted(landmarks[idx.footIndex]), W, H, color, boneW * 0.9);

  const nodeR = Math.max(4, H * 0.014);
  for (const key of [idx.shoulder, idx.elbow, idx.wrist, idx.hip, idx.knee, idx.ankle, idx.footIndex]) {
    drawJointNode(ctx, shifted(landmarks[key]), W, H, color, nodeR);
  }
  ctx.restore();
}

/**
 * Renders Before/After comparison overlay aligned on Bottom Bracket / Hip,
 * supporting both Opacity Fader (0-100%) and Vertical Split Wipe (0-100%).
 * Gracefully degrades if thumbnails or keyframe landmarks were pruned by storage quota.
 */
export function renderCompareOverlayCanvas(params: RenderCompareOverlayParams): void {
  const { ctx, width: W, height: H, sessionA, sessionB, phase, mode, sliderPct, imageA, imageB } =
    params;

  ctx.clearRect(0, 0, W, H);
  drawGridBackground(ctx, W, H);

  const lmA = sessionA.keyframeLandmarks?.[phase];
  const lmB = sessionB.keyframeLandmarks?.[phase];
  const anchorA = getAlignmentAnchor(sessionA, lmA);
  const anchorB = getAlignmentAnchor(sessionB, lmB);
  const offsetB: Point2D = { x: anchorA.x - anchorB.x, y: anchorA.y - anchorB.y };
  const t = clamp(sliderPct / 100, 0, 1);

  const drawLayer = (
    isAfter: boolean,
    alpha: number
  ): void => {
    const img = isAfter ? imageB : imageA;
    const lm = isAfter ? lmB : lmA;
    const session = isAfter ? sessionB : sessionA;
    const color = isAfter ? '#38BDF8' : '#F59E0B';
    const offset: Point2D = isAfter ? offsetB : { x: 0, y: 0 };

    if (img && img.complete && img.naturalWidth > 0) {
      ctx.save();
      ctx.globalAlpha = alpha * 0.55;
      ctx.drawImage(img, offset.x * W, offset.y * H, W, H);
      ctx.restore();
    }

    if (lm && lm.length >= 33) {
      drawAlignedSessionSkeleton(ctx, lm, session.metrics.activeSide, offset, W, H, color, alpha);
    }
  };

  if (!lmA && !lmB && !imageA && !imageB) {
    ctx.save();
    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 13px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      'Keyframe pose snapshots were pruned for storage — compare exact angle deltas below.',
      W / 2,
      H / 2
    );
    ctx.restore();
    return;
  }

  // Draw Bottom Bracket alignment crosshair
  ctx.save();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.setLineDash([4, 4]);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(anchorA.x * W, 0);
  ctx.lineTo(anchorA.x * W, H);
  ctx.moveTo(0, anchorA.y * H);
  ctx.lineTo(W, anchorA.y * H);
  ctx.stroke();
  ctx.restore();

  if (mode === 'fader') {
    const alphaA = 1 - t * 0.78;
    const alphaB = 0.22 + t * 0.78;
    drawLayer(false, alphaA);
    drawLayer(true, alphaB);
  } else {
    const splitX = W * t;
    // Left side: Before (A)
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, splitX, H);
    ctx.clip();
    drawLayer(false, 0.96);
    ctx.restore();

    // Right side: After (B)
    ctx.save();
    ctx.beginPath();
    ctx.rect(splitX, 0, W - splitX, H);
    ctx.clip();
    drawLayer(true, 0.96);
    ctx.restore();

    // Vertical divider & handle
    ctx.save();
    ctx.strokeStyle = '#F8FAFC';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(splitX, 0);
    ctx.lineTo(splitX, H);
    ctx.stroke();

    ctx.fillStyle = '#0B0F14';
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(splitX, H / 2, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#F8FAFC';
    ctx.font = '700 11px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('↔', splitX, H / 2 + 0.5);
    ctx.restore();
  }

  // Corner legends
  drawPill(ctx, 64, 22, `BEFORE · ${sessionA.overallScore}`, '#F59E0B', W, H);
  drawPill(ctx, W - 62, 22, `AFTER · ${sessionB.overallScore}`, '#38BDF8', W, H);
}
