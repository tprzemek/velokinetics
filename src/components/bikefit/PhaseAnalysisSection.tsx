import { useState } from 'react';
import { AlertTriangle, Compass, Gauge, Layers, Scale } from 'lucide-react';
import type { BikeFitMetrics, BikeFitTargetRanges } from '../../types/biomechanics';
import type { CrankLengthInsight } from '../../engine/bikeFitTargets';
import { TargetRangeSlider } from '../common/TargetRangeSlider';

export interface PhaseAnalysisSectionProps {
  metrics: BikeFitMetrics;
  targetRanges: BikeFitTargetRanges;
  crankInsight: CrankLengthInsight;
}

type PhaseFilter = 'all' | 'tdc' | 'bdc' | 'front3' | 'overall';

const FILTER_OPTIONS: ReadonlyArray<{ id: PhaseFilter; label: string }> = [
  { id: 'all', label: 'All Phases' },
  { id: 'tdc', label: 'TDC (Top)' },
  { id: 'bdc', label: 'BDC (Bottom)' },
  { id: 'front3', label: "3 o'clock" },
  { id: 'overall', label: 'Overall & CoM' },
];

export function PhaseAnalysisSection({
  metrics,
  targetRanges,
  crankInsight,
}: PhaseAnalysisSectionProps) {
  const [filter, setFilter] = useState<PhaseFilter>('all');

  const show = (phase: Exclude<PhaseFilter, 'all'>): boolean =>
    filter === 'all' || filter === phase;

  const frontPct = Math.round(metrics.frontWeightPct);
  const rearPct = Math.round(metrics.rearWeightPct);
  const fwInRange =
    metrics.frontWeightPct >= targetRanges.frontWeightPct.min &&
    metrics.frontWeightPct <= targetRanges.frontWeightPct.max;

  return (
    <section
      data-testid="bikefit-phase-analysis"
      className="bg-[#121821] border border-[#1A2332] rounded-2xl p-4 sm:p-5 space-y-4 min-w-0"
    >
      {/* Header + Filter Pills */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#22C55E]/15 border border-[#22C55E]/30 flex items-center justify-center shrink-0">
            <Layers className="w-4 h-4 text-[#22C55E]" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-bold text-[#F8FAFC] leading-tight">
              4-Phase Position Analysis
            </h2>
            <p className="text-xs text-[#94A3B8]">
              Multi-revolution median kinematics, joint stability &amp; Winter CoM balance
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter pedal phases">
          {FILTER_OPTIONS.map((opt) => {
            const active = filter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(opt.id)}
                className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                  active
                    ? 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/50'
                    : 'bg-[#17202D] text-[#94A3B8] border-[#263449] hover:text-[#F8FAFC]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 4 Phase Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Phase 1: TDC */}
        {show('tdc') ? (
          <article
            data-testid="bikefit-phase-tdc"
            className="rounded-xl bg-[#0B0F14]/65 border border-[#1A2332] p-4 space-y-3 min-w-0"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <span className="text-[11px] font-mono-num font-bold uppercase tracking-wider text-[#38BDF8]">
                  Phase 1 · 0°
                </span>
                <h3 className="text-sm font-bold text-[#F8FAFC]">Top of Pedal Stroke (TDC)</h3>
              </div>
              <span
                className={`text-[11px] font-mono-num font-semibold px-2.5 py-0.5 rounded-full border ${
                  crankInsight.triggered
                    ? 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/35'
                    : 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/35'
                }`}
              >
                {crankInsight.triggered ? 'Shorter Cranks Advised' : 'Crank Clearance OK'}
              </span>
            </div>

            <TargetRangeSlider
              label="Closed Hip Angle"
              value={metrics.tdcClosedHipAngleDeg}
              min={targetRanges.tdcClosedHipAngleDeg.min}
              max={targetRanges.tdcClosedHipAngleDeg.max}
              ideal={targetRanges.tdcClosedHipAngleDeg.ideal}
              unit="°"
              lowActionLabel="Hip Pinched"
              highActionLabel="Open Hip"
              testId="bikefit-gauge-tdc-hip"
            />

            <TargetRangeSlider
              label="Max Knee Flexion"
              value={metrics.tdcMaxKneeFlexionDeg}
              min={targetRanges.tdcMaxKneeFlexionDeg.min}
              max={targetRanges.tdcMaxKneeFlexionDeg.max}
              ideal={targetRanges.tdcMaxKneeFlexionDeg.ideal}
              unit="°"
              secondaryValueText={`${metrics.tdcKneeInternalDeg.toFixed(1)}° int`}
              lowActionLabel="Less Flex"
              highActionLabel="Tight Flex"
              testId="bikefit-gauge-tdc-knee"
            />
          </article>
        ) : null}

        {/* Phase 2: BDC */}
        {show('bdc') ? (
          <article
            data-testid="bikefit-phase-bdc"
            className="rounded-xl bg-[#0B0F14]/65 border border-[#1A2332] p-4 space-y-3 min-w-0"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <span className="text-[11px] font-mono-num font-bold uppercase tracking-wider text-[#38BDF8]">
                  Phase 2 · 180°
                </span>
                <h3 className="text-sm font-bold text-[#F8FAFC]">Bottom of Pedal Stroke (BDC)</h3>
              </div>
              <span className="text-[11px] font-mono-num text-[#94A3B8]">
                Flex {metrics.bdcKneeFlexionDeg.toFixed(1)}° / Int{' '}
                {metrics.bdcKneeInternalDeg.toFixed(1)}°
              </span>
            </div>

            <TargetRangeSlider
              label="Knee Extension (Flexion)"
              sublabel="Cycling knee flexion & internal angle"
              value={metrics.bdcKneeFlexionDeg}
              min={targetRanges.bdcKneeFlexionDeg.min}
              max={targetRanges.bdcKneeFlexionDeg.max}
              ideal={targetRanges.bdcKneeFlexionDeg.ideal}
              unit="°"
              secondaryValueText={`${metrics.bdcKneeInternalDeg.toFixed(1)}° int`}
              lowActionLabel="Over-Extended"
              highActionLabel="Too Flexed"
              testId="bikefit-gauge-bdc-knee"
            />

            <TargetRangeSlider
              label="Open Hip Angle"
              value={metrics.bdcOpenHipAngleDeg}
              min={targetRanges.bdcOpenHipAngleDeg.min}
              max={targetRanges.bdcOpenHipAngleDeg.max}
              ideal={targetRanges.bdcOpenHipAngleDeg.ideal}
              unit="°"
            />

            <TargetRangeSlider
              label="Ankle Angle at BDC"
              sublabel={`Full-stroke ankle ROM ${metrics.ankleRomDeg.toFixed(1)}°`}
              value={metrics.bdcAnkleAngleDeg}
              min={targetRanges.bdcAnkleAngleDeg.min}
              max={targetRanges.bdcAnkleAngleDeg.max}
              ideal={targetRanges.bdcAnkleAngleDeg.ideal}
              unit="°"
              highActionLabel="Toe-Down"
              lowActionLabel="Heel Drop"
            />

            {metrics.anklingWarning ? (
              <div
                data-testid="bikefit-ankling-alert"
                className="rounded-lg bg-[#F59E0B]/10 border border-[#F59E0B]/40 p-2.5 flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-xs text-[#FDE68A]">
                  Excessive toe-pointing / ankling detected ({metrics.bdcAnkleAngleDeg.toFixed(1)}°
                  at BDC, {metrics.ankleRomDeg.toFixed(1)}° ROM). Often indicates reaching for a
                  saddle that is too high.
                </p>
              </div>
            ) : null}
          </article>
        ) : null}

        {/* Phase 3: 3 o'clock */}
        {show('front3') ? (
          <article
            data-testid="bikefit-phase-front3"
            className="rounded-xl bg-[#0B0F14]/65 border border-[#1A2332] p-4 space-y-3 min-w-0"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <span className="text-[11px] font-mono-num font-bold uppercase tracking-wider text-[#38BDF8]">
                  Phase 3 · 90°
                </span>
                <h3 className="text-sm font-bold text-[#F8FAFC]">
                  Front of Pedal Stroke (3 o&apos;clock)
                </h3>
              </div>
              <Compass className="w-4 h-4 text-[#38BDF8]" aria-hidden="true" />
            </div>

            <TargetRangeSlider
              label="Fore-Aft / KOPS Alignment"
              sublabel="+mm = knee ahead of pedal spindle · −mm = knee behind"
              value={metrics.kopsOffsetMm}
              min={targetRanges.kopsOffsetMm.min}
              max={targetRanges.kopsOffsetMm.max}
              ideal={targetRanges.kopsOffsetMm.ideal}
              unit=" mm"
              lowActionLabel="Move Fwd"
              highActionLabel="Move Back"
              testId="bikefit-gauge-kops"
            />

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <div className="rounded-lg bg-[#17202D]/80 border border-[#1A2332] p-3">
                <div className="text-[11px] text-[#94A3B8]">Shin Angle (3 o&apos;clock)</div>
                <div className="font-mono-num text-base font-bold text-[#F8FAFC] mt-0.5">
                  {metrics.shinAngle3OClockDeg.toFixed(1)}°
                </div>
              </div>
              <div className="rounded-lg bg-[#17202D]/80 border border-[#1A2332] p-3">
                <div className="text-[11px] text-[#94A3B8]">Crank Calibration</div>
                <div className="font-mono-num text-base font-bold text-[#38BDF8] mt-0.5">
                  {metrics.mmPerPx.toFixed(2)} mm/px
                </div>
              </div>
            </div>
          </article>
        ) : null}

        {/* Phase 4: Overall Positioning, Joint Stability & Center of Mass */}
        {show('overall') ? (
          <article
            data-testid="bikefit-phase-overall"
            className="rounded-xl bg-[#0B0F14]/65 border border-[#1A2332] p-4 space-y-3 min-w-0"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <span className="text-[11px] font-mono-num font-bold uppercase tracking-wider text-[#38BDF8]">
                  Phase 4 · Full Cycle
                </span>
                <h3 className="text-sm font-bold text-[#F8FAFC]">
                  Overall Positioning, Stability &amp; CoM
                </h3>
              </div>
              <Gauge className="w-4 h-4 text-[#38BDF8]" aria-hidden="true" />
            </div>

            <TargetRangeSlider
              label="Back / Torso Angle"
              value={metrics.backAngleDeg}
              min={targetRanges.backAngleDeg.min}
              max={targetRanges.backAngleDeg.max}
              ideal={targetRanges.backAngleDeg.ideal}
              unit="°"
              lowActionLabel="Raise Stack"
              highActionLabel="Lower Stack"
            />

            <TargetRangeSlider
              label="Shoulder Angle"
              value={metrics.shoulderAngleDeg}
              min={targetRanges.shoulderAngleDeg.min}
              max={targetRanges.shoulderAngleDeg.max}
              ideal={targetRanges.shoulderAngleDeg.ideal}
              unit="°"
              lowActionLabel="Lengthen Reach"
              highActionLabel="Shorten Reach"
            />

            <TargetRangeSlider
              label="Elbow Angle"
              value={metrics.elbowAngleDeg}
              min={targetRanges.elbowAngleDeg.min}
              max={targetRanges.elbowAngleDeg.max}
              ideal={targetRanges.elbowAngleDeg.ideal}
              unit="°"
              highActionLabel="Locked Elbows"
              lowActionLabel="Deep Bend"
            />

            {/* Stability & CoM */}
            <TargetRangeSlider
              label="Vertical Hip Rocking"
              sublabel={`Hip rock: ${metrics.hipVerticalRockMm.toFixed(1)} mm (P95–P5)`}
              value={metrics.hipVerticalRockMm}
              min={0}
              max={targetRanges.hipVerticalRockMaxMm}
              ideal={4}
              domainMin={0}
              domainMax={32}
              unit=" mm"
              inRangeLabel="Stable"
              highActionLabel="Excessive Rock"
              testId="bikefit-gauge-hip-rock"
            />

            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-lg bg-[#17202D]/80 border border-[#1A2332] p-2.5">
                <div className="text-[11px] text-[#94A3B8]">Shoulder Vertical Bob</div>
                <div className="font-mono-num text-sm font-bold text-[#F8FAFC] mt-0.5">
                  {metrics.shoulderVerticalBobMm.toFixed(1)} mm
                </div>
              </div>
              <div className="rounded-lg bg-[#17202D]/80 border border-[#1A2332] p-2.5">
                <div className="text-[11px] text-[#94A3B8]">Knee Tracking SD</div>
                <div className="font-mono-num text-sm font-bold text-[#F8FAFC] mt-0.5">
                  {metrics.kneeTrackingConsistencyMm.toFixed(1)} mm
                </div>
              </div>
            </div>

            {/* Center of Mass Distribution */}
            <div
              data-testid="bikefit-com-balance"
              className="rounded-xl bg-[#17202D]/80 border border-[#1A2332] p-3 space-y-2"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#F8FAFC]">
                  <Scale className="w-3.5 h-3.5 text-[#38BDF8]" aria-hidden="true" />
                  Center of Mass Balance
                </span>
                <span
                  className={`font-mono-num font-bold ${
                    fwInRange ? 'text-[#22C55E]' : 'text-[#F59E0B]'
                  }`}
                >
                  Front {frontPct}% / Rear {rearPct}%
                </span>
              </div>
              <div className="h-3 w-full rounded-full overflow-hidden bg-[#0B0F14] flex border border-[#263449]">
                <div
                  className="bg-[#38BDF8] h-full transition-all duration-200"
                  style={{ width: `${frontPct}%` }}
                />
                <div
                  className="bg-[#475569] h-full transition-all duration-200"
                  style={{ width: `${rearPct}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] font-mono-num text-[#94A3B8]">
                <span>
                  Target Front {targetRanges.frontWeightPct.min}–{targetRanges.frontWeightPct.max}%
                </span>
                <span>
                  CoM {metrics.comForwardOffsetMm >= 0 ? '+' : ''}
                  {metrics.comForwardOffsetMm.toFixed(0)} mm vs BB
                </span>
              </div>
            </div>
          </article>
        ) : null}
      </div>
    </section>
  );
}
