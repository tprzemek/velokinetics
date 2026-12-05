import { useState } from 'react';
import { Activity, ChevronDown, ChevronUp, ExternalLink } from 'lucide-react';
import type { BikeFitProfile, BikeType, FitGoal } from '../../types/biomechanics';
import { NumericInput } from '../common/NumericInput';

export interface RiderProfileBarProps {
  profile: BikeFitProfile;
  onChangeBikeType: (bikeType: BikeType) => void;
  onChangeFitGoal: (fitGoal: FitGoal) => void;
  onChangeCrankLength: (crankLengthMm: number) => void;
  onChangeHeight: (heightCm: number) => void;
  onChangeInseam: (inseamCm: number) => void;
  onChangeOverallMobility: (score: number) => void;
  onChangeDomainMobility: (
    domain: 'hamstringScore' | 'hipFlexionScore' | 'ankleDorsiScore' | 'thoracicShoulderScore',
    score: number
  ) => void;
  onOpenMobilityDrills: () => void;
}

const BIKE_TYPE_OPTIONS: ReadonlyArray<{ value: BikeType; label: string }> = [
  { value: 'road', label: 'Road' },
  { value: 'gravel', label: 'Gravel' },
  { value: 'tt_tri', label: 'TT / Tri' },
];

const FIT_GOAL_OPTIONS: ReadonlyArray<{ value: FitGoal; label: string; ariaLabel: string }> = [
  { value: 'comfort', label: 'Comfort', ariaLabel: 'Comfort fit goal' },
  { value: 'balanced', label: 'Balanced', ariaLabel: 'Balanced fit goal' },
  { value: 'performance_aero', label: 'Perf / Aero', ariaLabel: 'Performance / Aero fit goal' },
];

const CRANK_PRESETS = [165, 170, 172.5, 175] as const;

const MOBILITY_DOMAINS = [
  {
    key: 'hamstringScore' as const,
    label: 'Hamstring',
    weight: '30%',
    hint: 'Governs BDC knee flexion & torso lean',
  },
  {
    key: 'hipFlexionScore' as const,
    label: 'Hip Flexion',
    weight: '30%',
    hint: 'Sets TDC closed-hip safe floor',
  },
  {
    key: 'ankleDorsiScore' as const,
    label: 'Ankle Dorsiflexion',
    weight: '20%',
    hint: 'Tunes BDC ankle angle band',
  },
  {
    key: 'thoracicShoulderScore' as const,
    label: 'Thoracic / Shoulder',
    weight: '20%',
    hint: 'Opens shoulder reach & lower back angle',
  },
] as const;

