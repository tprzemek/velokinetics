import { AlertTriangle, CheckCircle2, Dumbbell, ShieldAlert } from 'lucide-react';
import type { HipGuardrailResult } from '../../types/biomechanics';

export interface HipGuardrailBannerProps {
  guardrail: HipGuardrailResult;
  crankLengthMm: number;
  hipFlexionScore: number;
  coupledFitSessionName?: string | null;
  onOpenGymMobility: () => void;
  compact?: boolean;
}

export function HipGuardrailBanner({
  guardrail,
  crankLengthMm,
  hipFlexionScore,
  coupledFitSessionName,
  onOpenGymMobility,
  compact = false,
}: HipGuardrailBannerProps) {
  const isSafe = guardrail.status === 'safe';
  const isCaution = guardrail.status === 'caution';
  const isViolation = guardrail.status === 'violation';

  const containerStyle = isSafe
    ? 'bg-[#22C55E]/10 border-[#22C55E]/35'
    : isCaution
      ? 'bg-[#F59E0B]/10 border-[#F59E0B]/40'
      : 'bg-[#EF4444]/12 border-[#EF4444]/50';

  const badgeStyle = isSafe
    ? 'bg-[#22C55E]/20 text-[#22C55E] border-[#22C55E]/40'
    : isCaution
      ? 'bg-[#F59E0B]/20 text-[#F59E0B] border-[#F59E0B]/40'
      : 'bg-[#EF4444]/20 text-[#EF4444] border-[#EF4444]/50';

  const statusLabel = isSafe ? 'SAFE' : isCaution ? 'CAUTION' : 'VIOLATION';
  const marginPrefix = guardrail.marginDeg >= 0 ? '+' : '';

  return (
    <div
      data-testid="aero-hip-guardrail"
      data-guardrail-status={guardrail.status}
      role={isSafe ? 'status' : 'alert'}
      className={`rounded-2xl border ${containerStyle} ${compact ? 'p-3.5' : 'p-4'} space-y-3`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {isSafe ? (
            <CheckCircle2 className="w-5 h-5 shrink-0 text-[#22C55E]" aria-hidden="true" />
          ) : isCaution ? (
            <AlertTriangle className="w-5 h-5 shrink-0 text-[#F59E0B]" aria-hidden="true" />
          ) : (
            <ShieldAlert className="w-5 h-5 shrink-0 text-[#EF4444]" aria-hidden="true" />
          )}
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-[#F8FAFC] leading-tight">
              Bike Fit Hip-Angle Guardrail
            </h3>
            <p className="text-[11px] text-[#94A3B8] truncate">
              {coupledFitSessionName
                ? `Coupled to Bike Fit: ${coupledFitSessionName}`
                : `Rider Profile · ${crankLengthMm} mm cranks · Hip Mobility ${Math.round(hipFlexionScore)}/100`}
            </p>
          </div>
        </div>

        <span
          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold tracking-wider border ${badgeStyle}`}
        >
          {statusLabel}
        </span>
      </div>

      {/* Quantitative Hip Angle Metrics */}
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl bg-[#0B0F14]/70 border border-[#1A2332] px-2.5 py-2">
          <div className="text-[10px] uppercase tracking-wider text-[#94A3B8]">
            Pred. TDC Hip
          </div>
          <div
            className={`font-mono-num text-base font-bold ${
              isViolation ? 'text-[#EF4444]' : isCaution ? 'text-[#F59E0B]' : 'text-[#F8FAFC]'
            }`}
          >
            {guardrail.predictedClosedHipDeg.toFixed(1)}°
          </div>
        </div>

        <div className="rounded-xl bg-[#0B0F14]/70 border border-[#1A2332] px-2.5 py-2">
          <div className="text-[10px] uppercase tracking-wider text-[#94A3B8]">
            Safe Floor
          </div>
          <div className="font-mono-num text-base font-bold text-[#F8FAFC]">
            {guardrail.safeMinClosedHipDeg.toFixed(1)}°
          </div>
        </div>

        <div className="rounded-xl bg-[#0B0F14]/70 border border-[#1A2332] px-2.5 py-2">
          <div className="text-[10px] uppercase tracking-wider text-[#94A3B8]">Margin</div>
          <div
            className={`font-mono-num text-base font-bold ${
              isViolation ? 'text-[#EF4444]' : isCaution ? 'text-[#F59E0B]' : 'text-[#22C55E]'
            }`}
          >
            {marginPrefix}
            {guardrail.marginDeg.toFixed(1)}°
          </div>
        </div>
      </div>

      <p className="text-xs text-[#E2E8F0] leading-relaxed">{guardrail.message}</p>

      {guardrail.suggestions.length > 0 && (
        <ul className="space-y-1.5 text-xs text-[#CBD5E1] list-disc pl-4">
          {guardrail.suggestions.map((tip, idx) => (
            <li key={idx} className="leading-snug">
              {tip}
            </li>
          ))}
        </ul>
      )}

      {(isViolation || isCaution) && (
        <button
          type="button"
          data-testid="aero-guardrail-mobility-cta"
          onClick={onOpenGymMobility}
          className={`w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
            isViolation
              ? 'bg-[#EF4444]/20 hover:bg-[#EF4444]/30 text-[#FCA5A5] border border-[#EF4444]/50'
              : 'bg-[#F59E0B]/20 hover:bg-[#F59E0B]/30 text-[#FDE68A] border border-[#F59E0B]/40'
          }`}
        >
          <Dumbbell className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Open Gym Hip Mobility Drills</span>
        </button>
      )}
    </div>
  );
}
