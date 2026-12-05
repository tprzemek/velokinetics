import { useMemo, useState } from 'react';
import { Activity, Scan, Sliders, UserCog, Wind } from 'lucide-react';
import type {
  AeroBaselineSession,
  AeroEnvironmentParams,
  AeroFrontResult,
  AeroPresetId,
  AeroSideResult,
  AeroSimParams,
  ModuleViewProps,
} from '../../types/biomechanics';
import {
  AERO_PRESETS,
  computeAeroTelemetry,
  createDefaultAeroEnvironment,
} from '../../engine/aeroPhysics';
import {
  evaluateHipGuardrail,
  getLatestBikeFitSession,
} from '../../engine/aeroSidePosture';
import { clamp } from '../../engine/geometry';
import { AeroSimulatorPanel } from './AeroSimulatorPanel';
import { FrontSilhouettePanel } from './FrontSilhouettePanel';
import { SideAeroPanel } from './SideAeroPanel';

type AeroSubView = 'simulator' | 'front' | 'side';

function getInitialPair(preferredBikeType: ModuleViewProps['store']['riderProfile']['preferredBikeType']): {
  baseline: AeroSimParams;
  optimized: AeroSimParams;
} {
  if (preferredBikeType === 'tt_tri') {
    return {
      baseline: { ...AERO_PRESETS.tt_baseline.params },
      optimized: { ...AERO_PRESETS.tt_optimized.params },
    };
  }
  return {
    baseline: { ...AERO_PRESETS.road_race_hoods.params },
    optimized: { ...AERO_PRESETS.road_aero_drops.params },
  };
}

