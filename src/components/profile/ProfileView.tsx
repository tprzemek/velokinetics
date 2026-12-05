import { useRef, useState, type ChangeEvent } from 'react';
import {
  Activity,
  AlertTriangle,
  Download,
  Dumbbell,
  FileJson,
  RotateCcw,
  Target,
  Upload,
} from 'lucide-react';
import type { BikeType, FitGoal, ModuleViewProps } from '../../types/biomechanics';
import {
  createDefaultStore,
  exportStoreJson,
  importStoreJson,
  setManualMobility,
} from '../../engine/storage';
import { NumericInput } from '../common/NumericInput';

const CRANK_PRESETS = [165, 170, 172.5, 175] as const;

const BIKE_TYPE_OPTIONS: ReadonlyArray<{ value: BikeType; label: string }> = [
  { value: 'road', label: 'Road' },
  { value: 'gravel', label: 'Gravel' },
  { value: 'tt_tri', label: 'TT / Tri' },
];

const FIT_GOAL_OPTIONS: ReadonlyArray<{ value: FitGoal; label: string }> = [
  { value: 'comfort', label: 'Comfort' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'performance_aero', label: 'Performance' },
];

function scoreBarColor(score: number): string {
  if (score < 50) return 'bg-[#EF4444]';
  if (score < 75) return 'bg-[#38BDF8]';
  return 'bg-[#22C55E]';
}

function tierBadgeStyle(tier: 'limited' | 'moderate' | 'high'): string {
  if (tier === 'limited') {
    return 'bg-[#EF4444]/15 text-[#EF4444] border-[#EF4444]/35';
  }
  if (tier === 'moderate') {
    return 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/35';
  }
  return 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/35';
}

