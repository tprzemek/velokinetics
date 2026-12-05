import { jsPDF } from 'jspdf';
import type {
  AngleBand,
  GymBikeAngleProfile,
  GymSeriesPoint,
  HealthStatus,
  RepSummary,
  RiderProfile,
  SavedGymWorkout,
} from '../types/biomechanics';
import { POSE_LANDMARKS, clamp } from '../engine/geometry';
import {
  renderDisplacementChartPng,
  renderHipKneeAngleChartPng,
  renderTorsoShinStabilityChartPng,
  renderVelocityPowerChartPng,
} from './chartCanvasRenderer';

export interface GymPdfReportInput {
  workout: SavedGymWorkout;
  riderProfile?: Partial<RiderProfile>;
  mirrorTarget?: GymBikeAngleProfile | null;
  keyframeImageDataUrl?: string | null;
  hipTargetBand?: AngleBand | null;
  kneeTargetBand?: AngleBand | null;
  torsoTargetBand?: AngleBand | null;
  shinTargetBand?: AngleBand | null;
  generatedAtIso?: string;
}

export interface PdfDownloadResult {
  ok: boolean;
  filename: string;
  method: 'save' | 'blob_open' | 'unsupported';
}

type RgbTuple = readonly [number, number, number];

const COLORS = {
  carbon: [15, 23, 42] as RgbTuple,
  darkStage: [11, 15, 20] as RgbTuple,
  slate900: [15, 23, 42] as RgbTuple,
  slate600: [71, 85, 105] as RgbTuple,
  slate400: [148, 163, 184] as RgbTuple,
  slate200: [226, 232, 240] as RgbTuple,
  slate100: [241, 245, 249] as RgbTuple,
  white: [255, 255, 255] as RgbTuple,
  cyan: [2, 132, 199] as RgbTuple,
  cyanBright: [56, 189, 248] as RgbTuple,
  cyanTint: [224, 242, 254] as RgbTuple,
  green: [22, 163, 74] as RgbTuple,
  greenTint: [220, 252, 231] as RgbTuple,
  amber: [217, 119, 6] as RgbTuple,
  amberTint: [254, 243, 199] as RgbTuple,
  red: [220, 38, 38] as RgbTuple,
  redTint: [254, 226, 226] as RgbTuple,
  indigo: [99, 102, 241] as RgbTuple,
  purple: [124, 58, 237] as RgbTuple,
};

export function sanitizePdfText(text: string): string {
  return text
    .replace(/↓/g, 'Ecc ')
    .replace(/↑/g, 'Con ')
    .replace(/Δ/g, 'd')
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/—/g, '-')
    .replace(/–/g, '-')
    .replace(/→/g, '->')
    .replace(/✓/g, '+')
    .replace(/•/g, '*')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
}

export function buildPdfFilename(
  workoutOrExerciseId: SavedGymWorkout | string,
  recordedAtIso?: string
): string {
  const exerciseId =
    typeof workoutOrExerciseId === 'string'
      ? workoutOrExerciseId
      : workoutOrExerciseId.exerciseId;
  const iso =
    typeof workoutOrExerciseId === 'string'
      ? (recordedAtIso ?? new Date().toISOString())
      : workoutOrExerciseId.recordedAt;

  const safeExercise = exerciseId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'session';
  const datePart = /^\d{4}-\d{2}-\d{2}/.test(iso)
    ? iso.slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  return `velokinetics-${safeExercise}-${datePart}.pdf`;
}

function normalizeInput(input: GymPdfReportInput | SavedGymWorkout): GymPdfReportInput {
  if ('workout' in input) {
    return input;
  }
  return { workout: input };
}

function statusColors(status: HealthStatus): { accent: RgbTuple; tint: RgbTuple; label: string } {
  if (status === 'green') {
    return { accent: COLORS.green, tint: COLORS.greenTint, label: 'EXCELLENT' };
  }
  if (status === 'yellow') {
    return { accent: COLORS.amber, tint: COLORS.amberTint, label: 'SOLID - MINOR TWEAKS' };
  }
  return { accent: COLORS.red, tint: COLORS.redTint, label: 'FORM PRIORITY' };
}

function drawFooter(doc: jsPDF, pageNum: number, totalPages: number, generatedAt: string): void {
  doc.setDrawColor(...COLORS.slate200);
  doc.setLineWidth(0.3);
  doc.line(15, 285, 195, 285);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...COLORS.slate600);
  doc.text(
    sanitizePdfText(`VeloKinetics Biomechanics Lab · Generated ${generatedAt.slice(0, 10)}`),
    15,
    290
  );
  doc.text(`Page ${pageNum} of ${totalPages}`, 195, 290, { align: 'right' });
}

// ============================================================================
// Native jsPDF Vector Fallbacks (Node/Vitest & Headless Parity)
// ============================================================================