export function RiderProfileBar({
  profile,
  onChangeBikeType,
  onChangeFitGoal,
  onChangeCrankLength,
  onChangeHeight,
  onChangeInseam,
  onChangeOverallMobility,
  onChangeDomainMobility,
  onOpenMobilityDrills,
}: RiderProfileBarProps) {
  const [showDomains, setShowDomains] = useState(false);

  const { mobility } = profile;
  const tierClasses =
    mobility.tier === 'high'
      ? 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/35'
      : mobility.tier === 'moderate'
        ? 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/35'
        : 'bg-[#EF4444]/15 text-[#EF4444] border-[#EF4444]/35';

  const tierLabel =
    mobility.tier === 'high' ? 'High' : mobility.tier === 'moderate' ? 'Moderate' : 'Limited';

  return (
    <section
      data-testid="bikefit-profile-bar"
      className="bg-[#121821] border border-[#1A2332] rounded-2xl p-4 sm:p-5 space-y-4 min-w-0"
    >
      {/* Row 1: Bike Type & Fit Goal */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-1.5 min-w-0">
          <span className="text-xs font-medium text-[#94A3B8] tracking-wide uppercase">
            Bike Type
          </span>
          <div
            role="group"
            aria-label="Bike type"
            data-testid="bf-bike-type"
            className="grid grid-cols-3 gap-2"
          >
            {BIKE_TYPE_OPTIONS.map((opt) => {
              const active = profile.bikeType === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  data-testid={`bikefit-bike-type-${opt.value}`}
                  onClick={() => onChangeBikeType(opt.value)}
                  className={`min-h-[44px] px-2.5 py-2 rounded-xl text-sm font-semibold border transition-colors ${
                    active
                      ? 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/50'
                      : 'bg-[#17202D] text-[#CBD5E1] border-[#263449] hover:border-[#38BDF8]/40'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-1.5 min-w-0">
          <span className="text-xs font-medium text-[#94A3B8] tracking-wide uppercase">
            Fit Goal
          </span>
          <div
            role="group"
            aria-label="Fit goal"
            data-testid="bf-fit-goal"
            className="grid grid-cols-3 gap-2"
          >
            {FIT_GOAL_OPTIONS.map((opt) => {
              const active = profile.fitGoal === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  aria-label={opt.ariaLabel}
                  data-testid={`bikefit-fit-goal-${opt.value}`}
                  onClick={() => onChangeFitGoal(opt.value)}
                  className={`min-h-[44px] px-2 py-2 rounded-xl text-sm font-semibold border transition-colors ${
                    active
                      ? 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/50'
                      : 'bg-[#17202D] text-[#CBD5E1] border-[#263449] hover:border-[#22C55E]/40'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Row 2: Crank Length, Height & Inseam */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
        <div className="lg:col-span-7 space-y-1.5 min-w-0">
          <span className="text-xs font-medium text-[#94A3B8] tracking-wide uppercase">
            Crank Length (160–177.5 mm)
          </span>
          <div className="flex flex-wrap gap-2 items-center">
            {CRANK_PRESETS.map((mm) => {
              const active = Math.abs(profile.crankLengthMm - mm) < 0.05;
              return (
                <button
                  key={mm}
                  type="button"
                  aria-pressed={active}
                  data-testid={`bikefit-crank-preset-${mm}`}
                  onClick={() => onChangeCrankLength(mm)}
                  className={`min-h-[44px] flex-1 min-w-[60px] px-2.5 rounded-xl text-xs font-mono-num font-bold border transition-colors ${
                    active
                      ? 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/50'
                      : 'bg-[#17202D] text-[#CBD5E1] border-[#263449] hover:border-[#38BDF8]/40'
                  }`}
                >
                  {mm}
                </button>
              );
            })}
            <NumericInput
              value={profile.crankLengthMm}
              onChange={onChangeCrankLength}
              min={160}
              max={177.5}
              step={2.5}
              decimals={1}
              unit="mm"
              ariaLabel="Crank length in millimeters"
              className="min-w-[120px] flex-[1.4_1_120px]"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 lg:col-span-5 gap-3 min-w-0">
          <NumericInput
            label="Height"
            value={profile.riderHeightCm}
            onChange={onChangeHeight}
            min={140}
            max={215}
            step={1}
            unit="cm"
            ariaLabel="Rider height in centimeters"
          />
          <NumericInput
            label="Inseam"
            value={profile.inseamCm}
            onChange={onChangeInseam}
            min={55}
            max={115}
            step={0.5}
            decimals={1}
            unit="cm"
            ariaLabel="Rider inseam in centimeters"
          />
        </div>
      </div>

      {/* Row 3: Cycling Mobility Integration */}
      <div
        data-testid="bikefit-mobility-panel"
        className="rounded-xl bg-[#17202D]/70 border border-[#1A2332] p-3.5 space-y-3"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            <Activity className="w-4 h-4 text-[#38BDF8] shrink-0" aria-hidden="true" />
            <span className="text-sm font-semibold text-[#F8FAFC]">Mobility Integration</span>
            <span className="font-mono-num text-sm font-bold text-[#F8FAFC]">
              {mobility.overallScore}/100
            </span>
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${tierClasses}`}
            >
              {tierLabel}
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {mobility.source === 'gym_assessment' ? (
              <span
                data-testid="bikefit-mobility-synced-badge"
                className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#22C55E]/15 text-[#22C55E] border border-[#22C55E]/35"
              >
                Synced from Mobility Assessment
              </span>
            ) : (
              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#121821] text-[#94A3B8] border border-[#263449]">
                Manual Override
              </span>
            )}
            <button
              type="button"
              onClick={onOpenMobilityDrills}
              className="inline-flex items-center gap-1 min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#121821] text-[#38BDF8] border border-[#263449] hover:border-[#38BDF8]/50 transition-colors"
            >
              <span>Mobility Drills</span>
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[#94A3B8]">
            <span>Overall Mobility Score (shifts knee, hip &amp; torso targets)</span>
            <span className="font-mono-num text-[#CBD5E1]">{mobility.overallScore} / 100</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={mobility.overallScore}
            aria-label="Overall cycling mobility score"
            data-testid="bikefit-mobility-overall-slider"
            onChange={(e) => onChangeOverallMobility(Number(e.target.value))}
            className="lab-slider w-full"
          />
        </div>

        <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-[#1A2332]">
          <button
            type="button"
            aria-expanded={showDomains}
            data-testid="bikefit-mobility-domains-toggle"
            onClick={() => setShowDomains((prev) => !prev)}
            className="inline-flex items-center gap-1.5 min-h-[44px] text-xs font-semibold text-[#CBD5E1] hover:text-[#F8FAFC] transition-colors"
          >
            {showDomains ? (
              <ChevronUp className="w-4 h-4 text-[#38BDF8]" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-4 h-4 text-[#38BDF8]" aria-hidden="true" />
            )}
            <span>4-Domain Breakdown</span>
          </button>

          {!showDomains ? (
            <div className="flex items-center gap-2 flex-wrap text-[11px] font-mono-num text-[#94A3B8]">
              <span>Ham {mobility.hamstringScore}</span>
              <span>·</span>
              <span>Hip {mobility.hipFlexionScore}</span>
              <span>·</span>
              <span>Ank {mobility.ankleDorsiScore}</span>
              <span>·</span>
              <span>Thor {mobility.thoracicShoulderScore}</span>
            </div>
          ) : null}
        </div>

        {showDomains ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            {MOBILITY_DOMAINS.map((domain) => {
              const val = mobility[domain.key];
              return (
                <div
                  key={domain.key}
                  className="rounded-lg bg-[#121821] border border-[#1A2332] p-2.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#F8FAFC]">
                      {domain.label}{' '}
                      <span className="text-[#94A3B8] font-normal">({domain.weight})</span>
                    </span>
                    <span className="font-mono-num font-bold text-[#38BDF8]">{val}/100</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={val}
                    aria-label={`${domain.label} mobility score`}
                    data-testid={`bikefit-mobility-${domain.key}`}
                    onChange={(e) => onChangeDomainMobility(domain.key, Number(e.target.value))}
                    className="lab-slider w-full"
                  />
                  <p className="text-[11px] text-[#94A3B8]">{domain.hint}</p>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    </section>
  );
}
