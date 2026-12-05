import { useMemo, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type {
  AeroSimParams,
  AeroTelemetry,
  HipGuardrailResult,
} from '../../types/biomechanics';
import { clamp } from '../../engine/geometry';

export interface DigitalTwinVisualProps {
  baselineParams: AeroSimParams;
  currentParams: AeroSimParams;
  baselineTelemetry: AeroTelemetry;
  currentTelemetry: AeroTelemetry;
  guardrail: HipGuardrailResult;
  showBaselineGhost?: boolean;
  onToggleBaselineGhost?: () => void;
}

type TwinPaneMode = 'both' | 'side' | 'front';

interface SideGeometry {
  hipX: number;
  hipY: number;
  shX: number;
  shY: number;
  elX: number;
  elY: number;
  wrX: number;
  wrY: number;
  headCx: number;
  headCy: number;
  headTiltDeg: number;
  kneeX: number;
  kneeY: number;
  ankleX: number;
  ankleY: number;
  isTtCockpit: boolean;
  backPath: string;
  helmetPath: string;
  airStreamPaths: string[];
  turbulenceVisible: boolean;
}

function buildSideGeometry(p: AeroSimParams): SideGeometry {
  const torsoDeg = clamp(p.torsoAngleDeg, 6, 50);
  const reachMm = clamp(p.reachDeltaMm, -30, 40);
  const forearmDeg = clamp(p.forearmTiltDeg, -10, 25);
  const tuck = clamp(p.headTuckPct, 0, 100) / 100;
  const isTtCockpit = torsoDeg <= 24 || p.barWidthCm <= 32 || p.bikeType === 'tt_tri';

  const hipX = 136;
  const hipY = 104;
  const torsoLen = 84;
  const torsoRad = (torsoDeg * Math.PI) / 180;
  const shX = hipX + torsoLen * Math.cos(torsoRad);
  const shY = hipY - torsoLen * Math.sin(torsoRad);

  // Upper arm + forearm driven by reachDeltaMm and forearmTiltDeg
  const reachShiftX = reachMm * 0.42;
  const elX = shX + (isTtCockpit ? 12 : 20) + reachShiftX * 0.45;
  const elY = shY + (isTtCockpit ? 42 : 36);
  const forearmLen = isTtCockpit ? 44 : 40;
  const forearmRad = (forearmDeg * Math.PI) / 180;
  const wrX = elX + forearmLen * Math.cos(forearmRad) + reachShiftX * 0.55;
  const wrY = elY - forearmLen * Math.sin(forearmRad);

  // Head drops smoothly into shoulders as headTuckPct rises
  const headOffsetY = 23 - tuck * 16;
  const headCx = shX + 18 + tuck * 5;
  const headCy = shY - headOffsetY;
  const headTiltDeg = -18 + tuck * 26;

  // Pedal stroke TDC-ish leg pose for hip angle visualization
  const kneeX = hipX + 52;
  const kneeY = hipY + 18;
  const ankleX = hipX + 36;
  const ankleY = hipY + 62;

  // Curved back path (flatter at low torso angles, slightly arched upright)
  const archBulge = (torsoDeg - 6) * 0.22;
  const midBackX = 0.5 * (hipX + shX) - archBulge * 0.35;
  const midBackY = 0.5 * (hipY + shY) - 10 - archBulge * 0.45;
  const backPath = `M ${hipX.toFixed(1)} ${(hipY - 4).toFixed(1)} Q ${midBackX.toFixed(1)} ${midBackY.toFixed(1)} ${shX.toFixed(1)} ${(shY - 6).toFixed(1)}`;

  // Helmet profile morphing
  let helmetPath: string;
  if (p.helmetType === 'tt_tail') {
    const tailX = headCx - 30 - tuck * 10;
    const tailY = headCy + 2 + tuck * 4;
    helmetPath = `M ${(headCx + 15).toFixed(1)} ${(headCy + 2).toFixed(1)} C ${(headCx + 14).toFixed(1)} ${(headCy - 13).toFixed(1)}, ${(headCx - 4).toFixed(1)} ${(headCy - 14).toFixed(1)}, ${tailX.toFixed(1)} ${tailY.toFixed(1)} L ${(headCx - 8).toFixed(1)} ${(headCy + 8).toFixed(1)} Z`;
  } else if (p.helmetType === 'aero_road') {
    helmetPath = `M ${(headCx + 14).toFixed(1)} ${(headCy + 1).toFixed(1)} C ${(headCx + 13).toFixed(1)} ${(headCy - 13).toFixed(1)}, ${(headCx - 12).toFixed(1)} ${(headCy - 14).toFixed(1)}, ${(headCx - 18).toFixed(1)} ${(headCy + 1).toFixed(1)} L ${(headCx - 9).toFixed(1)} ${(headCy + 7).toFixed(1)} Z`;
  } else {
    helmetPath = `M ${(headCx + 13).toFixed(1)} ${(headCy + 1).toFixed(1)} C ${(headCx + 12).toFixed(1)} ${(headCy - 14).toFixed(1)}, ${(headCx - 11).toFixed(1)} ${(headCy - 14).toFixed(1)}, ${(headCx - 14).toFixed(1)} ${(headCy + 2).toFixed(1)} L ${(headCx - 8).toFixed(1)} ${(headCy + 6).toFixed(1)} Z`;
  }

  // Airflow streamlines flowing right-to-left over helmet and back
  const topFlowY = Math.max(14, headCy - 18);
  const airStreamPaths = [
    `M 346 ${(topFlowY + 6).toFixed(1)} C 285 ${(topFlowY + 4).toFixed(1)}, ${(headCx + 24).toFixed(1)} ${(topFlowY - 2).toFixed(1)}, ${headCx.toFixed(1)} ${(headCy - 15).toFixed(1)} S ${midBackX.toFixed(1)} ${(midBackY - 12).toFixed(1)}, 24 ${(hipY - 18).toFixed(1)}`,
    `M 346 ${(topFlowY - 8).toFixed(1)} C 280 ${(topFlowY - 10).toFixed(1)}, ${(headCx + 20).toFixed(1)} ${(topFlowY - 14).toFixed(1)}, ${headCx.toFixed(1)} ${(headCy - 26).toFixed(1)} S ${midBackX.toFixed(1)} ${(midBackY - 26).toFixed(1)}, 24 ${(hipY - 32).toFixed(1)}`,
    `M 346 ${(elY + 2).toFixed(1)} C 300 ${(elY - 2).toFixed(1)}, ${(wrX + 16).toFixed(1)} ${(wrY - 4).toFixed(1)}, ${elX.toFixed(1)} ${(elY + 10).toFixed(1)} S 150 ${(hipY + 16).toFixed(1)}, 24 ${(hipY + 20).toFixed(1)}`,
  ];

  return {
    hipX,
    hipY,
    shX,
    shY,
    elX,
    elY,
    wrX,
    wrY,
    headCx,
    headCy,
    headTiltDeg,
    kneeX,
    kneeY,
    ankleX,
    ankleY,
    isTtCockpit,
    backPath,
    helmetPath,
    airStreamPaths,
    turbulenceVisible: tuck < 0.45 && torsoDeg > 20,
  };
}

interface FrontGeometry {
  cx: number;
  torsoCy: number;
  torsoRx: number;
  torsoRy: number;
  shoulderY: number;
  shoulderHalfW: number;
  headCy: number;
  headRx: number;
  headRy: number;
  elbowY: number;
  elbowHalfW: number;
  wristY: number;
  wristHalfW: number;
  kitStrokeWidth: number;
}

function buildFrontGeometry(p: AeroSimParams): FrontGeometry {
  const torsoDeg = clamp(p.torsoAngleDeg, 6, 50);
  const barCm = clamp(p.barWidthCm, 20, 46);
  const forearmDeg = clamp(p.forearmTiltDeg, -10, 25);
  const tuck = clamp(p.headTuckPct, 0, 100) / 100;
  const torsoRad = (torsoDeg * Math.PI) / 180;

  const cx = 130;
  const torsoRy = 20 + 30 * Math.sin(torsoRad);
  const shoulderHalfW = 28 + (barCm - 20) * 0.62 - tuck * 4.5;
  const torsoRx = Math.max(22, shoulderHalfW * 0.86);
  const torsoCy = 132 - torsoRy * 0.45;
  const shoulderY = torsoCy - torsoRy * 0.55;

  const headRy = p.helmetType === 'tt_tail' ? 16 : 15;
  const headRx = p.helmetType === 'tt_tail' ? 12.5 : p.helmetType === 'aero_road' ? 13.5 : 14.5;
  const headProtrusionPx = 22 - tuck * 15;
  const headCy = shoulderY - headProtrusionPx;

  const elbowHalfW = clamp(
    18 + (barCm - 20) * 1.15 - Math.max(0, forearmDeg) * 0.28,
    16,
    58
  );
  const elbowY = torsoCy + 8 - Math.max(0, forearmDeg) * 0.25;
  const wristHalfW = clamp(elbowHalfW * (barCm <= 30 ? 0.52 : 0.88), 8, 52);
  const wristY = elbowY + 14 - forearmDeg * 0.45;

  const kitStrokeWidth =
    p.kitTier === 'club_jersey' ? 3.2 : p.kitTier === 'race_jersey' ? 2.4 : 1.8;

  return {
    cx,
    torsoCy,
    torsoRx,
    torsoRy,
    shoulderY,
    shoulderHalfW,
    headCy,
    headRx,
    headRy,
    elbowY,
    elbowHalfW,
    wristY,
    wristHalfW,
    kitStrokeWidth,
  };
}

function renderSideRiderLayer(
  geom: SideGeometry,
  variant: 'baseline' | 'optimized',
  guardrailStatus?: HipGuardrailResult['status'],
  predictedHipDeg?: number
) {
  const isBase = variant === 'baseline';
  const stroke = isBase ? '#F59E0B' : '#38BDF8';
  const fill = isBase ? 'rgba(245, 158, 11, 0.14)' : 'rgba(56, 189, 248, 0.22)';
  const strokeOpacity = isBase ? 0.5 : 1;
  const dash = isBase ? '4 3' : undefined;

  const hipColor =
    guardrailStatus === 'violation'
      ? '#EF4444'
      : guardrailStatus === 'caution'
        ? '#F59E0B'
        : '#22C55E';

  return (
    <g
      stroke={stroke}
      strokeOpacity={strokeOpacity}
      strokeDasharray={dash}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {/* Leg (Hip -> Knee -> Ankle) */}
      <polyline
        points={`${geom.hipX},${geom.hipY} ${geom.kneeX},${geom.kneeY} ${geom.ankleX},${geom.ankleY}`}
        fill="none"
        strokeWidth={isBase ? 4 : 5.5}
        opacity={isBase ? 0.45 : 0.78}
      />

      {/* Torso filled silhouette */}
      <path
        d={`${geom.backPath} L ${(geom.shX - 2).toFixed(1)} ${(geom.shY + 12).toFixed(1)} L ${(geom.hipX + 8).toFixed(1)} ${(geom.hipY + 10).toFixed(1)} Z`}
        fill={fill}
        strokeWidth={isBase ? 1.5 : 2.2}
      />

      {/* Upper Arm & Forearm */}
      <polyline
        points={`${geom.shX},${geom.shY + 3} ${geom.elX},${geom.elY} ${geom.wrX},${geom.wrY}`}
        fill="none"
        strokeWidth={isBase ? 3.5 : 4.5}
      />

      {/* Head & Helmet */}
      <circle
        cx={geom.headCx}
        cy={geom.headCy + 2}
        r={9}
        fill={fill}
        strokeWidth={isBase ? 1.2 : 1.6}
      />
      <path d={geom.helmetPath} fill={fill} strokeWidth={isBase ? 1.4 : 2} />

      {/* Active joint dots + Hip Guardrail indicator */}
      {!isBase && (
        <>
          <circle cx={geom.shX} cy={geom.shY} r={3.5} fill="#0B0F14" stroke="#38BDF8" strokeWidth={2} />
          <circle cx={geom.elX} cy={geom.elY} r={3} fill="#0B0F14" stroke="#38BDF8" strokeWidth={1.8} />
          <circle cx={geom.wrX} cy={geom.wrY} r={2.8} fill="#38BDF8" stroke="none" />
          <circle cx={geom.hipX} cy={geom.hipY} r={5} fill="#0B0F14" stroke={hipColor} strokeWidth={2.4} />
          {predictedHipDeg !== undefined && (
            <g>
              <path
                d={`M ${(geom.hipX + 20).toFixed(1)} ${(geom.hipY - 4).toFixed(1)} A 20 20 0 0 1 ${(geom.hipX + 18).toFixed(1)} ${(geom.hipY + 10).toFixed(1)}`}
                fill="none"
                stroke={hipColor}
                strokeWidth={2}
              />
              <rect
                x={geom.hipX - 42}
                y={geom.hipY - 12}
                width={34}
                height={15}
                rx={4}
                fill="#0B0F14"
                stroke={hipColor}
                strokeWidth={1}
              />
              <text
                x={geom.hipX - 25}
                y={geom.hipY - 1}
                textAnchor="middle"
                fill={hipColor}
                fontSize={9}
                fontFamily="JetBrains Mono, monospace"
                stroke="none"
              >
                {Math.round(predictedHipDeg)}°
              </text>
            </g>
          )}
        </>
      )}
    </g>
  );
}

function renderFrontSilhouetteLayer(geom: FrontGeometry, variant: 'baseline' | 'optimized') {
  const isBase = variant === 'baseline';
  const stroke = isBase ? '#F59E0B' : '#38BDF8';
  const fill = isBase ? 'rgba(245, 158, 11, 0.14)' : 'rgba(56, 189, 248, 0.26)';
  const strokeOpacity = isBase ? 0.55 : 0.98;
  const dash = isBase ? '4 3' : undefined;
  const sw = isBase ? 1.5 : geom.kitStrokeWidth;

  return (
    <g
      stroke={stroke}
      strokeOpacity={strokeOpacity}
      strokeDasharray={dash}
      fill={fill}
      strokeWidth={sw}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {/* Legs / knees projected below torso */}
      <ellipse cx={geom.cx - 14} cy={156} rx={10} ry={22} />
      <ellipse cx={geom.cx + 14} cy={156} rx={10} ry={22} />

      {/* Arms / Elbows */}
      <line
        x1={geom.cx - geom.shoulderHalfW + 4}
        y1={geom.shoulderY + 5}
        x2={geom.cx - geom.elbowHalfW}
        y2={geom.elbowY}
        strokeWidth={isBase ? 5 : 8}
      />
      <line
        x1={geom.cx + geom.shoulderHalfW - 4}
        y1={geom.shoulderY + 5}
        x2={geom.cx + geom.elbowHalfW}
        y2={geom.elbowY}
        strokeWidth={isBase ? 5 : 8}
      />
      <line
        x1={geom.cx - geom.elbowHalfW}
        y1={geom.elbowY}
        x2={geom.cx - geom.wristHalfW}
        y2={geom.wristY}
        strokeWidth={isBase ? 4 : 6.5}
      />
      <line
        x1={geom.cx + geom.elbowHalfW}
        y1={geom.elbowY}
        x2={geom.cx + geom.wristHalfW}
        y2={geom.wristY}
        strokeWidth={isBase ? 4 : 6.5}
      />

      {/* Torso + Shoulder yoke */}
      <ellipse cx={geom.cx} cy={geom.torsoCy} rx={geom.torsoRx} ry={geom.torsoRy} />
      <rect
        x={geom.cx - geom.shoulderHalfW}
        y={geom.shoulderY - 4}
        width={geom.shoulderHalfW * 2}
        height={18}
        rx={9}
      />

      {/* Head / Helmet dome */}
      <ellipse cx={geom.cx} cy={geom.headCy} rx={geom.headRx} ry={geom.headRy} />
    </g>
  );
}

export function DigitalTwinVisual({
  baselineParams,
  currentParams,
  baselineTelemetry,
  currentTelemetry,
  guardrail,
  showBaselineGhost = true,
  onToggleBaselineGhost,
}: DigitalTwinVisualProps) {
  const [paneMode, setPaneMode] = useState<TwinPaneMode>('both');

  const baseSide = useMemo(() => buildSideGeometry(baselineParams), [baselineParams]);
  const curSide = useMemo(() => buildSideGeometry(currentParams), [currentParams]);
  const baseFront = useMemo(() => buildFrontGeometry(baselineParams), [baselineParams]);
  const curFront = useMemo(() => buildFrontGeometry(currentParams), [currentParams]);

  const deltaAreaCm2 = (currentTelemetry.frontalAreaM2 - baselineTelemetry.frontalAreaM2) * 10000;
  const deltaAreaPrefix = deltaAreaCm2 > 0 ? '+' : '';

  const showSide = paneMode === 'both' || paneMode === 'side';
  const showFront = paneMode === 'both' || paneMode === 'front';

  return (
    <section
      data-testid="aero-digital-twin"
      aria-label="Digital-Twin Aerodynamic Visual"
      className="rounded-2xl bg-[#121821] border border-[#1A2332] p-3.5 sm:p-4 space-y-3"
    >
      {/* Top Legend & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="inline-flex items-center gap-1.5 text-[#F8FAFC] font-medium">
            <span className="w-2.5 h-2.5 rounded-full bg-[#38BDF8] shadow-[0_0_8px_#38BDF8]" />
            B: Optimized
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#F59E0B] font-medium">
            <span className="w-2.5 h-2.5 rounded-full border border-dashed border-[#F59E0B] bg-[#F59E0B]/25" />
            A: Baseline Ghost
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {/* Mobile pane selector */}
          <div
            className="inline-flex md:hidden rounded-xl bg-[#0B0F14] border border-[#1A2332] p-0.5"
            role="group"
            aria-label="Digital twin view mode"
          >
            {(['both', 'side', 'front'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                data-testid={`aero-twin-pane-${mode}`}
                aria-pressed={paneMode === mode}
                onClick={() => setPaneMode(mode)}
                className={`px-2.5 py-1.5 min-h-[36px] rounded-lg text-[11px] font-semibold capitalize transition-colors cursor-pointer ${
                  paneMode === mode
                    ? 'bg-[#38BDF8]/20 text-[#38BDF8]'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          {onToggleBaselineGhost && (
            <button
              type="button"
              data-testid="aero-twin-ghost-toggle"
              aria-pressed={showBaselineGhost}
              onClick={onToggleBaselineGhost}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                showBaselineGhost
                  ? 'bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#FCD34D]'
                  : 'bg-[#17202D] border-[#263449] text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              {showBaselineGhost ? (
                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>Ghost A</span>
            </button>
          )}
        </div>
      </div>

      {/* Dual-Pane Side + Front SVG Viewport */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
        {/* Side Profile Twin */}
        <div
          className={`md:col-span-7 relative overflow-hidden rounded-xl bg-[#0B0F14] border border-[#1A2332] ${
            showSide ? 'block' : 'hidden md:block'
          }`}
        >
          <div className="absolute top-2.5 left-2.5 right-2.5 z-10 flex items-center justify-between gap-2 pointer-events-none">
            <span className="px-2 py-0.5 rounded-md bg-[#0B0F14]/85 border border-[#263449] text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
              Side Wind Tunnel
            </span>
            <span
              data-testid="aero-twin-cda-badge"
              className="font-mono-num px-2 py-0.5 rounded-md bg-[#0B0F14]/90 border border-[#38BDF8]/40 text-[11px] font-semibold text-[#38BDF8]"
            >
              CdA {currentTelemetry.cdaM2.toFixed(3)} m² · Cd {currentTelemetry.cd.toFixed(3)}
            </span>
          </div>

          <svg
            data-testid="aero-twin-side"
            role="img"
            aria-label="Side profile digital twin"
            viewBox="0 0 360 220"
            className="w-full h-auto block max-w-full"
          >
            {/* Grid */}
            <g stroke="#17202D" strokeWidth="1">
              {[40, 80, 120, 160, 200, 240, 280, 320].map((x) => (
                <line key={`vx-${x}`} x1={x} y1={0} x2={x} y2={220} />
              ))}
              {[40, 80, 120, 160, 200].map((y) => (
                <line key={`hy-${y}`} x1={0} y1={y} x2={360} y2={y} />
              ))}
            </g>

            {/* Road Surface */}
            <line x1={16} y1={206} x2={344} y2={206} stroke="#263449" strokeWidth={1.5} />

            {/* Airflow Streamlines */}
            <g fill="none" stroke="#38BDF8" strokeOpacity={0.32} strokeDasharray="6 5">
              {curSide.airStreamPaths.map((d, idx) => (
                <path key={idx} d={d} strokeWidth={idx === 0 ? 1.6 : 1.1} />
              ))}
            </g>

            {/* High-Head Air Pocket Vortex Cue */}
            {curSide.turbulenceVisible && (
              <path
                d={`M ${(curSide.headCx - 14).toFixed(1)} ${(curSide.headCy + 4).toFixed(1)} c -8 2, -10 10, -2 12 c 6 2, 10 -4, 4 -7`}
                fill="none"
                stroke="#F59E0B"
                strokeWidth={1.4}
                strokeDasharray="2 2"
                opacity={0.75}
              />
            )}

            {/* Schematic Bike Frame & 700c Wheels */}
            <g fill="none" stroke="#334155" strokeWidth={2.4}>
              <circle cx={88} cy={164} r={41} />
              <circle cx={260} cy={164} r={41} />
              <circle cx={88} cy={164} r={4} fill="#334155" />
              <circle cx={260} cy={164} r={4} fill="#334155" />
              {/* Triangle */}
              <path
                d={`M 88 164 L 168 166 L 138 110 L 88 164 M 138 110 L 236 ${curSide.isTtCockpit ? 116 : 104} L 168 166 M 236 ${curSide.isTtCockpit ? 116 : 104} L 260 164`}
                stroke="#475569"
                strokeWidth={2.6}
              />
              {/* Saddle */}
              <line x1={124} y1={108} x2={148} y2={108} stroke="#94A3B8" strokeWidth={3.5} />
              {/* Cockpit bars / TT extensions */}
              {curSide.isTtCockpit ? (
                <polyline
                  points={`236,116 ${curSide.elX},${curSide.elY + 4} ${curSide.wrX},${curSide.wrY + 3}`}
                  stroke="#64748B"
                  strokeWidth={2.6}
                />
              ) : (
                <path
                  d={`M 236 104 L ${curSide.wrX.toFixed(1)} ${(curSide.wrY + 2).toFixed(1)} q 10 12 -6 20`}
                  stroke="#64748B"
                  strokeWidth={2.6}
                />
              )}
            </g>

            {/* Ghost Baseline A */}
            {showBaselineGhost && renderSideRiderLayer(baseSide, 'baseline')}

            {/* Optimized Active B */}
            {renderSideRiderLayer(
              curSide,
              'optimized',
              guardrail.status,
              guardrail.predictedClosedHipDeg
            )}
          </svg>
        </div>

        {/* Front Silhouette Twin */}
        <div
          className={`md:col-span-5 relative overflow-hidden rounded-xl bg-[#0B0F14] border border-[#1A2332] ${
            showFront ? 'block' : 'hidden md:block'
          }`}
        >
          <div className="absolute top-2.5 left-2.5 right-2.5 z-10 flex items-center justify-between gap-2 pointer-events-none">
            <span className="px-2 py-0.5 rounded-md bg-[#0B0F14]/85 border border-[#263449] text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
              Front Projection
            </span>
            <span
              data-testid="aero-twin-area-badge"
              className="font-mono-num px-2 py-0.5 rounded-md bg-[#0B0F14]/90 border border-[#38BDF8]/40 text-[11px] font-semibold text-[#38BDF8]"
            >
              A {currentTelemetry.frontalAreaM2.toFixed(3)} m² ({deltaAreaPrefix}
              {Math.round(deltaAreaCm2)} cm²)
            </span>
          </div>

          <svg
            data-testid="aero-twin-front"
            role="img"
            aria-label="Front silhouette digital twin"
            viewBox="0 0 260 220"
            className="w-full h-auto block max-w-full"
          >
            {/* Grid */}
            <g stroke="#17202D" strokeWidth="1">
              {[40, 85, 130, 175, 220].map((x) => (
                <line key={`fvx-${x}`} x1={x} y1={0} x2={x} y2={220} />
              ))}
              {[40, 80, 120, 160, 200].map((y) => (
                <line key={`fhy-${y}`} x1={0} y1={y} x2={260} y2={y} />
              ))}
            </g>

            {/* Centerline & floor */}
            <line
              x1={130}
              y1={24}
              x2={130}
              y2={208}
              stroke="#263449"
              strokeDasharray="3 3"
              strokeWidth={1}
            />
            <line x1={28} y1={206} x2={232} y2={206} stroke="#263449" strokeWidth={1.5} />

            {/* Front 700c wheel & fork */}
            <rect
              x={126}
              y={138}
              width={8}
              height={68}
              rx={3}
              fill="#1E293B"
              stroke="#475569"
              strokeWidth={1.5}
            />
            <path
              d="M 122 174 L 124 134 L 136 134 L 138 174"
              fill="none"
              stroke="#64748B"
              strokeWidth={2}
            />

            {/* Ghost Baseline A */}
            {showBaselineGhost && renderFrontSilhouetteLayer(baseFront, 'baseline')}

            {/* Optimized Active B */}
            {renderFrontSilhouetteLayer(curFront, 'optimized')}

            {/* Width Callout Ruler */}
            <g stroke="#38BDF8" strokeOpacity={0.7} strokeWidth={1}>
              <line
                x1={curFront.cx - curFront.elbowHalfW}
                y1={194}
                x2={curFront.cx + curFront.elbowHalfW}
                y2={194}
              />
              <line
                x1={curFront.cx - curFront.elbowHalfW}
                y1={190}
                x2={curFront.cx - curFront.elbowHalfW}
                y2={198}
              />
              <line
                x1={curFront.cx + curFront.elbowHalfW}
                y1={190}
                x2={curFront.cx + curFront.elbowHalfW}
                y2={198}
              />
            </g>
            <text
              x={130}
              y={189}
              textAnchor="middle"
              fill="#94A3B8"
              fontSize={9}
              fontFamily="JetBrains Mono, monospace"
            >
              Bar/Pads {currentParams.barWidthCm} cm
            </text>
          </svg>
        </div>
      </div>
    </section>
  );
}
