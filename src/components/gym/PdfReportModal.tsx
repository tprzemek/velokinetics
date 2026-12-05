import { useEffect } from 'react';
import { CheckCircle2, Download, Printer, X, AlertTriangle } from 'lucide-react';
import type {
  GymBikeAngleProfile,
  RiderProfile,
  SavedGymWorkout,
} from '../../types/biomechanics';

export interface PdfReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  workout: SavedGymWorkout;
  riderProfile: RiderProfile;
  activeMirrorTarget?: GymBikeAngleProfile;
  keyframeImageDataUrl?: string | null;
  displacementChartDataUrl?: string | null;
  velocityPowerChartDataUrl?: string | null;
  angleChartDataUrl?: string | null;
  torsoShinChartDataUrl?: string | null;
  onDownloadPdf: () => Promise<void>;
  isGeneratingPdf?: boolean;
}

export function PdfReportModal({
  isOpen,
  onClose,
  workout,
  riderProfile,
  activeMirrorTarget,
  keyframeImageDataUrl,
  displacementChartDataUrl,
  velocityPowerChartDataUrl,
  angleChartDataUrl,
  torsoShinChartDataUrl,
  onDownloadPdf,
  isGeneratingPdf = false,
}: PdfReportModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const { summary, calibration, reps } = workout;
  const verdictTint =
    summary.verdictStatus === 'green'
      ? 'bg-emerald-50 border-emerald-500 text-emerald-900'
      : summary.verdictStatus === 'yellow'
        ? 'bg-amber-50 border-amber-500 text-amber-900'
        : 'bg-red-50 border-red-500 text-red-900';

  const verdictBadge =
    summary.verdictStatus === 'green'
      ? 'EXCELLENT'
      : summary.verdictStatus === 'yellow'
        ? 'SOLID — MINOR TWEAKS'
        : 'FORM PRIORITY';

  const mirrorLabel = workout.mirrorTargetLabel ?? activeMirrorTarget?.label;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Biomechanics Lab PDF Report Preview"
      className="fixed inset-0 z-50 bg-[#0B0F14]/88 backdrop-blur-sm flex flex-col items-center overflow-y-auto p-3 sm:p-6 print:static print:inset-auto print:bg-white print:p-0 print:overflow-visible"
      data-testid="pdf-report-modal"
    >
      {/* Sticky Top Action Bar (hidden when printing) */}
      <div className="no-print sticky top-0 z-10 w-full max-w-[820px] mb-3 rounded-2xl bg-[#121821] border border-[#263449] px-4 py-2.5 flex items-center justify-between gap-2 flex-wrap shadow-xl">
        <div className="text-sm font-bold text-[#F8FAFC]">
          Biomechanics Lab Report <span className="text-[#94A3B8] font-normal">(A4 · 3 Pages)</span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            disabled={isGeneratingPdf}
            onClick={() => void onDownloadPdf()}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#38BDF8] hover:bg-[#0EA5E9] text-[#0B0F14] font-bold text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            {isGeneratingPdf ? 'Generating...' : 'Download PDF'}
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#17202D] hover:bg-[#1E2A3B] border border-[#263449] text-[#F8FAFC] font-semibold text-xs inline-flex items-center gap-1.5"
          >
            <Printer className="w-4 h-4 text-[#38BDF8]" />
            Print
          </button>

          <button
            type="button"
            aria-label="Close report preview"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] rounded-xl bg-[#17202D] hover:bg-[#1E2A3B] border border-[#263449] text-[#CBD5E1] inline-flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Light-Mode A4 Sheet Container */}
      <div className="bg-white text-[#0F172A] max-w-[820px] w-full rounded-2xl shadow-2xl overflow-hidden print:shadow-none print:rounded-none print:max-w-none">
        {/* PAGE 1 */}
        <div className="p-6 sm:p-8 space-y-5 break-after-page">
          <div className="bg-[#0F172A] text-white rounded-xl p-4 flex items-start justify-between gap-4 flex-wrap">
            <div>
              <div className="text-lg font-extrabold tracking-wider text-[#38BDF8]">VELOKINETICS</div>
              <div className="text-xs text-slate-300">
                Cycling Biomechanics & Strength Lab Report
              </div>
              {mirrorLabel ? (
                <span className="inline-block mt-2 px-2 py-0.5 rounded-md bg-[#38BDF8]/20 text-[#7DD3FC] text-[11px] font-semibold">
                  Mirror: {mirrorLabel}
                </span>
              ) : null}
            </div>
            <div className="text-right">
              <div className="text-base font-bold">{workout.exerciseName}</div>
              <div className="text-xs text-slate-300 font-mono-num">
                {workout.recordedAt.slice(0, 16).replace('T', ' ')} UTC
              </div>
              <div className="text-xs text-slate-400 font-mono-num mt-0.5">
                {Math.round(calibration.heightCm)} cm · {Math.round(calibration.bodyWeightKg)} kg ·{' '}
                {Math.round(calibration.externalLoadKg)} kg load
              </div>
            </div>
          </div>

          {/* 6 KPI Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Overall Score
              </div>
              <div className="font-mono-num text-2xl font-extrabold text-slate-900 mt-0.5">
                {summary.overallScore}/100
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Completed Reps
              </div>
              <div className="font-mono-num text-2xl font-extrabold text-slate-900 mt-0.5">
                {summary.totalReps}
              </div>
              <div className="text-[11px] text-slate-500 font-mono-num">
                Avg {summary.avgRepTimeSec.toFixed(1)}s / rep
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Mean Velocity
              </div>
              <div className="font-mono-num text-2xl font-extrabold text-sky-600 mt-0.5">
                {summary.meanConcentricVelocityMs.toFixed(2)} m/s
              </div>
              <div className="text-[11px] text-slate-500 font-mono-num">
                Peak {summary.peakConcentricVelocityMs.toFixed(2)} m/s
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Peak Power
              </div>
              <div className="font-mono-num text-2xl font-extrabold text-emerald-600 mt-0.5">
                {Math.round(summary.peakPowerW)} W
              </div>
              <div className="text-[11px] text-slate-500 font-mono-num">
                Mean {Math.round(summary.meanPowerW)} W
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Velocity Loss
              </div>
              <div
                className={`font-mono-num text-2xl font-extrabold mt-0.5 ${
                  summary.velocityLossPct <= 20 ? 'text-emerald-600' : 'text-red-600'
                }`}
              >
                {summary.velocityLossPct.toFixed(1)}%
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Avg Tempo
              </div>
              <div className="font-mono-num text-lg font-extrabold text-slate-900 mt-1">
                ↓{summary.avgEccentricSec.toFixed(1)}s / ↑{summary.avgConcentricSec.toFixed(1)}s
              </div>
              <div className="text-[11px] text-slate-500 font-mono-num">
                Avg ROM {Math.round(summary.avgRomCm)} cm
              </div>
            </div>
          </div>

          {/* Verdict Banner */}
          <div className={`rounded-xl border-l-4 p-3.5 ${verdictTint}`}>
            <div className="text-xs font-extrabold uppercase tracking-wider">{verdictBadge}</div>
            <p className="text-sm mt-1 leading-snug">{summary.verdict}</p>
          </div>

          {/* Two-Column Coaching Analysis */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="rounded-xl border border-emerald-200 overflow-hidden">
              <div className="bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-800 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                What You Do Well
              </div>
              <ul className="p-3.5 space-y-1.5 text-xs text-slate-700">
                {summary.whatYouDoWell.map((item, idx) => (
                  <li key={idx} className="leading-snug">
                    • {item}
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl border border-amber-200 overflow-hidden">
              <div className="bg-amber-50 px-3.5 py-2 text-xs font-bold text-amber-800 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4" />
                What to Improve
              </div>
              <ul className="p-3.5 space-y-1.5 text-xs text-slate-700">
                {summary.whatToImprove.map((item, idx) => (
                  <li key={idx} className="leading-snug">
                    • {item}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Keyframe Snapshot */}
          <div className="rounded-xl border border-slate-200 overflow-hidden">
            <div className="bg-[#0F172A] px-3.5 py-2 text-xs font-bold text-white flex items-center justify-between">
              <span>ANNOTATED KEYFRAME SNAPSHOT</span>
              {workout.keyFrameSnapshot ? (
                <span className="font-mono-num text-[#38BDF8]">
                  t = {workout.keyFrameSnapshot.timestampSec.toFixed(2)}s
                </span>
              ) : null}
            </div>
            {keyframeImageDataUrl ? (
              <img
                src={keyframeImageDataUrl}
                alt="Annotated biomechanics keyframe"
                className="w-full h-auto max-h-[300px] object-contain bg-[#0B0F14]"
              />
            ) : (
              <div className="p-6 text-center text-xs text-slate-500 bg-slate-50">
                Vector skeleton snapshot included automatically in downloaded PDF.
              </div>
            )}
          </div>

          <div className="text-right text-[11px] text-slate-400 font-mono-num">Page 1 of 3</div>
        </div>

        {/* PAGE 2 */}
        <div className="p-6 sm:p-8 space-y-5 border-t border-slate-200 print:border-0 break-after-page">
          <div className="border-b-2 border-sky-500 pb-1.5 text-sm font-extrabold tracking-wide text-slate-900">
            REP-BY-REP TELEMETRY & LOAD DISPLACEMENT
          </div>

          <div className="w-full overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[580px] text-left border-collapse font-mono-num text-xs">
              <thead>
                <tr className="bg-[#0F172A] text-white">
                  <th className="py-2 px-2.5">Rep</th>
                  <th className="py-2 px-2">Score</th>
                  <th className="py-2 px-2">Tempo</th>
                  <th className="py-2 px-2">ROM</th>
                  <th className="py-2 px-2">MCV</th>
                  <th className="py-2 px-2">PCV</th>
                  <th className="py-2 px-2">Power</th>
                  <th className="py-2 px-2">Angle</th>
                  <th className="py-2 px-2.5">Drift</th>
                </tr>
              </thead>
              <tbody>
                {reps.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-4 text-center text-slate-500 font-sans">
                      No completed reps recorded.
                    </td>
                  </tr>
                ) : (
                  reps.map((r) => (
                    <tr key={r.repNumber} className="border-b border-slate-200 odd:bg-slate-50">
                      <td className="py-1.5 px-2.5 font-bold">#{r.repNumber}</td>
                      <td className="py-1.5 px-2 font-bold">{r.score}/100</td>
                      <td className="py-1.5 px-2">
                        ↓{r.eccentricSec.toFixed(1)}s / ↑{r.concentricSec.toFixed(1)}s
                      </td>
                      <td className="py-1.5 px-2">{r.romCm.toFixed(0)} cm</td>
                      <td className="py-1.5 px-2 text-sky-700 font-bold">
                        {r.meanConcentricVelocityMs.toFixed(2)}
                      </td>
                      <td className="py-1.5 px-2">{r.peakConcentricVelocityMs.toFixed(2)}</td>
                      <td className="py-1.5 px-2 text-emerald-700 font-bold">
                        {Math.round(r.meanPowerW)} W
                      </td>
                      <td className="py-1.5 px-2">
                        {Math.round(r.primaryAngleBottomDeg)}°→{Math.round(r.primaryAngleTopDeg)}°
                      </td>
                      <td className="py-1.5 px-2.5">{r.maxPlumbDriftCm.toFixed(1)} cm</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {displacementChartDataUrl ? (
            <img
              src={displacementChartDataUrl}
              alt="Vertical Load Displacement vs Time Chart"
              className="w-full h-auto rounded-xl border border-slate-200"
            />
          ) : null}

          {velocityPowerChartDataUrl ? (
            <img
              src={velocityPowerChartDataUrl}
              alt="Rep Velocity and Power Decay Chart"
              className="w-full h-auto rounded-xl border border-slate-200"
            />
          ) : null}

          <div className="text-right text-[11px] text-slate-400 font-mono-num">Page 2 of 3</div>
        </div>

        {/* PAGE 3 */}
        <div className="p-6 sm:p-8 space-y-5 border-t border-slate-200 print:border-0">
          <div className="border-b-2 border-sky-500 pb-1.5 text-sm font-extrabold tracking-wide text-slate-900">
            JOINT ANGLE TIME-SERIES & CYCLING TRANSFER
          </div>

          {angleChartDataUrl ? (
            <img
              src={angleChartDataUrl}
              alt="Hip and Knee Joint Angles vs Time"
              className="w-full h-auto rounded-xl border border-slate-200"
            />
          ) : null}

          {torsoShinChartDataUrl ? (
            <img
              src={torsoShinChartDataUrl}
              alt="Torso and Shin Stability Angles vs Time"
              className="w-full h-auto rounded-xl border border-slate-200"
            />
          ) : null}

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2 text-xs text-slate-700">
            <div className="font-bold text-slate-900">
              Cycling Transfer & Mobility Integration ({riderProfile.name})
            </div>
            <p>
              Mobility Score:{' '}
              <strong className="font-mono-num">
                {riderProfile.mobility.overallScore}/100 ({riderProfile.mobility.tier})
              </strong>{' '}
              — Hamstring {riderProfile.mobility.hamstringScore}, Hip Flexion{' '}
              {riderProfile.mobility.hipFlexionScore}, Ankle {riderProfile.mobility.ankleDorsiScore},
              Thoracic {riderProfile.mobility.thoracicShoulderScore}.
            </p>
            <p>
              Keep cycling strength sets at or below 20% Velocity Loss (current set:{' '}
              <strong className="font-mono-num">{summary.velocityLossPct.toFixed(1)}%</strong>) to
              build maximal pedal torque without unnecessary fatigue.
            </p>
          </div>

          <div className="text-right text-[11px] text-slate-400 font-mono-num">Page 3 of 3</div>
        </div>
      </div>
    </div>
  );
}
