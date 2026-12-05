import type {
  AngleBand,
  GymBikeAngleProfile,
  GymSeriesPoint,
  HealthStatus,
  RepSummary,
} from '../types/biomechanics';
import { clamp } from '../engine/geometry';

export interface DisplacementChartInput {
  series: readonly GymSeriesPoint[];
  reps: readonly RepSummary[];
  topHeightCm: number;
  bottomHeightCm: number;
  baselineHeightCm: number;
  avgRepTimeSec: number;
  avgRomCm: number;
  widthPx?: number;
  heightPx?: number;
}

export interface VelocityPowerChartInput {
  reps: readonly RepSummary[];
  velocityLossPct: number;
  widthPx?: number;
  heightPx?: number;
}

export interface HipKneeAngleChartInput {
  series: readonly GymSeriesPoint[];
  hipTargetBand?: AngleBand | null;
  kneeTargetBand?: AngleBand | null;
  mirrorTarget?: GymBikeAngleProfile | null;
  widthPx?: number;
  heightPx?: number;
}

export interface TorsoShinChartInput {
  series: readonly GymSeriesPoint[];
  torsoTargetBand?: AngleBand | null;
  shinTargetBand?: AngleBand | null;
  mirrorTarget?: GymBikeAngleProfile | null;
  widthPx?: number;
  heightPx?: number;
}

export function isCanvas2DAvailable(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 2;
    return c.getContext('2d') !== null;
  } catch {
    return false;
  }
}

function createHighDpiCanvas(
  logicalW: number,
  logicalH: number,
  dpr = 2
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(logicalW * dpr);
    canvas.height = Math.round(logicalH * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, logicalW, logicalH);
    return { canvas, ctx };
  } catch {
    return null;
  }
}

function repStatusColor(status: HealthStatus): string {
  if (status === 'red') return '#EF4444';
  if (status === 'yellow') return '#F59E0B';
  return '#22C55E';
}

function drawPlotFrame(
  ctx: CanvasRenderingContext2D,
  left: number,
  top: number,
  plotW: number,
  plotH: number
): void {
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(left, top, plotW, plotH);
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1;
  ctx.strokeRect(left, top, plotW, plotH);
}

// ============================================================================
// 1. @jeremyparkphd-Style Vertical Load Displacement Chart
// ============================================================================

