import { useState } from 'react';
import {
  ArrowLeftRight,
  BookmarkPlus,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Gauge,
  RotateCcw,
  Save,
  Trash2,
  Wind,
} from 'lucide-react';
import type {
  AeroBaselineSession,
  AeroEnvironmentParams,
  AeroFrontResult,
  AeroPresetId,
  AeroSimParams,
  AeroTelemetry,
  HelmetProfile,
  HipGuardrailResult,
  KitDragTier,
} from '../../types/biomechanics';
import {
  AERO_PRESET_LIST,
  formatTimeSaved,
  SPEED_PRESETS_KMH,
  torsoAngleToStackDropMm,
} from '../../engine/aeroPhysics';
import { NumericInput } from '../common/NumericInput';
import { DigitalTwinVisual } from './DigitalTwinVisual';
import { HipGuardrailBanner } from './HipGuardrailBanner';

export interface AeroSimulatorPanelProps {
  baselineParams: AeroSimParams;
  currentParams: AeroSimParams;
  baselineTelemetry: AeroTelemetry;
  currentTelemetry: AeroTelemetry;
  environment: AeroEnvironmentParams;
  selectedDistanceKm: 20 | 40 | 90 | 180;
  guardrail: HipGuardrailResult;
  crankLengthMm: number;
  hipFlexionScore: number;
  coupledFitSessionName?: string | null;
  measuredFrontResult: AeroFrontResult | null;
  anchorToMeasuredA: boolean;
  savedBaselines: readonly AeroBaselineSession[];
  onChangeCurrentParams: (patch: Partial<AeroSimParams>) => void;
  onSelectPreset: (presetId: AeroPresetId) => void;
  onSetCurrentAsBaseline: () => void;
  onSwapAB: () => void;
  onResetComparison: () => void;
  onToggleAnchorMeasured: () => void;
  onGoToFrontMeasure: () => void;
  onChangeEnvironment: (patch: Partial<AeroEnvironmentParams>) => void;
  onSelectDistanceKm: (km: 20 | 40 | 90 | 180) => void;
  onSaveBaseline: (name: string) => void;
  onLoadBaseline: (session: AeroBaselineSession, target: 'A' | 'B') => void;
  onDeleteBaseline: (id: string) => void;
  onOpenGymMobility: () => void;
}

const HELMET_OPTIONS: readonly { id: HelmetProfile; label: string; delta: string }[] = [
  { id: 'road_vented', label: 'Road Vented', delta: 'Ref' },
  { id: 'aero_road', label: 'Aero Road', delta: '-0.020 Cd' },
  { id: 'tt_tail', label: 'TT Tail', delta: '-0.042 Cd' },
];

const KIT_OPTIONS: readonly { id: KitDragTier; label: string; delta: string }[] = [
  { id: 'club_jersey', label: 'Club Jersey', delta: '+0.045' },
  { id: 'race_jersey', label: 'Race Jersey', delta: 'Ref' },
  { id: 'aero_skinsuit', label: 'Aero Skinsuit', delta: '-0.032' },
  { id: 'pro_ribbed_suit', label: 'Pro Ribbed', delta: '-0.050' },
];

function findMatchingPresetId(params: AeroSimParams): AeroPresetId | null {
  for (const preset of AERO_PRESET_LIST) {
    const p = preset.params;
    if (
      p.torsoAngleDeg === params.torsoAngleDeg &&
      p.reachDeltaMm === params.reachDeltaMm &&
      p.barWidthCm === params.barWidthCm &&
      p.forearmTiltDeg === params.forearmTiltDeg &&
      p.headTuckPct === params.headTuckPct &&
      p.helmetType === params.helmetType &&
      p.kitTier === params.kitTier
    ) {
      return preset.id;
    }
  }
  return null;
}

