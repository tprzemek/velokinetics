import type {
  AeroCalibrationSpec,
  AeroPresetId,
  BikeType,
  Landmark2D,
  PoseFrame,
} from '../types/biomechanics';
import {
  createCalibrationSpec,
  DEFAULT_BIKE_ALLOWANCE_M2,
  type FrontMaskInput,
  WHEEL_DIAMETER_PRESETS_MM,
} from './aeroSegmentation';
import { clamp, POSE_LANDMARK_COUNT, POSE_LANDMARKS } from './geometry';

export type AeroFrontDemoPresetId = 'road_hoods' | 'aero_drops' | 'tt_tuck';
export type AeroSideDemoPresetId =
  | 'road_hoods_side'
  | 'aero_drops_side'
  | 'tt_tucked_side'
  | 'tt_extreme_drop_side';

export const DEMO_FRONT_WIDTH = 320;
export const DEMO_FRONT_HEIGHT = 400;
export const DEMO_FRONT_METERS_PER_PX = 0.0042; // 4.2 mm/px

export const DEMO_SIDE_WIDTH = 640;
export const DEMO_SIDE_HEIGHT = 360;
export const DEMO_SIDE_MASK_WIDTH = 320;
export const DEMO_SIDE_MASK_HEIGHT = 180;

export interface FrontDemoPresetMeta {
  id: AeroFrontDemoPresetId;
  label: string;
  description: string;
  bikeType: BikeType;
  linkedSimPreset: AeroPresetId;
}

export const FRONT_DEMO_PRESETS: readonly FrontDemoPresetMeta[] = [
  {
    id: 'road_hoods',
    label: 'Road Hoods',
    description: 'Upright shoulders, high head, flared elbows',
    bikeType: 'road',
    linkedSimPreset: 'road_race_hoods',
  },
  {
    id: 'aero_drops',
    label: 'Aero Drops',
    description: 'Compact torso, tucked elbows, lower head',
    bikeType: 'road',
    linkedSimPreset: 'road_aero_drops',
  },
  {
    id: 'tt_tuck',
    label: 'TT Tuck',
    description: 'Shrugged narrow shoulders, tucked helmet & pads',
    bikeType: 'tt_tri',
    linkedSimPreset: 'tt_optimized',
  },
];

export interface AeroFrontDemoData {
  presetId: AeroFrontDemoPresetId;
  label: string;
  bikeType: BikeType;
  linkedSimPreset: AeroPresetId;
  mask: FrontMaskInput;
  landmarks: Landmark2D[];
  defaultCalibration: AeroCalibrationSpec;
}

export interface SideDemoPresetMeta {
  id: AeroSideDemoPresetId;
  label: string;
  shortLabel: string;
  description: string;
  bikeType: BikeType;
}

export const SIDE_DEMO_PRESETS: readonly SideDemoPresetMeta[] = [
  {
    id: 'road_hoods_side',
    label: 'Road Hoods (Upright)',
    shortLabel: 'Road Hoods',
    description: 'Back ~40°, arched spine, high head air pocket',
    bikeType: 'road',
  },
  {
    id: 'aero_drops_side',
    label: 'Aero Drops',
    shortLabel: 'Aero Drops',
    description: 'Back ~28°, moderate head tuck, bent elbows',
    bikeType: 'road',
  },
  {
    id: 'tt_tucked_side',
    label: 'TT Tucked High-Hands',
    shortLabel: 'TT Tucked',
    description: 'Back ~14°, flat spine, tucked helmet, +15° high hands',
    bikeType: 'tt_tri',
  },
  {
    id: 'tt_extreme_drop_side',
    label: 'TT Extreme Drop (Guardrail)',
    shortLabel: 'TT Extreme',
    description: 'Back ~8°, +22° tilt — tests Hip Guardrail & UCI advisory',
    bikeType: 'tt_tri',
  },
];

export interface AeroSideDemoData {
  presetId: AeroSideDemoPresetId;
  label: string;
  bikeType: BikeType;
  frame: PoseFrame;
  segmentationMask: FrontMaskInput;
  metersPerPx: number;
}

// ============================================================================
// Pure-TS SDF Rasterizer for Smooth Confidence Masks
// ============================================================================

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function sdEllipse(px: number, py: number, cx: number, cy: number, rx: number, ry: number): number {
  const nx = (px - cx) / rx;
  const ny = (py - cy) / ry;
  const len = Math.hypot(nx, ny);
  return (len - 1) * Math.min(rx, ry);
}