export function renderDisplacementChartPng(input: DisplacementChartInput): string | null {
  const w = input.widthPx ?? 600;
  const h = input.heightPx ?? 240;
  const surface = createHighDpiCanvas(w, h, 2);
  if (!surface) return null;
  const { canvas, ctx } = surface;

  const margin = { top: 28, right: 98, bottom: 30, left: 46 };
  const plotW = w - margin.left - margin.right;
  const plotH = h - margin.top - margin.bottom;

  // Header strip
  ctx.font = '700 11px "Plus Jakarta Sans", sans-serif';
  ctx.fillStyle = '#0F172A';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('Vertical Load Displacement vs. Time', margin.left, 14);

  ctx.font = '600 10px "JetBrains Mono", monospace';
  ctx.fillStyle = '#475569';
  ctx.textAlign = 'right';
  ctx.fillText(
    `Reps: ${input.reps.length} · Avg: ${input.avgRepTimeSec.toFixed(1)}s · ROM: ${Math.round(input.avgRomCm)} cm`,
    w - 10,
    14
  );

  drawPlotFrame(ctx, margin.left, margin.top, plotW, plotH);

  if (input.series.length < 2) {
    ctx.font = '500 11px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = '#64748B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Insufficient series data for displacement plot', margin.left + plotW * 0.5, margin.top + plotH * 0.5);
    return canvas.toDataURL('image/png');
  }

  const tMin = input.series[0].t;
  const tMax = Math.max(input.series[input.series.length - 1].t, tMin + 1);
  const heights = input.series.map((s) => s.hCm).filter((v) => Number.isFinite(v));
  if (Number.isFinite(input.topHeightCm)) heights.push(input.topHeightCm);
  if (Number.isFinite(input.bottomHeightCm)) heights.push(input.bottomHeightCm);
  if (Number.isFinite(input.baselineHeightCm)) heights.push(input.baselineHeightCm);

  const rawMin = heights.length > 0 ? Math.min(...heights) : 0;
  const rawMax = heights.length > 0 ? Math.max(...heights) : 100;
  const span = Math.max(10, rawMax - rawMin);
  const yMin = rawMin - span * 0.14;
  const yMax = rawMax + span * 0.18;

  const xOf = (t: number): number => margin.left + ((t - tMin) / (tMax - tMin)) * plotW;
  const yOf = (cm: number): number => margin.top + plotH - ((cm - yMin) / (yMax - yMin)) * plotH;

  // Horizontal grid ticks
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 0.8;
  ctx.font = '500 9px "JetBrains Mono", monospace';
  ctx.fillStyle = '#64748B';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= 4; i += 1) {
    const val = yMin + (i / 4) * (yMax - yMin);
    const py = yOf(val);
    ctx.beginPath();
    ctx.moveTo(margin.left, py);
    ctx.lineTo(margin.left + plotW, py);
    ctx.stroke();
    ctx.fillText(`${Math.round(val)}`, margin.left - 6, py);
  }

  // Green shaded concentric rep drive bands
  for (let i = 0; i < input.reps.length; i += 1) {
    const rep = input.reps[i];
    const x1 = clamp(xOf(rep.concentricStartSec), margin.left, margin.left + plotW);
    const x2 = clamp(
      xOf(rep.concentricStartSec + rep.concentricSec),
      margin.left,
      margin.left + plotW
    );
    const bw = Math.max(3, x2 - x1);
    ctx.fillStyle = 'rgba(34, 197, 94, 0.20)';
    ctx.fillRect(x1, margin.top, bw, plotH);
    ctx.strokeStyle = 'rgba(22, 163, 74, 0.45)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x1, margin.top, bw, plotH);

    const midX = x1 + bw * 0.5;
    // Bold rep number badge
    ctx.beginPath();
    ctx.arc(midX, margin.top + 13, 8.5, 0, Math.PI * 2);
    ctx.fillStyle = '#16A34A';
    ctx.fill();
    ctx.font = '700 9.5px "JetBrains Mono", monospace';
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(rep.repNumber), midX, margin.top + 13.5);

    if (bw >= 24) {
      ctx.font = '600 8.5px "JetBrains Mono", monospace';
      ctx.fillStyle = '#166534';
      ctx.fillText(`${rep.meanConcentricVelocityMs.toFixed(2)}`, midX, margin.top + 28);
    }
  }

  // Horizontal landmark lines with vertical collision nudge
  const landmarks: Array<{ label: string; value: number; color: string }> = [
    { label: `TOP ${Math.round(input.topHeightCm)} cm`, value: input.topHeightCm, color: '#0284C7' },
    {
      label: `BOT ${Math.round(input.bottomHeightCm)} cm`,
      value: input.bottomHeightCm,
      color: '#D97706',
    },
    {
      label: `BASE ${Math.round(input.baselineHeightCm)} cm`,
      value: input.baselineHeightCm,
      color: '#64748B',
    },
  ];
  const labelYs: number[] = [];

  for (let i = 0; i < landmarks.length; i += 1) {
    const lm = landmarks[i];
    if (!Number.isFinite(lm.value)) continue;
    const py = clamp(yOf(lm.value), margin.top + 4, margin.top + plotH - 4);
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = lm.color;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(margin.left, py);
    ctx.lineTo(margin.left + plotW, py);
    ctx.stroke();
    ctx.setLineDash([]);

    let textY = py;
    for (let j = 0; j < labelYs.length; j += 1) {
      if (Math.abs(textY - labelYs[j]) < 12) {
        textY = clamp(labelYs[j] + 12, margin.top + 8, margin.top + plotH - 6);
      }
    }
    labelYs.push(textY);

    ctx.font = '700 9px "JetBrains Mono", monospace';
    ctx.fillStyle = lm.color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(lm.label, margin.left + plotW + 6, textY);
    ctx.restore();
  }

  // Displacement polyline
  ctx.strokeStyle = '#0284C7';
  ctx.lineWidth = 2.4;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < input.series.length; i += 1) {
    const px = xOf(input.series[i].t);
    const py = yOf(input.series[i].hCm);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();

  // X-axis time ticks
  ctx.font = '500 9px "JetBrains Mono", monospace';
  ctx.fillStyle = '#64748B';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let i = 0; i <= 5; i += 1) {
    const t = tMin + (i / 5) * (tMax - tMin);
    ctx.fillText(`${t.toFixed(1)}s`, xOf(t), margin.top + plotH + 6);
  }

  return canvas.toDataURL('image/png');
}

