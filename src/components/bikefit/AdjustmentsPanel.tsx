import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import type { BikeFitMetrics, FitRecommendation } from '../../types/biomechanics';
import type { CrankLengthInsight } from '../../engine/bikeFitTargets';
import { formatRecommendationBadge } from '../../engine/bikeFitRecommendations';
import { TargetRangeSlider } from '../common/TargetRangeSlider';

export interface AdjustmentsPanelProps {
  recommendations: FitRecommendation[];
  crankInsight: CrankLengthInsight;
  overallScore: number;
  inRangeCount: number;
  priority1Blocked: boolean;
  metrics: BikeFitMetrics;
  onPreviewCrankLength: (crankLengthMm: number) => void;
}

function renderDirectionIcon(direction: FitRecommendation['direction']) {
  switch (direction) {
    case 'in_range':
      return <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    case 'raise':
      return <ArrowUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    case 'lower':
    case 'shorter_cranks':
      return <ArrowDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    case 'move_forward':
    case 'lengthen':
      return <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    case 'move_back':
    case 'shorten':
      return <ArrowLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  }
}

function getActionLabels(rec: FitRecommendation): { low: string; high: string } {
  switch (rec.target) {
    case 'saddle_height':
      return { low: 'Over-Extended', high: 'Too Flexed' };
    case 'saddle_fore_aft':
      return { low: 'Move Forward', high: 'Move Back' };
    case 'handlebar_stack':
      return { low: 'Raise Stack', high: 'Lower Stack' };
    case 'handlebar_reach':
      return { low: 'Lengthen Reach', high: 'Shorten Reach' };
    case 'crank_length':
      return { low: 'Shorter Cranks', high: 'Open Hip' };
  }
}