function drawVectorKeyframeSkeleton(
  doc: jsPDF,
  x: number,
  y: number,
  w: number,
  h: number,
  snapshot: SavedGymWorkout['keyFrameSnapshot'],
  workout: SavedGymWorkout
): void {
  doc.setFillColor(...COLORS.darkStage);
  doc.roundedRect(x, y, w, h, 2, 2, 'F');

  // Subtle calibration grid
  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.2);
  for (let gx = x + 15; gx < x + w; gx += 15) {
    doc.line(gx, y, gx, y + h);
  }
  for (let gy = y + 15; gy < y + h; gy += 15) {
    doc.line(x, gy, x + w, gy);
  }

  const lms = snapshot?.landmarks;
  if (lms && lms.length >= 33) {
    const padX = x + 18;
    const padY = y + 8;
    const innerW = w - 36;
    const innerH = h - 16;

    const pt = (idx: number): { x: number; y: number; vis: number } => ({
      x: padX + clamp(lms[idx][0], 0.02, 0.98) * innerW,
      y: padY + clamp(lms[idx][1], 0.02, 0.98) * innerH,
      vis: lms[idx][2],
    });

    // Midfoot vertical plumb reference
    const heel = pt(POSE_LANDMARKS.RIGHT_HEEL);
    const toe = pt(POSE_LANDMARKS.RIGHT_FOOT_INDEX);
    const plumbX = 0.5 * (heel.x + toe.x);
    doc.setDrawColor(...COLORS.slate400);
    doc.setLineWidth(0.35);
    doc.line(plumbX, y + 6, plumbX, y + h - 6);

    // Skeleton connections
    const pairs: Array<[number, number, RgbTuple]> = [
      [POSE_LANDMARKS.RIGHT_ANKLE, POSE_LANDMARKS.RIGHT_KNEE, COLORS.green],
      [POSE_LANDMARKS.RIGHT_KNEE, POSE_LANDMARKS.RIGHT_HIP, COLORS.green],
      [POSE_LANDMARKS.RIGHT_HIP, POSE_LANDMARKS.RIGHT_SHOULDER, COLORS.cyanBright],
      [POSE_LANDMARKS.RIGHT_SHOULDER, POSE_LANDMARKS.RIGHT_EAR, COLORS.cyanBright],
      [POSE_LANDMARKS.RIGHT_SHOULDER, POSE_LANDMARKS.RIGHT_ELBOW, COLORS.green],
      [POSE_LANDMARKS.RIGHT_ELBOW, POSE_LANDMARKS.RIGHT_WRIST, COLORS.green],
      [POSE_LANDMARKS.LEFT_SHOULDER, POSE_LANDMARKS.LEFT_ELBOW, COLORS.slate400],
      [POSE_LANDMARKS.LEFT_ELBOW, POSE_LANDMARKS.LEFT_WRIST, COLORS.slate400],
      [POSE_LANDMARKS.LEFT_HIP, POSE_LANDMARKS.LEFT_KNEE, COLORS.slate400],
      [POSE_LANDMARKS.LEFT_KNEE, POSE_LANDMARKS.LEFT_ANKLE, COLORS.slate400],
    ];

    doc.setLineWidth(1.1);
    for (let i = 0; i < pairs.length; i += 1) {
      const [a, b, col] = pairs[i];
      const pa = pt(a);
      const pb = pt(b);
      if (pa.vis < 0.35 || pb.vis < 0.35) continue;
      doc.setDrawColor(...col);
      doc.line(pa.x, pa.y, pb.x, pb.y);
    }

    const joints = [
      POSE_LANDMARKS.RIGHT_EAR,
      POSE_LANDMARKS.RIGHT_SHOULDER,
      POSE_LANDMARKS.RIGHT_HIP,
      POSE_LANDMARKS.RIGHT_KNEE,
      POSE_LANDMARKS.RIGHT_ANKLE,
      POSE_LANDMARKS.RIGHT_ELBOW,
      POSE_LANDMARKS.RIGHT_WRIST,
    ];
    doc.setFillColor(...COLORS.cyanBright);
    for (let i = 0; i < joints.length; i += 1) {
      const p = pt(joints[i]);
      if (p.vis >= 0.35) {
        doc.circle(p.x, p.y, 1.4, 'F');
      }
    }
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(...COLORS.cyanBright);
    doc.text('KEYFRAME BIOMECHANICS SUMMARY', x + w * 0.5, y + h * 0.45, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...COLORS.slate400);
    doc.text(
      sanitizePdfText(
        `${workout.exerciseName} · Score ${workout.summary.overallScore}/100 · ${workout.summary.totalReps} Reps · MCV ${workout.summary.meanConcentricVelocityMs.toFixed(2)} m/s`
      ),
      x + w * 0.5,
      y + h * 0.56,
      { align: 'center' }
    );
  }
}