// ============================================================================
// 2. Velocity & Power Decay Bar Chart with -20% VL Threshold
// ============================================================================

export function renderVelocityPowerChartPng(input: VelocityPowerChartInput): string | null {
  const w = input.widthPx ?? 600;
  const h = input.heightPx ?? 155;
  const surface = createHighDpiCanvas(w, h, 2);
  if (!surface) return null;
  const { canvas, ctx } = surface;

  const margin = { top: 26, right: 56, bottom: 26, left: 46 };
  const plotW = w - margin.left - margin.right;
  const plotH = h - margin.top - margin.bottom;

  ctx.font = '700 11px "Plus Jakarta Sans", sans-serif';
  ctx.fillStyle = '#0F172A';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('Rep Velocity (m/s) & Estimated Power (W)', margin.left, 13);

  ctx.font = '600 10px "JetBrains Mono", monospace';
  ctx.fillStyle = input.velocityLossPct > 20 ? '#DC2626' : '#16A34A';
  ctx.textAlign = 'right';
  ctx.fillText(`Velocity Loss: ${input.velocityLossPct.toFixed(1)}%`, w - 10, 13);

  drawPlotFrame(ctx, margin.left, margin.top, plotW, plotH);

  if (input.reps.length === 0) {
    ctx.font = '500 11px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = '#64748B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('No completed reps recorded', margin.left + plotW * 0.5, margin.top + plotH * 0.5);
    return canvas.toDataURL('image/png');
  }

  const maxV = Math.max(0.5, ...input.reps.map((r) => r.meanConcentricVelocityMs)) * 1.18;
  const maxP = Math.max(100, ...input.reps.map((r) => r.meanPowerW)) * 1.18;
  const bestV = Math.max(...input.reps.map((r) => r.meanConcentricVelocityMs));
  const yVel = (v: number): number => margin.top + plotH - (clamp(v, 0, maxV) / maxV) * plotH;
  const yPow = (p: number): number => margin.top + plotH - (clamp(p, 0, maxP) / maxP) * plotH;

  const slotW = plotW / input.reps.length;
  const velBarW = clamp(slotW * 0.42, 10, 36);
  const powBarW = clamp(slotW * 0.24, 6, 20);

  for (let i = 0; i < input.reps.length; i += 1) {
    const rep = input.reps[i];
    const cx = margin.left + slotW * (i + 0.5);
    const vx = cx - (velBarW + powBarW + 3) * 0.5;
    const vy = yVel(rep.meanConcentricVelocityMs);
    ctx.fillStyle = repStatusColor(rep.status);
    ctx.fillRect(vx, vy, velBarW, margin.top + plotH - vy);

    const px = vx + velBarW + 3;
    const py = yPow(rep.meanPowerW);
    ctx.fillStyle = 'rgba(99, 102, 241, 0.72)';
    ctx.fillRect(px, py, powBarW, margin.top + plotH - py);

    ctx.font = '700 8.5px "JetBrains Mono", monospace';
    ctx.fillStyle = '#0F172A';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(rep.meanConcentricVelocityMs.toFixed(2), vx + velBarW * 0.5, vy - 2);

    if (input.reps.length <= 8) {
      ctx.fillStyle = '#4F46E5';
      ctx.fillText(`${Math.round(rep.meanPowerW)}W`, px + powBarW * 0.5, py - 2);
    }

    ctx.fillStyle = '#475569';
    ctx.textBaseline = 'top';
    ctx.fillText(`R${rep.repNumber}`, cx, margin.top + plotH + 6);
  }

  // -20% Velocity Loss threshold line
  if (bestV > 0) {
    const yLimit = yVel(bestV * 0.8);
    ctx.save();
    ctx.setLineDash([5, 3]);
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(margin.left, yLimit);
    ctx.lineTo(margin.left + plotW, yLimit);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.font = '700 8.5px "JetBrains Mono", monospace';
    ctx.fillStyle = '#DC2626';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`-20% VL (${(bestV * 0.8).toFixed(2)} m/s)`, margin.left + plotW - 4, yLimit - 2);
    ctx.restore();
  }

  return canvas.toDataURL('image/png');
}

// ============================================================================
// 3 & 4. Dual Joint-Angle Time-Series Charts (Hip/Knee & Torso/Shin)
// ============================================================================

