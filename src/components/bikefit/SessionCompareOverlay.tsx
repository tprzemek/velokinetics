import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Columns2, GitCompareArrows, Layers } from 'lucide-react';
import type { BikeFitSession } from '../../types/biomechanics';
import {
  compareBikeFitSessions,
  type ComparisonTrend,
} from '../../engine/bikeFitRecommendations';
import { clamp } from '../../engine/geometry';
import { renderCompareOverlayCanvas } from './FitCanvasRenderer';

export interface SessionCompareOverlayProps {
  sessions: BikeFitSession[];
  currentLiveSession: BikeFitSession;
}

const LIVE_SESSION_ID = '__current_live__';

function trendBadge(trend: ComparisonTrend): { label: string; classes: string } {
  switch (trend) {
    case 'moved_into_range':
      return {
        label: 'In Range ✓',
        classes: 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/35',
      };
    case 'improved':
      return {
        label: 'Improved',
        classes: 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/35',
      };
    case 'moved_out_of_range':
      return {
        label: 'Out of Range',
        classes: 'bg-[#EF4444]/15 text-[#EF4444] border-[#EF4444]/35',
      };
    case 'worsened':
      return {
        label: 'Worsened',
        classes: 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/35',
      };
    case 'unchanged':
      return {
        label: 'Unchanged',
        classes: 'bg-[#17202D] text-[#94A3B8] border-[#263449]',
      };
  }
}

