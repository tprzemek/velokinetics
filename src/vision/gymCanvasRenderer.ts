import type {
  ActiveSide,
  ExerciseOrMobilityId,
  FacingDir,
  GhostSkeleton,
  GymFrameAngles,
  GymViewMode,
  HealthStatus,
  Landmark2D,
  LoadPathPoint,
  Point2D,
  SegmentStatusMap,
  SkeletonSegmentKey,
} from '../types/biomechanics';
import {
  POSE_LANDMARKS,
  clamp,
  getSideIndices,
  midfootPlumbX,
} from '../engine/geometry';
import type { ExtractedFloatMask } from './mediapipeLoader';

export const HUD_COLORS = {
  bg: '#0B0F14',
  surface: '#121821',
  green: '#22C55E',
  yellow: '#F59E0B',
  red: '#EF4444',
  cyan: '#38BDF8',
  neutral: '#94A3B8',
  farSide: '#64748B',
  pillBg: 'rgba(15, 23, 42, 0.90)',
  text: '#F8FAFC',
} as const;

export interface GymHudRenderOptions {
  width: number;
  height: number;
  exerciseId: ExerciseOrMobilityId;
  viewMode: GymViewMode;
  landmarks: readonly Landmark2D[] | null;
  angles?: GymFrameAngles | null;
  segmentStatuses?: SegmentStatusMap;
  activeSide: ActiveSide;
  facingDir: FacingDir;
  cmPerPx: number;
  sourceMedia?: CanvasImageSource | null;
  isDemoMode: boolean;
  mirrored: boolean;
  showGhost: boolean;
  ghost?: GhostSkeleton | null;
  isMirrorTargetActive?: boolean;
  showPlumbLine: boolean;
  showLoadTrail: boolean;
  loadTrail?: readonly LoadPathPoint[];
  showSegmentationMask?: boolean;
  segmentationMask?: ExtractedFloatMask | null;
  maskCache?: MaskCanvasCache;
  inZoneGlow?: boolean;
  externalLoadKg?: number;
  /** Optional 2-point manual calibration overlay markers in normalized [0,1] coords */
  calibrationPoints?: readonly Point2D[];
}

export interface KeyframeSnapshotParams {
  exerciseId: ExerciseOrMobilityId;
  viewMode?: GymViewMode;
  landmarks: readonly Landmark2D[];
  angles: GymFrameAngles;
  segmentStatuses: SegmentStatusMap;
  activeSide: ActiveSide;
  facingDir: FacingDir;
  cmPerPx: number;
  ghost?: GhostSkeleton | null;
  loadTrail?: readonly LoadPathPoint[];
  sourceMedia?: CanvasImageSource | null;
  mirrored?: boolean;
  width?: number;
  height?: number;
  isMirrorTargetActive?: boolean;
  externalLoadKg?: number;
}

function statusToColor(status: HealthStatus | undefined): string {
  if (status === 'green') return HUD_COLORS.green;
  if (status === 'yellow') return HUD_COLORS.yellow;
  if (status === 'red') return HUD_COLORS.red;
  return HUD_COLORS.neutral;
}