export function AeroView({
  store,
  onUpdateStore,
  onNotify,
  onNavigateTab,
}: ModuleViewProps) {
  const { riderProfile, bikeFitSessions, aeroBaselines } = store;

  const [subView, setSubView] = useState<AeroSubView>('simulator');
  const [baselineParams, setBaselineParams] = useState<AeroSimParams>(
    () => getInitialPair(riderProfile.preferredBikeType).baseline
  );
  const [currentParams, setCurrentParams] = useState<AeroSimParams>(
    () => getInitialPair(riderProfile.preferredBikeType).optimized
  );
  const [envOverrides, setEnvOverrides] = useState<Partial<AeroEnvironmentParams>>({});
  const [selectedDistanceKm, setSelectedDistanceKm] = useState<20 | 40 | 90 | 180>(40);
  const [measuredFrontResult, setMeasuredFrontResult] = useState<AeroFrontResult | null>(null);
  const [anchorToMeasuredA, setAnchorToMeasuredA] = useState(false);
  const [latestSideResult, setLatestSideResult] = useState<AeroSideResult | null>(null);

  const effectiveEnvironment = useMemo<AeroEnvironmentParams>(
    () => ({
      ...createDefaultAeroEnvironment(riderProfile),
      ...envOverrides,
    }),
    [envOverrides, riderProfile]
  );

  const anchoredBaselineParams = useMemo<AeroSimParams>(() => {
    if (anchorToMeasuredA && measuredFrontResult && measuredFrontResult.totalAreaM2 > 0) {
      return { ...baselineParams, anchorMeasuredAreaM2: measuredFrontResult.totalAreaM2 };
    }
    return { ...baselineParams, anchorMeasuredAreaM2: null };
  }, [anchorToMeasuredA, baselineParams, measuredFrontResult]);

  const anchoredCurrentParams = useMemo<AeroSimParams>(() => {
    if (anchorToMeasuredA && measuredFrontResult && measuredFrontResult.totalAreaM2 > 0) {
      return { ...currentParams, anchorMeasuredAreaM2: measuredFrontResult.totalAreaM2 };
    }
    return { ...currentParams, anchorMeasuredAreaM2: null };
  }, [anchorToMeasuredA, currentParams, measuredFrontResult]);

  const baselineTelemetry = useMemo(
    () =>
      computeAeroTelemetry(
        anchoredBaselineParams,
        anchoredBaselineParams,
        effectiveEnvironment
      ),
    [anchoredBaselineParams, effectiveEnvironment]
  );

  const currentTelemetry = useMemo(
    () =>
      computeAeroTelemetry(
        anchoredCurrentParams,
        anchoredBaselineParams,
        effectiveEnvironment
      ),
    [anchoredBaselineParams, anchoredCurrentParams, effectiveEnvironment]
  );

  const activeSimBikeType = currentParams.bikeType ?? riderProfile.preferredBikeType;

  const latestFitSession = useMemo(
    () => getLatestBikeFitSession(bikeFitSessions, activeSimBikeType),
    [activeSimBikeType, bikeFitSessions]
  );

  const simulatorGuardrail = useMemo(
    () =>
      evaluateHipGuardrail({
        torsoAngleDeg: currentParams.torsoAngleDeg,
        bikeType: activeSimBikeType,
        hipFlexionScore: riderProfile.mobility.hipFlexionScore,
        crankLengthMm: riderProfile.crankLengthMm,
        activeFitSession: latestFitSession,
      }),
    [
      activeSimBikeType,
      currentParams.torsoAngleDeg,
      latestFitSession,
      riderProfile.crankLengthMm,
      riderProfile.mobility.hipFlexionScore,
    ]
  );

  const handleChangeCurrentParams = (patch: Partial<AeroSimParams>): void => {
    setCurrentParams((prev) => ({ ...prev, ...patch }));
  };

  const handleSelectPreset = (presetId: AeroPresetId): void => {
    const preset = AERO_PRESETS[presetId];
    setCurrentParams({ ...preset.params });
    onNotify(`Loaded "${preset.label}" aerodynamic preset.`, 'info');
  };

  const handleSetCurrentAsBaseline = (): void => {
    setBaselineParams({ ...currentParams });
    onNotify('Locked current position as Baseline A.', 'success');
  };

  const handleSwapAB = (): void => {
    const prevA = { ...baselineParams };
    const prevB = { ...currentParams };
    setBaselineParams(prevB);
    setCurrentParams(prevA);
    onNotify('Swapped Baseline A and Optimized B.', 'info');
  };

  const handleResetComparison = (): void => {
    const pair = getInitialPair(riderProfile.preferredBikeType);
    setBaselineParams(pair.baseline);
    setCurrentParams(pair.optimized);
    setEnvOverrides({});
    setAnchorToMeasuredA(false);
    onNotify('Reset simulator to default comparison.', 'info');
  };

  const handleToggleAnchorMeasured = (): void => {
    if (!measuredFrontResult || measuredFrontResult.totalAreaM2 <= 0) return;
    const next = !anchorToMeasuredA;
    setAnchorToMeasuredA(next);
    onNotify(
      next
        ? `Simulator anchored to measured frontal area (${measuredFrontResult.totalAreaM2.toFixed(3)} m²).`
        : 'Switched simulator back to Du Bois BSA scaling.',
      'info'
    );
  };

  const handleAnchorFromFront = (frontResult: AeroFrontResult): void => {
    if (!Number.isFinite(frontResult.totalAreaM2) || frontResult.totalAreaM2 <= 0) return;
    setMeasuredFrontResult(frontResult);
    setAnchorToMeasuredA(true);
    setSubView('simulator');
    onNotify(
      `Simulator anchored to measured frontal area (${frontResult.totalAreaM2.toFixed(3)} m²).`,
      'success'
    );
  };

  const handleLoadSidePosture = (sideResult: AeroSideResult): void => {
    setLatestSideResult(sideResult);
    const torsoAngleDeg = Math.round(clamp(sideResult.backAngleDeg, 6, 50));
    const forearmTiltDeg = Math.round(clamp(sideResult.forearmTiltDeg, -10, 25));
    const headTuckPct = Math.round(clamp(sideResult.headTuckScore, 0, 100) / 5) * 5;
    setCurrentParams((prev) => ({
      ...prev,
      torsoAngleDeg,
      forearmTiltDeg,
      headTuckPct,
    }));
    setSubView('simulator');
    onNotify(
      `Loaded side posture (Torso ${torsoAngleDeg}°, Forearm ${forearmTiltDeg >= 0 ? '+' : ''}${forearmTiltDeg}°, Tuck ${headTuckPct}%) into Simulator.`,
      'success'
    );
  };

  const handleSaveBaseline = (name: string): void => {
    const now = new Date().toISOString();
    const session: AeroBaselineSession = {
      id: `aero_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name,
      createdAt: now,
      simParams: { ...anchoredCurrentParams },
      environment: { ...effectiveEnvironment },
      telemetry: {
        frontalAreaM2: currentTelemetry.frontalAreaM2,
        cd: currentTelemetry.cd,
        cdaM2: currentTelemetry.cdaM2,
        totalPowerW: currentTelemetry.totalPowerW,
      },
      frontResult: measuredFrontResult ?? undefined,
      sideResult: latestSideResult ?? undefined,
      source: measuredFrontResult ? 'video' : 'demo',
    };

    onUpdateStore((prev) => ({
      ...prev,
      updatedAt: now,
      aeroBaselines: [session, ...prev.aeroBaselines],
    }));
    onNotify(`Saved aero baseline "${session.name}".`, 'success');
  };

  const handleLoadBaseline = (session: AeroBaselineSession, target: 'A' | 'B'): void => {
    const savedAnchor = session.simParams.anchorMeasuredAreaM2;
    const hasSavedAnchor =
      savedAnchor !== undefined &&
      savedAnchor !== null &&
      Number.isFinite(savedAnchor) &&
      savedAnchor > 0;

    if (session.frontResult && session.frontResult.totalAreaM2 > 0) {
      setMeasuredFrontResult(session.frontResult);
      if (hasSavedAnchor) {
        setAnchorToMeasuredA(true);
      }
    }

    if (target === 'A') {
      setBaselineParams({ ...session.simParams });
      onNotify(`Loaded "${session.name}" as Baseline A.`, 'info');
    } else {
      setCurrentParams({ ...session.simParams });
      setEnvOverrides({
        speedKmh: session.environment.speedKmh,
        airDensityKgM3: session.environment.airDensityKgM3,
        crr: session.environment.crr,
        drivetrainEfficiency: session.environment.drivetrainEfficiency,
      });
      onNotify(`Loaded "${session.name}" as Optimized B.`, 'info');
    }
  };

  const handleDeleteBaseline = (id: string): void => {
    const now = new Date().toISOString();
    onUpdateStore((prev) => ({
      ...prev,
      updatedAt: now,
      aeroBaselines: prev.aeroBaselines.filter((item) => item.id !== id),
    }));
    onNotify('Aero baseline deleted.', 'info');
  };

  const handleOpenGymMobility = (): void => {
    onNavigateTab('gym', { subMode: 'mobility' });
  };

  const systemMassKg = effectiveEnvironment.riderMassKg + effectiveEnvironment.bikeMassKg;

  return (
    <section
      data-testid="aero-view"
      aria-label="Aerodynamic Fit and Digital-Twin Simulator"
      className="space-y-4"
    >
      {/* Header Strip */}
      <div className="rounded-2xl bg-[#121821] border border-[#1A2332] p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Wind className="w-5 h-5 text-[#38BDF8] shrink-0" aria-hidden="true" />
            <h1 className="text-lg sm:text-xl font-bold text-[#F8FAFC] tracking-tight truncate">
              Aerodynamic Fit &amp; Digital-Twin
            </h1>
          </div>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Front silhouette frontal area (A), side airflow posture, and real-time CdA / Watts /
            Race Time simulator.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B0F14] border border-[#1A2332] px-2.5 py-1.5 text-[11px] font-mono-num text-[#CBD5E1]">
            <span>{systemMassKg.toFixed(1)} kg</span>
            <span className="text-[#475569]">·</span>
            <span>{riderProfile.crankLengthMm} mm</span>
            <span className="text-[#475569]">·</span>
            <span>Hip {Math.round(riderProfile.mobility.hipFlexionScore)}/100</span>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('profile')}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[#17202D] hover:bg-[#1E293B] border border-[#263449] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] transition-colors cursor-pointer"
          >
            <UserCog className="w-3.5 h-3.5 text-[#38BDF8]" aria-hidden="true" />
            <span>Profile</span>
          </button>
        </div>
      </div>

      {/* 3 Sub-View Segmented Tab Bar */}
      <div
        role="tablist"
        aria-label="Aerodynamic Fit modes"
        className="grid grid-cols-3 gap-1.5 p-1.5 rounded-2xl bg-[#121821] border border-[#1A2332]"
      >
        <button
          id="aero-tab-simulator"
          type="button"
          role="tab"
          data-testid="aero-tab-simulator"
          aria-selected={subView === 'simulator'}
          onClick={() => setSubView('simulator')}
          className={`min-h-[44px] min-w-0 inline-flex items-center justify-center gap-1.5 rounded-xl px-2 sm:px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
            subView === 'simulator'
              ? 'bg-[#38BDF8]/15 text-[#38BDF8] border border-[#38BDF8]/50'
              : 'text-[#94A3B8] hover:text-[#F8FAFC] border border-transparent'
          }`}
        >
          <Sliders className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate sm:hidden">Simulator</span>
          <span className="truncate hidden sm:inline">Digital-Twin Simulator</span>
        </button>

        <button
          id="aero-tab-front"
          type="button"
          role="tab"
          data-testid="aero-tab-front"
          aria-selected={subView === 'front'}
          onClick={() => setSubView('front')}
          className={`min-h-[44px] min-w-0 inline-flex items-center justify-center gap-1.5 rounded-xl px-2 sm:px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
            subView === 'front'
              ? 'bg-[#38BDF8]/15 text-[#38BDF8] border border-[#38BDF8]/50'
              : 'text-[#94A3B8] hover:text-[#F8FAFC] border border-transparent'
          }`}
        >
          <Scan className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate sm:hidden">Front (A)</span>
          <span className="truncate hidden sm:inline">Front Silhouette (A)</span>
        </button>

        <button
          id="aero-tab-side"
          type="button"
          role="tab"
          data-testid="aero-tab-side"
          aria-selected={subView === 'side'}
          onClick={() => setSubView('side')}
          className={`min-h-[44px] min-w-0 inline-flex items-center justify-center gap-1.5 rounded-xl px-2 sm:px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
            subView === 'side'
              ? 'bg-[#38BDF8]/15 text-[#38BDF8] border border-[#38BDF8]/50'
              : 'text-[#94A3B8] hover:text-[#F8FAFC] border border-transparent'
          }`}
        >
          <Activity className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate sm:hidden">Side Aero</span>
          <span className="truncate hidden sm:inline">Side Aero Posture</span>
        </button>
      </div>

      {/* Active Sub-View Panel */}
      {subView === 'simulator' && (
        <AeroSimulatorPanel
          baselineParams={anchoredBaselineParams}
          currentParams={anchoredCurrentParams}
          baselineTelemetry={baselineTelemetry}
          currentTelemetry={currentTelemetry}
          environment={effectiveEnvironment}
          selectedDistanceKm={selectedDistanceKm}
          guardrail={simulatorGuardrail}
          crankLengthMm={riderProfile.crankLengthMm}
          hipFlexionScore={riderProfile.mobility.hipFlexionScore}
          coupledFitSessionName={latestFitSession?.name ?? null}
          measuredFrontResult={measuredFrontResult}
          anchorToMeasuredA={anchorToMeasuredA}
          savedBaselines={aeroBaselines}
          onChangeCurrentParams={handleChangeCurrentParams}
          onSelectPreset={handleSelectPreset}
          onSetCurrentAsBaseline={handleSetCurrentAsBaseline}
          onSwapAB={handleSwapAB}
          onResetComparison={handleResetComparison}
          onToggleAnchorMeasured={handleToggleAnchorMeasured}
          onGoToFrontMeasure={() => setSubView('front')}
          onChangeEnvironment={(patch) =>
            setEnvOverrides((prev) => ({ ...prev, ...patch }))
          }
          onSelectDistanceKm={setSelectedDistanceKm}
          onSaveBaseline={handleSaveBaseline}
          onLoadBaseline={handleLoadBaseline}
          onDeleteBaseline={handleDeleteBaseline}
          onOpenGymMobility={handleOpenGymMobility}
        />
      )}

      {subView === 'front' && (
        <FrontSilhouettePanel
          riderProfile={riderProfile}
          onAnchorToSimulator={handleAnchorFromFront}
          onNotify={onNotify}
        />
      )}

      {subView === 'side' && (
        <SideAeroPanel
          riderProfile={riderProfile}
          bikeFitSessions={bikeFitSessions}
          onLoadPostureToSimulator={handleLoadSidePosture}
          onOpenGymMobility={handleOpenGymMobility}
          onNotify={onNotify}
        />
      )}
    </section>
  );
}