function sdCapsule(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  r: number
): number {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const denom = bax * bax + bay * bay;
  const h = denom > 1e-6 ? clamp((pax * bax + pay * bay) / denom, 0, 1) : 0;
  return Math.hypot(pax - bax * h, pay - bay * h) - r;
}

interface FrontPoseGeometry {
  headCx: number;
  headCy: number;
  headRx: number;
  headRy: number;
  shoulderY: number;
  shoulderHalfW: number;
  torsoCy: number;
  torsoRx: number;
  torsoRy: number;
  elbowY: number;
  elbowHalfW: number;
  armRadius: number;
  wristY: number;
  wristHalfW: number;
  hipY: number;
  hipHalfW: number;
  kneeY: number;
  kneeHalfW: number;
  ankleY: number;
  ankleHalfW: number;
  thighRadius: number;
  shinRadius: number;
}

const FRONT_GEOMETRY: Record<AeroFrontDemoPresetId, FrontPoseGeometry> = {
  road_hoods: {
    headCx: 160,
    headCy: 84,
    headRx: 21,
    headRy: 26,
    shoulderY: 106,
    shoulderHalfW: 50, // ~42 cm shoulder silhouette
    torsoCy: 158,
    torsoRx: 44,
    torsoRy: 58,
    elbowY: 162,
    elbowHalfW: 55, // ~46 cm elbows -> elbowFlareFlag: true
    armRadius: 11,
    wristY: 190,
    wristHalfW: 48,
    hipY: 216,
    hipHalfW: 34,
    kneeY: 268,
    kneeHalfW: 24,
    ankleY: 328,
    ankleHalfW: 19,
    thighRadius: 16,
    shinRadius: 11,
  },
  aero_drops: {
    headCx: 160,
    headCy: 116,
    headRx: 20,
    headRy: 23,
    shoulderY: 126,
    shoulderHalfW: 46, // ~39 cm shoulder silhouette
    torsoCy: 170,
    torsoRx: 42,
    torsoRy: 46,
    elbowY: 176,
    elbowHalfW: 44, // ~37 cm tucked inside shoulders -> elbowFlareFlag: false
    armRadius: 10.5,
    wristY: 204,
    wristHalfW: 42,
    hipY: 222,
    hipHalfW: 33,
    kneeY: 274,
    kneeHalfW: 23,
    ankleY: 332,
    ankleHalfW: 18,
    thighRadius: 15,
    shinRadius: 10.5,
  },
  tt_tuck: {
    headCx: 160,
    headCy: 148,
    headRx: 18,
    headRy: 19,
    shoulderY: 146,
    shoulderHalfW: 42, // ~35 cm shrugged shoulders
    torsoCy: 180,
    torsoRx: 38,
    torsoRy: 36,
    elbowY: 190,
    elbowHalfW: 28, // ~24-27 cm narrow aero pads -> elbowFlareFlag: false
    armRadius: 9.5,
    wristY: 184,
    wristHalfW: 14,
    hipY: 226,
    hipHalfW: 30,
    kneeY: 276,
    kneeHalfW: 20,
    ankleY: 334,
    ankleHalfW: 16,
    thighRadius: 14,
    shinRadius: 10,
  },
};

function createBlankLandmarks(): Landmark2D[] {
  return Array.from({ length: POSE_LANDMARK_COUNT }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
    visibility: 0.1,
  }));
}