export function AdjustmentsPanel({
  recommendations,
  crankInsight,
  overallScore,
  inRangeCount,
  priority1Blocked,
  metrics,
  onPreviewCrankLength,
}: AdjustmentsPanelProps) {
  const coreRecs = recommendations
    .filter((r) => r.priority <= 4)
    .sort((a, b) => a.priority - b.priority);

  const scoreTone =
    overallScore >= 80
      ? 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/40'
      : overallScore >= 55
        ? 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/40'
        : 'bg-[#EF4444]/15 text-[#EF4444] border-[#EF4444]/40';

  return (
    <section
      data-testid="bikefit-adjustments-panel"
      className="bg-[#121821] border border-[#1A2332] rounded-2xl p-4 sm:p-5 space-y-4 min-w-0"
    >
      {/* Header */}
      <div className="flex items-start sm:items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#38BDF8]/15 border border-[#38BDF8]/30 flex items-center justify-center shrink-0">
            <SlidersHorizontal className="w-4 h-4 text-[#38BDF8]" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-[#F8FAFC] leading-tight">
              Recommended Adjustments
            </h2>
            <p className="text-xs text-[#94A3B8]">
              Ordered by kinematic dependency (Priority 1 → 4)
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-mono-num text-[#94A3B8]">{inRangeCount}/4 In Range</span>
          <span
            data-testid="bikefit-overall-score"
            className={`inline-flex items-center px-3 py-1 rounded-full text-sm font-mono-num font-bold border ${scoreTone}`}
          >
            {overallScore} / 100
          </span>
        </div>
      </div>

      {/* Priority-1 Kinematic Coupling Banner */}
      {priority1Blocked ? (
        <div
          role="status"
          data-testid="bikefit-priority1-banner"
          className="rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/40 p-3.5 flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-xs sm:text-sm text-[#FDE68A] leading-relaxed">
            <strong className="font-semibold text-[#F8FAFC]">
              Apply Priority 1 (Saddle Height) first
            </strong>{' '}
            — changing saddle height shifts downstream fore-aft KOPS, back angle, and cockpit reach.
            Re-capture after adjusting saddle height.
          </p>
        </div>
      ) : null}

      {/* Strict Priority 1 -> 4 Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {coreRecs.map((rec) => {
          const borderClass =
            rec.status === 'red'
              ? 'border-[#EF4444]/45'
              : rec.status === 'yellow'
                ? 'border-[#F59E0B]/40'
                : 'border-[#22C55E]/30';
          const badgeTone =
            rec.status === 'green'
              ? 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/35'
              : rec.status === 'yellow'
                ? 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/35'
                : 'bg-[#EF4444]/15 text-[#EF4444] border-[#EF4444]/35';

          const labels = getActionLabels(rec);
          const unitStr = rec.measuredUnit === 'deg' ? '°' : ' mm';
          const secondaryValueText =
            rec.target === 'saddle_height'
              ? `${metrics.bdcKneeInternalDeg.toFixed(1)}° int`
              : undefined;

          return (
            <article
              key={rec.target}
              data-testid={`bikefit-adjustment-p${rec.priority}`}
              className={`rounded-xl bg-[#17202D]/70 border ${borderClass} p-3.5 space-y-2.5 min-w-0`}
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-md text-[11px] font-mono-num font-bold bg-[#0B0F14] text-[#38BDF8] border border-[#263449]">
                    P{rec.priority}
                  </span>
                  <h3 className="text-sm font-bold text-[#F8FAFC] truncate">{rec.title}</h3>
                  {rec.priority === 1 ? (
                    <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-[#38BDF8]/10 text-[#38BDF8]">
                      Foundation
                    </span>
                  ) : null}
                </div>

                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-mono-num font-bold border ${badgeTone}`}
                >
                  {renderDirectionIcon(rec.direction)}
                  <span>{formatRecommendationBadge(rec)}</span>
                </span>
              </div>

              <TargetRangeSlider
                compact
                label={rec.primaryMetricLabel}
                value={rec.measuredValue}
                min={rec.targetBand.min}
                max={rec.targetBand.max}
                ideal={rec.targetBand.ideal}
                unit={unitStr}
                secondaryValueText={secondaryValueText}
                lowActionLabel={labels.low}
                highActionLabel={labels.high}
                inRangeLabel="In Range"
              />

              <p className="text-xs text-[#CBD5E1] leading-relaxed">{rec.summary}</p>

              <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
                {rec.couplingNote ? (
                  <p className="text-[11px] text-[#94A3B8] leading-snug flex-1 min-w-0">
                    {rec.couplingNote}
                  </p>
                ) : (
                  <span />
                )}
                {rec.blockedByPriority1 ? (
                  <span className="text-[10px] font-mono-num font-semibold px-2 py-0.5 rounded bg-[#0B0F14] text-[#94A3B8] border border-[#263449] shrink-0">
                    Re-verify after P1
                  </span>
                ) : null}
              </div>
            </article>
          );
        })}
      </div>

      {/* Crank-Length Insight Card */}
      {crankInsight.triggered && crankInsight.message ? (
        <div
          data-testid="bikefit-crank-insight"
          className={`rounded-xl border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            crankInsight.severity === 'red'
              ? 'bg-[#EF4444]/10 border-[#EF4444]/40'
              : 'bg-[#38BDF8]/10 border-[#38BDF8]/40'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <Sparkles
              className={`w-4 h-4 shrink-0 mt-0.5 ${
                crankInsight.severity === 'red' ? 'text-[#EF4444]' : 'text-[#38BDF8]'
              }`}
              aria-hidden="true"
            />
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-bold uppercase tracking-wider text-[#F8FAFC]">
                  Priority 5 · Crank-Length Insight
                </span>
                <span className="font-mono-num text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#0B0F14] text-[#38BDF8] border border-[#263449]">
                  +{crankInsight.expectedHipOpeningDeg}° TDC Hip Clearance
                </span>
              </div>
              <p className="text-xs text-[#CBD5E1] leading-relaxed">{crankInsight.message}</p>
            </div>
          </div>

          <button
            type="button"
            data-testid="bikefit-preview-cranks-btn"
            onClick={() => onPreviewCrankLength(crankInsight.suggestedCrankMm)}
            className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#38BDF8] hover:bg-[#0EA5E9] text-[#0B0F14] text-xs font-bold shrink-0 transition-colors"
          >
            Preview {crankInsight.suggestedCrankMm} mm Cranks
          </button>
        </div>
      ) : null}
    </section>
  );
}