export function AeroSimulatorPanel({
  baselineParams,
  currentParams,
  baselineTelemetry,
  currentTelemetry,
  environment,
  selectedDistanceKm,
  guardrail,
  crankLengthMm,
  hipFlexionScore,
  coupledFitSessionName,
  measuredFrontResult,
  anchorToMeasuredA,
  savedBaselines,
  onChangeCurrentParams,
  onSelectPreset,
  onSetCurrentAsBaseline,
  onSwapAB,
  onResetComparison,
  onToggleAnchorMeasured,
  onGoToFrontMeasure,
  onChangeEnvironment,
  onSelectDistanceKm,
  onSaveBaseline,
  onLoadBaseline,
  onDeleteBaseline,
  onOpenGymMobility,
}: AeroSimulatorPanelProps) {
  const [showGhost, setShowGhost] = useState(true);
  const [envOpen, setEnvOpen] = useState(false);
  const [baselineName, setBaselineName] = useState('');

  const activePresetId = findMatchingPresetId(currentParams);
  const selectedSaving =
    currentTelemetry.distanceSavings.find((d) => d.distanceKm === selectedDistanceKm) ??
    currentTelemetry.distanceSavings[1];

  const stackDropDeltaMm = torsoAngleToStackDropMm(
    currentParams.torsoAngleDeg,
    baselineParams.torsoAngleDeg
  );

  const deltaCda = currentTelemetry.deltaCdaM2;
  const deltaCdaTone =
    Math.abs(deltaCda) < 0.0005
      ? 'text-[#94A3B8]'
      : deltaCda < 0
        ? 'text-[#22C55E]'
        : 'text-[#EF4444]';

  const wattsSaved = currentTelemetry.wattsSaved;
  const wattsTone =
    Math.abs(wattsSaved) < 0.05
      ? 'text-[#94A3B8]'
      : wattsSaved > 0
        ? 'text-[#22C55E]'
        : 'text-[#EF4444]';

  const timeTone =
    !selectedSaving || Math.abs(selectedSaving.timeSavedSec) < 0.5
      ? 'text-[#94A3B8]'
      : selectedSaving.timeSavedSec > 0
        ? 'text-[#22C55E]'
        : 'text-[#EF4444]';

  const totalMassKg = environment.riderMassKg + environment.bikeMassKg;
  const crankPowerMode = (environment.drivetrainEfficiency ?? 1.0) < 0.99;

  const handleSaveClick = (): void => {
    const trimmed = baselineName.trim();
    const fallbackLabel = activePresetId
      ? AERO_PRESET_LIST.find((p) => p.id === activePresetId)?.label ?? 'Aero Setup'
      : `Aero ${currentTelemetry.cdaM2.toFixed(3)} m²`;
    onSaveBaseline(trimmed.length > 0 ? trimmed : fallbackLabel);
    setBaselineName('');
  };

  return (
    <div className="space-y-4">
      {/* 1. A/B Controls & 6 Quick Presets Bar */}
      <div className="rounded-2xl bg-[#121821] border border-[#1A2332] p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="aero-btn-set-baseline"
              onClick={onSetCurrentAsBaseline}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[#17202D] hover:bg-[#1E293B] border border-[#263449] px-3 py-1.5 text-xs font-semibold text-[#F8FAFC] transition-colors cursor-pointer"
            >
              <BookmarkPlus className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
              <span>Set Current as Baseline A</span>
            </button>
            <button
              type="button"
              data-testid="aero-btn-swap-ab"
              onClick={onSwapAB}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[#17202D] hover:bg-[#1E293B] border border-[#263449] px-3 py-1.5 text-xs font-semibold text-[#F8FAFC] transition-colors cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-[#38BDF8]" aria-hidden="true" />
              <span>Swap A / B</span>
            </button>
            <button
              type="button"
              onClick={onResetComparison}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[#0B0F14] hover:bg-[#17202D] border border-[#1A2332] px-2.5 py-1.5 text-xs font-medium text-[#94A3B8] hover:text-[#F8FAFC] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset</span>
            </button>
          </div>

          {measuredFrontResult ? (
            <button
              type="button"
              role="switch"
              aria-checked={anchorToMeasuredA}
              data-testid="aero-toggle-anchor-measured"
              onClick={onToggleAnchorMeasured}
              className={`min-h-[40px] inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                anchorToMeasuredA
                  ? 'bg-[#38BDF8]/15 border-[#38BDF8]/50 text-[#38BDF8]'
                  : 'bg-[#17202D] border-[#263449] text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              <Crosshair className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                Anchor Measured A ({measuredFrontResult.totalAreaM2.toFixed(3)} m²)
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onGoToFrontMeasure}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[#0B0F14] hover:bg-[#17202D] border border-[#263449] px-3 py-1.5 text-xs font-medium text-[#38BDF8] transition-colors cursor-pointer"
            >
              <Crosshair className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Measure Frontal Area (A) →</span>
            </button>
          )}
        </div>

        {/* 6 Quick Presets */}
        <div
          className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2"
          role="group"
          aria-label="Aerodynamic position presets"
        >
          {AERO_PRESET_LIST.map((preset) => {
            const active = activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                data-testid={`aero-preset-${preset.id}`}
                aria-pressed={active}
                onClick={() => onSelectPreset(preset.id)}
                className={`min-h-[44px] flex flex-col items-start justify-center rounded-xl border px-2.5 py-2 text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#38BDF8]/15 border-[#38BDF8] text-[#F8FAFC]'
                    : 'bg-[#0B0F14] border-[#1A2332] text-[#CBD5E1] hover:border-[#263449] hover:bg-[#17202D]'
                }`}
              >
                <span className="text-xs font-semibold leading-tight truncate w-full">
                  {preset.shortLabel}
                </span>
                <span className="font-mono-num text-[10px] text-[#94A3B8]">
                  {preset.targetCdaHint}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Dual-Pane Digital-Twin SVG Visual */}
      <DigitalTwinVisual
        baselineParams={baselineParams}
        currentParams={currentParams}
        baselineTelemetry={baselineTelemetry}
        currentTelemetry={currentTelemetry}
        guardrail={guardrail}
        showBaselineGhost={showGhost}
        onToggleBaselineGhost={() => setShowGhost((prev) => !prev)}
      />

      {/* 3. Live KPI Telemetry Strip + 4 Race Distances */}
      <div className="space-y-3">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
          {/* KPI 1: Effective CdA */}
          <div className="rounded-2xl bg-[#121821] border border-[#1A2332] p-3.5 min-w-0">
            <div className="text-[11px] uppercase tracking-wider text-[#94A3B8]">
              Effective CdA
            </div>
            <div
              data-testid="aero-cda-value"
              className="font-mono-num text-xl sm:text-2xl font-bold text-[#38BDF8] mt-0.5"
            >
              <span data-testid="aero-kpi-cda">{currentTelemetry.cdaM2.toFixed(3)}</span>{' '}
              <span className="text-xs font-normal text-[#94A3B8]">m²</span>
            </div>
            <div className="font-mono-num text-[11px] text-[#94A3B8] mt-1 truncate">
              A {currentTelemetry.frontalAreaM2.toFixed(3)} · Cd {currentTelemetry.cd.toFixed(3)}
            </div>
          </div>

          {/* KPI 2: Delta CdA */}
          <div className="rounded-2xl bg-[#121821] border border-[#1A2332] p-3.5 min-w-0">
            <div className="text-[11px] uppercase tracking-wider text-[#94A3B8]">
              ΔCdA vs Baseline A
            </div>
            <div
              data-testid="aero-delta-cda"
              className={`font-mono-num text-xl sm:text-2xl font-bold mt-0.5 ${deltaCdaTone}`}
            >
              <span data-testid="aero-kpi-delta-cda">
                {deltaCda > 0 ? '+' : ''}
                {deltaCda.toFixed(3)}
              </span>{' '}
              <span className="text-xs font-normal text-[#94A3B8]">m²</span>
            </div>
            <div className="font-mono-num text-[11px] text-[#94A3B8] mt-1 truncate">
              Base A: {baselineTelemetry.cdaM2.toFixed(3)} m²
            </div>
          </div>

          {/* KPI 3: Watts Saved */}
          <div className="rounded-2xl bg-[#121821] border border-[#1A2332] p-3.5 min-w-0">
            <div className="text-[11px] uppercase tracking-wider text-[#94A3B8]">
              Watts Saved @ {environment.speedKmh} km/h
            </div>
            <div
              data-testid="aero-watts-saved"
              className={`font-mono-num text-xl sm:text-2xl font-bold mt-0.5 ${wattsTone}`}
            >
              <span data-testid="aero-kpi-watts-saved">
                {wattsSaved > 0 ? '+' : ''}
                {wattsSaved.toFixed(1)}
              </span>{' '}
              <span className="text-xs font-normal text-[#94A3B8]">W</span>
            </div>
            <div className="font-mono-num text-[11px] text-[#94A3B8] mt-1 truncate">
              B {currentTelemetry.totalPowerW.toFixed(0)}W vs A{' '}
              {currentTelemetry.baselinePowerW.toFixed(0)}W
            </div>
          </div>

          {/* KPI 4: Time Saved & New Speed */}
          <div className="rounded-2xl bg-[#121821] border border-[#1A2332] p-3.5 min-w-0">
            <div className="text-[11px] uppercase tracking-wider text-[#94A3B8] truncate">
              Time Saved ({selectedSaving?.label ?? '40 km TT'})
            </div>
            <div
              data-testid="aero-time-saved"
              className={`font-mono-num text-xl sm:text-2xl font-bold mt-0.5 ${timeTone}`}
            >
              <span data-testid="aero-kpi-time-saved">
                {formatTimeSaved(selectedSaving?.timeSavedSec ?? 0)}
              </span>
            </div>
            <div
              data-testid="aero-kpi-new-speed"
              className="font-mono-num text-[11px] text-[#94A3B8] mt-1 truncate"
            >
              Same Power: {(selectedSaving?.newSpeedKmh ?? environment.speedKmh).toFixed(2)} km/h
            </div>
          </div>
        </div>

        {/* 4 Race Distance Selector Tiles */}
        <div
          className="grid grid-cols-2 sm:grid-cols-4 gap-2"
          role="group"
          aria-label="Race distance time saved selector"
        >
          {currentTelemetry.distanceSavings.map((row) => {
            const active = row.distanceKm === selectedDistanceKm;
            const positive = row.timeSavedSec > 0.5;
            const negative = row.timeSavedSec < -0.5;
            return (
              <button
                key={row.distanceKm}
                type="button"
                data-testid={`aero-dist-${row.distanceKm}`}
                aria-pressed={active}
                onClick={() => onSelectDistanceKm(row.distanceKm)}
                className={`min-h-[48px] flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#38BDF8]/15 border-[#38BDF8] text-[#F8FAFC]'
                    : 'bg-[#121821] border-[#1A2332] text-[#CBD5E1] hover:border-[#263449]'
                }`}
              >
                <span className="text-xs font-semibold truncate">{row.label}</span>
                <span
                  className={`font-mono-num text-xs font-bold shrink-0 ${
                    positive ? 'text-[#22C55E]' : negative ? 'text-[#EF4444]' : 'text-[#94A3B8]'
                  }`}
                >
                  {formatTimeSaved(row.timeSavedSec)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 4. Main Workspace Split: Left 7 Cols Sliders | Right 5 Cols Guardrail + Env + Baselines */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left 7 Cols: All 7 What-If Sliders */}
        <div className="lg:col-span-7 min-w-0 rounded-2xl bg-[#121821] border border-[#1A2332] p-4 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Wind className="w-4 h-4 text-[#38BDF8]" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[#F8FAFC]">
                Interactive &ldquo;What-If&rdquo; Aero Controls
              </h2>
            </div>
            <span className="font-mono-num text-[11px] text-[#94A3B8]">
              Aero {currentTelemetry.aeroPowerW.toFixed(0)}W · RR{' '}
              {currentTelemetry.rollingPowerW.toFixed(0)}W
            </span>
          </div>

          {/* Slider 1: Torso Angle / Stack Drop */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <label htmlFor="aero-slider-torso-input" className="font-medium text-[#F8FAFC]">
                1. Torso Angle / Stack Drop
              </label>
              <span className="font-mono-num text-[#38BDF8] font-semibold">
                {currentParams.torsoAngleDeg}°{' '}
                <span className="text-[#94A3B8] font-normal">
                  ({stackDropDeltaMm >= 0 ? `-${stackDropDeltaMm}` : `+${Math.abs(stackDropDeltaMm)}`}{' '}
                  mm stack vs A)
                </span>
              </span>
            </div>
            <input
              id="aero-slider-torso-input"
              data-testid="aero-slider-torso"
              aria-label="Torso Angle / Stack Drop"
              aria-valuetext={`${currentParams.torsoAngleDeg} degrees`}
              type="range"
              min={6}
              max={50}
              step={1}
              value={currentParams.torsoAngleDeg}
              onChange={(e) =>
                onChangeCurrentParams({ torsoAngleDeg: Number(e.target.value) })
              }
              className="lab-slider w-full"
            />
            <div className="flex justify-between text-[10px] text-[#94A3B8]">
              <span>6° Flat TT</span>
              <span>28° Drops</span>
              <span>50° Upright</span>
            </div>
          </div>

          {/* Slider 2: Reach / Stem Length */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <label htmlFor="aero-slider-reach-input" className="font-medium text-[#F8FAFC]">
                2. Reach / Stem Length Delta
              </label>
              <span className="font-mono-num text-[#38BDF8] font-semibold">
                {currentParams.reachDeltaMm > 0 ? '+' : ''}
                {currentParams.reachDeltaMm} mm
              </span>
            </div>
            <input
              id="aero-slider-reach-input"
              data-testid="aero-slider-reach"
              aria-label="Reach / Stem Length"
              aria-valuetext={`${currentParams.reachDeltaMm} millimeters`}
              type="range"
              min={-30}
              max={40}
              step={5}
              value={currentParams.reachDeltaMm}
              onChange={(e) =>
                onChangeCurrentParams({ reachDeltaMm: Number(e.target.value) })
              }
              className="lab-slider w-full"
            />
            <div className="flex justify-between text-[10px] text-[#94A3B8]">
              <span>-30 mm Shorter</span>
              <span>0 mm</span>
              <span>+40 mm Stretched</span>
            </div>
          </div>

          {/* Slider 3: Bar / Pad Width */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <label htmlFor="aero-slider-bar-input" className="font-medium text-[#F8FAFC]">
                3. Bar / Aero Pad Width
              </label>
              <span className="font-mono-num text-[#38BDF8] font-semibold">
                {currentParams.barWidthCm} cm
              </span>
            </div>
            <input
              id="aero-slider-bar-input"
              data-testid="aero-slider-bar-width"
              aria-label="Bar / Pad Width"
              aria-valuetext={`${currentParams.barWidthCm} centimeters`}
              type="range"
              min={20}
              max={46}
              step={1}
              value={currentParams.barWidthCm}
              onChange={(e) =>
                onChangeCurrentParams({ barWidthCm: Number(e.target.value) })
              }
              className="lab-slider w-full"
            />
            <div className="flex justify-between text-[10px] text-[#94A3B8]">
              <span>20 cm Narrow TT</span>
              <span>36 cm Aero Road</span>
              <span>46 cm Wide</span>
            </div>
          </div>

          {/* Slider 4: Forearm Tilt */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <label htmlFor="aero-slider-forearm-input" className="font-medium text-[#F8FAFC]">
                4. Forearm Tilt (High-Hands)
              </label>
              <div className="flex items-center gap-1.5">
                {currentParams.forearmTiltDeg >= 13 && currentParams.forearmTiltDeg <= 19 && (
                  <span className="px-1.5 py-0.5 rounded bg-[#22C55E]/15 text-[#22C55E] text-[10px] font-semibold">
                    Sweet Spot
                  </span>
                )}
                {currentParams.forearmTiltDeg > 20 && (
                  <span className="px-1.5 py-0.5 rounded bg-[#F59E0B]/15 text-[#F59E0B] text-[10px] font-semibold">
                    UCI &gt;20° Advisory
                  </span>
                )}
                <span className="font-mono-num text-[#38BDF8] font-semibold">
                  {currentParams.forearmTiltDeg > 0 ? '+' : ''}
                  {currentParams.forearmTiltDeg}°
                </span>
              </div>
            </div>
            <input
              id="aero-slider-forearm-input"
              data-testid="aero-slider-forearm-tilt"
              aria-label="Forearm Tilt"
              aria-valuetext={`${currentParams.forearmTiltDeg} degrees`}
              type="range"
              min={-10}
              max={25}
              step={1}
              value={currentParams.forearmTiltDeg}
              onChange={(e) =>
                onChangeCurrentParams({ forearmTiltDeg: Number(e.target.value) })
              }
              className="lab-slider w-full"
            />
            <div className="flex justify-between text-[10px] text-[#94A3B8]">
              <span>-10° Low</span>
              <span>0° Flat</span>
              <span>+16° Optimal</span>
              <span>+25° High</span>
            </div>
          </div>

          {/* Slider 5: Head Tuck & Shrug */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <label htmlFor="aero-slider-head-input" className="font-medium text-[#F8FAFC]">
                5. Head Tuck &amp; Shoulder Shrug
              </label>
              <span className="font-mono-num text-[#38BDF8] font-semibold">
                {currentParams.headTuckPct}%
              </span>
            </div>
            <input
              id="aero-slider-head-input"
              data-testid="aero-slider-head-tuck"
              aria-label="Head Tuck and Shrug"
              aria-valuetext={`${currentParams.headTuckPct} percent`}
              type="range"
              min={0}
              max={100}
              step={5}
              value={currentParams.headTuckPct}
              onChange={(e) =>
                onChangeCurrentParams({ headTuckPct: Number(e.target.value) })
              }
              className="lab-slider w-full"
            />
            <div className="flex justify-between text-[10px] text-[#94A3B8]">
              <span>0% Head High</span>
              <span>50% Neutral</span>
              <span>100% Deep Turtle</span>
            </div>
          </div>

          {/* Control 6: Helmet Profile */}
          <div className="space-y-2">
            <div className="text-xs font-medium text-[#F8FAFC]">6. Helmet Profile</div>
            <div className="grid grid-cols-3 gap-2" role="group" aria-label="Helmet Profile">
              {HELMET_OPTIONS.map((opt) => {
                const active = currentParams.helmetType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`aero-helmet-${opt.id}`}
                    aria-pressed={active}
                    onClick={() => onChangeCurrentParams({ helmetType: opt.id })}
                    className={`min-h-[44px] flex flex-col items-center justify-center rounded-xl border px-2 py-2 text-center transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#38BDF8]/15 border-[#38BDF8] text-[#F8FAFC]'
                        : 'bg-[#0B0F14] border-[#1A2332] text-[#CBD5E1] hover:border-[#263449]'
                    }`}
                  >
                    <span className="text-xs font-semibold leading-tight">{opt.label}</span>
                    <span className="font-mono-num text-[10px] text-[#94A3B8]">{opt.delta}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Control 7: Skinsuit / Kit Drag Tier */}
          <div className="space-y-2">
            <div className="text-xs font-medium text-[#F8FAFC]">7. Skinsuit / Kit Drag Tier</div>
            <div
              className="grid grid-cols-2 sm:grid-cols-4 gap-2"
              role="group"
              aria-label="Skinsuit and Kit Drag Tier"
            >
              {KIT_OPTIONS.map((opt) => {
                const active = currentParams.kitTier === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`aero-kit-${opt.id}`}
                    aria-pressed={active}
                    onClick={() => onChangeCurrentParams({ kitTier: opt.id })}
                    className={`min-h-[44px] flex flex-col items-center justify-center rounded-xl border px-2 py-2 text-center transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#38BDF8]/15 border-[#38BDF8] text-[#F8FAFC]'
                        : 'bg-[#0B0F14] border-[#1A2332] text-[#CBD5E1] hover:border-[#263449]'
                    }`}
                  >
                    <span className="text-xs font-semibold leading-tight">{opt.label}</span>
                    <span className="font-mono-num text-[10px] text-[#94A3B8]">{opt.delta}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right 5 Cols: Guardrail + Speed/Environment + Saved Baselines */}
        <div className="lg:col-span-5 min-w-0 space-y-4">
          {/* Live Bike Fit Hip-Angle Guardrail */}
          <HipGuardrailBanner
            guardrail={guardrail}
            crankLengthMm={crankLengthMm}
            hipFlexionScore={hipFlexionScore}
            coupledFitSessionName={coupledFitSessionName}
            onOpenGymMobility={onOpenGymMobility}
            compact
          />

          {/* Speed & Environment Controls */}
          <div className="rounded-2xl bg-[#121821] border border-[#1A2332] p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Gauge className="w-4 h-4 text-[#38BDF8]" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-[#F8FAFC]">
                  Target Speed &amp; Physics
                </h3>
              </div>
              <span className="font-mono-num text-xs font-bold text-[#38BDF8]">
                {environment.speedKmh} km/h
              </span>
            </div>

            {/* Speed Presets 35 / 40 / 45 */}
            <div className="grid grid-cols-3 gap-2" role="group" aria-label="Target speed presets">
              {SPEED_PRESETS_KMH.map((spd) => {
                const active = environment.speedKmh === spd;
                return (
                  <button
                    key={spd}
                    type="button"
                    data-testid={`aero-speed-${spd}`}
                    aria-pressed={active}
                    onClick={() => onChangeEnvironment({ speedKmh: spd })}
                    className={`min-h-[40px] rounded-xl border font-mono-num text-xs font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#38BDF8]/15 border-[#38BDF8] text-[#38BDF8]'
                        : 'bg-[#0B0F14] border-[#1A2332] text-[#CBD5E1] hover:border-[#263449]'
                    }`}
                  >
                    {spd} km/h
                  </button>
                );
              })}
            </div>

            {/* Custom Speed Slider 20..60 km/h */}
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-[#94A3B8]">
                <label htmlFor="aero-slider-speed-input">Custom Speed</label>
                <span className="font-mono-num">20 – 60 km/h</span>
              </div>
              <input
                id="aero-slider-speed-input"
                data-testid="aero-slider-speed"
                aria-label="Target Speed (km/h)"
                type="range"
                min={20}
                max={60}
                step={1}
                value={environment.speedKmh}
                onChange={(e) =>
                  onChangeEnvironment({ speedKmh: Number(e.target.value) })
                }
                className="lab-slider w-full"
              />
            </div>

            {/* Collapsible Environment & Rolling Resistance Drawer */}
            <div className="border-t border-[#1A2332] pt-3">
              <button
                type="button"
                data-testid="aero-env-toggle"
                aria-expanded={envOpen}
                onClick={() => setEnvOpen((prev) => !prev)}
                className="w-full min-h-[40px] flex items-center justify-between gap-2 text-left text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] cursor-pointer"
              >
                <span className="truncate">
                  Environment ·{' '}
                  <span className="font-mono-num text-[#94A3B8]">
                    ρ {environment.airDensityKgM3.toFixed(3)} · {totalMassKg.toFixed(1)} kg · Crr{' '}
                    {environment.crr.toFixed(4)}
                  </span>
                </span>
                {envOpen ? (
                  <ChevronUp className="w-4 h-4 shrink-0 text-[#94A3B8]" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-4 h-4 shrink-0 text-[#94A3B8]" aria-hidden="true" />
                )}
              </button>

              {envOpen && (
                <div className="mt-3 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div data-testid="aero-input-rho">
                      <NumericInput
                        id="aero-env-rho"
                        label="Air Density (ρ)"
                        unit="kg/m³"
                        value={environment.airDensityKgM3}
                        min={0.95}
                        max={1.35}
                        step={0.005}
                        decimals={3}
                        onChange={(v) => onChangeEnvironment({ airDensityKgM3: v })}
                      />
                    </div>
                    <div data-testid="aero-input-mass">
                      <NumericInput
                        id="aero-env-mass"
                        label="Total Mass"
                        unit="kg"
                        value={totalMassKg}
                        min={40}
                        max={180}
                        step={0.5}
                        decimals={1}
                        onChange={(total) =>
                          onChangeEnvironment({
                            riderMassKg: Math.max(35, total - environment.bikeMassKg),
                          })
                        }
                      />
                    </div>
                    <div data-testid="aero-input-crr">
                      <NumericInput
                        id="aero-env-crr"
                        label="Rolling (Crr)"
                        value={environment.crr}
                        min={0.0025}
                        max={0.008}
                        step={0.0005}
                        decimals={4}
                        onChange={(v) => onChangeEnvironment({ crr: v })}
                      />
                    </div>
                  </div>

                  <label className="flex items-center justify-between gap-2 rounded-xl bg-[#0B0F14] border border-[#1A2332] px-3 py-2.5 text-xs text-[#CBD5E1] cursor-pointer">
                    <span>Include 2.5% Drivetrain Loss (Crank Power η = 0.975)</span>
                    <input
                      type="checkbox"
                      checked={crankPowerMode}
                      onChange={(e) =>
                        onChangeEnvironment({
                          drivetrainEfficiency: e.target.checked ? 0.975 : 1.0,
                        })
                      }
                      className="w-4 h-4 accent-[#38BDF8]"
                    />
                  </label>
                </div>
              )}
            </div>
          </div>

          {/* Saved Aero Baselines Card */}
          <div className="rounded-2xl bg-[#121821] border border-[#1A2332] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#F8FAFC]">Saved Aero Baselines</h3>
              <span className="font-mono-num text-xs text-[#94A3B8]">
                {savedBaselines.length} saved
              </span>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                data-testid="aero-baseline-name-input"
                aria-label="Aero baseline name"
                value={baselineName}
                onChange={(e) => setBaselineName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveClick();
                }}
                placeholder="e.g. Race TT — High Hands"
                className="flex-1 min-w-0 min-h-[44px] rounded-xl bg-[#0B0F14] border border-[#263449] px-3 py-2 text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]"
              />
              <button
                type="button"
                data-testid="aero-save-baseline-btn"
                onClick={handleSaveClick}
                className="min-h-[44px] shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-[#38BDF8] hover:bg-[#0EA5E9] text-[#0B0F14] px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer"
              >
                <Save className="w-4 h-4" aria-hidden="true" />
                <span>Save Baseline</span>
              </button>
            </div>

            <div data-testid="aero-baselines-list" className="space-y-2 max-h-64 overflow-y-auto">
              {savedBaselines.length === 0 ? (
                <p className="rounded-xl bg-[#0B0F14] border border-[#1A2332] px-3 py-4 text-xs text-[#94A3B8] text-center">
                  No aero baselines saved yet. Tune your position and save snapshots for A/B race
                  comparison.
                </p>
              ) : (
                savedBaselines.map((session) => (
                  <div
                    key={session.id}
                    data-testid={`aero-baseline-item-${session.id}`}
                    className="rounded-xl bg-[#0B0F14] border border-[#1A2332] p-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#F8FAFC] truncate">
                          {session.name}
                        </div>
                        <div className="font-mono-num text-[11px] text-[#94A3B8]">
                          CdA {session.telemetry.cdaM2.toFixed(3)} m² · A{' '}
                          {session.telemetry.frontalAreaM2.toFixed(3)} m² ·{' '}
                          {session.telemetry.totalPowerW.toFixed(0)} W
                        </div>
                      </div>
                      <button
                        type="button"
                        data-testid={`aero-baseline-delete-${session.id}`}
                        aria-label={`Delete baseline "${session.name}"`}
                        onClick={() => onDeleteBaseline(session.id)}
                        className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#EF4444] hover:bg-[#EF4444]/10 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        data-testid={`aero-baseline-load-a-${session.id}`}
                        aria-label={`Load "${session.name}" as Baseline A`}
                        onClick={() => onLoadBaseline(session, 'A')}
                        className="flex-1 min-h-[36px] rounded-lg bg-[#F59E0B]/12 hover:bg-[#F59E0B]/20 border border-[#F59E0B]/35 text-[11px] font-semibold text-[#FCD34D] transition-colors cursor-pointer"
                      >
                        Load as A
                      </button>
                      <button
                        type="button"
                        data-testid={`aero-baseline-load-b-${session.id}`}
                        aria-label={`Load "${session.name}" as Optimized B`}
                        onClick={() => onLoadBaseline(session, 'B')}
                        className="flex-1 min-h-[36px] rounded-lg bg-[#38BDF8]/12 hover:bg-[#38BDF8]/20 border border-[#38BDF8]/35 text-[11px] font-semibold text-[#38BDF8] transition-colors cursor-pointer"
                      >
                        Load as B
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