function buildFrontLandmarks(g: FrontPoseGeometry, w: number, h: number): Landmark2D[] {
  const lm = createBlankLandmarks();
  const set = (idx: number, xPx: number, yPx: number, vis = 0.96): void => {
    lm[idx] = { x: clamp(xPx / w, 0, 1), y: clamp(yPx / h, 0, 1), z: 0, visibility: vis };
  };

  set(POSE_LANDMARKS.NOSE, g.headCx, g.headCy + 4);
  set(POSE_LANDMARKS.LEFT_EAR, g.headCx + g.headRx * 0.85, g.headCy + 2);
  set(POSE_LANDMARKS.RIGHT_EAR, g.headCx - g.headRx * 0.85, g.headCy + 2);

  // Acromion landmarks sit slightly inside deltoid outer silhouette
  const shInnerHalf = g.shoulderHalfW / 1.18;
  set(POSE_LANDMARKS.LEFT_SHOULDER, g.headCx + shInnerHalf, g.shoulderY);
  set(POSE_LANDMARKS.RIGHT_SHOULDER, g.headCx - shInnerHalf, g.shoulderY);

  set(POSE_LANDMARKS.LEFT_ELBOW, g.headCx + g.elbowHalfW - g.armRadius * 0.6, g.elbowY);
  set(POSE_LANDMARKS.RIGHT_ELBOW, g.headCx - g.elbowHalfW + g.armRadius * 0.6, g.elbowY);

  set(POSE_LANDMARKS.LEFT_WRIST, g.headCx + g.wristHalfW, g.wristY);
  set(POSE_LANDMARKS.RIGHT_WRIST, g.headCx - g.wristHalfW, g.wristY);

  set(POSE_LANDMARKS.LEFT_HIP, g.headCx + g.hipHalfW * 0.65, g.hipY);
  set(POSE_LANDMARKS.RIGHT_HIP, g.headCx - g.hipHalfW * 0.65, g.hipY);

  set(POSE_LANDMARKS.LEFT_KNEE, g.headCx + g.kneeHalfW, g.kneeY);
  set(POSE_LANDMARKS.RIGHT_KNEE, g.headCx - g.kneeHalfW, g.kneeY);

  set(POSE_LANDMARKS.LEFT_ANKLE, g.headCx + g.ankleHalfW, g.ankleY);
  set(POSE_LANDMARKS.RIGHT_ANKLE, g.headCx - g.ankleHalfW, g.ankleY);

  set(POSE_LANDMARKS.LEFT_HEEL, g.headCx + g.ankleHalfW, g.ankleY + 6);
  set(POSE_LANDMARKS.RIGHT_HEEL, g.headCx - g.ankleHalfW, g.ankleY + 6);
  set(POSE_LANDMARKS.LEFT_FOOT_INDEX, g.headCx + g.ankleHalfW, g.ankleY + 14);
  set(POSE_LANDMARKS.RIGHT_FOOT_INDEX, g.headCx - g.ankleHalfW, g.ankleY + 14);

  return lm;
}

function rasterizeFrontMask(g: FrontPoseGeometry, w: number, h: number): Float32Array {
  const data = new Float32Array(w * h);
  const cx = g.headCx;
  const shoulderCapR = g.armRadius + 2;

  for (let y = 0; y < h; y += 1) {
    const rowOffset = y * w;
    for (let x = 0; x < w; x += 1) {
      let d = sdEllipse(x, y, cx, g.headCy, g.headRx, g.headRy);

      // Neck bridge
      d = Math.min(d, sdCapsule(x, y, cx, g.headCy + g.headRy * 0.5, cx, g.shoulderY + 8, 12));

      // Torso core + shoulder yoke
      d = Math.min(d, sdEllipse(x, y, cx, g.torsoCy, g.torsoRx, g.torsoRy));
      d = Math.min(
        d,
        sdCapsule(
          x,
          y,
          cx - (g.shoulderHalfW - shoulderCapR),
          g.shoulderY + 6,
          cx + (g.shoulderHalfW - shoulderCapR),
          g.shoulderY + 6,
          shoulderCapR
        )
      );

      // Upper arms & forearms (symmetric L/R)
      const shOuterX = g.shoulderHalfW - g.armRadius;
      const elOuterX = g.elbowHalfW - g.armRadius;
      d = Math.min(
        d,
        sdCapsule(x, y, cx - shOuterX, g.shoulderY + 8, cx - elOuterX, g.elbowY, g.armRadius),
        sdCapsule(x, y, cx + shOuterX, g.shoulderY + 8, cx + elOuterX, g.elbowY, g.armRadius),
        sdCapsule(x, y, cx - elOuterX, g.elbowY, cx - g.wristHalfW, g.wristY, g.armRadius * 0.8),
        sdCapsule(x, y, cx + elOuterX, g.elbowY, cx + g.wristHalfW, g.wristY, g.armRadius * 0.8)
      );

      // Pelvis, thighs & shins
      d = Math.min(
        d,
        sdEllipse(x, y, cx, g.hipY, g.hipHalfW, 20),
        sdCapsule(x, y, cx - g.hipHalfW * 0.55, g.hipY + 6, cx - g.kneeHalfW, g.kneeY, g.thighRadius),
        sdCapsule(x, y, cx + g.hipHalfW * 0.55, g.hipY + 6, cx + g.kneeHalfW, g.kneeY, g.thighRadius),
        sdCapsule(x, y, cx - g.kneeHalfW, g.kneeY, cx - g.ankleHalfW, g.ankleY, g.shinRadius),
        sdCapsule(x, y, cx + g.kneeHalfW, g.kneeY, cx + g.ankleHalfW, g.ankleY, g.shinRadius)
      );

      // Smooth anti-aliased edge over ±2.5 px so threshold slider (0.35..0.75) refines area realistically
      const conf = 0.96 * (1 - smoothstep(-2.5, 2.5, d));
      data[rowOffset + x] = conf;
    }
  }

  return data;
}

