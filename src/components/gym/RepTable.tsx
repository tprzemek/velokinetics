import { Fragment } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { HealthStatus, RepSummary } from '../../types/biomechanics';
import { mean } from '../../engine/geometry';

export interface RepTableProps {
  reps: readonly RepSummary[];
  primaryAngleLabel?: string;
  activeRepNumber?: number | null;
  onSelectRep?: (rep: RepSummary) => void;
  className?: string;
}

function scorePillClasses(status: HealthStatus): string {
  if (status === 'green') {
    return 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/40';
  }
  if (status === 'yellow') {
    return 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/40';
  }
  return 'bg-[#EF4444]/15 text-[#EF4444] border-[#EF4444]/40';
}

function driftColorClass(driftCm: number): string {
  if (driftCm <= 5) return 'text-[#22C55E]';
  if (driftCm <= 8) return 'text-[#F59E0B]';
  return 'text-[#EF4444]';
}

export function RepTable({
  reps,
  primaryAngleLabel = 'Angle',
  activeRepNumber = null,
  onSelectRep,
  className = '',
}: RepTableProps) {
  const avgScore = reps.length > 0 ? Math.round(mean(reps.map((r) => r.score))) : 0;
  const avgEcc = reps.length > 0 ? mean(reps.map((r) => r.eccentricSec)) : 0;
  const avgCon = reps.length > 0 ? mean(reps.map((r) => r.concentricSec)) : 0;
  const avgRom = reps.length > 0 ? mean(reps.map((r) => r.romCm)) : 0;
  const avgMcv = reps.length > 0 ? mean(reps.map((r) => r.meanConcentricVelocityMs)) : 0;
  const maxPcv = reps.length > 0 ? Math.max(...reps.map((r) => r.peakConcentricVelocityMs)) : 0;
  const maxPower = reps.length > 0 ? Math.max(...reps.map((r) => r.peakPowerW)) : 0;
  const avgBot = reps.length > 0 ? Math.round(mean(reps.map((r) => r.primaryAngleBottomDeg))) : 0;
  const avgDrift = reps.length > 0 ? mean(reps.map((r) => r.maxPlumbDriftCm)) : 0;

  return (
    <div
      className={`rounded-2xl border border-[#1A2332] bg-[#121821] overflow-hidden min-w-0 ${className}`}
      data-testid="rep-table"
    >
      <div className="px-4 py-3 border-b border-[#1A2332] flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-[#F8FAFC]">Rep-by-Rep Breakdown</h3>
        <span className="text-xs font-mono-num text-[#94A3B8]">
          {reps.length} {reps.length === 1 ? 'rep' : 'reps'}
          {onSelectRep && reps.length > 0 ? ' · Tap row to seek' : ''}
        </span>
      </div>

      {reps.length === 0 ? (
        <div className="px-4 py-6 text-center text-xs text-[#94A3B8]">
          Complete repetitions in Live, Demo, or Video mode to populate per-rep telemetry.
        </div>
      ) : (
        <div className="w-full overflow-x-auto">
          <table className="w-full min-w-[640px] text-left border-collapse font-mono-num text-xs">
            <thead>
              <tr className="bg-[#17202D] text-[#94A3B8] border-b border-[#1A2332]">
                <th className="py-2.5 px-3 font-semibold">Rep</th>
                <th className="py-2.5 px-2.5 font-semibold">Score</th>
                <th className="py-2.5 px-2.5 font-semibold">Tempo</th>
                <th className="py-2.5 px-2.5 font-semibold">ROM</th>
                <th className="py-2.5 px-2.5 font-semibold">MCV</th>
                <th className="py-2.5 px-2.5 font-semibold">PCV</th>
                <th className="py-2.5 px-2.5 font-semibold">Power</th>
                <th className="py-2.5 px-2.5 font-semibold">{primaryAngleLabel}</th>
                <th className="py-2.5 px-3 font-semibold">Drift</th>
              </tr>
            </thead>
            <tbody>
              {reps.map((rep) => {
                const isActive = activeRepNumber === rep.repNumber;
                return (
                  <Fragment key={rep.repNumber}>
                    <tr
                      tabIndex={onSelectRep ? 0 : undefined}
                      onClick={onSelectRep ? () => onSelectRep(rep) : undefined}
                      onKeyDown={
                        onSelectRep
                          ? (e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                onSelectRep(rep);
                              }
                            }
                          : undefined
                      }
                      className={`border-b border-[#1A2332]/80 transition-colors ${
                        onSelectRep
                          ? 'cursor-pointer hover:bg-[#17202D]/90 focus:outline-none focus:bg-[#17202D]'
                          : ''
                      } ${isActive ? 'bg-[#38BDF8]/10' : ''}`}
                    >
                      <td className="py-2.5 px-3 font-bold text-[#F8FAFC]">#{rep.repNumber}</td>
                      <td className="py-2.5 px-2.5">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border ${scorePillClasses(rep.status)}`}
                        >
                          {rep.score}/100
                        </span>
                      </td>
                      <td className="py-2.5 px-2.5 text-[#CBD5E1]">
                        ↓{rep.eccentricSec.toFixed(1)}s / ↑{rep.concentricSec.toFixed(1)}s
                      </td>
                      <td className="py-2.5 px-2.5 text-[#CBD5E1]">{rep.romCm.toFixed(1)} cm</td>
                      <td className="py-2.5 px-2.5 text-[#38BDF8] font-bold">
                        {rep.meanConcentricVelocityMs.toFixed(2)} m/s
                      </td>
                      <td className="py-2.5 px-2.5 text-[#CBD5E1]">
                        {rep.peakConcentricVelocityMs.toFixed(2)} m/s
                      </td>
                      <td className="py-2.5 px-2.5">
                        <span className="text-[#22C55E] font-bold">{Math.round(rep.meanPowerW)} W</span>
                        <span className="block text-[10px] text-[#94A3B8]">
                          pk {Math.round(rep.peakPowerW)} W
                        </span>
                      </td>
                      <td
                        className={`py-2.5 px-2.5 font-semibold ${
                          rep.status === 'red'
                            ? 'text-[#EF4444]'
                            : rep.status === 'yellow'
                              ? 'text-[#F59E0B]'
                              : 'text-[#22C55E]'
                        }`}
                      >
                        {Math.round(rep.primaryAngleBottomDeg)}° → {Math.round(rep.primaryAngleTopDeg)}°
                      </td>
                      <td className={`py-2.5 px-3 font-semibold ${driftColorClass(rep.maxPlumbDriftCm)}`}>
                        {rep.maxPlumbDriftCm.toFixed(1)} cm
                      </td>
                    </tr>
                    {rep.faults.length > 0 ? (
                      <tr className="bg-[#EF4444]/8 border-b border-[#1A2332]/80">
                        <td colSpan={9} className="px-3 py-1.5">
                          <div className="flex items-center flex-wrap gap-1.5 text-[11px] text-[#FCA5A5] font-sans">
                            <AlertTriangle className="w-3.5 h-3.5 text-[#EF4444] shrink-0" />
                            {rep.faults.map((f, idx) => (
                              <span
                                key={`${rep.repNumber}-f-${idx}`}
                                className="px-2 py-0.5 rounded-md bg-[#EF4444]/15 border border-[#EF4444]/35"
                              >
                                {f}
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-[#17202D] text-[#F8FAFC] font-bold border-t border-[#263449]">
                <td className="py-2.5 px-3">AVG/BEST</td>
                <td className="py-2.5 px-2.5">{avgScore}/100</td>
                <td className="py-2.5 px-2.5">
                  ↓{avgEcc.toFixed(1)}s / ↑{avgCon.toFixed(1)}s
                </td>
                <td className="py-2.5 px-2.5">{avgRom.toFixed(1)} cm</td>
                <td className="py-2.5 px-2.5 text-[#38BDF8]">{avgMcv.toFixed(2)} m/s</td>
                <td className="py-2.5 px-2.5">{maxPcv.toFixed(2)} m/s</td>
                <td className="py-2.5 px-2.5 text-[#22C55E]">{Math.round(maxPower)} W pk</td>
                <td className="py-2.5 px-2.5">{avgBot}° bot</td>
                <td className="py-2.5 px-3">{avgDrift.toFixed(1)} cm</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