function drawVectorDisplacementChart(
  doc: jsPDF,
  x: number,
  y: number,
  w: number,
  h: number,
  workout: SavedGymWorkout
): void {
  doc.setFillColor(...COLORS.white);
  doc.setDrawColor(...COLORS.slate200);
  doc.setLineWidth(0.3);
  doc.roundedRect(x, y, w, h, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...COLORS.slate900);
  doc.text('Vertical Load Displacement vs. Time', x + 4, y + 6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...COLORS.slate600);
  doc.text(
    sanitizePdfText(
      `Reps: ${workout.reps.length} · Avg: ${workout.summary.avgRepTimeSec.toFixed(1)}s · ROM: ${Math.round(workout.summary.avgRomCm)} cm`
    ),
    x + w - 4,
    y + 6,
    { align: 'right' }
  );

  const px = x + 13;
  const py = y + 10;
  const pw = w - 38;
  const ph = h - 18;

  doc.setFillColor(...COLORS.slate100);
  doc.rect(px, py, pw, ph, 'F');
  doc.setDrawColor(...COLORS.slate200);
  doc.rect(px, py, pw, ph, 'S');

  if (workout.series.length < 2) {
    doc.setFontSize(8);
    doc.setTextColor(...COLORS.slate600);
    doc.text('No displacement series recorded', px + pw * 0.5, py + ph * 0.5, { align: 'center' });
    return;
  }

  const tMin = workout.series[0].t;
  const tMax = Math.max(workout.series[workout.series.length - 1].t, tMin + 1);
  const hs = workout.series.map((s) => s.hCm);
  hs.push(workout.summary.topHeightCm, workout.summary.bottomHeightCm, workout.summary.baselineHeightCm);
  const hMin = Math.min(...hs);
  const hMax = Math.max(...hs);
  const span = Math.max(10, hMax - hMin);
  const yMin = hMin - span * 0.14;
  const yMax = hMax + span * 0.18;

  const xOf = (t: number): number => px + ((t - tMin) / (tMax - tMin)) * pw;
  const yOf = (cm: number): number => py + ph - ((cm - yMin) / (yMax - yMin)) * ph;

  // Green shaded concentric rep bands + badges
  for (let i = 0; i < workout.reps.length; i += 1) {
    const rep = workout.reps[i];
    const rx1 = clamp(xOf(rep.concentricStartSec), px, px + pw);
    const rx2 = clamp(xOf(rep.concentricStartSec + rep.concentricSec), px, px + pw);
    const rw = Math.max(1.5, rx2 - rx1);
    doc.setFillColor(...COLORS.greenTint);
    doc.rect(rx1, py, rw, ph, 'F');
    doc.setFillColor(...COLORS.green);
    const midX = rx1 + rw * 0.5;
    doc.circle(midX, py + 4, 2.3, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...COLORS.white);
    doc.text(String(rep.repNumber), midX, py + 4.8, { align: 'center' });
  }

  // Horizontal landmark lines
  const lines: Array<[string, number, RgbTuple]> = [
    [`TOP ${Math.round(workout.summary.topHeightCm)}cm`, workout.summary.topHeightCm, COLORS.cyan],
    [`BOT ${Math.round(workout.summary.bottomHeightCm)}cm`, workout.summary.bottomHeightCm, COLORS.amber],
    [`BASE ${Math.round(workout.summary.baselineHeightCm)}cm`, workout.summary.baselineHeightCm, COLORS.slate600],
  ];
  let lastLabelY = -100;
  for (let i = 0; i < lines.length; i += 1) {
    const [lbl, val, col] = lines[i];
    const ly = clamp(yOf(val), py + 2, py + ph - 2);
    doc.setDrawColor(...col);
    doc.setLineWidth(0.3);
    doc.line(px, ly, px + pw, ly);
    const ty = Math.abs(ly - lastLabelY) < 4.5 ? clamp(lastLabelY + 4.5, py + 3, py + ph - 2) : ly;
    lastLabelY = ty;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...col);
    doc.text(lbl, px + pw + 2, ty + 1);
  }

  // Displacement polyline
  doc.setDrawColor(...COLORS.cyan);
  doc.setLineWidth(0.7);
  for (let i = 1; i < workout.series.length; i += 1) {
    const p0 = workout.series[i - 1];
    const p1 = workout.series[i];
    doc.line(xOf(p0.t), yOf(p0.hCm), xOf(p1.t), yOf(p1.hCm));
  }
}