interface CachedFrontDemo {
  data: Float32Array;
  landmarks: Landmark2D[];
  defaultCalibration: AeroCalibrationSpec;
}

const frontDemoCache = new Map<AeroFrontDemoPresetId, CachedFrontDemo>();

/**
 * Generates deterministic front-view silhouette mask, 33-pt landmarks, and 700c wheel
 * calibration spec feeding the exact same `analyzeFrontSilhouette()` code path as MediaPipe.
 */
export function generateFrontAeroDemo(presetId: AeroFrontDemoPresetId): AeroFrontDemoData {
  const meta =
    FRONT_DEMO_PRESETS.find((p) => p.id === presetId) ?? FRONT_DEMO_PRESETS[0];

  let cached = frontDemoCache.get(meta.id);
  if (!cached) {
    const geom = FRONT_GEOMETRY[meta.id];
    const data = rasterizeFrontMask(geom, DEMO_FRONT_WIDTH, DEMO_FRONT_HEIGHT);
    const landmarks = buildFrontLandmarks(geom, DEMO_FRONT_WIDTH, DEMO_FRONT_HEIGHT);

    // 700x28c wheel (678 mm) spans 161.43 px at 0.0042 m/px
    const wheelSpanNorm =
      WHEEL_DIAMETER_PRESETS_MM.tire_28c / 1000 / DEMO_FRONT_METERS_PER_PX / DEMO_FRONT_HEIGHT;
    const wheelTopY = 0.57;
    const wheelBottomY = clamp(wheelTopY + wheelSpanNorm, 0.58, 0.99);

    const defaultCalibration = createCalibrationSpec({
      mode: 'wheel_700c',
      width: DEMO_FRONT_WIDTH,
      height: DEMO_FRONT_HEIGHT,
      pointA: { x: 0.5, y: wheelTopY },
      pointB: { x: 0.5, y: wheelBottomY },
      referenceMm: WHEEL_DIAMETER_PRESETS_MM.tire_28c,
      includeBikeAllowance: true,
      bikeAllowanceM2: DEFAULT_BIKE_ALLOWANCE_M2[meta.bikeType],
      maskThreshold: 0.5,
    });

    cached = { data, landmarks, defaultCalibration };
    frontDemoCache.set(meta.id, cached);
  }

  return {
    presetId: meta.id,
    label: meta.label,
    bikeType: meta.bikeType,
    linkedSimPreset: meta.linkedSimPreset,
    mask: {
      data: new Float32Array(cached.data),
      width: DEMO_FRONT_WIDTH,
      height: DEMO_FRONT_HEIGHT,
    },
    landmarks: cached.landmarks.map((lm) => ({ ...lm })),
    defaultCalibration: {
      ...cached.defaultCalibration,
      pointA: { ...cached.defaultCalibration.pointA },
      pointB: { ...cached.defaultCalibration.pointB },
    },
  };
}

/**
 * Draws a dark sports-lab wind-tunnel front backdrop (grid + schematic 700c wheel/fork/bars)
 * behind the cyan segmentation mask in Demo Mode.
 */
