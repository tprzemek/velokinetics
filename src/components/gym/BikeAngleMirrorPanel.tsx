import { useState } from 'react';
import { Bike, CheckCircle2, Lock, Unlock } from 'lucide-react';
import type { BikeMirrorLiveState, GymBikeAngleProfile } from '../../types/biomechanics';
import { TargetRangeSlider } from '../common/TargetRangeSlider';

export interface BikeAngleMirrorPanelProps {
  profiles: readonly GymBikeAngleProfile[];
  activeProfile: GymBikeAngleProfile;
  onSelectProfile: (profileId: string) => void;
  liveState: BikeMirrorLiveState;
  lockGhostToMirror: boolean;
  onToggleLockGhost: (locked: boolean) => void;
  onNavigateToBikeFit: () => void;
}

function bikeTypeBadge(bikeType: GymBikeAngleProfile['bikeType']): string {
  if (bikeType === 'tt_tri') return 'TT / Tri';
  if (bikeType === 'gravel') return 'Gravel';
  return 'Road';
}

export function BikeAngleMirrorPanel({
  profiles,
  activeProfile,
  onSelectProfile,
  liveState,
  lockGhostToMirror,
  onToggleLockGhost,
  onNavigateToBikeFit,
}: BikeAngleMirrorPanelProps) {
  const [showAllTargets, setShowAllTargets] = useState(true);

  const matchColor =
    liveState.matchPct >= 85
      ? 'text-[#22C55E]'
      : liveState.matchPct >= 65
        ? 'text-[#F59E0B]'
        : 'text-[#EF4444]';

  const displayedMetrics = showAllTargets ? liveState.metrics : liveState.metrics.slice(0, 4);

  return (
    <div
      role="region"
      aria-label="Bike-Angle Mirror Target Angles"
      className="rounded-2xl bg-[#121821] border border-[#1A2332] p-4 space-y-3.5 min-w-0"
      data-testid="bike-angle-mirror-panel"
    >
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm font-bold text-[#F8FAFC]">Bike-Angle Mirror</h3>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#38BDF8]/15 text-[#38BDF8] border border-[#38BDF8]/35">
              {bikeTypeBadge(activeProfile.bikeType)}
            </span>
            {activeProfile.sourceSessionId ? (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#22C55E]/15 text-[#22C55E] border border-[#22C55E]/35">
                Synced from Bike Fit
              </span>
            ) : null}
          </div>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Match your saved cycling posture angles live in the gym.
          </p>
        </div>

        <button
          type="button"
          onClick={onNavigateToBikeFit}
          className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#17202D] hover:bg-[#1E2A3B] border border-[#263449] text-xs font-semibold text-[#38BDF8] inline-flex items-center gap-1.5 transition-colors"
        >
          <Bike className="w-3.5 h-3.5" />
          Open Dynamic Bike Fit
        </button>
      </div>

      {/* Profile Selector */}
      <div className="space-y-1.5">
        <label
          htmlFor="mirror-profile-select"
          className="block text-xs font-medium text-[#94A3B8]"
        >
          Active Bike Fit Target Profile
        </label>
        <select
          id="mirror-profile-select"
          aria-label="Active Bike Fit Target Profile"
          value={activeProfile.id}
          onChange={(e) => onSelectProfile(e.target.value)}
          className="w-full min-h-[44px] rounded-xl bg-[#17202D] border border-[#263449] px-3 text-sm font-semibold text-[#F8FAFC] outline-none focus:border-[#38BDF8]"
        >
          {profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label} ({bikeTypeBadge(p.bikeType)})
            </option>
          ))}
        </select>
      </div>

      {/* Hero Live Match & Hold Timer Strip */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-xl bg-[#0B0F14] border border-[#1A2332] p-3">
          <div className="text-[11px] uppercase tracking-wider text-[#94A3B8] font-semibold">
            Bike Match
          </div>
          <div className={`font-mono-num text-3xl font-extrabold mt-1 leading-none ${matchColor}`}>
            {liveState.matchPct}%
          </div>
        </div>

        <div className="rounded-xl bg-[#0B0F14] border border-[#1A2332] p-3">
          <div className="text-[11px] uppercase tracking-wider text-[#94A3B8] font-semibold">
            Zone Hold
          </div>
          <div className="flex items-center justify-between gap-1.5 mt-1">
            <span className="font-mono-num text-2xl font-extrabold text-[#F8FAFC] leading-none">
              {liveState.inZoneHoldSec.toFixed(1)}s
            </span>
            {liveState.allInZone ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#22C55E]/20 text-[#22C55E] border border-[#22C55E]/40">
                <CheckCircle2 className="w-3 h-3" />
                IN BIKE ZONE
              </span>
            ) : null}
          </div>
        </div>
      </div>

      {/* Ghost Lock Toggle */}
      <button
        type="button"
        aria-pressed={lockGhostToMirror}
        onClick={() => onToggleLockGhost(!lockGhostToMirror)}
        className={`w-full min-h-[44px] px-3.5 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition-colors ${
          lockGhostToMirror
            ? 'bg-[#38BDF8]/15 border-[#38BDF8]/50 text-[#38BDF8]'
            : 'bg-[#17202D] border-[#263449] text-[#CBD5E1]'
        }`}
      >
        {lockGhostToMirror ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
        {lockGhostToMirror
          ? 'Ghost Angle Guide: Locked to Bike Targets'
          : 'Ghost Angle Guide: Exercise Reference'}
      </button>

      {/* Live Match Gauges */}
      <div className="space-y-2.5" data-testid="mirror-gauges">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-[#CBD5E1]">Live Angle Match Gauges</span>
          <button
            type="button"
            onClick={() => setShowAllTargets((v) => !v)}
            className="text-[11px] font-semibold text-[#38BDF8] hover:underline"
          >
            {showAllTargets ? 'Show Core 4' : `Show All ${liveState.metrics.length}`}
          </button>
        </div>

        {displayedMetrics.map((metric) =>
          metric.currentDeg !== null ? (
            <TargetRangeSlider
              key={metric.key}
              label={`${metric.label} (${metric.target.min}–${metric.target.max}°)`}
              sublabel={metric.cue}
              value={metric.currentDeg}
              min={metric.target.min}
              max={metric.target.max}
              ideal={metric.target.ideal}
              unit="°"
              cautionMargin={6}
              inRangeLabel="IN ZONE"
              deltaText={
                metric.deltaDeg !== null && metric.deltaDeg !== 0
                  ? `${metric.deltaDeg > 0 ? '+' : ''}${metric.deltaDeg.toFixed(1)}°`
                  : undefined
              }
              compact
            />
          ) : (
            <div
              key={metric.key}
              className="rounded-xl bg-[#17202D]/60 border border-[#1A2332] px-3 py-2.5 flex items-center justify-between gap-2 text-xs text-[#94A3B8]"
            >
              <span className="font-semibold text-[#CBD5E1]">
                {metric.label} ({metric.target.min}–{metric.target.max}°)
              </span>
              <span className="font-mono-num">
                Joint occluded · Target {metric.target.min}–{metric.target.max}°
              </span>
            </div>
          )
        )}
      </div>
    </div>
  );
}