function drawVectorVelocityPowerChart(
  doc: jsPDF,
  x: number,
  y: number,
  w: number,
  h: number,
  reps: readonly RepSummary[],
  velocityLossPct: number
): void {
  doc.setFillColor(...COLORS.white);
  doc.setDrawColor(...COLORS.slate200);
  doc.setLineWidth(0.3);
  doc.roundedRect(x, y, w, h, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...COLORS.slate900);
  doc.text('Rep Velocity (m/s) & Power (W) Decay', x + 4, y + 6);
  doc.setFontSize(7.5);
  doc.setTextColor(...(velocityLossPct > 20 ? COLORS.red : COLORS.green));
  doc.text(`VL: ${velocityLossPct.toFixed(1)}%`, x + w - 4, y + 6, { align: 'right' });

  const px = x + 12;
  const py = y + 10;
  const pw = w - 20;
  const ph = h - 17;
  doc.setFillColor(...COLORS.slate100);
  doc.rect(px, py, pw, ph, 'F');

  if (reps.length === 0) return;

  const maxV = Math.max(0.5, ...reps.map((r) => r.meanConcentricVelocityMs)) * 1.18;
  const maxP = Math.max(100, ...reps.map((r) => r.meanPowerW)) * 1.18;
  const bestV = Math.max(...reps.map((r) => r.meanConcentricVelocityMs));
  const slotW = pw / reps.length;
  const barV = clamp(slotW * 0.4, 3, 12);
  const barP = clamp(slotW * 0.24, 2, 7);

  for (let i = 0; i < reps.length; i += 1) {
    const rep = reps[i];
    const cx = px + slotW * (i + 0.5);
    const hv = (clamp(rep.meanConcentricVelocityMs, 0, maxV) / maxV) * ph;
    const hp = (clamp(rep.meanPowerW, 0, maxP) / maxP) * ph;
    const vx = cx - (barV + barP + 1) * 0.5;

    const col = rep.status === 'red' ? COLORS.red : rep.status === 'yellow' ? COLORS.amber : COLORS.green;
    doc.setFillColor(...col);
    doc.rect(vx, py + ph - hv, barV, hv, 'F');

    doc.setFillColor(...COLORS.indigo);
    doc.rect(vx + barV + 1, py + ph - hp, barP, hp, 'F');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(...COLORS.slate600);
    doc.text(`R${rep.repNumber}`, cx, py + ph + 4, { align: 'center' });
  }

  if (bestV > 0) {
    const yLim = py + ph - ((bestV * 0.8) / maxV) * ph;
    doc.setDrawColor(...COLORS.red);
    doc.setLineWidth(0.4);
    doc.line(px, yLim, px + pw, yLim);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...COLORS.red);
    doc.text(`-20% VL`, px + pw - 1, yLim - 1, { align: 'right' });
  }
}

function drawVectorDualAngleChart(
  doc: jsPDF,
  x: number,
  y: number,
  w: number,
  h: number,
  title: string,
  series: readonly GymSeriesPoint[],
  getA: (p: GymSeriesPoint) => number | null,
  getB: (p: GymSeriesPoint) => number | null,
  labelA: string,
  labelB: string,
  colorA: RgbTuple,
  colorB: RgbTuple,
  yDomain: [number, number]
): void {
  doc.setFillColor(...COLORS.white);
  doc.setDrawColor(...COLORS.slate200);
  doc.setLineWidth(0.3);
  doc.roundedRect(x, y, w, h, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...COLORS.slate900);
  doc.text(sanitizePdfText(title), x + 4, y + 6);

  doc.setFontSize(7);
  doc.setTextColor(...colorA);
  doc.text(sanitizePdfText(labelA), x + w - 34, y + 6, { align: 'right' });
  doc.setTextColor(...colorB);
  doc.text(sanitizePdfText(labelB), x + w - 4, y + 6, { align: 'right' });

  const px = x + 13;
  const py = y + 10;
  const pw = w - 20;
  const ph = h - 16;
  doc.setFillColor(...COLORS.slate100);
  doc.rect(px, py, pw, ph, 'F');
  doc.setDrawColor(...COLORS.slate200);
  doc.rect(px, py, pw, ph, 'S');

  if (series.length < 2) return;
  const tMin = series[0].t;
  const tMax = Math.max(series[series.length - 1].t, tMin + 1);
  const [yMin, yMax] = yDomain;

  const xOf = (t: number): number => px + ((t - tMin) / (tMax - tMin)) * pw;
  const yOf = (deg: number): number =>
    py + ph - ((clamp(deg, yMin, yMax) - yMin) / Math.max(yMax - yMin, 1)) * ph;

  const plotLine = (getVal: (p: GymSeriesPoint) => number | null, col: RgbTuple): void => {
    doc.setDrawColor(...col);
    doc.setLineWidth(0.65);
    for (let i = 1; i < series.length; i += 1) {
      const a0 = getVal(series[i - 1]);
      const a1 = getVal(series[i]);
      if (a0 === null || a1 === null || !Number.isFinite(a0) || !Number.isFinite(a1)) continue;
      doc.line(xOf(series[i - 1].t), yOf(a0), xOf(series[i].t), yOf(a1));
    }
  };

  plotLine(getA, colorA);
  plotLine(getB, colorB);
}

// ============================================================================
// Main 3-Page A4 jsPDF Generator
// ============================================================================