export function renderFrontDemoBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  presetId: AeroFrontDemoPresetId
): void {
  const sx = width / DEMO_FRONT_WIDTH;
  const sy = height / DEMO_FRONT_HEIGHT;
  const geom = FRONT_GEOMETRY[presetId] ?? FRONT_GEOMETRY.road_hoods;

  // Dark studio gradient
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, '#0D1420');
  grad.addColorStop(1, '#090D13');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Measurement grid
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.07)';
  ctx.lineWidth = 1;
  const stepX = 32 * sx;
  const stepY = 32 * sy;
  for (let x = stepX; x < width; x += stepX) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = stepY; y < height; y += stepY) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // Center plumb line
  ctx.save();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(width * 0.5, 0);
  ctx.lineTo(width * 0.5, height);
  ctx.stroke();
  ctx.restore();

  // Floor line
  const floorY = height * 0.974;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(width * 0.1, floorY);
  ctx.lineTo(width * 0.9, floorY);
  ctx.stroke();

  // Schematic 700c front wheel & fork blades
  const wheelTop = height * 0.57;
  const wheelH = floorY - wheelTop;
  const cx = width * 0.5;
  ctx.fillStyle = '#1E293B';
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(cx - 5 * sx, wheelTop, 10 * sx, wheelH, 4 * sx);
  ctx.fill();
  ctx.stroke();

  // Fork crown & legs
  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = Math.max(2, 3 * sx);
  ctx.beginPath();
  ctx.moveTo(cx - 11 * sx, wheelTop + wheelH * 0.5);
  ctx.lineTo(cx - 9 * sx, wheelTop - 6 * sy);
  ctx.lineTo(cx + 9 * sx, wheelTop - 6 * sy);
  ctx.lineTo(cx + 11 * sx, wheelTop + wheelH * 0.5);
  ctx.stroke();

  // Handlebar / cockpit silhouette
  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = Math.max(2, 3 * sx);
  const barY = geom.wristY * sy;
  const barHalfW = (presetId === 'tt_tuck' ? 32 : geom.wristHalfW + 6) * sx;
  ctx.beginPath();
  ctx.moveTo(cx - barHalfW, barY);
  ctx.lineTo(cx + barHalfW, barY);
  ctx.stroke();

  // Subtle shadowed rider under-layer so toggling mask OFF still reveals the rider
  ctx.fillStyle = 'rgba(30, 41, 59, 0.65)';
  ctx.beginPath();
  ctx.ellipse(
    geom.headCx * sx,
    geom.headCy * sy,
    geom.headRx * sx,
    geom.headRy * sy,
    0,
    0,
    Math.PI * 2
  );
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(
    geom.headCx * sx,
    geom.torsoCy * sy,
    geom.torsoRx * sx,
    geom.torsoRy * sy,
    0,
    0,
    Math.PI * 2
  );
  ctx.fill();
}

// ============================================================================
// Side-View Aero Posture Demo Generator (640x360 PoseFrame + 320x180 Mask)
// ============================================================================

interface SideDemoSpec {
  backAngleDeg: number;
  forearmTiltDeg: number;
  headAboveShoulderCm: number;
  archHumpPx: number; // higher hump -> lower OLS back flatness
  bikeType: BikeType;
}

const SIDE_SPECS: Record<AeroSideDemoPresetId, SideDemoSpec> = {
  road_hoods_side: {
    backAngleDeg: 40,
    forearmTiltDeg: -18,
    headAboveShoulderCm: 14.5,
    archHumpPx: 18,
    bikeType: 'road',
  },
  aero_drops_side: {
    backAngleDeg: 28,
    forearmTiltDeg: -4,
    headAboveShoulderCm: 8.5,
    archHumpPx: 10,
    bikeType: 'road',
  },
  tt_tucked_side: {
    backAngleDeg: 14,
    forearmTiltDeg: 15,
    headAboveShoulderCm: 2.2,
    archHumpPx: 1.0,
    bikeType: 'tt_tri',
  },
  tt_extreme_drop_side: {
    backAngleDeg: 8,
    forearmTiltDeg: 22,
    headAboveShoulderCm: 1.5,
    archHumpPx: 0.8,
    bikeType: 'tt_tri',
  },
};

