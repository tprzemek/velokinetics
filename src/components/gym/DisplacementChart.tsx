import { useId, useMemo, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import type { GymSeriesPoint, RepSummary } from '../../types/biomechanics';
import { clamp, mean } from '../../engine/geometry';

export interface DisplacementChartProps {
  series: readonly GymSeriesPoint[];
  reps: readonly RepSummary[];
  topHeightCm?: number;
  bottomHeightCm?: number;
  baselineHeightCm?: number;
  currentTimeSec?: number | null;
  onSeek?: (timeSec: number) => void;
  title?: string;
  compact?: boolean;
  className?: string;
}

const VIEW_W = 760;
const VIEW_H = 248;
const MARGIN = { top: 30, right: 98, bottom: 32, left: 46 } as const;
const PLOT_W = VIEW_W - MARGIN.left - MARGIN.right;
const PLOT_H = VIEW_H - MARGIN.top - MARGIN.bottom;

export function DisplacementChart({
  series,
  reps,
  topHeightCm,
  bottomHeightCm,
  baselineHeightCm,
  currentTimeSec = null,
  onSeek,
  title = 'Vertical Displacement vs. Time',
  compact = false,
  className = '',
}: DisplacementChartProps) {
  const gradId = useId();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const isDraggingRef = useRef(false);

  const computed = useMemo(() => {
    const tMin = series.length > 0 ? series[0].t : 0;
    const tMax =
      series.length > 1 ? Math.max(series[series.length - 1].t, tMin + 1) : tMin + 10;

    const finiteHeights = series.map((s) => s.hCm).filter((v) => Number.isFinite(v));

    const derivedTop =
      topHeightCm !== undefined && Number.isFinite(topHeightCm)
        ? topHeightCm
        : reps.length > 0
          ? mean(reps.map((r) => r.maxHeightCm))
          : finiteHeights.length > 0
            ? Math.max(...finiteHeights)
            : 100;

    const derivedBottom =
      bottomHeightCm !== undefined && Number.isFinite(bottomHeightCm)
        ? bottomHeightCm
        : reps.length > 0
          ? mean(reps.map((r) => r.minHeightCm))
          : finiteHeights.length > 0
            ? Math.min(...finiteHeights)
            : 40;

    const derivedBase =
      baselineHeightCm !== undefined && Number.isFinite(baselineHeightCm)
        ? baselineHeightCm
        : finiteHeights.length > 0
          ? finiteHeights[0]
          : derivedTop;

    const values: number[] = [...finiteHeights];
    if (series.length > 0) {
      values.push(derivedTop, derivedBottom, derivedBase);
    }

    const hMinRaw = values.length > 0 ? Math.min(...values) : 0;
    const hMaxRaw = values.length > 0 ? Math.max(...values) : 120;
    const span = Math.max(10, hMaxRaw - hMinRaw);
    const yMin = hMinRaw - span * 0.14;
    const yMax = hMaxRaw + span * 0.18;

    const xOf = (t: number): number => MARGIN.left + ((t - tMin) / (tMax - tMin)) * PLOT_W;
    const yOf = (h: number): number =>
      MARGIN.top + PLOT_H - ((h - yMin) / Math.max(yMax - yMin, 1)) * PLOT_H;

    let linePath = '';
    let areaPath = '';
    if (series.length >= 2) {
      const pts = series.map((s) => `${xOf(s.t).toFixed(1)},${yOf(s.hCm).toFixed(1)}`);
      linePath = `M ${pts.join(' L ')}`;
      const firstX = xOf(series[0].t).toFixed(1);
      const lastX = xOf(series[series.length - 1].t).toFixed(1);
      const botY = (MARGIN.top + PLOT_H).toFixed(1);
      areaPath = `${linePath} L ${lastX},${botY} L ${firstX},${botY} Z`;
    }

    // Landmark lines with vertical label collision guard
    const rawLandmarks = [
      { id: 'top', label: `TOP ${Math.round(derivedTop)} cm`, y: clamp(yOf(derivedTop), MARGIN.top + 4, MARGIN.top + PLOT_H - 4), color: '#22C55E', dash: '4 4' },
      { id: 'bottom', label: `BOTTOM ${Math.round(derivedBottom)} cm`, y: clamp(yOf(derivedBottom), MARGIN.top + 4, MARGIN.top + PLOT_H - 4), color: '#F59E0B', dash: '4 4' },
      { id: 'base', label: `BASE ${Math.round(derivedBase)} cm`, y: clamp(yOf(derivedBase), MARGIN.top + 4, MARGIN.top + PLOT_H - 4), color: '#94A3B8', dash: '2 4' },
    ];
    const placedYs: number[] = [];
    const landmarks = rawLandmarks.map((lm) => {
      let labelY = lm.y;
      for (let i = 0; i < placedYs.length; i += 1) {
        if (Math.abs(labelY - placedYs[i]) < 14) {
          labelY = clamp(placedYs[i] + 14, MARGIN.top + 8, MARGIN.top + PLOT_H - 6);
        }
      }
      placedYs.push(labelY);
      return { ...lm, labelY };
    });

    const yTicks = [0, 1, 2, 3, 4].map((i) => {
      const val = yMin + (i / 4) * (yMax - yMin);
      return { val: Math.round(val), y: yOf(val) };
    });

    const xTicks = [0, 1, 2, 3, 4, 5].map((i) => {
      const t = tMin + (i / 5) * (tMax - tMin);
      return { t, x: xOf(t) };
    });

    const repBands = reps.map((rep) => {
      const x1 = clamp(xOf(rep.concentricStartSec), MARGIN.left, MARGIN.left + PLOT_W);
      const x2 = clamp(
        xOf(rep.concentricStartSec + rep.concentricSec),
        MARGIN.left,
        MARGIN.left + PLOT_W
      );
      const width = Math.max(4, x2 - x1);
      return {
        rep,
        x: x1,
        width,
        midX: x1 + width * 0.5,
      };
    });

    const avgRepTime = reps.length > 0 ? mean(reps.map((r) => r.totalTimeSec)) : 0;
    const avgMcv = reps.length > 0 ? mean(reps.map((r) => r.meanConcentricVelocityMs)) : 0;

    return {
      tMin,
      tMax,
      xOf,
      linePath,
      areaPath,
      landmarks,
      yTicks,
      xTicks,
      repBands,
      avgRepTime,
      avgMcv,
    };
  }, [series, reps, topHeightCm, bottomHeightCm, baselineHeightCm]);

  const seekFromClientX = (clientX: number): void => {
    if (!onSeek || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((clientX - rect.left) / rect.width) * VIEW_W;
    const frac = clamp((svgX - MARGIN.left) / PLOT_W, 0, 1);
    const targetSec = computed.tMin + frac * (computed.tMax - computed.tMin);
    onSeek(Math.round(targetSec * 100) / 100);
  };

  const handlePointerDown = (e: PointerEvent<SVGSVGElement>): void => {
    if (!onSeek || series.length < 2) return;
    isDraggingRef.current = true;
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignore synthetic pointer events without an active browser pointer
    }
    seekFromClientX(e.clientX);
  };

  const handlePointerMove = (e: PointerEvent<SVGSVGElement>): void => {
    if (!isDraggingRef.current) return;
    seekFromClientX(e.clientX);
  };

  const handlePointerEnd = (): void => {
    isDraggingRef.current = false;
  };

  const handleKeyDown = (e: KeyboardEvent<SVGSVGElement>): void => {
    if (!onSeek || series.length < 2) return;
    const base = currentTimeSec ?? computed.tMin;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      onSeek(clamp(Math.round((base + 0.1) * 100) / 100, computed.tMin, computed.tMax));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onSeek(clamp(Math.round((base - 0.1) * 100) / 100, computed.tMin, computed.tMax));
    }
  };

  const playheadX =
    currentTimeSec != null && series.length >= 2
      ? clamp(computed.xOf(currentTimeSec), MARGIN.left, MARGIN.left + PLOT_W)
      : null;

  return (
    <div
      className={`rounded-2xl bg-[#121821] border border-[#1A2332] ${compact ? 'p-3' : 'p-4'} min-w-0 ${className}`}
      data-testid="displacement-chart"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-[#F8FAFC] leading-tight">{title}</h3>
          <div className="flex items-center gap-3 text-[11px] text-[#94A3B8] mt-0.5">
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-0.5 rounded-full bg-[#38BDF8]" />
              Height (cm)
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#22C55E]/30 border border-[#22C55E]/60" />
              Concentric Drive
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap font-mono-num text-[11px]">
          <span className="px-2 py-0.5 rounded-md bg-[#17202D] border border-[#263449] text-[#F8FAFC] font-bold">
            {reps.length} REPS
          </span>
          <span className="px-2 py-0.5 rounded-md bg-[#17202D] border border-[#263449] text-[#CBD5E1]">
            {computed.avgRepTime.toFixed(2)}s AVG
          </span>
          <span className="px-2 py-0.5 rounded-md bg-[#38BDF8]/15 border border-[#38BDF8]/40 text-[#38BDF8] font-bold">
            {computed.avgMcv.toFixed(2)} m/s MCV
          </span>
        </div>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        preserveAspectRatio="xMidYMid meet"
        tabIndex={onSeek ? 0 : undefined}
        role="img"
        aria-label={title}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onKeyDown={handleKeyDown}
        className={`w-full h-auto block select-none touch-none ${onSeek ? 'cursor-ew-resize' : ''}`}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#38BDF8" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Plot Area Background */}
        <rect
          x={MARGIN.left}
          y={MARGIN.top}
          width={PLOT_W}
          height={PLOT_H}
          rx={6}
          fill="#0B0F14"
          stroke="#1A2332"
          strokeWidth={1}
        />

        {/* Y Grid & Labels */}
        {computed.yTicks.map((tick) => (
          <g key={`y-${tick.val}-${tick.y.toFixed(1)}`}>
            <line
              x1={MARGIN.left}
              y1={tick.y}
              x2={MARGIN.left + PLOT_W}
              y2={tick.y}
              stroke="#1A2332"
              strokeWidth={1}
            />
            <text
              x={MARGIN.left - 8}
              y={tick.y + 3.5}
              textAnchor="end"
              fill="#64748B"
              fontSize={10}
              fontFamily="JetBrains Mono, monospace"
            >
              {tick.val}
            </text>
          </g>
        ))}

        {/* X Axis Ticks */}
        {computed.xTicks.map((tick, i) => (
          <text
            key={`x-${i}`}
            x={tick.x}
            y={MARGIN.top + PLOT_H + 18}
            textAnchor="middle"
            fill="#64748B"
            fontSize={10}
            fontFamily="JetBrains Mono, monospace"
          >
            {tick.t.toFixed(1)}s
          </text>
        ))}

        {series.length >= 2 ? (
          <>
            {/* Green Shaded Concentric Rep Drive Bands */}
            {computed.repBands.map(({ rep, x, width, midX }) => (
              <g key={`rep-band-${rep.repNumber}`}>
                <rect
                  x={x}
                  y={MARGIN.top}
                  width={width}
                  height={PLOT_H}
                  fill="rgba(34, 197, 94, 0.18)"
                  stroke="rgba(34, 197, 94, 0.45)"
                  strokeWidth={1}
                />
                <circle cx={midX} cy={MARGIN.top + 13} r={9} fill="#22C55E" />
                <text
                  x={midX}
                  y={MARGIN.top + 16.5}
                  textAnchor="middle"
                  fill="#0B0F14"
                  fontSize={10}
                  fontWeight={800}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {rep.repNumber}
                </text>
                {width >= 28 ? (
                  <text
                    x={midX}
                    y={MARGIN.top + 31}
                    textAnchor="middle"
                    fill="#86EFAC"
                    fontSize={9}
                    fontWeight={600}
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {rep.meanConcentricVelocityMs.toFixed(2)}
                  </text>
                ) : null}
              </g>
            ))}

            {/* Horizontal Landmark Lines */}
            {computed.landmarks.map((lm) => (
              <g key={lm.id}>
                <line
                  x1={MARGIN.left}
                  y1={lm.y}
                  x2={MARGIN.left + PLOT_W}
                  y2={lm.y}
                  stroke={lm.color}
                  strokeDasharray={lm.dash}
                  strokeOpacity={0.68}
                  strokeWidth={1.25}
                />
                <text
                  x={MARGIN.left + PLOT_W + 6}
                  y={lm.labelY + 3}
                  fill={lm.color}
                  fontSize={9.5}
                  fontWeight={700}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {lm.label}
                </text>
              </g>
            ))}

            {/* Translucent Fill + Displacement Curve */}
            <path d={computed.areaPath} fill={`url(#${gradId})`} />
            <path
              d={computed.linePath}
              fill="none"
              stroke="#38BDF8"
              strokeWidth={2.5}
              strokeLinejoin="round"
              strokeLinecap="round"
            />

            {/* Interactive Playhead */}
            {playheadX !== null && currentTimeSec !== null ? (
              <g>
                <line
                  x1={playheadX}
                  y1={MARGIN.top}
                  x2={playheadX}
                  y2={MARGIN.top + PLOT_H}
                  stroke="#F8FAFC"
                  strokeWidth={1.5}
                />
                <circle
                  cx={playheadX}
                  cy={MARGIN.top}
                  r={5}
                  fill="#38BDF8"
                  stroke="#0B0F14"
                  strokeWidth={1.5}
                />
                <rect
                  x={clamp(playheadX - 24, MARGIN.left, MARGIN.left + PLOT_W - 48)}
                  y={MARGIN.top - 22}
                  width={48}
                  height={16}
                  rx={4}
                  fill="#17202D"
                  stroke="#38BDF8"
                  strokeWidth={1}
                />
                <text
                  x={clamp(playheadX, MARGIN.left + 24, MARGIN.left + PLOT_W - 24)}
                  y={MARGIN.top - 11}
                  textAnchor="middle"
                  fill="#F8FAFC"
                  fontSize={9.5}
                  fontWeight={700}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {currentTimeSec.toFixed(2)}s
                </text>
              </g>
            ) : null}
          </>
        ) : (
          <text
            x={MARGIN.left + PLOT_W * 0.5}
            y={MARGIN.top + PLOT_H * 0.5}
            textAnchor="middle"
            fill="#64748B"
            fontSize={12}
          >
            Start a set or run Demo Mode to plot vertical load displacement
          </text>
        )}
      </svg>
    </div>
  );
}
