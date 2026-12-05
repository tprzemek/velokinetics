import { useMemo } from 'react';
import { AlertTriangle, Bike, CheckCircle2, ShieldCheck } from 'lucide-react';
import type {
  MobilityDrillId,
  MobilityDrillKey,
  MobilityProfile,
} from '../../types/biomechanics';
import { clamp } from '../../engine/geometry';
import {
  MOBILITY_DRILL_CONFIGS,
  MOBILITY_DRILL_LIST,
  computeMobilityBikeFitImpact,
} from '../../engine/mobilityEngine';

export interface MobilityPanelProps {
  activeDrillId: MobilityDrillId;
  onSelectDrill: (drillId: MobilityDrillId) => void;
  mobilityProfile: MobilityProfile;
  liveReading: {
    angleDeg: number | null;
    score: number;
    guardrailOk: boolean;
    guardrailMessage: string;
    holdProgressSec: number;
    peakAngleDeg: number | null;
    peakScore: number;
  };
  autoCaptureEnabled: boolean;
  onToggleAutoCapture: (enabled: boolean) => void;
  onCaptureDrill: (drillKey: MobilityDrillKey, angleDeg: number, score: number) => void;
  onNavigateToBikeFit: () => void;
}

function scoreColorHex(score: number): string {
  if (score >= 75) return '#22C55E';
  if (score >= 50) return '#F59E0B';
  return '#EF4444';
}

function getPersistedDomainScore(profile: MobilityProfile, key: MobilityDrillKey): number {
  switch (key) {
    case 'hamstring':
      return profile.hamstringScore;
    case 'hipFlexion':
      return profile.hipFlexionScore;
    case 'ankleDorsiflexion':
      return profile.ankleDorsiScore;
    case 'thoracicShoulder':
      return profile.thoracicShoulderScore;
    default: {
      const _ex: never = key;
      void _ex;
      return 60;
    }
  }
}