function rasterizeSideBackMask(
  hip: Landmark2D,
  shoulder: Landmark2D,
  archHumpPx: number,
  w: number,
  h: number
): Float32Array {
  const data = new Float32Array(w * h);
  const hx = hip.x * w;
  const hy = hip.y * h;
  const sx = shoulder.x * w;
  const sy = shoulder.y * h;
  const xMin = Math.min(hx, sx);
  const xMax = Math.max(hx, sx);
  const dx = sx - hx;
  if (Math.abs(dx) < 1e-6) {
    return data;
  }

  for (let x = 0; x < w; x += 1) {
    if (x < xMin - 8 || x > xMax + 8) continue;
    const t = clamp((x - hx) / dx, 0, 1);
    const lineY = hy + (sy - hy) * t;
    // Parabolic arch above linear hip->shoulder chord
    const archOffset = archHumpPx * 4 * t * (1 - t);
    const topY = lineY - 8 - archOffset;
    const bottomY = lineY + 22;

    for (let y = 0; y < h; y += 1) {
      if (y >= topY && y <= bottomY) {
        data[y * w + x] = 0.94;
      }
    }
  }

  return data;
}

/**
 * Generates a realistic right-facing 33-point side-view `PoseFrame` and matching
 * upper-back confidence mask consumed directly by `analyzeSideAeroPosture()`.
 */
export function generateSideAeroDemo(presetId: AeroSideDemoPresetId): AeroSideDemoData {
  const meta =
    SIDE_DEMO_PRESETS.find((p) => p.id === presetId) ?? SIDE_DEMO_PRESETS[2];
  const spec = SIDE_SPECS[meta.id];
  const w = DEMO_SIDE_WIDTH;
  const h = DEMO_SIDE_HEIGHT;
  const metersPerPx = 0.004; // 4.0 mm/px -> 1 cm = 2.5 px

  const lm = createBlankLandmarks();
  const setRight = (idx: number, xPx: number, yPx: number, vis = 0.96): void => {
    lm[idx] = { x: clamp(xPx / w, 0, 1), y: clamp(yPx / h, 0, 1), z: 0, visibility: vis };
  };
  const setLeft = (idx: number, xPx: number, yPx: number): void => {
    lm[idx] = { x: clamp(xPx / w, 0, 1), y: clamp(yPx / h, 0, 1), z: 0.1, visibility: 0.35 };
  };

  // Hip anchor near saddle
  const hipX = 230;
  const hipY = 178;
  const torsoPx = 132; // ~52.8 cm torso
  const backRad = (spec.backAngleDeg * Math.PI) / 180;
  const shX = hipX + torsoPx * Math.cos(backRad);
  const shY = hipY - torsoPx * Math.sin(backRad);

  // Ear placed forward of shoulder at exact headAboveShoulderCm offset
  const earX = shX + 34;
  const earY = shY - spec.headAboveShoulderCm / (metersPerPx * 100);
  const noseX = earX + 18;
  const noseY = earY + 5;

  // Upper arm down-forward to elbow, forearm angled at exact forearmTiltDeg
  const elX = shX + (spec.bikeType === 'tt_tri' ? 18 : 32);
  const elY = shY + (spec.bikeType === 'tt_tri' ? 68 : 62);
  const forearmPx = 74;
  const forearmRad = (spec.forearmTiltDeg * Math.PI) / 180;
  const wrX = elX + forearmPx * Math.cos(forearmRad);
  const wrY = elY - forearmPx * Math.sin(forearmRad);

  // Leg near TDC-ish pedaling phase so visual looks authentic
  const kneeX = hipX + 86;
  const kneeY = hipY + 34;
  const ankleX = hipX + 64;
  const ankleY = hipY + 124;

  // Right side (primary visible side)
  setRight(POSE_LANDMARKS.NOSE, noseX, noseY);
  setRight(POSE_LANDMARKS.RIGHT_EAR, earX, earY);
  setRight(POSE_LANDMARKS.RIGHT_SHOULDER, shX, shY);
  setRight(POSE_LANDMARKS.RIGHT_ELBOW, elX, elY);
  setRight(POSE_LANDMARKS.RIGHT_WRIST, wrX, wrY);
  setRight(POSE_LANDMARKS.RIGHT_HIP, hipX, hipY);
  setRight(POSE_LANDMARKS.RIGHT_KNEE, kneeX, kneeY);
  setRight(POSE_LANDMARKS.RIGHT_ANKLE, ankleX, ankleY);
  setRight(POSE_LANDMARKS.RIGHT_HEEL, ankleX - 10, ankleY + 8);
  setRight(POSE_LANDMARKS.RIGHT_FOOT_INDEX, ankleX + 24, ankleY + 8);

  // Far (left) side slightly offset with lower visibility so detectActiveSide selects 'right'
  setLeft(POSE_LANDMARKS.LEFT_EAR, earX - 4, earY + 2);
  setLeft(POSE_LANDMARKS.LEFT_SHOULDER, shX - 6, shY + 4);
  setLeft(POSE_LANDMARKS.LEFT_ELBOW, elX - 6, elY + 4);
  setLeft(POSE_LANDMARKS.LEFT_WRIST, wrX - 6, wrY + 4);
  setLeft(POSE_LANDMARKS.LEFT_HIP, hipX - 6, hipY + 4);
  setLeft(POSE_LANDMARKS.LEFT_KNEE, kneeX - 14, kneeY + 46);
  setLeft(POSE_LANDMARKS.LEFT_ANKLE, ankleX - 24, ankleY + 28);
  setLeft(POSE_LANDMARKS.LEFT_HEEL, ankleX - 34, ankleY + 36);
  setLeft(POSE_LANDMARKS.LEFT_FOOT_INDEX, ankleX, ankleY + 36);

  const maskData = rasterizeSideBackMask(
    lm[POSE_LANDMARKS.RIGHT_HIP],
    lm[POSE_LANDMARKS.RIGHT_SHOULDER],
    spec.archHumpPx,
    DEMO_SIDE_MASK_WIDTH,
    DEMO_SIDE_MASK_HEIGHT
  );

  return {
    presetId: meta.id,
    label: meta.label,
    bikeType: meta.bikeType,
    frame: {
      timestampMs: 1000,
      frameWidth: w,
      frameHeight: h,
      landmarks: lm,
      source: 'demo',
    },
    segmentationMask: {
      data: maskData,
      width: DEMO_SIDE_MASK_WIDTH,
      height: DEMO_SIDE_MASK_HEIGHT,
    },
    metersPerPx,
  };
}