interface DualSeriesSpec {
  title: string;
  series: readonly GymSeriesPoint[];
  getA: (pt: GymSeriesPoint) => number | null;
  getB: (pt: GymSeriesPoint) => number | null;
  labelA: string;
  labelB: string;
  colorA: string;
  colorB: string;
  bandA?: AngleBand | null;
  bandB?: AngleBand | null;
  refLines: Array<{ label: string; deg: number; color: string }>;
  yDomain?: [number, number];
  widthPx: number;
  heightPx: number;
}

function renderDualAngleChart(spec: DualSeriesSpec): string | null {
  const surface = createHighDpiCanvas(spec.widthPx, spec.heightPx, 2);
  if (!surface) return null;
  const { canvas, ctx } = surface;

  const margin = { top: 28, right: 92, bottom: 28, left: 46 };
  const plotW = spec.widthPx - margin.left - margin.right;
  const plotH = spec.heightPx - margin.top - margin.bottom;

  // Title & Legend
  ctx.font = '700 11px "Plus Jakarta Sans", sans-serif';
  ctx.fillStyle = '#0F172A';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(spec.title, margin.left, 14);

  ctx.font = '700 9.5px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillStyle = spec.colorB;
  ctx.fillText(`● ${spec.labelB}`, spec.widthPx - 12, 14);
  const wB = ctx.measureText(`● ${spec.labelB}`).width;
  ctx.fillStyle = spec.colorA;
  ctx.fillText(`● ${spec.labelA}`, spec.widthPx - 24 - wB, 14);

  drawPlotFrame(ctx, margin.left, margin.top, plotW, plotH);

  if (spec.series.length < 2) {
    ctx.font = '500 11px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = '#64748B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('No joint angle series recorded', margin.left + plotW * 0.5, margin.top + plotH * 0.5);
    return canvas.toDataURL('image/png');
  }

  const tMin = spec.series[0].t;
  const tMax = Math.max(spec.series[spec.series.length - 1].t, tMin + 1);
  const vals: number[] = [];
  for (let i = 0; i < spec.series.length; i += 1) {
    const a = spec.getA(spec.series[i]);
    const b = spec.getB(spec.series[i]);
    if (a !== null && Number.isFinite(a)) vals.push(a);
    if (b !== null && Number.isFinite(b)) vals.push(b);
  }
  for (let i = 0; i < spec.refLines.length; i += 1) {
    vals.push(spec.refLines[i].deg);
  }
  const yMin = spec.yDomain ? spec.yDomain[0] : Math.max(0, Math.floor((Math.min(...vals, 30) - 10) / 10) * 10);
  const yMax = spec.yDomain ? spec.yDomain[1] : Math.min(185, Math.ceil((Math.max(...vals, 100) + 10) / 10) * 10);

  const xOf = (t: number): number => margin.left + ((t - tMin) / (tMax - tMin)) * plotW;
  const yOf = (deg: number): number =>
    margin.top + plotH - ((clamp(deg, yMin, yMax) - yMin) / Math.max(yMax - yMin, 1)) * plotH;

  // Grid lines
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 0.8;
  ctx.font = '500 9px "JetBrains Mono", monospace';
  ctx.fillStyle = '#64748B';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= 4; i += 1) {
    const deg = yMin + (i / 4) * (yMax - yMin);
    const py = yOf(deg);
    ctx.beginPath();
    ctx.moveTo(margin.left, py);
    ctx.lineTo(margin.left + plotW, py);
    ctx.stroke();
    ctx.fillText(`${Math.round(deg)}°`, margin.left - 6, py);
  }

  // Shaded target bands
  const drawBand = (band: AngleBand | null | undefined, fill: string): void => {
    if (!band) return;
    const yTop = yOf(band.max);
    const yBot = yOf(band.min);
    ctx.fillStyle = fill;
    ctx.fillRect(margin.left, yTop, plotW, Math.max(1, yBot - yTop));
  };
  drawBand(spec.bandA, 'rgba(2, 132, 199, 0.10)');
  drawBand(spec.bandB, 'rgba(22, 163, 74, 0.10)');

  // Optional Mirror reference dashed lines
  const placedRefYs: number[] = [];
  for (let i = 0; i < spec.refLines.length; i += 1) {
    const ref = spec.refLines[i];
    const py = yOf(ref.deg);
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = ref.color;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(margin.left, py);
    ctx.lineTo(margin.left + plotW, py);
    ctx.stroke();
    ctx.setLineDash([]);

    let ty = py;
    for (let j = 0; j < placedRefYs.length; j += 1) {
      if (Math.abs(ty - placedRefYs[j]) < 11) {
        ty = clamp(placedRefYs[j] + 11, margin.top + 8, margin.top + plotH - 6);
      }
    }
    placedRefYs.push(ty);

    ctx.font = '600 8.5px "JetBrains Mono", monospace';
    ctx.fillStyle = ref.color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(ref.label, margin.left + plotW + 5, ty);
    ctx.restore();
  }

  // Null-gap safe line plotter
  const drawSeriesLine = (getVal: (pt: GymSeriesPoint) => number | null, color: string): void => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    let inSegment = false;
    for (let i = 0; i < spec.series.length; i += 1) {
      const val = getVal(spec.series[i]);
      if (val === null || !Number.isFinite(val)) {
        inSegment = false;
        continue;
      }
      const px = xOf(spec.series[i].t);
      const py = yOf(val);
      if (!inSegment) {
        ctx.moveTo(px, py);
        inSegment = true;
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.stroke();
  };

  drawSeriesLine(spec.getA, spec.colorA);
  drawSeriesLine(spec.getB, spec.colorB);

  // X ticks
  ctx.font = '500 9px "JetBrains Mono", monospace';
  ctx.fillStyle = '#64748B';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let i = 0; i <= 5; i += 1) {
    const t = tMin + (i / 5) * (tMax - tMin);
    ctx.fillText(`${t.toFixed(1)}s`, xOf(t), margin.top + plotH + 6);
  }

  return canvas.toDataURL('image/png');
}

