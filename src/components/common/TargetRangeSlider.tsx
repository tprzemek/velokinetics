import type { HealthStatus } from '../../types/biomechanics';
import { clamp } from '../../engine/geometry';

export type RangeZoneStatus = 'in_range' | 'caution_low' | 'caution_high' | 'out_low' | 'out_high';

export interface TargetRangeEvaluation {
  status: RangeZoneStatus;
  health: HealthStatus;
  delta: number;
}

export function evaluateTargetRange(
  value: number,
  min: number,
  max: number,
  cautionMargin?: number
): TargetRangeEvaluation {
  const margin = cautionMargin ?? Math.max(3, Math.round((max - min) * 0.4));
  if (value >= min && value <= max) {
    return { status: 'in_range', health: 'green', delta: 0 };
  }
  if (value < min) {
    const delta = value - min;
    if (value >= min - margin) {
      return { status: 'caution_low', health: 'yellow', delta };
    }
    return { status: 'out_low', health: 'red', delta };
  }
  const delta = value - max;
  if (value <= max + margin) {
    return { status: 'caution_high', health: 'yellow', delta };
  }
  return { status: 'out_high', health: 'red', delta };
}

export interface TargetRangeSliderProps {
  label: string;
  sublabel?: string;
  value: number;
  min: number;
  max: number;
  ideal?: number;
  unit: string;
  cautionMargin?: number;
  domainMin?: number;
  domainMax?: number;
  lowActionLabel?: string;
  highActionLabel?: string;
  inRangeLabel?: string;
  deltaText?: string;
  secondaryValueText?: string;
  compact?: boolean;
  className?: string;
  testId?: string;
}

function formatNum(val: number): string {
  if (!Number.isFinite(val)) return '0';
  const rounded = Math.round(val * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function TargetRangeSlider({
  label,
  sublabel,
  value,
  min,
  max,
  ideal,
  unit,
  cautionMargin,
  domainMin,
  domainMax,
  lowActionLabel = 'Below Range',
  highActionLabel = 'Above Range',
  inRangeLabel = 'In Range',
  deltaText,
  secondaryValueText,
  compact = false,
  className = '',
  testId,
}: TargetRangeSliderProps) {
  const margin = cautionMargin ?? Math.max(3, Math.round((max - min) * 0.4));
  const evaluation = evaluateTargetRange(value, min, max, margin);

  const railMin = domainMin ?? Math.round((min - margin * 2.5) * 10) / 10;
  const railMax = domainMax ?? Math.round((max + margin * 2.5) * 10) / 10;
  const span = Math.max(railMax - railMin, 1);

  const toPct = (v: number): number => clamp(((v - railMin) / span) * 100, 0, 100);

  const cautionLeftPct = toPct(min - margin);
  const cautionRightPct = toPct(max + margin);
  const greenLeftPct = toPct(min);
  const greenRightPct = toPct(max);
  const idealPct = ideal !== undefined ? toPct(ideal) : null;
  const pinPct = clamp(((value - railMin) / span) * 100, 2, 98);

  const isLow = evaluation.status === 'caution_low' || evaluation.status === 'out_low';
  const isHigh = evaluation.status === 'caution_high' || evaluation.status === 'out_high';

  const formattedDelta =
    deltaText ??
    (evaluation.delta !== 0
      ? `${evaluation.delta > 0 ? '+' : ''}${formatNum(evaluation.delta)}${unit}`
      : '');

  const badgeLabel =
    evaluation.health === 'green'
      ? inRangeLabel
      : isLow
        ? `↑ ${lowActionLabel}${formattedDelta ? ` (${formattedDelta})` : ''}`
        : `↓ ${highActionLabel}${formattedDelta ? ` (${formattedDelta})` : ''}`;

  const pillClasses =
    evaluation.health === 'green'
      ? 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/35'
      : evaluation.health === 'yellow'
        ? 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/35'
        : 'bg-[#EF4444]/15 text-[#EF4444] border-[#EF4444]/35';

  const pinColor =
    evaluation.health === 'green'
      ? 'bg-[#22C55E] shadow-[0_0_10px_rgba(34,197,94,0.6)]'
      : evaluation.health === 'yellow'
        ? 'bg-[#F59E0B] shadow-[0_0_10px_rgba(245,158,11,0.6)]'
        : 'bg-[#EF4444] shadow-[0_0_10px_rgba(239,68,68,0.6)]';

  return (
    <div
      data-testid={testId}
      className={`rounded-xl bg-[#17202D]/80 border border-[#1A2332] ${
        compact ? 'p-3' : 'p-3.5'
      } ${className}`}
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-[#F8FAFC] leading-tight">{label}</div>
          {sublabel ? (
            <div className="text-xs text-[#94A3B8] mt-0.5 leading-snug">{sublabel}</div>
          ) : null}
        </div>
        <div className="flex items-center gap-2 flex-wrap justify-end">
          <span className="font-mono-num text-sm font-bold text-[#F8FAFC]">
            {formatNum(value)}
            {unit}
          </span>
          {secondaryValueText ? (
            <span className="text-xs font-mono-num text-[#94A3B8]">{secondaryValueText}</span>
          ) : null}
          <span
            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border font-mono-num ${pillClasses}`}
          >
            {badgeLabel}
          </span>
        </div>
      </div>

      <div
        role="meter"
        aria-label={label}
        aria-valuemin={railMin}
        aria-valuemax={railMax}
        aria-valuenow={value}
        aria-valuetext={`${formatNum(value)}${unit} (${badgeLabel})`}
        className="relative h-3 rounded-full bg-[#EF4444]/25 border border-[#1A2332] my-2.5 overflow-visible"
      >
        <div
          className="absolute inset-y-0 bg-[#F59E0B]/35 rounded-full"
          style={{
            left: `${cautionLeftPct}%`,
            width: `${Math.max(cautionRightPct - cautionLeftPct, 0)}%`,
          }}
        />
        <div
          className="absolute inset-y-0 bg-[#22C55E]/50 border-x border-[#22C55E] rounded-sm"
          style={{
            left: `${greenLeftPct}%`,
            width: `${Math.max(greenRightPct - greenLeftPct, 0)}%`,
          }}
        />
        {idealPct !== null ? (
          <div
            className="absolute inset-y-0 w-0.5 bg-[#F8FAFC]/70"
            style={{ left: `${idealPct}%` }}
          />
        ) : null}
        <div
          className={`absolute top-1/2 w-4 h-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#0B0F14] transition-all duration-150 ${pinColor}`}
          style={{ left: `${pinPct}%` }}
          data-zone-status={evaluation.status}
          data-is-high={isHigh ? 'true' : 'false'}
        />
      </div>

      <div className="flex items-center justify-between text-[11px] font-mono-num text-[#94A3B8]">
        <span>
          {formatNum(railMin)}
          {unit}
        </span>
        <span className="text-[#CBD5E1]">
          Target {formatNum(min)}–{formatNum(max)}
          {unit}
        </span>
        <span>
          {formatNum(railMax)}
          {unit}
        </span>
      </div>
    </div>
  );
}