/**
 * Draws a clean dark sports-lab side wind-tunnel backdrop + schematic bike frame for Demo Mode.
 */
export function renderSideDemoBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  bikeType: BikeType
): void {
  const sx = width / DEMO_SIDE_WIDTH;
  const sy = height / DEMO_SIDE_HEIGHT;

  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, '#0D1420');
  grad.addColorStop(1, '#090D13');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Wind-tunnel grid
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.06)';
  ctx.lineWidth = 1;
  for (let x = 40 * sx; x < width; x += 40 * sx) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = 40 * sy; y < height; y += 40 * sy) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // Ground line
  const groundY = 336 * sy;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(24 * sx, groundY);
  ctx.lineTo(width - 24 * sx, groundY);
  ctx.stroke();

  // Rear & front 700c wheels
  const wheelR = 66 * Math.min(sx, sy);
  const wheelY = groundY - wheelR;
  const rearX = 166 * sx;
  const frontX = 468 * sx;
  const bbX = 294 * sx;
  const bbY = 278 * sy;
  const seatTopX = 236 * sx;
  const seatTopY = 186 * sy;
  const headTopX = 418 * sx;
  const headTopY = (bikeType === 'tt_tri' ? 196 : 178) * sy;

  ctx.strokeStyle = '#334155';
  ctx.lineWidth = Math.max(2, 4 * sx);
  ctx.beginPath();
  ctx.arc(rearX, wheelY, wheelR, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(frontX, wheelY, wheelR, 0, Math.PI * 2);
  ctx.stroke();

  // Frame triangle
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = Math.max(2, 3.5 * sx);
  ctx.beginPath();
  ctx.moveTo(rearX, wheelY);
  ctx.lineTo(bbX, bbY);
  ctx.lineTo(seatTopX, seatTopY);
  ctx.lineTo(rearX, wheelY);
  ctx.moveTo(seatTopX, seatTopY);
  ctx.lineTo(headTopX, headTopY);
  ctx.lineTo(bbX, bbY);
  ctx.moveTo(headTopX, headTopY);
  ctx.lineTo(frontX, wheelY);
  ctx.stroke();

  // Saddle
  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = Math.max(2, 4 * sx);
  ctx.beginPath();
  ctx.moveTo(seatTopX - 18 * sx, seatTopY - 4 * sy);
  ctx.lineTo(seatTopX + 20 * sx, seatTopY - 4 * sy);
  ctx.stroke();
}