export function SessionCompareOverlay({
  sessions,
  currentLiveSession,
}: SessionCompareOverlayProps) {
  const options = useMemo<BikeFitSession[]>(() => {
    const sorted = [...sessions].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return [
      {
        ...currentLiveSession,
        id: LIVE_SESSION_ID,
        name: `Current Live (${currentLiveSession.name})`,
      },
      ...sorted,
    ];
  }, [sessions, currentLiveSession]);

  const [selectedAId, setSelectedAId] = useState<string>('');
  const [selectedBId, setSelectedBId] = useState<string>('');
  const [mode, setMode] = useState<'fader' | 'split'>('fader');
  const [phase, setPhase] = useState<'tdc' | 'front3' | 'bdc'>('bdc');
  const [sliderPct, setSliderPct] = useState<number>(50);

  // Resolve defaults cleanly during render without synchronous setState in useEffect
  const resolvedA = useMemo(() => {
    const explicit = options.find((o) => o.id === selectedAId);
    if (explicit) return explicit;
    if (sessions.length >= 2) {
      // Older of the two most recent saved sessions as Before
      return options[2];
    }
    if (sessions.length === 1) {
      return options[1];
    }
    return options[0];
  }, [options, selectedAId, sessions.length]);

  const resolvedB = useMemo(() => {
    const explicit = options.find((o) => o.id === selectedBId);
    if (explicit) return explicit;
    if (sessions.length >= 2) {
      // Newer of the two most recent saved sessions as After
      return options[1];
    }
    return options[0];
  }, [options, selectedBId, sessions.length]);

  const comparison = useMemo(
    () => compareBikeFitSessions(resolvedA, resolvedB),
    [resolvedA, resolvedB]
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef(false);
  const imgARef = useRef<HTMLImageElement | null>(null);
  const imgBRef = useRef<HTMLImageElement | null>(null);
  const [imageVersion, setImageVersion] = useState(0);

  // Decode optional base64 keyframe thumbnails ONLY when their data URLs change
  useEffect(() => {
    let cancelled = false;
    imgARef.current = null;
    imgBRef.current = null;

    if (resolvedA.keyframeDataUrl) {
      const imgA = new Image();
      imgA.onload = () => {
        if (cancelled) return;
        imgARef.current = imgA;
        setImageVersion((v) => v + 1);
      };
      imgA.src = resolvedA.keyframeDataUrl;
    }

    if (resolvedB.keyframeDataUrl) {
      const imgB = new Image();
      imgB.onload = () => {
        if (cancelled) return;
        imgBRef.current = imgB;
        setImageVersion((v) => v + 1);
      };
      imgB.src = resolvedB.keyframeDataUrl;
    }

    return () => {
      cancelled = true;
    };
  }, [resolvedA.keyframeDataUrl, resolvedB.keyframeDataUrl]);

  // Render Before/After overlay canvas smoothly at 60 Hz using cached decoded images
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const draw = (): void => {
      const rect = canvas.getBoundingClientRect();
      const cssW = Math.max(320, Math.round(rect.width || 640));
      const cssH = Math.max(180, Math.round(rect.height || 360));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.save();
      ctx.scale(dpr, dpr);
      renderCompareOverlayCanvas({
        ctx,
        width: cssW,
        height: cssH,
        sessionA: resolvedA,
        sessionB: resolvedB,
        phase,
        mode,
        sliderPct,
        imageA: imgARef.current,
        imageB: imgBRef.current,
      });
      ctx.restore();
    };

    draw();

    const onResize = (): void => draw();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, [resolvedA, resolvedB, phase, mode, sliderPct, imageVersion]);

  const updateSplitFromPointer = (e: PointerEvent<HTMLCanvasElement>): void => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = clamp(((e.clientX - rect.left) / rect.width) * 100, 0, 100);
    setSliderPct(Math.round(pct));
  };

  return (
    <section
      id="bikefit-compare"
      tabIndex={-1}
      data-testid="bf-compare-panel"
      className="bg-[#121821] border border-[#1A2332] rounded-2xl p-4 sm:p-5 space-y-4 min-w-0 outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]/50"
    >
      <div data-testid="bikefit-session-compare" className="space-y-4 min-w-0">
      {/* Header */}
      <div className="flex items-start sm:items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#F59E0B]/15 border border-[#F59E0B]/35 flex items-center justify-center shrink-0">
            <GitCompareArrows className="w-4 h-4 text-[#F59E0B]" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-bold text-[#F8FAFC] leading-tight">
              Before / After Session Compare
            </h2>
            <p className="text-xs text-[#94A3B8]">
              Aligned on Bottom Bracket · Opacity Fader &amp; Vertical Split Wipe
            </p>
          </div>
        </div>

        <span
          className={`font-mono-num text-xs font-bold px-2.5 py-1 rounded-full border ${
            comparison.scoreDelta > 0
              ? 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/35'
              : comparison.scoreDelta < 0
                ? 'bg-[#EF4444]/15 text-[#EF4444] border-[#EF4444]/35'
                : 'bg-[#17202D] text-[#94A3B8] border-[#263449]'
          }`}
        >
          Score Δ {comparison.scoreDelta > 0 ? `+${comparison.scoreDelta}` : comparison.scoreDelta}{' '}
          pts
        </span>
      </div>

      {/* Session Selectors */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="space-y-1.5 min-w-0">
          <span className="text-xs font-semibold text-[#F59E0B]">Session A (Before)</span>
          <select
            value={resolvedA.id}
            data-testid="bikefit-compare-select-a"
            onChange={(e) => setSelectedAId(e.target.value)}
            className="min-h-[44px] w-full rounded-xl bg-[#17202D] border border-[#263449] focus:border-[#F59E0B] px-3 text-sm text-[#F8FAFC] outline-none"
          >
            {options.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.name} ({opt.overallScore}/100)
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1.5 min-w-0">
          <span className="text-xs font-semibold text-[#38BDF8]">Session B (After)</span>
          <select
            value={resolvedB.id}
            data-testid="bikefit-compare-select-b"
            onChange={(e) => setSelectedBId(e.target.value)}
            className="min-h-[44px] w-full rounded-xl bg-[#17202D] border border-[#263449] focus:border-[#38BDF8] px-3 text-sm text-[#F8FAFC] outline-none"
          >
            {options.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.name} ({opt.overallScore}/100)
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Mode & Phase Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl border border-[#263449] overflow-hidden">
          <button
            type="button"
            aria-pressed={mode === 'fader'}
            data-testid="bikefit-compare-mode-fader"
            onClick={() => setMode('fader')}
            className={`min-h-[44px] px-3 text-xs font-semibold inline-flex items-center gap-1.5 ${
              mode === 'fader'
                ? 'bg-[#38BDF8]/15 text-[#38BDF8]'
                : 'bg-[#17202D] text-[#94A3B8]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Opacity Fader</span>
          </button>
          <button
            type="button"
            aria-pressed={mode === 'split'}
            data-testid="bikefit-compare-mode-split"
            onClick={() => setMode('split')}
            className={`min-h-[44px] px-3 text-xs font-semibold inline-flex items-center gap-1.5 ${
              mode === 'split'
                ? 'bg-[#38BDF8]/15 text-[#38BDF8]'
                : 'bg-[#17202D] text-[#94A3B8]'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Split Wipe</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5" role="group" aria-label="Comparison keyframe phase">
          {(
            [
              { id: 'tdc' as const, label: 'TDC' },
              { id: 'front3' as const, label: "3 o'clock" },
              { id: 'bdc' as const, label: 'BDC' },
            ] as const
          ).map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={phase === p.id}
              data-testid={`bikefit-compare-phase-${p.id}`}
              onClick={() => setPhase(p.id)}
              className={`min-h-[44px] px-2.5 py-1 rounded-lg text-xs font-mono-num font-semibold border ${
                phase === p.id
                  ? 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/50'
                  : 'bg-[#17202D] text-[#94A3B8] border-[#263449]'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Interactive Comparison Canvas */}
      <div className="space-y-2">
        <div className="aspect-video w-full max-h-[380px] rounded-xl bg-[#0B0F14] border border-[#263449] relative overflow-hidden">
          <canvas
            ref={canvasRef}
            data-testid="bikefit-compare-canvas"
            onPointerDown={(e) => {
              if (mode !== 'split') return;
              draggingRef.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              updateSplitFromPointer(e);
            }}
            onPointerMove={(e) => {
              if (!draggingRef.current || mode !== 'split') return;
              updateSplitFromPointer(e);
            }}
            onPointerUp={() => {
              draggingRef.current = false;
            }}
            onPointerCancel={() => {
              draggingRef.current = false;
            }}
            className={`w-full h-full block ${mode === 'split' ? 'cursor-ew-resize touch-none' : ''}`}
          />
        </div>

        <div className="flex items-center gap-3">
          <span className="text-[11px] font-mono-num text-[#F59E0B] shrink-0">Before (A)</span>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={sliderPct}
            aria-label={mode === 'fader' ? 'Before/After opacity blend' : 'Before/After vertical split position'}
            data-testid="bikefit-compare-slider"
            onChange={(e) => setSliderPct(Number(e.target.value))}
            className="lab-slider flex-1"
          />
          <span className="text-[11px] font-mono-num text-[#38BDF8] shrink-0">
            After (B) · {sliderPct}%
          </span>
        </div>
      </div>

      {/* Angle Delta Table */}
      <div className="overflow-x-auto -mx-1 px-1">
        <table
          data-testid="bikefit-compare-table"
          className="w-full text-left border-collapse text-xs sm:text-sm"
        >
          <thead>
            <tr className="border-b border-[#1A2332] text-[11px] uppercase tracking-wider text-[#94A3B8]">
              <th className="py-2 pr-3 font-semibold">Metric</th>
              <th className="py-2 px-2 font-semibold text-right">Before</th>
              <th className="py-2 px-2 font-semibold text-right">After</th>
              <th className="py-2 px-2 font-semibold text-right">Delta (Δ)</th>
              <th className="py-2 pl-2 font-semibold text-right">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1A2332]/70">
            {comparison.rows.map((row) => {
              const badge = trendBadge(row.trend);
              const unit = row.unit === 'deg' ? '°' : ' mm';
              const deltaSign = row.delta > 0 ? '+' : '';
              return (
                <tr key={row.key} className="hover:bg-[#17202D]/40">
                  <td className="py-2.5 pr-3 font-medium text-[#F8FAFC] whitespace-nowrap">
                    {row.label}
                  </td>
                  <td className="py-2.5 px-2 font-mono-num text-right text-[#CBD5E1] whitespace-nowrap">
                    {row.beforeValue.toFixed(1)}
                    {unit}
                  </td>
                  <td className="py-2.5 px-2 font-mono-num text-right text-[#F8FAFC] font-semibold whitespace-nowrap">
                    {row.afterValue.toFixed(1)}
                    {unit}
                  </td>
                  <td className="py-2.5 px-2 font-mono-num text-right text-[#38BDF8] font-bold whitespace-nowrap">
                    {deltaSign}
                    {row.delta.toFixed(1)}
                    {unit}
                  </td>
                  <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${badge.classes}`}
                    >
                      {badge.label}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      </div>
    </section>
  );
}