export function ProfileView({
  store,
  onUpdateStore,
  onNotify,
  onNavigateTab,
}: ModuleViewProps) {
  const { riderProfile } = store;
  const { mobility } = riderProfile;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importMode, setImportMode] = useState<'replace' | 'merge'>('replace');
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pastedJson, setPastedJson] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);

  const activeTarget =
    store.gymBikeTargets.find((t) => t.id === store.activeMirrorTargetId) ??
    store.gymBikeTargets[0];

  const updateProfileField = <K extends keyof typeof riderProfile>(
    key: K,
    val: (typeof riderProfile)[K]
  ): void => {
    onUpdateStore((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      riderProfile: {
        ...prev.riderProfile,
        [key]: val,
      },
    }));
  };

  const handleExportBackup = (): void => {
    const json = exportStoreJson(store);
    const filename = `velokinetics-backup-${new Date().toISOString().slice(0, 10)}.json`;
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    onNotify('Exported backup JSON successfully.', 'success');
  };

  const applyImportJson = (rawText: string): void => {
    const result = importStoreJson(rawText, store, importMode);
    if (!result.ok) {
      setImportError(result.error);
      onNotify(result.error, 'error');
      return;
    }
    setImportError(null);
    onUpdateStore(() => result.store);
    setPastedJson('');
    setShowPasteBox(false);
    onNotify(
      `Backup imported (${importMode === 'replace' ? 'Replaced' : 'Merged'}).`,
      'success'
    );
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      applyImportJson(text);
    } catch {
      const msg = 'Unable to read selected JSON file.';
      setImportError(msg);
      onNotify(msg, 'error');
    }
  };

  const handleConfirmReset = (): void => {
    onUpdateStore(() => createDefaultStore());
    setConfirmingReset(false);
    setImportError(null);
    onNotify('All data reset to defaults.', 'info');
  };

  const mobilityDomains = [
    {
      label: 'Hamstring (30%)',
      score: mobility.hamstringScore,
      angleDeg: mobility.drills?.hamstring?.angleDeg,
    },
    {
      label: 'Hip Flexion (30%)',
      score: mobility.hipFlexionScore,
      angleDeg: mobility.drills?.hipFlexion?.angleDeg,
    },
    {
      label: 'Ankle Dorsiflexion (20%)',
      score: mobility.ankleDorsiScore,
      angleDeg: mobility.drills?.ankleDorsiflexion?.angleDeg,
    },
    {
      label: 'Thoracic / Shoulder (20%)',
      score: mobility.thoracicShoulderScore,
      angleDeg: mobility.drills?.thoracicShoulder?.angleDeg,
    },
  ];

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-extrabold tracking-tight text-[#F8FAFC]">
          Rider Profile &amp; Data Lab
        </h1>
        <p className="text-sm text-[#94A3B8]">
          Anthropometrics, cycling mobility, and local JSON backup.
        </p>
      </div>

      {/* Card 1: Rider Anthropometrics & Bike Setup */}
      <section className="bg-[#121821] border border-[#1A2332] rounded-2xl p-4 sm:p-5 space-y-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-[#F8FAFC]">
            Rider Anthropometrics &amp; Bike Setup
          </h2>
          <span className="text-xs font-mono-num text-[#94A3B8]">
            System Mass: {(riderProfile.bodyWeightKg + riderProfile.bikeWeightKg).toFixed(1)} kg
          </span>
        </div>

        {/* Rider Name */}
        <div className="flex flex-col gap-1.5">
          <label htmlFor="rider-name" className="text-xs font-medium text-[#94A3B8] tracking-wide">
            Rider Name
          </label>
          <input
            id="rider-name"
            type="text"
            maxLength={48}
            value={riderProfile.name}
            onChange={(e) => updateProfileField('name', e.target.value)}
            placeholder="Rider"
            className="min-h-[44px] w-full rounded-xl bg-[#17202D] border border-[#263449] focus:border-[#38BDF8] focus:ring-1 focus:ring-[#38BDF8]/40 px-3 text-[#F8FAFC] text-base md:text-sm font-semibold outline-none transition-colors"
          />
        </div>

        {/* 5 Calibrated NumericInput Fields */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <NumericInput
            id="rider-height"
            label="Height"
            unit="cm"
            value={riderProfile.heightCm}
            onChange={(val) => updateProfileField('heightCm', val)}
            min={130}
            max={220}
            step={1}
            fallback={178}
          />
          <NumericInput
            id="rider-body-weight"
            label="Body Weight"
            unit="kg"
            value={riderProfile.bodyWeightKg}
            onChange={(val) => updateProfileField('bodyWeightKg', val)}
            min={35}
            max={160}
            step={0.5}
            decimals={1}
            fallback={72}
          />
          <NumericInput
            id="rider-bike-weight"
            label="Bike Weight"
            unit="kg"
            value={riderProfile.bikeWeightKg}
            onChange={(val) => updateProfileField('bikeWeightKg', val)}
            min={4}
            max={25}
            step={0.1}
            decimals={1}
            fallback={8}
          />
          <NumericInput
            id="rider-inseam"
            label="Inseam"
            unit="cm"
            value={riderProfile.inseamCm}
            onChange={(val) => updateProfileField('inseamCm', val)}
            min={55}
            max={115}
            step={0.5}
            decimals={1}
            fallback={83}
          />
          <NumericInput
            id="rider-shoulder-width"
            label="Shoulder Width"
            unit="cm"
            value={riderProfile.shoulderWidthCm}
            onChange={(val) => updateProfileField('shoulderWidthCm', val)}
            min={28}
            max={60}
            step={0.5}
            decimals={1}
            fallback={42}
          />
        </div>

        {/* Crank Length */}
        <div className="space-y-2">
          <span className="block text-xs font-medium text-[#94A3B8] tracking-wide">
            Crank Length (mm)
          </span>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {CRANK_PRESETS.map((crank) => {
              const active = riderProfile.crankLengthMm === crank;
              return (
                <button
                  key={crank}
                  type="button"
                  aria-pressed={active}
                  onClick={() => updateProfileField('crankLengthMm', crank)}
                  className={`min-h-[44px] rounded-xl font-mono-num text-sm font-semibold border transition-colors ${
                    active
                      ? 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/50'
                      : 'bg-[#17202D] text-[#CBD5E1] border-[#263449] hover:border-[#38BDF8]/40'
                  }`}
                >
                  {crank} mm
                </button>
              );
            })}
            <NumericInput
              id="rider-crank-custom"
              ariaLabel="Custom crank length in millimeters"
              unit="mm"
              value={riderProfile.crankLengthMm}
              onChange={(val) => updateProfileField('crankLengthMm', val)}
              min={150}
              max={185}
              step={0.5}
              decimals={1}
              fallback={170}
              className="col-span-2 sm:col-span-1"
            />
          </div>
        </div>

        {/* Bike Type & Fit Goal */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <span className="block text-xs font-medium text-[#94A3B8] tracking-wide">
              Preferred Bike Type
            </span>
            <div className="grid grid-cols-3 gap-2">
              {BIKE_TYPE_OPTIONS.map((opt) => {
                const active = riderProfile.preferredBikeType === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => updateProfileField('preferredBikeType', opt.value)}
                    className={`min-h-[44px] rounded-xl text-sm font-semibold border transition-colors ${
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

          <div className="space-y-2">
            <span className="block text-xs font-medium text-[#94A3B8] tracking-wide">
              Fit Goal
            </span>
            <div className="grid grid-cols-3 gap-2">
              {FIT_GOAL_OPTIONS.map((opt) => {
                const active = riderProfile.fitGoal === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => updateProfileField('fitGoal', opt.value)}
                    className={`min-h-[44px] rounded-xl text-sm font-semibold border transition-colors ${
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
      </section>

      {/* Card 2: Cycling Mobility Profile */}
      <section className="bg-[#121821] border border-[#1A2332] rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex items-start sm:items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            <Activity className="w-5 h-5 text-[#38BDF8]" aria-hidden="true" />
            <h2 className="text-base font-bold text-[#F8FAFC]">Cycling Mobility Profile</h2>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono-num text-2xl font-extrabold text-[#F8FAFC]">
              {mobility.overallScore}
              <span className="text-sm font-medium text-[#94A3B8]">/100</span>
            </span>
            <span
              className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border capitalize ${tierBadgeStyle(
                mobility.tier
              )}`}
            >
              {mobility.tier}
            </span>
            <span
              className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
                mobility.source === 'gym_assessment'
                  ? 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/35'
                  : 'bg-[#17202D] text-[#94A3B8] border-[#263449]'
              }`}
            >
              {mobility.source === 'gym_assessment' ? 'Gym Assessment' : 'Manual'}
            </span>
          </div>
        </div>

        {/* 4 Domain Progress Bars */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {mobilityDomains.map((domain) => (
            <div
              key={domain.label}
              className="rounded-xl bg-[#17202D]/80 border border-[#1A2332] p-3 space-y-2"
            >
              <div className="flex items-center justify-between text-xs gap-2">
                <span className="font-semibold text-[#CBD5E1]">{domain.label}</span>
                <span className="font-mono-num font-bold text-[#F8FAFC]">
                  {domain.score}/100
                  {domain.angleDeg !== undefined ? ` · ${domain.angleDeg}°` : ''}
                </span>
              </div>
              <div className="h-2 rounded-full bg-[#0B0F14] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-150 ${scoreBarColor(
                    domain.score
                  )}`}
                  style={{ width: `${Math.max(0, Math.min(100, domain.score))}%` }}
                />
              </div>
            </div>
          ))}
        </div>

        {/* Manual Quick-Adjust Slider */}
        <div className="rounded-xl bg-[#17202D]/60 border border-[#1A2332] p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <label htmlFor="manual-mobility-slider" className="font-semibold text-[#CBD5E1]">
              Manual Mobility Quick-Adjust
            </label>
            <span className="font-mono-num text-[#38BDF8] font-bold">
              {mobility.overallScore} / 100
            </span>
          </div>
          <input
            id="manual-mobility-slider"
            type="range"
            min={0}
            max={100}
            step={1}
            value={mobility.overallScore}
            aria-label="Manual overall mobility score"
            onChange={(e) => {
              const nextVal = Number(e.target.value);
              onUpdateStore((prev) => setManualMobility(prev, nextVal));
            }}
            className="lab-slider w-full"
          />
          <div className="flex justify-between text-[11px] font-mono-num text-[#94A3B8]">
            <span>0 Limited</span>
            <span>50 Moderate</span>
            <span>75+ High</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onNavigateTab('gym', { subMode: 'mobility' })}
          className="min-h-[44px] w-full sm:w-auto px-4 rounded-xl bg-[#17202D] hover:bg-[#1E2A3B] border border-[#263449] text-sm font-semibold text-[#38BDF8] inline-flex items-center justify-center gap-2 transition-colors"
        >
          <Dumbbell className="w-4 h-4" aria-hidden="true" />
          <span>Run Mobility Drills in Gym</span>
        </button>
      </section>

      {/* Card 3: Saved Data & Sessions Overview */}
      <section className="bg-[#121821] border border-[#1A2332] rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-base font-bold text-[#F8FAFC]">Saved Data &amp; Sessions</h2>
          {activeTarget ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-[#38BDF8]/10 text-[#38BDF8] border border-[#38BDF8]/30">
              <Target className="w-3.5 h-3.5" aria-hidden="true" />
              Active Mirror Target: {activeTarget.label}
            </span>
          ) : null}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { label: 'Gym Workouts', count: store.gymWorkouts.length },
            { label: 'Bike Fit Sessions', count: store.bikeFitSessions.length },
            { label: 'Aero Baselines', count: store.aeroBaselines.length },
            { label: 'Mirror Profiles', count: store.gymBikeTargets.length },
          ].map((tile) => (
            <div
              key={tile.label}
              className="rounded-xl bg-[#17202D]/80 border border-[#1A2332] p-3.5 flex flex-col gap-1"
            >
              <span className="text-xs text-[#94A3B8]">{tile.label}</span>
              <span className="font-mono-num text-2xl font-extrabold text-[#F8FAFC]">
                {tile.count}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Card 4: JSON Backup, Restore & Reset */}
      <section className="bg-[#121821] border border-[#1A2332] rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-2">
          <FileJson className="w-5 h-5 text-[#38BDF8]" aria-hidden="true" />
          <h2 className="text-base font-bold text-[#F8FAFC]">JSON Backup, Restore &amp; Reset</h2>
        </div>

        {/* Export & Mode Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleExportBackup}
            className="min-h-[44px] px-4 rounded-xl bg-[#38BDF8] hover:bg-[#0EA5E9] text-[#0B0F14] font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>Export JSON Backup</span>
          </button>

          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-[#94A3B8]">Import Mode:</span>
            <div className="inline-flex rounded-xl bg-[#17202D] p-1 border border-[#263449]">
              <button
                type="button"
                aria-pressed={importMode === 'replace'}
                onClick={() => setImportMode('replace')}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                  importMode === 'replace'
                    ? 'bg-[#38BDF8]/20 text-[#38BDF8]'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                Replace All
              </button>
              <button
                type="button"
                aria-pressed={importMode === 'merge'}
                onClick={() => setImportMode('merge')}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                  importMode === 'merge'
                    ? 'bg-[#38BDF8]/20 text-[#38BDF8]'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                Merge
              </button>
            </div>
          </div>
        </div>

        <p className="text-xs text-[#94A3B8]">
          {importMode === 'replace'
            ? 'Replace All overwrites your local profile and saved sessions with the imported backup.'
            : 'Merge combines incoming workouts, bike fits, aero baselines, and targets by ID without wiping existing records.'}
        </p>

        {/* Import File & Paste Controls */}
        <div className="flex flex-wrap gap-2.5">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleFileChange}
            className="sr-only"
            aria-label="Import backup JSON file"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[44px] px-4 rounded-xl bg-[#17202D] hover:bg-[#1E2A3B] border border-[#263449] text-sm font-semibold text-[#F8FAFC] inline-flex items-center gap-2 transition-colors"
          >
            <Upload className="w-4 h-4 text-[#38BDF8]" aria-hidden="true" />
            <span>Import JSON File</span>
          </button>

          <button
            type="button"
            onClick={() => setShowPasteBox((v) => !v)}
            className="min-h-[44px] px-4 rounded-xl bg-[#17202D] hover:bg-[#1E2A3B] border border-[#263449] text-sm font-semibold text-[#CBD5E1] inline-flex items-center gap-2 transition-colors"
          >
            <span>{showPasteBox ? 'Hide Paste JSON' : 'Paste JSON Backup'}</span>
          </button>
        </div>

        {showPasteBox ? (
          <div className="space-y-2.5 rounded-xl bg-[#0B0F14]/70 border border-[#263449] p-3.5">
            <label htmlFor="paste-backup-json" className="block text-xs font-medium text-[#94A3B8]">
              Paste exported VeloKinetics JSON
            </label>
            <textarea
              id="paste-backup-json"
              aria-label="Paste backup JSON"
              rows={5}
              value={pastedJson}
              onChange={(e) => setPastedJson(e.target.value)}
              placeholder='{"app":"VeloKinetics","schemaVersion":1,...}'
              className="w-full rounded-xl bg-[#17202D] border border-[#263449] focus:border-[#38BDF8] p-3 text-[#F8FAFC] font-mono-num text-xs outline-none"
            />
            <button
              type="button"
              onClick={() => applyImportJson(pastedJson)}
              className="min-h-[44px] px-4 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-[#0B0F14] font-bold text-sm transition-colors"
            >
              Import Pasted JSON
            </button>
          </div>
        ) : null}

        {importError ? (
          <div
            role="alert"
            className="rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/40 px-3.5 py-2.5 text-sm text-[#FCA5A5] flex items-center gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 text-[#EF4444]" aria-hidden="true" />
            <span>{importError}</span>
          </div>
        ) : null}

        {/* Two-Step Inline Reset Confirmation */}
        <div className="pt-3 border-t border-[#1A2332]">
          {!confirmingReset ? (
            <button
              type="button"
              onClick={() => setConfirmingReset(true)}
              className="min-h-[44px] px-4 rounded-xl bg-[#EF4444]/10 hover:bg-[#EF4444]/20 border border-[#EF4444]/35 text-sm font-semibold text-[#FCA5A5] inline-flex items-center gap-2 transition-colors"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              <span>Reset to Defaults</span>
            </button>
          ) : (
            <div className="rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/40 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-sm text-[#FECACA] font-medium">
                Reset rider profile, workouts, fits, and baselines to factory defaults?
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleConfirmReset}
                  className="min-h-[44px] px-4 rounded-xl bg-[#EF4444] hover:bg-[#DC2626] text-white font-bold text-sm transition-colors"
                >
                  Confirm Reset
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingReset(false)}
                  className="min-h-[44px] px-4 rounded-xl bg-[#17202D] hover:bg-[#1E2A3B] border border-[#263449] text-[#CBD5E1] font-semibold text-sm transition-colors"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