function statusToWidth(status: HealthStatus | undefined): number {
  if (status === 'red') return 5.5;
  if (status === 'green' || status === 'yellow') return 4.5;
  return 2.5;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export class MaskCanvasCache {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private imageData: ImageData | null = null;
  private width = 0;
  private height = 0;

  renderToCanvas(
    destCtx: CanvasRenderingContext2D,
    mask: ExtractedFloatMask,
    destWidth: number,
    destHeight: number,
    mirrored: boolean
  ): void {
    if (typeof document === 'undefined' || mask.width <= 0 || mask.height <= 0) return;

    if (!this.canvas || this.width !== mask.width || this.height !== mask.height) {
      this.canvas = document.createElement('canvas');
      this.canvas.width = mask.width;
      this.canvas.height = mask.height;
      this.ctx = this.canvas.getContext('2d');
      this.imageData = this.ctx ? this.ctx.createImageData(mask.width, mask.height) : null;
      this.width = mask.width;
      this.height = mask.height;
    }

    if (!this.ctx || !this.imageData || !this.canvas) return;
    const out = this.imageData.data;
    const src = mask.data;
    const w = mask.width;
    const h = mask.height;
    const threshold = 0.5;

    for (let y = 0; y < h; y += 1) {
      const rowOffset = y * w;
      for (let x = 0; x < w; x += 1) {
        const idx = rowOffset + x;
        const p = idx * 4;
        if (src[idx] > threshold) {
          const isEdge =
            x === 0 ||
            x === w - 1 ||
            y === 0 ||
            y === h - 1 ||
            src[idx - 1] <= threshold ||
            src[idx + 1] <= threshold ||
            src[idx - w] <= threshold ||
            src[idx + w] <= threshold;
          out[p] = 56;
          out[p + 1] = 189;
          out[p + 2] = 248;
          out[p + 3] = isEdge ? 136 : 36;
        } else {
          out[p] = 0;
          out[p + 1] = 0;
          out[p + 2] = 0;
          out[p + 3] = 0;
        }
      }
    }

    this.ctx.putImageData(this.imageData, 0, 0);

    destCtx.save();
    if (mirrored) {
      destCtx.translate(destWidth, 0);
      destCtx.scale(-1, 1);
    }
    destCtx.drawImage(this.canvas, 0, 0, destWidth, destHeight);
    destCtx.restore();
  }

  dispose(): void {
    this.canvas = null;
    this.ctx = null;
    this.imageData = null;
    this.width = 0;
    this.height = 0;
  }
}

function drawDemoBackdrop(
  ctx: CanvasRenderingContext2D,
  options: GymHudRenderOptions,
  mapX: (px: number) => number
): void {
  const { width, height, landmarks, activeSide, cmPerPx, exerciseId, externalLoadKg } = options;

  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, '#0B0F14');
  grad.addColorStop(1, '#111827');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Minor & Major calibration grid
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
  ctx.beginPath();
  for (let x = 40; x < width; x += 40) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let y = 40; y < height; y += 40) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();

  ctx.strokeStyle = 'rgba(56, 189, 248, 0.09)';
  ctx.beginPath();
  for (let x = 160; x < width; x += 160) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let y = 160; y < height; y += 160) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();

  const idx = getSideIndices(activeSide);
  const heelLm = landmarks?.[idx.heel];
  const floorY =
    exerciseId !== 'leg_press' && heelLm && heelLm.visibility >= 0.4
      ? clamp(heelLm.y * height + 4, height * 0.72, height * 0.96)
      : height * 0.9;

  ctx.fillStyle = '#080B10';
  ctx.fillRect(0, floorY, width, height - floorY);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, floorY);
  ctx.lineTo(width, floorY);
  ctx.stroke();

  // Elevation ruler ticks on left margin
  if (cmPerPx > 0 && exerciseId !== 'leg_press') {
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.fillStyle = '#64748B';
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.35)';
    ctx.lineWidth = 1;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const marks = [0, 50, 100, 150, 200];
    for (let i = 0; i < marks.length; i += 1) {
      const cm = marks[i];
      const y = floorY - cm / cmPerPx;
      if (y < 24 || y > height - 8) continue;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(10, y);
      ctx.stroke();
      ctx.fillText(`${cm}cm`, 14, y);
    }
  }

  // Synced virtual equipment graphic (barbell, plates, dumbbell, or 45-deg sled)
  if (!landmarks || landmarks.length < 33) return;
  const activeWrist = landmarks[idx.wrist];
  const activeShoulder = landmarks[idx.shoulder];
  const activeAnkle = landmarks[idx.ankle];

  if (exerciseId === 'leg_press' && activeAnkle && activeAnkle.visibility >= 0.4) {
    const ax = mapX(activeAnkle.x * width);
    const ay = activeAnkle.y * height;
    const dir = (options.mirrored ? -1 : 1) * options.facingDir;
    ctx.save();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(ax - dir * 130, ay + 130);
    ctx.lineTo(ax + dir * 70, ay - 70);
    ctx.stroke();

    // Footplate perpendicular to 45 deg sled
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ax - dir * 24, ay - 24);
    ctx.lineTo(ax + dir * 24, ay + 24);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (exerciseId === 'ohp_front') {
    const lW = landmarks[POSE_LANDMARKS.LEFT_WRIST];
    const rW = landmarks[POSE_LANDMARKS.RIGHT_WRIST];
    if (lW && rW && lW.visibility >= 0.4 && rW.visibility >= 0.4) {
      const lx = mapX(lW.x * width);
      const ly = lW.y * height;
      const rx = mapX(rW.x * width);
      const ry = rW.y * height;
      const dx = rx - lx;
      const dy = ry - ly;
      const x1 = lx - dx * 0.28;
      const y1 = ly - dy * 0.28;
      const x2 = rx + dx * 0.28;
      const y2 = ry + dy * 0.28;

      ctx.save();
      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      // Twin bumper plates
      ctx.fillStyle = '#1E293B';
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 2;
      const plateW = 10;
      const plateH = 38;
      for (const [px, py] of [
        [x1 + dx * 0.06, y1 + dy * 0.06],
        [x2 - dx * 0.06, y2 - dy * 0.06],
      ]) {
        ctx.fillRect(px - plateW * 0.5, py - plateH * 0.5, plateW, plateH);
        ctx.strokeRect(px - plateW * 0.5, py - plateH * 0.5, plateW, plateH);
      }
      ctx.restore();
    }
    return;
  }

  if (exerciseId === 'rdl' || exerciseId === 'squat_back' || exerciseId === 'ohp_side') {
    const anchor = exerciseId === 'squat_back' ? activeShoulder : activeWrist;
    if (anchor && anchor.visibility >= 0.4) {
      const cx = mapX(anchor.x * width);
      const cy = anchor.y * height;
      const r = cmPerPx > 0 ? clamp(22.5 / cmPerPx, 15, 34) : 24;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(30, 41, 59, 0.72)';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#38BDF8';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.24, 0, Math.PI * 2);
      ctx.fillStyle = '#94A3B8';
      ctx.fill();

      if (externalLoadKg !== undefined && externalLoadKg > 0) {
        ctx.font = '700 10px "JetBrains Mono", monospace';
        ctx.fillStyle = '#E2E8F0';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${Math.round(externalLoadKg)}kg`, cx, cy + r * 0.56);
      }
      ctx.restore();
    }
    return;
  }

  if (
    (exerciseId === 'squat_goblet' || exerciseId === 'split_squat' || exerciseId === 'step_up') &&
    activeWrist &&
    activeWrist.visibility >= 0.4
  ) {
    const cx = mapX(activeWrist.x * width);
    const cy = activeWrist.y * height;
    ctx.save();
    ctx.fillStyle = '#1E293B';
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 2;
    drawRoundedRectPath(ctx, cx - 14, cy - 10, 28, 20, 5);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

function drawPlumbLineLayer(
  ctx: CanvasRenderingContext2D,
  options: GymHudRenderOptions,
  mapX: (px: number) => number
): void {
  const { width, height, landmarks, activeSide, exerciseId, angles } = options;
  if (!landmarks || landmarks.length < 33 || exerciseId === 'leg_press') return;

  if (exerciseId === 'ohp_front') {
    const lH = landmarks[POSE_LANDMARKS.LEFT_HIP];
    const rH = landmarks[POSE_LANDMARKS.RIGHT_HIP];
    if (lH && rH && lH.visibility >= 0.4 && rH.visibility >= 0.4) {
      const cx = mapX(0.5 * (lH.x + rH.x) * width);
      ctx.save();
      ctx.setLineDash([6, 6]);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx, 16);
      ctx.lineTo(cx, height - 16);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
    return;
  }

  const rawPlumbX = midfootPlumbX(landmarks, activeSide, width);
  if (rawPlumbX === null) return;
  const plumbX = mapX(rawPlumbX);

  ctx.save();
  ctx.setLineDash([6, 6]);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
  ctx.lineWidth = 1.75;
  ctx.beginPath();
  ctx.moveTo(plumbX, 12);
  ctx.lineTo(plumbX, height - 18);
  ctx.stroke();
  ctx.setLineDash([]);

  // MIDFOOT badge near bottom
  const badgeText = 'MIDFOOT';
  ctx.font = '700 10px "JetBrains Mono", monospace';
  const tw = ctx.measureText(badgeText).width;
  const bw = tw + 12;
  const bh = 18;
  const bx = clamp(plumbX - bw * 0.5, 6, width - bw - 6);
  const by = clamp(height - bh - 8, 6, height - bh - 4);
  drawRoundedRectPath(ctx, bx, by, bw, bh, 5);
  ctx.fillStyle = HUD_COLORS.pillBg;
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.5)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#CBD5E1';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, bx + bw * 0.5, by + bh * 0.5);

  // Live drift connector + pill
  const idx = getSideIndices(activeSide);
  const wrist = landmarks[idx.wrist];
  const drift = angles?.plumbDriftCm;
  if (drift != null && Number.isFinite(drift) && wrist && wrist.visibility >= 0.4) {
    const wx = mapX(wrist.x * width);
    const wy = wrist.y * height;
    const absDrift = Math.abs(drift);
    const driftColor =
      absDrift <= 4 ? HUD_COLORS.green : absDrift <= 8 ? HUD_COLORS.yellow : HUD_COLORS.red;

    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = driftColor;
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    ctx.moveTo(plumbX, wy);
    ctx.lineTo(wx, wy);
    ctx.stroke();
    ctx.setLineDash([]);

    const pillText = `PATH ${absDrift.toFixed(1)} cm`;
    ctx.font = '700 11px "JetBrains Mono", monospace';
    const pw = ctx.measureText(pillText).width + 14;
    const ph = 22;
    const px = clamp(0.5 * (plumbX + wx) - pw * 0.5, 8, width - pw - 8);
    const py = clamp(wy - ph - 10, 8, height - ph - 8);
    drawRoundedRectPath(ctx, px, py, pw, ph, 6);
    ctx.fillStyle = HUD_COLORS.pillBg;
    ctx.fill();
    ctx.strokeStyle = driftColor;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = HUD_COLORS.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(pillText, px + pw * 0.5, py + ph * 0.5);
  }

  ctx.restore();
}

function drawGhostLayer(
  ctx: CanvasRenderingContext2D,
  ghost: GhostSkeleton,
  width: number,
  mapX: (px: number) => number
): void {
  const pt = (p: Point2D): Point2D => ({ x: mapX(p.x), y: p.y });
  const capsuleW = clamp(width * 0.032, 16, 28);

  const strokeChains = (chains: Point2D[][]): void => {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Outer translucent blue capsule
    ctx.strokeStyle = 'rgba(14, 165, 233, 0.18)';
    ctx.lineWidth = capsuleW;
    for (let i = 0; i < chains.length; i += 1) {
      const c = chains[i];
      if (c.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(c[0].x, c[0].y);
      for (let j = 1; j < c.length; j += 1) {
        ctx.lineTo(c[j].x, c[j].y);
      }
      ctx.stroke();
    }

    // Glowing inner blue skeleton
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.80)';
    ctx.lineWidth = 5;
    ctx.shadowColor = 'rgba(56, 189, 248, 0.45)';
    ctx.shadowBlur = 10;
    for (let i = 0; i < chains.length; i += 1) {
      const c = chains[i];
      if (c.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(c[0].x, c[0].y);
      for (let j = 1; j < c.length; j += 1) {
        ctx.lineTo(c[j].x, c[j].y);
      }
      ctx.stroke();
    }
    ctx.shadowBlur = 0;
    ctx.restore();
  };

  if (ghost.view === 'front' && ghost.frontJoints) {
    const fj = ghost.frontJoints;
    const lHip = pt(fj.leftHip);
    const rHip = pt(fj.rightHip);
    const lSh = pt(fj.leftShoulder);
    const rSh = pt(fj.rightShoulder);
    const lEl = pt(fj.leftElbow);
    const rEl = pt(fj.rightElbow);
    const lWr = pt(fj.leftWrist);
    const rWr = pt(fj.rightWrist);
    const head = pt(fj.head);
    const shMid: Point2D = { x: 0.5 * (lSh.x + rSh.x), y: 0.5 * (lSh.y + rSh.y) };

    strokeChains([
      [lHip, rHip, rSh, lSh, lHip],
      [lSh, lEl, lWr],
      [rSh, rEl, rWr],
      [shMid, head],
    ]);

    const torsoPx = Math.hypot(lSh.x - lHip.x, lSh.y - lHip.y);
    const headR = clamp(torsoPx * 0.22, 10, 24);
    ctx.save();
    ctx.beginPath();
    ctx.arc(head.x, head.y, headR, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(14, 165, 233, 0.20)';
    ctx.fill();
    ctx.strokeStyle = HUD_COLORS.cyan;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.restore();
    return;
  }

  const j = ghost.joints;
  const ankle = pt(j.ankle);
  const knee = pt(j.knee);
  const hip = pt(j.hip);
  const shoulder = pt(j.shoulder);
  const head = pt(j.head);
  const elbow = pt(j.elbow);
  const wrist = pt(j.wrist);

  strokeChains([
    [ankle, knee, hip, shoulder, head],
    [shoulder, elbow, wrist],
  ]);

  const torsoPx = Math.hypot(shoulder.x - hip.x, shoulder.y - hip.y);
  const headR = clamp(torsoPx * 0.22, 10, 24);
  ctx.save();
  ctx.beginPath();
  ctx.arc(head.x, head.y, headR, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(14, 165, 233, 0.20)';
  ctx.fill();
  ctx.strokeStyle = HUD_COLORS.cyan;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.restore();
}

function drawLoadTrailLayer(
  ctx: CanvasRenderingContext2D,
  trail: readonly LoadPathPoint[],
  width: number,
  height: number,
  mapX: (px: number) => number
): void {
  const n = trail.length;
  if (n < 2) return;

  const toCanvasPt = (p: LoadPathPoint): Point2D => {
    const isPx = Math.abs(p.x) > 1.5 || Math.abs(p.y) > 1.5;
    const rawX = isPx ? p.x : p.x * width;
    const rawY = isPx ? p.y : p.y * height;
    return { x: mapX(rawX), y: rawY };
  };

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let i = 1; i < n; i += 1) {
    const prev = toCanvasPt(trail[i - 1]);
    const curr = toCanvasPt(trail[i]);
    const t = i / (n - 1);
    const pt = trail[i];

    const absDrift = Math.abs(pt.driftCm);
    const color =
      absDrift > 10
        ? HUD_COLORS.red
        : absDrift > 6
          ? HUD_COLORS.yellow
          : pt.phase === 'concentric'
            ? HUD_COLORS.green
            : HUD_COLORS.cyan;

    ctx.globalAlpha = 0.22 + 0.76 * t;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2 + 3 * t;
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.lineTo(curr.x, curr.y);
    ctx.stroke();
  }

  const last = toCanvasPt(trail[n - 1]);
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.arc(last.x, last.y, 5.5, 0, Math.PI * 2);
  ctx.fillStyle = HUD_COLORS.cyan;
  ctx.shadowColor = HUD_COLORS.cyan;
  ctx.shadowBlur = 10;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.restore();
}

function drawSkeletonLayer(
  ctx: CanvasRenderingContext2D,
  options: GymHudRenderOptions,
  mapX: (px: number) => number
): void {
  const { width, height, landmarks, activeSide, viewMode, segmentStatuses } = options;
  if (!landmarks || landmarks.length < 33) return;

  const vis = (i: number): boolean => {
    const lm = landmarks[i];
    return (
      lm !== undefined &&
      Number.isFinite(lm.x) &&
      Number.isFinite(lm.y) &&
      lm.visibility >= 0.4
    );
  };
  const pt = (i: number): Point2D => ({
    x: mapX(landmarks[i].x * width),
    y: landmarks[i].y * height,
  });

  const drawSeg = (a: number, b: number, color: string, lw: number, alpha = 1): void => {
    if (!vis(a) || !vis(b)) return;
    const pa = pt(a);
    const pb = pt(b);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.stroke();
    ctx.restore();
  };

  const drawJoint = (i: number, color: string): void => {
    if (!vis(i)) return;
    const p = pt(i);
    ctx.save();
    ctx.beginPath();
    ctx.arc(p.x, p.y, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#0F172A';
    ctx.stroke();
    ctx.restore();
  };

  const st = (key: SkeletonSegmentKey): HealthStatus | undefined => segmentStatuses?.[key];

  if (viewMode === 'front') {
    const torsoCol = statusToColor(st('torso'));
    drawSeg(POSE_LANDMARKS.LEFT_SHOULDER, POSE_LANDMARKS.RIGHT_SHOULDER, torsoCol, 3.5);
    drawSeg(POSE_LANDMARKS.LEFT_HIP, POSE_LANDMARKS.RIGHT_HIP, torsoCol, 3.5);
    drawSeg(POSE_LANDMARKS.LEFT_SHOULDER, POSE_LANDMARKS.LEFT_HIP, torsoCol, 3.5);
    drawSeg(POSE_LANDMARKS.RIGHT_SHOULDER, POSE_LANDMARKS.RIGHT_HIP, torsoCol, 3.5);

    drawSeg(POSE_LANDMARKS.LEFT_HIP, POSE_LANDMARKS.LEFT_KNEE, HUD_COLORS.neutral, 2.5, 0.65);
    drawSeg(POSE_LANDMARKS.LEFT_KNEE, POSE_LANDMARKS.LEFT_ANKLE, HUD_COLORS.neutral, 2.5, 0.65);
    drawSeg(POSE_LANDMARKS.RIGHT_HIP, POSE_LANDMARKS.RIGHT_KNEE, HUD_COLORS.neutral, 2.5, 0.65);
    drawSeg(POSE_LANDMARKS.RIGHT_KNEE, POSE_LANDMARKS.RIGHT_ANKLE, HUD_COLORS.neutral, 2.5, 0.65);

    const lArmSt = st('leftArm') ?? 'green';
    const rArmSt = st('rightArm') ?? 'green';
    drawSeg(
      POSE_LANDMARKS.LEFT_SHOULDER,
      POSE_LANDMARKS.LEFT_ELBOW,
      statusToColor(lArmSt),
      statusToWidth(lArmSt)
    );
    drawSeg(
      POSE_LANDMARKS.LEFT_ELBOW,
      POSE_LANDMARKS.LEFT_WRIST,
      statusToColor(lArmSt),
      statusToWidth(lArmSt)
    );
    drawSeg(
      POSE_LANDMARKS.RIGHT_SHOULDER,
      POSE_LANDMARKS.RIGHT_ELBOW,
      statusToColor(rArmSt),
      statusToWidth(rArmSt)
    );
    drawSeg(
      POSE_LANDMARKS.RIGHT_ELBOW,
      POSE_LANDMARKS.RIGHT_WRIST,
      statusToColor(rArmSt),
      statusToWidth(rArmSt)
    );

    const barStatus: HealthStatus =
      lArmSt === 'red' || rArmSt === 'red'
        ? 'red'
        : lArmSt === 'yellow' || rArmSt === 'yellow'
          ? 'yellow'
          : 'green';
    drawSeg(POSE_LANDMARKS.LEFT_WRIST, POSE_LANDMARKS.RIGHT_WRIST, statusToColor(barStatus), 3.5);

    for (const j of [
      POSE_LANDMARKS.LEFT_SHOULDER,
      POSE_LANDMARKS.LEFT_ELBOW,
      POSE_LANDMARKS.LEFT_WRIST,
    ]) {
      drawJoint(j, statusToColor(lArmSt));
    }
    for (const j of [
      POSE_LANDMARKS.RIGHT_SHOULDER,
      POSE_LANDMARKS.RIGHT_ELBOW,
      POSE_LANDMARKS.RIGHT_WRIST,
    ]) {
      drawJoint(j, statusToColor(rArmSt));
    }
    drawJoint(POSE_LANDMARKS.LEFT_HIP, torsoCol);
    drawJoint(POSE_LANDMARKS.RIGHT_HIP, torsoCol);
    return;
  }

  // Side view: far side muted first, then active side
  const farSide: ActiveSide = activeSide === 'left' ? 'right' : 'left';
  const farIdx = getSideIndices(farSide);
  drawSeg(farIdx.hip, farIdx.shoulder, HUD_COLORS.farSide, 2, 0.25);
  drawSeg(farIdx.hip, farIdx.knee, HUD_COLORS.farSide, 2, 0.25);
  drawSeg(farIdx.knee, farIdx.ankle, HUD_COLORS.farSide, 2, 0.25);
  drawSeg(farIdx.shoulder, farIdx.elbow, HUD_COLORS.farSide, 2, 0.25);
  drawSeg(farIdx.elbow, farIdx.wrist, HUD_COLORS.farSide, 2, 0.25);

  const idx = getSideIndices(activeSide);
  const segs: Array<[number, number, SkeletonSegmentKey]> = [
    [idx.shoulder, idx.ear, 'neckHead'],
    [idx.hip, idx.shoulder, 'torso'],
    [idx.hip, idx.knee, 'thigh'],
    [idx.knee, idx.ankle, 'shin'],
    [idx.shoulder, idx.elbow, 'upperArm'],
    [idx.elbow, idx.wrist, 'forearm'],
  ];

  for (let i = 0; i < segs.length; i += 1) {
    const [a, b, key] = segs[i];
    const s = st(key);
    drawSeg(a, b, statusToColor(s), statusToWidth(s), s ? 1 : 0.6);
  }

  // Foot triangle
  const footCol = statusToColor(st('shin'));
  drawSeg(idx.ankle, idx.heel, footCol, 2.8, 0.85);
  drawSeg(idx.heel, idx.footIndex, footCol, 2.8, 0.85);
  drawSeg(idx.ankle, idx.footIndex, footCol, 2.2, 0.7);

  drawJoint(idx.ear, statusToColor(st('neckHead')));
  drawJoint(idx.shoulder, statusToColor(st('torso')));
  drawJoint(idx.hip, statusToColor(st('thigh')));
  drawJoint(idx.knee, statusToColor(st('shin')));
  drawJoint(idx.ankle, statusToColor(st('shin')));
  drawJoint(idx.elbow, statusToColor(st('upperArm')));
  drawJoint(idx.wrist, statusToColor(st('forearm')));
}

interface PillSpec {
  text: string;
  anchorX: number;
  anchorY: number;
  status: HealthStatus | undefined;
}

function drawAnglePillsLayer(
  ctx: CanvasRenderingContext2D,
  options: GymHudRenderOptions,
  mapX: (px: number) => number
): void {
  const {
    width,
    height,
    landmarks,
    angles,
    segmentStatuses,
    activeSide,
    exerciseId,
    isMirrorTargetActive,
  } = options;
  if (!landmarks || landmarks.length < 33 || !angles) return;

  const idx = getSideIndices(activeSide);
  const vis = (i: number): boolean => {
    const lm = landmarks[i];
    return lm !== undefined && Number.isFinite(lm.x) && Number.isFinite(lm.y) && lm.visibility >= 0.4;
  };
  const pt = (i: number): Point2D => ({
    x: mapX(landmarks[i].x * width),
    y: landmarks[i].y * height,
  });

  const pills: PillSpec[] = [];
  const addPill = (label: string, val: number | null | undefined, lmIdx: number, statusKey: SkeletonSegmentKey, dx = 16, dy = -16): void => {
    if (val === null || val === undefined || !Number.isFinite(val) || !vis(lmIdx)) return;
    const p = pt(lmIdx);
    pills.push({
      text: `${label} ${Math.round(val)}°`,
      anchorX: p.x + dx,
      anchorY: p.y + dy,
      status: segmentStatuses?.[statusKey],
    });
  };

  if (isMirrorTargetActive) {
    addPill('TORSO', angles.torsoFromHorizontalDeg, idx.shoulder, 'torso', 14, -22);
    addPill('HIP', angles.hipDeg, idx.hip, 'thigh', -78, -14);
    addPill('KNEE', angles.kneeDeg, idx.knee, 'shin', 14, -12);
    addPill('SHLDR', angles.shoulderDeg, idx.elbow, 'upperArm', 14, 10);
  } else if (exerciseId === 'ohp_front') {
    addPill('L ELB', angles.elbowLeftDeg, POSE_LANDMARKS.LEFT_ELBOW, 'leftArm', -82, -14);
    addPill('R ELB', angles.elbowRightDeg, POSE_LANDMARKS.RIGHT_ELBOW, 'rightArm', 14, -14);
    if (angles.barTiltDeg != null && Number.isFinite(angles.barTiltDeg) && vis(POSE_LANDMARKS.NOSE)) {
      const p = pt(POSE_LANDMARKS.NOSE);
      pills.push({
        text: `TILT ${angles.barTiltDeg.toFixed(1)}°`,
        anchorX: p.x - 42,
        anchorY: p.y - 38,
        status: segmentStatuses?.leftArm === 'red' || segmentStatuses?.rightArm === 'red' ? 'red' : 'green',
      });
    }
  } else if (exerciseId === 'ohp_side') {
    addPill('ELBOW', angles.elbowDeg, idx.elbow, 'forearm', 14, -16);
    addPill('TORSO', angles.torsoSignedDeg, idx.hip, 'torso', -84, -16);
    addPill('SHLDR', angles.shoulderDeg, idx.shoulder, 'upperArm', 14, -24);
  } else if (exerciseId === 'leg_press') {
    addPill('KNEE', angles.kneeDeg, idx.knee, 'shin', 14, -22);
    addPill('HIP', angles.hipDeg, idx.hip, 'thigh', -74, -20);
  } else if (exerciseId === 'mob_hamstring') {
    addPill('HIP', angles.hipDeg, idx.hip, 'torso', -74, -20);
    addPill('KNEE', angles.kneeDeg, idx.knee, 'thigh', 14, -12);
  } else if (exerciseId === 'mob_hip_flexion') {
    addPill('HIP', angles.hipDeg, idx.hip, 'thigh', -76, -20);
    addPill('TORSO', angles.torsoFromVerticalDeg, idx.shoulder, 'torso', 14, -18);
  } else if (exerciseId === 'mob_ankle') {
    addPill('SHIN', angles.shinFromVerticalDeg, idx.knee, 'shin', 14, -18);
  } else if (exerciseId === 'mob_thoracic') {
    addPill('SHLDR', angles.shoulderDeg, idx.shoulder, 'upperArm', 14, -20);
    addPill('ELBOW', angles.elbowDeg, idx.elbow, 'forearm', 14, -14);
  } else if (exerciseId === 'rdl') {
    addPill('HIP', angles.hipDeg, idx.hip, 'torso', -78, -22);
    addPill('KNEE', angles.kneeDeg, idx.knee, 'thigh', 14, -10);
    addPill('TORSO', angles.torsoFromVerticalDeg, idx.shoulder, 'torso', 14, -24);
    addPill('SHIN', angles.shinFromVerticalDeg, idx.ankle, 'shin', 14, -20);
  } else {
    addPill('KNEE', angles.kneeDeg, idx.knee, 'shin', 14, -14);
    addPill('HIP', angles.hipDeg, idx.hip, 'thigh', -78, -16);
    addPill('TORSO', angles.torsoFromVerticalDeg, idx.shoulder, 'torso', 14, -24);
    addPill('SHIN', angles.shinFromVerticalDeg, idx.ankle, 'shin', 14, -18);
  }

  ctx.save();
  ctx.font = '700 13px "JetBrains Mono", monospace';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const placedRects: Array<{ x: number; y: number; w: number; h: number }> = [];
  const ph = 26;

  for (let i = 0; i < Math.min(4, pills.length); i += 1) {
    const pill = pills[i];
    const tw = ctx.measureText(pill.text).width;
    const pw = tw + 16;
    const x = clamp(pill.anchorX, 8, width - pw - 8);
    let y = clamp(pill.anchorY, 8, height - ph - 8);

    // Simple vertical de-overlap pass
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const overlaps = placedRects.some(
        (r) => x < r.x + r.w + 4 && x + pw + 4 > r.x && y < r.y + r.h + 4 && y + ph + 4 > r.y
      );
      if (!overlaps) break;
      y = clamp(y + (attempt % 2 === 0 ? ph + 6 : -(ph + 6)), 8, height - ph - 8);
    }

    placedRects.push({ x, y, w: pw, h: ph });
    const borderCol = statusToColor(pill.status ?? 'green');

    drawRoundedRectPath(ctx, x, y, pw, ph, 7);
    ctx.fillStyle = HUD_COLORS.pillBg;
    ctx.fill();
    ctx.strokeStyle = borderCol;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.fillStyle = HUD_COLORS.text;
    ctx.fillText(pill.text, x + 8, y + ph * 0.5);
  }

  ctx.restore();
}

function drawCalibrationOverlay(
  ctx: CanvasRenderingContext2D,
  points: readonly Point2D[],
  width: number,
  height: number
): void {
  if (points.length === 0) return;
  ctx.save();
  const pxPts = points.map((p) => ({ x: p.x * width, y: p.y * height }));
  if (pxPts.length >= 2) {
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(pxPts[0].x, pxPts[0].y);
    ctx.lineTo(pxPts[1].x, pxPts[1].y);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  for (let i = 0; i < pxPts.length; i += 1) {
    const p = pxPts[i];
    ctx.beginPath();
    ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
    ctx.fillStyle = '#38BDF8';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#0B0F14';
    ctx.stroke();
  }
  ctx.restore();
}

export function renderGymHudFrame(
  ctx: CanvasRenderingContext2D,
  options: GymHudRenderOptions
): void {
  const { width, height } = options;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;

  const mapX = (px: number): number => (options.mirrored ? width - px : px);

  ctx.clearRect(0, 0, width, height);

  // Layer 0: Backdrop / Source Media
  if (options.sourceMedia) {
    ctx.save();
    if (options.mirrored) {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(options.sourceMedia, 0, 0, width, height);
    ctx.restore();
  } else if (options.isDemoMode) {
    drawDemoBackdrop(ctx, options, mapX);
  }

  // Layer 1: Optional Segmentation Mask Tint
  if (options.showSegmentationMask && options.segmentationMask && options.maskCache) {
    options.maskCache.renderToCanvas(
      ctx,
      options.segmentationMask,
      width,
      height,
      options.mirrored
    );
  }

  // Layer 2: Midfoot Plumb Line
  if (options.showPlumbLine) {
    drawPlumbLineLayer(ctx, options, mapX);
  }

  // Layer 3: Moving Blue Reference Ghost
  if (options.showGhost && options.ghost) {
    drawGhostLayer(ctx, options.ghost, width, mapX);
  }

  // Layer 4: Load Path Trail
  if (options.showLoadTrail && options.loadTrail && options.loadTrail.length >= 2) {
    drawLoadTrailLayer(ctx, options.loadTrail, width, height, mapX);
  }

  // Layer 5: Color-Coded Coaching Skeleton
  drawSkeletonLayer(ctx, options, mapX);

  // Layer 6: Floating High-Contrast Angle Callout Pills
  drawAnglePillsLayer(ctx, options, mapX);

  // Optional 2-Point Manual Calibration Markers
  if (options.calibrationPoints && options.calibrationPoints.length > 0) {
    drawCalibrationOverlay(ctx, options.calibrationPoints, width, height);
  }

  // Layer 7: In-Zone Border Glow
  if (options.inZoneGlow) {
    ctx.save();
    ctx.strokeStyle = 'rgba(34, 197, 94, 0.60)';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, width - 6, height - 6);
    ctx.restore();
  }
}

export function renderKeyframeSnapshotDataUrl(params: KeyframeSnapshotParams): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const width = params.width ?? 640;
    const height = params.height ?? 420;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    renderGymHudFrame(ctx, {
      width,
      height,
      exerciseId: params.exerciseId,
      viewMode: params.viewMode ?? (params.exerciseId === 'ohp_front' ? 'front' : 'side'),
      landmarks: params.landmarks,
      angles: params.angles,
      segmentStatuses: params.segmentStatuses,
      activeSide: params.activeSide,
      facingDir: params.facingDir,
      cmPerPx: params.cmPerPx,
      sourceMedia: params.sourceMedia ?? null,
      isDemoMode: !params.sourceMedia,
      mirrored: params.mirrored ?? false,
      showGhost: Boolean(params.ghost),
      ghost: params.ghost ?? null,
      isMirrorTargetActive: params.isMirrorTargetActive ?? false,
      showPlumbLine: true,
      showLoadTrail: Boolean(params.loadTrail && params.loadTrail.length >= 2),
      loadTrail: params.loadTrail,
      externalLoadKg: params.externalLoadKg,
    });

    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}