export function generateGymPdfDocument(input: GymPdfReportInput | SavedGymWorkout): jsPDF {
  const cfg = normalizeInput(input);
  const { workout, riderProfile, mirrorTarget } = cfg;
  const { summary, calibration, reps, series } = workout;
  const generatedAt = cfg.generatedAtIso ?? workout.recordedAt ?? new Date().toISOString();

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  // ==========================================================================
  // PAGE 1 — Executive Summary, Verdict, Coaching & Keyframe Snapshot
  // ==========================================================================
  doc.setFillColor(...COLORS.carbon);
  doc.rect(0, 0, 210, 27, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(...COLORS.cyanBright);
  doc.text('VELOKINETICS', 15, 12);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text('Cycling Biomechanics & Strength Lab Report', 15, 18.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(...COLORS.white);
  doc.text(sanitizePdfText(workout.exerciseName), 195, 10.5, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...COLORS.slate400);
  doc.text(sanitizePdfText(`${workout.recordedAt.slice(0, 16).replace('T', ' ')} UTC`), 195, 16, {
    align: 'right',
  });
  doc.text(
    sanitizePdfText(
      `${Math.round(calibration.heightCm)} cm · ${Math.round(calibration.bodyWeightKg)} kg · ${Math.round(calibration.externalLoadKg)} kg load`
    ),
    195,
    21.5,
    { align: 'right' }
  );

  const mirrorLabel = workout.mirrorTargetLabel ?? mirrorTarget?.label;
  if (mirrorLabel) {
    const badgeTxt = sanitizePdfText(`MIRROR: ${mirrorLabel}`);
    doc.setFillColor(...COLORS.cyanTint);
    doc.roundedRect(15, 21, Math.min(82, badgeTxt.length * 1.7 + 8), 4.5, 1, 1, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...COLORS.cyan);
    doc.text(badgeTxt, 17, 24.1);
  }

  // 6 KPI Cards (3x2 grid)
  const kpiStatus = statusColors(summary.verdictStatus);
  const vlColor: RgbTuple =
    summary.velocityLossPct <= 20
      ? COLORS.green
      : summary.velocityLossPct <= 30
        ? COLORS.amber
        : COLORS.red;

  const kpis: Array<{ label: string; value: string; sub: string; color: RgbTuple }> = [
    {
      label: 'OVERALL SCORE',
      value: `${summary.overallScore}/100`,
      sub: kpiStatus.label,
      color: kpiStatus.accent,
    },
    {
      label: 'COMPLETED REPS',
      value: String(summary.totalReps),
      sub: `Avg ${summary.avgRepTimeSec.toFixed(1)}s / rep`,
      color: COLORS.slate900,
    },
    {
      label: 'MEAN VELOCITY',
      value: `${summary.meanConcentricVelocityMs.toFixed(2)} m/s`,
      sub: `Peak ${summary.peakConcentricVelocityMs.toFixed(2)} m/s`,
      color: COLORS.cyan,
    },
    {
      label: 'PEAK POWER',
      value: `${Math.round(summary.peakPowerW)} W`,
      sub: `Mean ${Math.round(summary.meanPowerW)} W`,
      color: COLORS.green,
    },
    {
      label: 'VELOCITY LOSS',
      value: `${summary.velocityLossPct.toFixed(1)}%`,
      sub: summary.velocityLossPct <= 20 ? 'Optimal Cycling Strength' : 'Elevated Fatigue',
      color: vlColor,
    },
    {
      label: 'AVG TEMPO',
      value: `Ecc ${summary.avgEccentricSec.toFixed(1)}s / Con ${summary.avgConcentricSec.toFixed(1)}s`,
      sub: `Avg ROM ${Math.round(summary.avgRomCm)} cm`,
      color: COLORS.slate900,
    },
  ];

  const cardW = 57.3;
  const cardH = 16;
  const gap = 4;
  for (let i = 0; i < kpis.length; i += 1) {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const cx = 15 + col * (cardW + gap);
    const cy = 32 + row * (cardH + gap);
    const kpi = kpis[i];

    doc.setFillColor(...COLORS.slate100);
    doc.setDrawColor(...COLORS.slate200);
    doc.setLineWidth(0.3);
    doc.roundedRect(cx, cy, cardW, cardH, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...COLORS.slate600);
    doc.text(kpi.label, cx + 3, cy + 4.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(i === 5 ? 9.5 : 12);
    doc.setTextColor(...kpi.color);
    doc.text(sanitizePdfText(kpi.value), cx + 3, cy + 10.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(...COLORS.slate600);
    doc.text(sanitizePdfText(kpi.sub), cx + 3, cy + 14.3);
  }

  // Verdict Banner
  doc.setFillColor(...kpiStatus.tint);
  doc.roundedRect(15, 72, 180, 16, 1.5, 1.5, 'F');
  doc.setFillColor(...kpiStatus.accent);
  doc.rect(15, 72, 2.5, 16, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...kpiStatus.accent);
  doc.text(`VERDICT: ${kpiStatus.label}`, 20.5, 77);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...COLORS.slate900);
  const verdictLines = doc.splitTextToSize(sanitizePdfText(summary.verdict), 170) as string[];
  doc.text(verdictLines.slice(0, 2), 20.5, 82);

  // Two-Column Coaching Boxes
  const drawCoachBox = (
    bx: number,
    by: number,
    title: string,
    bullets: readonly string[],
    tint: RgbTuple,
    accent: RgbTuple
  ): void => {
    doc.setFillColor(...COLORS.white);
    doc.setDrawColor(...COLORS.slate200);
    doc.setLineWidth(0.3);
    doc.roundedRect(bx, by, 88, 56, 1.5, 1.5, 'FD');

    doc.setFillColor(...tint);
    doc.rect(bx + 0.2, by + 0.2, 87.6, 8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...accent);
    doc.text(sanitizePdfText(title), bx + 3.5, by + 5.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(...COLORS.slate900);
    let cy = by + 13;
    const list = bullets.length > 0 ? bullets.slice(0, 4) : ['No items logged.'];
    for (let i = 0; i < list.length; i += 1) {
      if (cy > by + 52) break;
      const wrapped = doc.splitTextToSize(sanitizePdfText(`* ${list[i]}`), 81) as string[];
      const lines = wrapped.slice(0, 2);
      doc.text(lines, bx + 3.5, cy);
      cy += lines.length * 3.8 + 2.2;
    }
  };

  drawCoachBox(15, 93, 'What You Do Well', summary.whatYouDoWell, COLORS.greenTint, COLORS.green);
  drawCoachBox(107, 93, 'What to Improve', summary.whatToImprove, COLORS.amberTint, COLORS.amber);

  // Keyframe Biomechanics Snapshot
  doc.setFillColor(...COLORS.carbon);
  doc.roundedRect(15, 155, 180, 8, 1.5, 1.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...COLORS.white);
  doc.text('ANNOTATED KEYFRAME BIOMECHANICAL SNAPSHOT', 19, 160.2);
  if (workout.keyFrameSnapshot) {
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...COLORS.cyanBright);
    doc.text(`t = ${workout.keyFrameSnapshot.timestampSec.toFixed(2)}s`, 191, 160.2, {
      align: 'right',
    });
  }

  if (cfg.keyframeImageDataUrl && cfg.keyframeImageDataUrl.startsWith('data:image/')) {
    try {
      doc.addImage(cfg.keyframeImageDataUrl, 'PNG', 15, 164, 180, 114, undefined, 'FAST');
    } catch {
      drawVectorKeyframeSkeleton(doc, 15, 164, 180, 114, workout.keyFrameSnapshot, workout);
    }
  } else {
    drawVectorKeyframeSkeleton(doc, 15, 164, 180, 114, workout.keyFrameSnapshot, workout);
  }

  drawFooter(doc, 1, 3, generatedAt);

  // ==========================================================================
  // PAGE 2 — Rep-by-Rep Table, Vertical Displacement & Velocity/Power Decay
  // ==========================================================================
  doc.addPage();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...COLORS.slate900);
  doc.text('REP-BY-REP TELEMETRY & LOAD DISPLACEMENT', 15, 13);
  doc.setDrawColor(...COLORS.cyan);
  doc.setLineWidth(0.6);
  doc.line(15, 16.5, 195, 16.5);

  // Rep-by-Rep Breakdown Table (10 columns = 180 mm)
  const cols: Array<{ label: string; width: number }> = [
    { label: 'Rep', width: 11 },
    { label: 'Score', width: 18 },
    { label: 'Tempo (Ecc/Con)', width: 28 },
    { label: 'ROM', width: 15 },
    { label: 'MCV', width: 18 },
    { label: 'PCV', width: 18 },
    { label: 'Power', width: 18 },
    { label: 'Angle', width: 18 },
    { label: 'Drift', width: 16 },
    { label: 'Status', width: 20 },
  ];

  let ty = 21;
  doc.setFillColor(...COLORS.carbon);
  doc.rect(15, ty, 180, 7, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(...COLORS.white);
  let cx = 15;
  for (let c = 0; c < cols.length; c += 1) {
    doc.text(cols[c].label, cx + 2, ty + 4.7);
    cx += cols[c].width;
  }
  ty += 7;

  const maxDisplayReps = 12;
  const shownReps = reps.slice(0, maxDisplayReps);
  const rowH = shownReps.length > 9 ? 5.6 : 6.5;

  if (shownReps.length === 0) {
    doc.setFillColor(...COLORS.slate100);
    doc.rect(15, ty, 180, 8, 'F');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...COLORS.slate600);
    doc.text('No completed repetitions recorded in this session.', 105, ty + 5.2, {
      align: 'center',
    });
  } else {
    for (let i = 0; i < shownReps.length; i += 1) {
      const r = shownReps[i];
      if (i % 2 === 1) {
        doc.setFillColor(...COLORS.slate100);
        doc.rect(15, ty, 180, rowH, 'F');
      }
      doc.setDrawColor(...COLORS.slate200);
      doc.setLineWidth(0.2);
      doc.line(15, ty + rowH, 195, ty + rowH);

      const cells = [
        `#${r.repNumber}`,
        `${r.score}/100`,
        `${r.eccentricSec.toFixed(1)}s / ${r.concentricSec.toFixed(1)}s`,
        `${r.romCm.toFixed(0)}cm`,
        `${r.meanConcentricVelocityMs.toFixed(2)}`,
        `${r.peakConcentricVelocityMs.toFixed(2)}`,
        `${Math.round(r.meanPowerW)}W`,
        `${Math.round(r.primaryAngleBottomDeg)}->${Math.round(r.primaryAngleTopDeg)}°`,
        `${r.maxPlumbDriftCm.toFixed(1)}cm`,
        r.status === 'green' ? 'GREEN' : r.status === 'yellow' ? 'WARN' : 'FAULT',
      ];

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      let rx = 15;
      for (let c = 0; c < cells.length; c += 1) {
        if (c === cells.length - 1) {
          const stCol =
            r.status === 'green' ? COLORS.green : r.status === 'yellow' ? COLORS.amber : COLORS.red;
          doc.setFont('helvetica', 'bold');
          doc.setTextColor(...stCol);
        } else {
          doc.setFont('helvetica', c <= 1 ? 'bold' : 'normal');
          doc.setTextColor(...COLORS.slate900);
        }
        doc.text(sanitizePdfText(cells[c]), rx + 2, ty + rowH * 0.68);
        rx += cols[c].width;
      }
      ty += rowH;
    }

    if (reps.length > maxDisplayReps) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(7);
      doc.setTextColor(...COLORS.slate600);
      doc.text(
        `+${reps.length - maxDisplayReps} additional reps omitted for A4 page fit (included in AVG/BEST below).`,
        17,
        ty + 4
      );
      ty += 5.5;
    }

    // AVG / BEST Footer Row
    doc.setFillColor(...COLORS.slate200);
    doc.rect(15, ty, 180, 6.8, 'F');
    const avgBottom = Math.round(
      reps.reduce((acc, r) => acc + r.primaryAngleBottomDeg, 0) / reps.length
    );
    const maxDrift = Math.max(...reps.map((r) => r.maxPlumbDriftCm));
    const footerCells = [
      'AVG',
      `${summary.overallScore}/100`,
      `${summary.avgEccentricSec.toFixed(1)}s / ${summary.avgConcentricSec.toFixed(1)}s`,
      `${summary.avgRomCm.toFixed(0)}cm`,
      `${summary.meanConcentricVelocityMs.toFixed(2)}`,
      `${summary.peakConcentricVelocityMs.toFixed(2)}`,
      `${Math.round(summary.peakPowerW)}W`,
      `${avgBottom}° bot`,
      `${maxDrift.toFixed(1)}cm`,
      `VL ${summary.velocityLossPct.toFixed(0)}%`,
    ];
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(...COLORS.slate900);
    let fx = 15;
    for (let c = 0; c < footerCells.length; c += 1) {
      doc.text(sanitizePdfText(footerCells[c]), fx + 2, ty + 4.6);
      fx += cols[c].width;
    }
  }

  // Displacement Chart (y = 121..195 mm)
  const dispPng = renderDisplacementChartPng({
    series,
    reps,
    topHeightCm: summary.topHeightCm,
    bottomHeightCm: summary.bottomHeightCm,
    baselineHeightCm: summary.baselineHeightCm,
    avgRepTimeSec: summary.avgRepTimeSec,
    avgRomCm: summary.avgRomCm,
  });
  if (dispPng) {
    doc.addImage(dispPng, 'PNG', 15, 121, 180, 74, undefined, 'FAST');
  } else {
    drawVectorDisplacementChart(doc, 15, 121, 180, 74, workout);
  }

  // Velocity & Power Decay Chart (y = 202..250 mm)
  const velPng = renderVelocityPowerChartPng({
    reps,
    velocityLossPct: summary.velocityLossPct,
  });
  if (velPng) {
    doc.addImage(velPng, 'PNG', 15, 202, 180, 48, undefined, 'FAST');
  } else {
    drawVectorVelocityPowerChart(doc, 15, 202, 180, 48, reps, summary.velocityLossPct);
  }

  // Velocity Loss Zone Key Strip
  doc.setFillColor(...COLORS.slate100);
  doc.setDrawColor(...COLORS.slate200);
  doc.roundedRect(15, 256, 180, 14, 1.5, 1.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...COLORS.slate900);
  doc.text('VELOCITY LOSS TRAINING ZONES:', 19, 262);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...COLORS.slate600);
  doc.text(
    '<10% Speed / Neuromuscular  ·  10-20% Optimal Cycling Strength  ·  20-30% High Fatigue  ·  >30% Stop Set',
    19,
    267
  );

  drawFooter(doc, 2, 3, generatedAt);

  // ==========================================================================
  // PAGE 3 — Joint Angle Time-Series, Stability & Cycling Transfer
  // ==========================================================================
  doc.addPage();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...COLORS.slate900);
  doc.text('JOINT ANGLE TIME-SERIES & CYCLING TRANSFER', 15, 13);
  doc.setDrawColor(...COLORS.cyan);
  doc.setLineWidth(0.6);
  doc.line(15, 16.5, 195, 16.5);

  // Hip & Knee Angle Chart (y = 22..99 mm)
  const hipKneePng = renderHipKneeAngleChartPng({
    series,
    hipTargetBand: cfg.hipTargetBand,
    kneeTargetBand: cfg.kneeTargetBand,
    mirrorTarget,
  });
  if (hipKneePng) {
    doc.addImage(hipKneePng, 'PNG', 15, 22, 180, 77, undefined, 'FAST');
  } else {
    drawVectorDualAngleChart(
      doc,
      15,
      22,
      180,
      77,
      'Hip & Knee Joint Angles vs. Time',
      series,
      (p) => p.hipDeg,
      (p) => p.kneeDeg,
      'Hip (°)',
      'Knee (°)',
      COLORS.cyan,
      COLORS.green,
      [40, 185]
    );
  }

  // Torso & Shin Stability Chart (y = 106..170 mm)
  const torsoShinPng = renderTorsoShinStabilityChartPng({
    series,
    torsoTargetBand: cfg.torsoTargetBand,
    shinTargetBand: cfg.shinTargetBand,
    mirrorTarget,
  });
  if (torsoShinPng) {
    doc.addImage(torsoShinPng, 'PNG', 15, 106, 180, 64, undefined, 'FAST');
  } else {
    drawVectorDualAngleChart(
      doc,
      15,
      106,
      180,
      64,
      'Torso & Shin Stability Angles vs. Time',
      series,
      (p) => p.torsoDeg,
      (p) => p.shinDeg,
      'Torso (°)',
      'Shin (°)',
      COLORS.amber,
      COLORS.purple,
      [0, 100]
    );
  }

  // Cycling Transfer & Bike-Fit Integration Summary Card (y = 178..274 mm)
  doc.setFillColor(...COLORS.slate100);
  doc.setDrawColor(...COLORS.slate200);
  doc.roundedRect(15, 178, 180, 94, 2, 2, 'FD');

  doc.setFillColor(...COLORS.carbon);
  doc.roundedRect(15, 178, 180, 9, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...COLORS.cyanBright);
  doc.text('CYCLING BIOMECHANICS TRANSFER & BIKE-FIT INTEGRATION', 19, 184);

  const mob = riderProfile?.mobility;
  const riderName = riderProfile?.name ?? 'Rider';
  const transferLines = [
    `Athlete Profile: ${riderName} · Height ${Math.round(calibration.heightCm)} cm · Body Weight ${Math.round(calibration.bodyWeightKg)} kg · External Load ${Math.round(calibration.externalLoadKg)} kg`,
    `Calibration Scale: ${calibration.cmPerPx.toFixed(4)} cm/px (${calibration.mode === 'manual' ? 'Manual 2-Point' : 'Auto Anthropometric Drillis & Contini'})`,
    mirrorLabel
      ? `Bike-Angle Mirror Reference: ${mirrorLabel} (${mirrorTarget?.bikeType.toUpperCase() ?? 'BIKE'}) - Torso target ${mirrorTarget?.targets.torsoBackAngleDeg.min ?? '--'}-${mirrorTarget?.targets.torsoBackAngleDeg.max ?? '--'}°, Hip open ${mirrorTarget?.targets.hipOpenDeg.min ?? '--'}-${mirrorTarget?.targets.hipOpenDeg.max ?? '--'}°.`
      : 'Bike-Angle Mirror Reference: Standard strength kinematics (enable Bike-Angle Mirror in Gym Mode to overlay Road/Gravel/TT targets).',
    mob
      ? `Mobility Assessment Score: ${mob.overallScore}/100 (${mob.tier.toUpperCase()}) - Hamstring ${mob.hamstringScore}, Hip Flexion ${mob.hipFlexionScore}, Ankle ${mob.ankleDorsiScore}, Thoracic ${mob.thoracicShoulderScore}.`
      : 'Mobility Assessment: Run Section 1 Cycling Mobility Drills to auto-sync ROM scores into Section 2A Bike Fit & Section 2B Aero Guardrail.',
    `Power & Fatigue Guidance: Mean Concentric Velocity ${summary.meanConcentricVelocityMs.toFixed(2)} m/s, Peak Power ${Math.round(summary.peakPowerW)} W, Set Velocity Loss ${summary.velocityLossPct.toFixed(1)}%. Keep cycling strength sets <= 20% velocity loss to maximize neuromuscular torque transfer without junk fatigue.`,
  ];

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(...COLORS.slate900);
  let ly = 194;
  for (let i = 0; i < transferLines.length; i += 1) {
    const wrapped = doc.splitTextToSize(sanitizePdfText(`* ${transferLines[i]}`), 170) as string[];
    doc.text(wrapped, 19, ly);
    ly += wrapped.length * 4.2 + 3.2;
  }

  drawFooter(doc, 3, 3, generatedAt);

  return doc;
}

export function generateGymPdfBytes(input: GymPdfReportInput | SavedGymWorkout): Uint8Array {
  const doc = generateGymPdfDocument(input);
  return new Uint8Array(doc.output('arraybuffer'));
}

export function downloadGymPdfReport(
  input: GymPdfReportInput | SavedGymWorkout
): PdfDownloadResult {
  const cfg = normalizeInput(input);
  const filename = buildPdfFilename(cfg.workout);

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { ok: false, filename, method: 'unsupported' };
  }

  const doc = generateGymPdfDocument(cfg);

  const nav = navigator as Navigator & { standalone?: boolean };
  const isIosStandalone =
    nav.standalone === true ||
    (/iPad|iPhone|iPod/.test(navigator.userAgent) &&
      window.matchMedia?.('(display-mode: standalone)').matches);

  if (isIosStandalone) {
    try {
      const blob = doc.output('blob');
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      return { ok: true, filename, method: 'blob_open' };
    } catch {
      // Fall through to standard save
    }
  }

  try {
    doc.save(filename);
    return { ok: true, filename, method: 'save' };
  } catch {
    return { ok: false, filename, method: 'unsupported' };
  }
}