export function renderHipKneeAngleChartPng(input: HipKneeAngleChartInput): string | null {
  const refLines: Array<{ label: string; deg: number; color: string }> = [];
  if (input.mirrorTarget) {
    refLines.push(
      {
        label: `Hip Cls ${Math.round(input.mirrorTarget.targets.hipClosedDeg.ideal)}°`,
        deg: input.mirrorTarget.targets.hipClosedDeg.ideal,
        color: '#0369A1',
      },
      {
        label: `Hip Opn ${Math.round(input.mirrorTarget.targets.hipOpenDeg.ideal)}°`,
        deg: input.mirrorTarget.targets.hipOpenDeg.ideal,
        color: '#0284C7',
      },
      {
        label: `Knee BDC ${Math.round(input.mirrorTarget.targets.kneeExtensionBdcIntDeg.ideal)}°`,
        deg: input.mirrorTarget.targets.kneeExtensionBdcIntDeg.ideal,
        color: '#15803D',
      }
    );
  }

  return renderDualAngleChart({
    title: 'Hip & Knee Joint Angles vs. Time',
    series: input.series,
    getA: (pt) => pt.hipDeg,
    getB: (pt) => pt.kneeDeg,
    labelA: 'Hip (°)',
    labelB: 'Knee (°)',
    colorA: '#0284C7',
    colorB: '#16A34A',
    bandA: input.hipTargetBand,
    bandB: input.kneeTargetBand,
    refLines,
    yDomain: [40, 185],
    widthPx: input.widthPx ?? 600,
    heightPx: input.heightPx ?? 250,
  });
}

export function renderTorsoShinStabilityChartPng(input: TorsoShinChartInput): string | null {
  const refLines: Array<{ label: string; deg: number; color: string }> = [];
  if (input.mirrorTarget) {
    const bikeTorsoFromVert = Math.round(
      clamp(90 - input.mirrorTarget.targets.torsoBackAngleDeg.ideal, 0, 90)
    );
    refLines.push(
      {
        label: `Bike Torso ${bikeTorsoFromVert}°`,
        deg: bikeTorsoFromVert,
        color: '#B45309',
      },
      {
        label: `Bike Shin ${Math.round(input.mirrorTarget.targets.shinAngleDeg.ideal)}°`,
        deg: input.mirrorTarget.targets.shinAngleDeg.ideal,
        color: '#6D28D9',
      }
    );
  }

  return renderDualAngleChart({
    title: 'Torso & Shin Stability Angles vs. Time',
    series: input.series,
    getA: (pt) => pt.torsoDeg,
    getB: (pt) => pt.shinDeg,
    labelA: 'Torso (°)',
    labelB: 'Shin (°)',
    colorA: '#D97706',
    colorB: '#7C3AED',
    bandA: input.torsoTargetBand,
    bandB: input.shinTargetBand,
    refLines,
    yDomain: [0, 100],
    widthPx: input.widthPx ?? 600,
    heightPx: input.heightPx ?? 185,
  });
}
