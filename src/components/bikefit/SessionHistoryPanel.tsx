import { useState } from 'react';
import {
  ArrowRight,
  BookmarkCheck,
  Dumbbell,
  FolderOpen,
  GitCompareArrows,
  Save,
  Trash2,
} from 'lucide-react';
import type {
  BikeFitSession,
  BikeFitTargetRanges,
  BikeType,
  FitGoal,
} from '../../types/biomechanics';

export interface SessionHistoryPanelProps {
  sessions: BikeFitSession[];
  activeLoadedSessionId: string | null;
  defaultSessionName: string;
  targetRanges: BikeFitTargetRanges;
  lastSentMirrorTargetId: string | null;
  onSaveSession: (name: string) => void;
  onLoadSession: (session: BikeFitSession) => void;
  onDeleteSession: (sessionId: string) => void;
  onSendAnglesToGym: () => void;
  onOpenGymMirror: (mirrorTargetId: string) => void;
}

const BIKE_LABELS: Record<BikeType, string> = {
  road: 'Road',
  gravel: 'Gravel',
  tt_tri: 'TT / Tri',
};

const GOAL_LABELS: Record<FitGoal, string> = {
  comfort: 'Comfort',
  balanced: 'Balanced',
  performance_aero: 'Perf / Aero',
};

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function SessionHistoryPanel({
  sessions,
  activeLoadedSessionId,
  defaultSessionName,
  targetRanges,
  lastSentMirrorTargetId,
  onSaveSession,
  onLoadSession,
  onDeleteSession,
  onSendAnglesToGym,
  onOpenGymMirror,
}: SessionHistoryPanelProps) {
  const [nameInput, setNameInput] = useState('');

  const handleSave = (): void => {
    const finalName = nameInput.trim() || defaultSessionName;
    onSaveSession(finalName);
    setNameInput('');
  };

  const sortedSessions = [...sessions].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <section
      data-testid="bikefit-session-history"
      className="bg-[#121821] border border-[#1A2332] rounded-2xl p-4 sm:p-5 space-y-5 min-w-0"
    >
      {/* Cross-Module Gym Mirror Sync Card (BF-15) */}
      <div className="rounded-xl bg-gradient-to-br from-[#17202D] to-[#121821] border border-[#38BDF8]/35 p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#38BDF8]/15 border border-[#38BDF8]/40 flex items-center justify-center shrink-0">
              <Dumbbell className="w-4 h-4 text-[#38BDF8]" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[#F8FAFC]">
                Sync Bike Fit Angles to Gym Mirror Mode
              </h3>
              <p className="text-xs text-[#94A3B8]">
                Train hip hinge, squat, and mobility drills at your exact cycling joint ranges.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="bikefit-send-to-gym-btn"
              onClick={onSendAnglesToGym}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[#38BDF8] hover:bg-[#0EA5E9] text-[#0B0F14] text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 transition-colors"
            >
              <Dumbbell className="w-4 h-4" aria-hidden="true" />
              <span>Send Angles to Gym Mode</span>
            </button>

            {lastSentMirrorTargetId ? (
              <button
                type="button"
                data-testid="bikefit-open-gym-mirror-btn"
                onClick={() => onOpenGymMirror(lastSentMirrorTargetId)}
                className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#22C55E]/15 text-[#22C55E] border border-[#22C55E]/40 text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 hover:bg-[#22C55E]/25 transition-colors"
              >
                <span>Open in Gym Mirror</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>

        {/* Compact preview of exported target bands */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px] font-mono-num">
          <div className="rounded-lg bg-[#0B0F14]/70 border border-[#1A2332] px-2.5 py-1.5">
            <div className="text-[#94A3B8]">Closed Hip</div>
            <div className="text-[#F8FAFC] font-bold">
              {targetRanges.tdcClosedHipAngleDeg.min}–{targetRanges.tdcClosedHipAngleDeg.max}°
            </div>
          </div>
          <div className="rounded-lg bg-[#0B0F14]/70 border border-[#1A2332] px-2.5 py-1.5">
            <div className="text-[#94A3B8]">BDC Knee</div>
            <div className="text-[#F8FAFC] font-bold">
              {targetRanges.bdcKneeFlexionDeg.min}–{targetRanges.bdcKneeFlexionDeg.max}°
            </div>
          </div>
          <div className="rounded-lg bg-[#0B0F14]/70 border border-[#1A2332] px-2.5 py-1.5">
            <div className="text-[#94A3B8]">Back Angle</div>
            <div className="text-[#F8FAFC] font-bold">
              {targetRanges.backAngleDeg.min}–{targetRanges.backAngleDeg.max}°
            </div>
          </div>
          <div className="rounded-lg bg-[#0B0F14]/70 border border-[#1A2332] px-2.5 py-1.5">
            <div className="text-[#94A3B8]">Shoulder</div>
            <div className="text-[#F8FAFC] font-bold">
              {targetRanges.shoulderAngleDeg.min}–{targetRanges.shoulderAngleDeg.max}°
            </div>
          </div>
          <div className="rounded-lg bg-[#0B0F14]/70 border border-[#1A2332] px-2.5 py-1.5 col-span-2 sm:col-span-1">
            <div className="text-[#94A3B8]">Elbow</div>
            <div className="text-[#F8FAFC] font-bold">
              {targetRanges.elbowAngleDeg.min}–{targetRanges.elbowAngleDeg.max}°
            </div>
          </div>
        </div>
      </div>

      {/* Save Current Fit Session (BF-13) */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <BookmarkCheck className="w-4 h-4 text-[#22C55E]" aria-hidden="true" />
            <h2 className="text-base font-bold text-[#F8FAFC]">
              Saved Fit Sessions ({sessions.length})
            </h2>
          </div>

          <button
            type="button"
            data-testid="bf-compare-tab"
            onClick={() => {
              const target = document.getElementById('bikefit-compare');
              if (target) {
                target.scrollIntoView({ behavior: 'smooth', block: 'start' });
                target.focus({ preventScroll: true });
              }
            }}
            className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 text-[#F59E0B] border border-[#F59E0B]/40 text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
          >
            <GitCompareArrows className="w-4 h-4" aria-hidden="true" />
            <span>Compare Before/After</span>
          </button>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={nameInput}
            placeholder={defaultSessionName}
            aria-label="Fit session name"
            data-testid="bikefit-session-name-input"
            onChange={(e) => setNameInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSave();
            }}
            className="min-h-[44px] flex-1 min-w-0 rounded-xl bg-[#17202D] border border-[#263449] focus:border-[#38BDF8] focus:ring-1 focus:ring-[#38BDF8]/40 px-3.5 text-base md:text-sm text-[#F8FAFC] placeholder:text-[#64748B] outline-none"
          />
          <button
            type="button"
            data-testid="bikefit-save-session-btn"
            onClick={handleSave}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-[#0B0F14] text-sm font-bold inline-flex items-center justify-center gap-2 shrink-0 transition-colors"
          >
            <Save className="w-4 h-4" aria-hidden="true" />
            <span>Save Fit Session</span>
          </button>
        </div>
      </div>

      {/* Session List */}
      {sortedSessions.length === 0 ? (
        <div className="rounded-xl bg-[#0B0F14]/60 border border-dashed border-[#263449] p-4 text-center text-xs text-[#94A3B8]">
          No saved bike fit sessions yet. Save a baseline fit (e.g. &ldquo;Before Saddle
          Raise&rdquo;), adjust your bike or switch presets, and save a second session to compare
          Before/After overlays.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {sortedSessions.map((session) => {
            const isLoaded = activeLoadedSessionId === session.id;
            const scoreBadge =
              session.overallScore >= 80
                ? 'text-[#22C55E] bg-[#22C55E]/15 border-[#22C55E]/35'
                : session.overallScore >= 55
                  ? 'text-[#F59E0B] bg-[#F59E0B]/15 border-[#F59E0B]/35'
                  : 'text-[#EF4444] bg-[#EF4444]/15 border-[#EF4444]/35';

            return (
              <article
                key={session.id}
                data-testid={`bikefit-session-item-${session.id}`}
                className={`rounded-xl bg-[#17202D]/70 border p-3.5 flex flex-col justify-between gap-3 min-w-0 ${
                  isLoaded ? 'border-[#38BDF8]/60' : 'border-[#1A2332]'
                }`}
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-bold text-[#F8FAFC] truncate">{session.name}</h3>
                    <span
                      className={`font-mono-num text-xs font-bold px-2 py-0.5 rounded-full border shrink-0 ${scoreBadge}`}
                    >
                      {session.overallScore}/100
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-mono-num text-[#94A3B8]">
                    <span>{BIKE_LABELS[session.profile.bikeType]}</span>
                    <span>·</span>
                    <span>{GOAL_LABELS[session.profile.fitGoal]}</span>
                    <span>·</span>
                    <span>{session.profile.crankLengthMm} mm</span>
                    <span>·</span>
                    <span>{formatDate(session.createdAt)}</span>
                  </div>
                  <div className="flex flex-wrap gap-2 text-[11px] font-mono-num text-[#CBD5E1]">
                    <span>BDC {session.metrics.bdcKneeFlexionDeg.toFixed(1)}°</span>
                    <span>Hip {session.metrics.tdcClosedHipAngleDeg.toFixed(1)}°</span>
                    <span>Back {session.metrics.backAngleDeg.toFixed(1)}°</span>
                    <span>
                      KOPS {session.metrics.kopsOffsetMm >= 0 ? '+' : ''}
                      {session.metrics.kopsOffsetMm.toFixed(0)} mm
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onLoadSession(session)}
                    className="min-h-[44px] flex-1 px-3 py-1.5 rounded-lg bg-[#121821] hover:border-[#38BDF8]/50 text-[#F8FAFC] border border-[#263449] text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-[#38BDF8]" aria-hidden="true" />
                    <span>{isLoaded ? 'Loaded' : 'Load'}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${session.name}`}
                    onClick={() => onDeleteSession(session.id)}
                    className="min-h-[44px] px-3 py-1.5 rounded-lg bg-[#121821] hover:border-[#EF4444]/50 text-[#94A3B8] hover:text-[#EF4444] border border-[#263449] text-xs font-semibold inline-flex items-center justify-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