export function MobilityPanel({
  activeDrillId,
  onSelectDrill,
  mobilityProfile,
  liveReading,
  autoCaptureEnabled,
  onToggleAutoCapture,
  onCaptureDrill,
  onNavigateToBikeFit,
}: MobilityPanelProps) {
  const activeConfig = MOBILITY_DRILL_CONFIGS[activeDrillId];
  const impact = useMemo(
    () => computeMobilityBikeFitImpact(mobilityProfile),
    [mobilityProfile]
  );

  const gaugeScore = clamp(liveReading.score, 0, 100);
  const gaugeColor = scoreColorHex(gaugeScore);
  const arcLen = Math.PI * 56; // r = 56 semicircle
  const dashOffset = arcLen * (1 - gaugeScore / 100);

  const captureAngle = liveReading.peakAngleDeg ?? liveReading.angleDeg;
  const captureScore =
    liveReading.peakAngleDeg !== null ? liveReading.peakScore : liveReading.score;
  const canCapture = captureAngle !== null && Number.isFinite(captureAngle);
  const holdPct = clamp((liveReading.holdProgressSec / activeConfig.holdTargetSec) * 100, 0, 100);

  const tierClasses =
    mobilityProfile.tier === 'high'
      ? 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/40'
      : mobilityProfile.tier === 'moderate'
        ? 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/40'
        : 'bg-[#EF4444]/15 text-[#EF4444] border-[#EF4444]/40';

  return (
    <div
      className="rounded-2xl bg-[#121821] border border-[#1A2332] p-4 space-y-4 min-w-0"
      data-testid="mobility-panel"
    >
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div>
          <h3 className="text-sm font-bold text-[#F8FAFC]">Cycling Mobility Drills</h3>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Capture 4 ROM drills — auto-syncs into Bike Fit & Aero Guardrail.
          </p>
        </div>
        <span
          className={`px-2.5 py-1 rounded-full text-[11px] font-bold border capitalize ${tierClasses}`}
        >
          {mobilityProfile.overallScore}/100 · {mobilityProfile.tier}
        </span>
      </div>

      {/* 4-Drill Selector Grid */}
      <div className="grid grid-cols-2 gap-2">
        {MOBILITY_DRILL_LIST.map((drillId) => {
          const cfg = MOBILITY_DRILL_CONFIGS[drillId];
          const isSelected = drillId === activeDrillId;
          const persistedScore = getPersistedDomainScore(mobilityProfile, cfg.drillKey);
          const lastDrill = mobilityProfile.drills?.[cfg.drillKey];
          return (
            <button
              key={drillId}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onSelectDrill(drillId)}
              className={`min-h-[60px] rounded-xl p-2.5 text-left border transition-colors ${
                isSelected
                  ? 'bg-[#38BDF8]/15 border-[#38BDF8] text-[#F8FAFC]'
                  : 'bg-[#17202D] border-[#263449] text-[#CBD5E1] hover:border-[#38BDF8]/50'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-bold truncate">{cfg.shortName}</span>
                <span className="text-[10px] font-mono-num text-[#94A3B8]">{cfg.weightPct}%</span>
              </div>
              <div className="flex items-baseline justify-between mt-1 font-mono-num">
                <span
                  className="text-sm font-extrabold"
                  style={{ color: scoreColorHex(persistedScore) }}
                >
                  {persistedScore}/100
                </span>
                <span className="text-[11px] text-[#94A3B8]">
                  {lastDrill ? `${lastDrill.angleDeg.toFixed(0)}°` : 'Not logged'}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Active Drill Instruction + Semicircular Live ROM Gauge */}
      <div className="rounded-xl bg-[#0B0F14] border border-[#1A2332] p-3.5 space-y-3">
        <div>
          <div className="text-xs font-bold text-[#38BDF8]">{activeConfig.name}</div>
          <p className="text-xs text-[#94A3B8] mt-0.5 leading-snug">{activeConfig.instruction}</p>
        </div>

        <div className="flex items-center justify-between gap-4 flex-wrap sm:flex-nowrap">
          <div className="relative w-[144px] h-[86px] mx-auto sm:mx-0 shrink-0">
            <svg viewBox="0 0 144 86" className="w-full h-full">
              <path
                d="M 16 74 A 56 56 0 0 1 128 74"
                fill="none"
                stroke="#1A2332"
                strokeWidth="12"
                strokeLinecap="round"
              />
              <path
                d="M 16 74 A 56 56 0 0 1 128 74"
                fill="none"
                stroke={gaugeColor}
                strokeWidth="12"
                strokeLinecap="round"
                strokeDasharray={arcLen}
                strokeDashoffset={dashOffset}
              />
            </svg>
            <div className="absolute inset-x-0 bottom-1 text-center font-mono-num">
              <div className="text-2xl font-extrabold leading-none" style={{ color: gaugeColor }}>
                {gaugeScore}
              </div>
              <div className="text-[11px] text-[#94A3B8] mt-0.5">
                {liveReading.angleDeg !== null ? `${liveReading.angleDeg.toFixed(1)}°` : '--°'}
              </div>
            </div>
          </div>

          <div className="flex-1 min-w-0 space-y-2">
            {/* Posture Guardrail Status */}
            <div
              className={`rounded-lg px-2.5 py-2 border text-xs flex items-start gap-2 ${
                liveReading.guardrailOk
                  ? 'bg-[#22C55E]/10 border-[#22C55E]/35 text-[#86EFAC]'
                  : 'bg-[#EF4444]/15 border-[#EF4444]/40 text-[#FCA5A5]'
              }`}
            >
              {liveReading.guardrailOk ? (
                <ShieldCheck className="w-4 h-4 text-[#22C55E] shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-[#EF4444] shrink-0 mt-0.5" />
              )}
              <span className="leading-snug font-medium">
                {liveReading.guardrailOk
                  ? `Guardrail OK: ${activeConfig.guardrailSummary}`
                  : liveReading.guardrailMessage}
              </span>
            </div>

            {/* 3-Second Hold Progress Bar */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] font-mono-num">
                <span className="text-[#94A3B8]">3s Hold-Peak Capture</span>
                <span className="text-[#F8FAFC] font-bold">
                  {liveReading.holdProgressSec.toFixed(1)}s / {activeConfig.holdTargetSec.toFixed(1)}s
                </span>
              </div>
              <div className="h-2.5 rounded-full bg-[#17202D] overflow-hidden border border-[#263449]">
                <div
                  className="h-full rounded-full transition-all duration-100"
                  style={{
                    width: `${holdPct}%`,
                    backgroundColor: holdPct >= 100 ? '#22C55E' : '#38BDF8',
                  }}
                />
              </div>
              {liveReading.peakAngleDeg !== null ? (
                <div className="text-[11px] font-mono-num text-[#38BDF8]">
                  Peak: {liveReading.peakAngleDeg.toFixed(1)}° ({liveReading.peakScore}/100)
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* Capture Controls */}
        <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
          <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer min-h-[44px]">
            <input
              type="checkbox"
              checked={autoCaptureEnabled}
              onChange={(e) => onToggleAutoCapture(e.target.checked)}
              className="w-4 h-4 accent-[#38BDF8] rounded"
            />
            Auto-Capture (3s Hold)
          </label>

          <button
            type="button"
            data-testid="mobility-capture-btn"
            disabled={!canCapture}
            onClick={() => {
              if (captureAngle !== null) {
                onCaptureDrill(activeConfig.drillKey, captureAngle, captureScore);
              }
            }}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-40 disabled:cursor-not-allowed text-[#0B0F14] font-bold text-xs inline-flex items-center gap-1.5 transition-colors"
          >
            <CheckCircle2 className="w-4 h-4" />
            Capture & Save Peak
          </button>
        </div>
      </div>

      {/* Composite Bike-Fit Coupling Impact Preview */}
      <div className="rounded-xl bg-[#17202D]/80 border border-[#263449] p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="text-xs font-bold text-[#F8FAFC]">
            Bike Fit & Aero Target Coupling
          </div>
          <span className="text-[10px] font-mono-num px-2 py-0.5 rounded-full bg-[#0B0F14] border border-[#263449] text-[#38BDF8]">
            {mobilityProfile.source === 'gym_assessment' ? 'Gym Assessment Synced' : 'Manual Baseline'}
          </span>
        </div>

        <ul className="space-y-1 text-xs text-[#CBD5E1]">
          {impact.bullets.map((b, idx) => (
            <li key={idx} className="leading-snug flex items-start gap-1.5">
              <span className="text-[#38BDF8] font-bold">·</span>
              <span>{b}</span>
            </li>
          ))}
        </ul>

        <button
          type="button"
          onClick={onNavigateToBikeFit}
          className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#0B0F14] hover:bg-[#121821] border border-[#38BDF8]/40 text-xs font-bold text-[#38BDF8] inline-flex items-center justify-center gap-2 transition-colors"
        >
          <Bike className="w-4 h-4" />
          View Updated Bike Fit Targets
        </button>
      </div>
    </div>
  );
}
