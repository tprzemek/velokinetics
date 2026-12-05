import type { ChangeEvent, RefObject } from 'react';
import {
  AlertCircle,
  Camera,
  FlipHorizontal2,
  Pause,
  Play,
  Sliders,
  Square,
  SwitchCamera,
  Upload,
  Video,
  X,
} from 'lucide-react';
import type {
  BikeFitDemoPresetId,
  BikeFitMetrics,
  CaptureSource,
} from '../../types/biomechanics';
import type { BikeFitPhaseKey, FrontViewKneeResult } from '../../engine/bikeFitAnalyzer';
import {
  BIKE_FIT_DEMO_PRESETS,
  type FrontViewDemoVariant,
} from '../../engine/bikeFitDemo';
import type { CameraFacingMode } from '../../vision/cameraStream';
import { TargetRangeSlider } from '../common/TargetRangeSlider';
import type { FitOverlayToggles } from './FitCanvasRenderer';

export interface FitCaptureHudProps {
  captureSource: CaptureSource;
  onSelectSource: (source: CaptureSource) => void;
  demoPresetId: BikeFitDemoPresetId;
  onSelectDemoPreset: (presetId: BikeFitDemoPresetId) => void;
  frontVariant: FrontViewDemoVariant;
  onSelectFrontVariant: (variant: FrontViewDemoVariant) => void;
  isFrontView: boolean;
  onToggleCameraViewAxis: (isFront: boolean) => void;
  // Demo playback controls
  demoPlaying: boolean;
  onToggleDemoPlaying: () => void;
  demoPhaseDeg: number;
  onScrubDemoPhase: (phaseDeg: number) => void;
  onFreezePhase: (phaseDeg: number) => void;
  // Camera controls
  cameraRunning: boolean;
  cameraLoading: boolean;
  cameraFacing: CameraFacingMode;
  cameraMirrored: boolean;
  cameraFallbackMsg: string | null;
  onStartCamera: () => void;
  onStopCamera: () => void;
  onFlipCamera: () => void;
  onToggleMirror: () => void;
  // Video upload controls
  videoFileName: string | null;
  videoHasUrl: boolean;
  videoAnalyzing: boolean;
  videoProgressPct: number;
  videoFrameCount: number;
  videoScrubIdx: number;
  videoPlaying: boolean;
  videoFallbackMsg: string | null;
  onVideoFileSelected: (file: File) => void;
  onAnalyzeVideo: () => void;
  onCancelVideoAnalysis: () => void;
  onToggleVideoPlaying: () => void;
  onScrubVideoFrame: (index: number) => void;
  // Canvas & HUD state
  canvasRef: RefObject<HTMLCanvasElement | null>;
  videoRef: RefObject<HTMLVideoElement | null>;
  activePhaseKey: BikeFitPhaseKey;
  cadenceRpm: number;
  revolutionsAnalyzed: number;
  confidence: BikeFitMetrics['confidence'];
  frontResult: FrontViewKneeResult | null;
  toggles: FitOverlayToggles;
  onToggleOverlay: (key: keyof FitOverlayToggles) => void;
}

const PHASE_PILLS: ReadonlyArray<{ key: BikeFitPhaseKey; label: string; deg: number }> = [
  { key: 'tdc', label: 'TDC', deg: 0 },
  { key: 'front3', label: "3 o'clock", deg: 90 },
  { key: 'bdc', label: 'BDC', deg: 180 },
  { key: 'rear9', label: "9 o'clock", deg: 270 },
];

export function FitCaptureHud({
  captureSource,
  onSelectSource,
  demoPresetId,
  onSelectDemoPreset,
  frontVariant,
  onSelectFrontVariant,
  isFrontView,
  onToggleCameraViewAxis,
  demoPlaying,
  onToggleDemoPlaying,
  demoPhaseDeg,
  onScrubDemoPhase,
  onFreezePhase,
  cameraRunning,
  cameraLoading,
  cameraFacing,
  cameraMirrored,
  cameraFallbackMsg,
  onStartCamera,
  onStopCamera,
  onFlipCamera,
  onToggleMirror,
  videoFileName,
  videoHasUrl,
  videoAnalyzing,
  videoProgressPct,
  videoFrameCount,
  videoScrubIdx,
  videoPlaying,
  videoFallbackMsg,
  onVideoFileSelected,
  onAnalyzeVideo,
  onCancelVideoAnalysis,
  onToggleVideoPlaying,
  onScrubVideoFrame,
  canvasRef,
  videoRef,
  activePhaseKey,
  cadenceRpm,
  revolutionsAnalyzed,
  confidence,
  frontResult,
  toggles,
  onToggleOverlay,
}: FitCaptureHudProps) {
  const handleFileChange = (e: ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0];
    if (file) {
      onVideoFileSelected(file);
    }
    e.target.value = '';
  };

  const confidenceColor =
    confidence === 'high'
      ? 'bg-[#22C55E]'
      : confidence === 'medium'
        ? 'bg-[#F59E0B]'
        : 'bg-[#94A3B8]';

  const activePresetMeta = BIKE_FIT_DEMO_PRESETS.find((p) => p.id === demoPresetId);

  return (
    <section
      data-testid="bikefit-capture-hud"
      className="bg-[#121821] border border-[#1A2332] rounded-2xl p-4 sm:p-5 space-y-4 min-w-0"
    >
      {/* Source Tabs */}
      <div role="tablist" aria-label="Capture source" className="grid grid-cols-3 gap-2">
        {(
          [
            { id: 'demo' as const, label: 'Demo Mode', icon: Sliders },
            { id: 'camera' as const, label: 'Live Camera', icon: Camera },
            { id: 'video' as const, label: 'Upload Video', icon: Video },
          ] as const
        ).map((tab) => {
          const active = captureSource === tab.id;
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`bikefit-source-${tab.id}`}
              onClick={() => onSelectSource(tab.id)}
              className={`min-h-[44px] px-2.5 py-2 rounded-xl text-xs sm:text-sm font-semibold border flex items-center justify-center gap-1.5 transition-colors ${
                active
                  ? 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/50'
                  : 'bg-[#17202D] text-[#CBD5E1] border-[#263449] hover:border-[#38BDF8]/40'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Source-Specific Controls */}
      {captureSource === 'demo' ? (
        <div className="space-y-3">
          <div
            role="group"
            aria-label="Demo preset"
            data-testid="bf-demo-preset"
            className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2"
          >
            {BIKE_FIT_DEMO_PRESETS.map((preset) => {
              const active = demoPresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={active}
                  aria-label={preset.label}
                  title={preset.label}
                  data-testid={`bikefit-preset-${preset.id}`}
                  onClick={() => onSelectDemoPreset(preset.id)}
                  className={`min-h-[44px] px-2.5 py-2 rounded-xl text-xs font-semibold border text-left transition-colors ${
                    active
                      ? 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/50'
                      : 'bg-[#17202D] text-[#CBD5E1] border-[#263449] hover:border-[#38BDF8]/40'
                  }`}
                >
                  <div className="truncate">{preset.shortLabel}</div>
                </button>
              );
            })}
          </div>

          {activePresetMeta ? (
            <p className="text-xs text-[#94A3B8] leading-relaxed">{activePresetMeta.description}</p>
          ) : null}

          {demoPresetId === 'front_view_tracking' ? (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-medium text-[#94A3B8]">Knee Tracking Variant:</span>
              {(
                [
                  { id: 'stable' as const, label: 'Stable (~4 mm)' },
                  { id: 'valgus' as const, label: 'Valgus Alert (~22 mm)' },
                  { id: 'flare' as const, label: 'Lateral Flare (~21 mm)' },
                ] as const
              ).map((v) => {
                const active = frontVariant === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    aria-pressed={active}
                    data-testid={`bikefit-front-variant-${v.id}`}
                    onClick={() => onSelectFrontVariant(v.id)}
                    className={`min-h-[44px] px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                      active
                        ? 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/50'
                        : 'bg-[#17202D] text-[#CBD5E1] border-[#263449]'
                    }`}
                  >
                    {v.label}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}

      {captureSource === 'camera' ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {!cameraRunning ? (
              <button
                type="button"
                disabled={cameraLoading}
                data-testid="bikefit-camera-start-btn"
                onClick={onStartCamera}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-[#0B0F14] text-sm font-bold inline-flex items-center gap-2 transition-colors disabled:opacity-60"
              >
                <Camera className="w-4 h-4" aria-hidden="true" />
                <span>{cameraLoading ? 'Starting Camera…' : 'Start Live Camera'}</span>
              </button>
            ) : (
              <button
                type="button"
                data-testid="bikefit-camera-stop-btn"
                onClick={onStopCamera}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-[#EF4444]/15 text-[#EF4444] border border-[#EF4444]/40 text-sm font-bold inline-flex items-center gap-2"
              >
                <Square className="w-4 h-4" aria-hidden="true" />
                <span>Stop Camera</span>
              </button>
            )}

            <button
              type="button"
              onClick={onFlipCamera}
              className="min-h-[44px] px-3 py-2 rounded-xl bg-[#17202D] text-[#CBD5E1] border border-[#263449] text-xs font-semibold inline-flex items-center gap-1.5 hover:border-[#38BDF8]/40"
            >
              <SwitchCamera className="w-4 h-4" aria-hidden="true" />
              <span>{cameraFacing === 'environment' ? 'Rear Lens' : 'Front Lens'}</span>
            </button>

            <button
              type="button"
              aria-pressed={cameraMirrored}
              onClick={onToggleMirror}
              className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 ${
                cameraMirrored
                  ? 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/50'
                  : 'bg-[#17202D] text-[#CBD5E1] border-[#263449]'
              }`}
            >
              <FlipHorizontal2 className="w-4 h-4" aria-hidden="true" />
              <span>Mirror</span>
            </button>

            <div className="inline-flex rounded-xl border border-[#263449] overflow-hidden">
              <button
                type="button"
                aria-pressed={!isFrontView}
                onClick={() => onToggleCameraViewAxis(false)}
                className={`min-h-[44px] px-3 text-xs font-semibold ${
                  !isFrontView
                    ? 'bg-[#38BDF8]/15 text-[#38BDF8]'
                    : 'bg-[#17202D] text-[#94A3B8]'
                }`}
              >
                Side View
              </button>
              <button
                type="button"
                aria-pressed={isFrontView}
                onClick={() => onToggleCameraViewAxis(true)}
                className={`min-h-[44px] px-3 text-xs font-semibold ${
                  isFrontView
                    ? 'bg-[#38BDF8]/15 text-[#38BDF8]'
                    : 'bg-[#17202D] text-[#94A3B8]'
                }`}
              >
                Front Knee
              </button>
            </div>
          </div>

          <p className="text-xs text-[#94A3B8]">
            Setup tip: Place phone at hip height, 2.5–3 m away, perpendicular to your trainer. Pedal
            3–5 steady revolutions for full 4-phase analysis.
          </p>

          {cameraFallbackMsg ? (
            <div
              role="alert"
              data-testid="bikefit-camera-fallback"
              className="rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/40 p-3.5 space-y-2.5"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-xs sm:text-sm text-[#FDE68A]">{cameraFallbackMsg}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onSelectSource('demo')}
                  className="min-h-[44px] px-3 py-1.5 rounded-lg bg-[#38BDF8] text-[#0B0F14] text-xs font-bold"
                >
                  Switch to Demo Mode
                </button>
                <button
                  type="button"
                  onClick={() => onSelectSource('video')}
                  className="min-h-[44px] px-3 py-1.5 rounded-lg bg-[#17202D] text-[#F8FAFC] border border-[#263449] text-xs font-semibold"
                >
                  Upload Video
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {captureSource === 'video' ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <label className="min-h-[44px] px-4 py-2 rounded-xl bg-[#17202D] hover:border-[#38BDF8]/50 text-[#F8FAFC] border border-[#263449] text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors">
              <Upload className="w-4 h-4 text-[#38BDF8]" aria-hidden="true" />
              <span>Choose Trainer Video</span>
              <input
                type="file"
                accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                onChange={handleFileChange}
                className="sr-only"
                data-testid="bikefit-video-file-input"
              />
            </label>

            {videoFileName ? (
              <span className="text-xs font-mono-num text-[#CBD5E1] truncate max-w-[200px]">
                {videoFileName}
              </span>
            ) : null}

            {videoHasUrl && !videoAnalyzing ? (
              <button
                type="button"
                data-testid="bikefit-analyze-video-btn"
                onClick={onAnalyzeVideo}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-[#0B0F14] text-xs sm:text-sm font-bold transition-colors"
              >
                Analyze Video
              </button>
            ) : null}

            {videoAnalyzing ? (
              <button
                type="button"
                onClick={onCancelVideoAnalysis}
                className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#EF4444]/15 text-[#EF4444] border border-[#EF4444]/40 text-xs font-bold inline-flex items-center gap-1.5"
              >
                <X className="w-4 h-4" aria-hidden="true" />
                <span>Cancel</span>
              </button>
            ) : null}
          </div>

          {videoAnalyzing ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-mono-num text-[#CBD5E1]">
                <span>Extracting pose frames…</span>
                <span>{videoProgressPct}%</span>
              </div>
              <div
                role="progressbar"
                aria-valuenow={videoProgressPct}
                aria-valuemin={0}
                aria-valuemax={100}
                className="h-2.5 w-full rounded-full bg-[#0B0F14] overflow-hidden border border-[#263449]"
              >
                <div
                  className="h-full bg-[#38BDF8] transition-all duration-150"
                  style={{ width: `${videoProgressPct}%` }}
                />
              </div>
            </div>
          ) : null}

          {videoFallbackMsg ? (
            <div
              role="alert"
              className="rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/40 p-3 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" aria-hidden="true" />
              <p className="text-xs text-[#FDE68A]">{videoFallbackMsg}</p>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Interactive Canvas Viewport */}
      <div className="relative w-full aspect-video max-h-[460px] rounded-xl overflow-hidden bg-[#0B0F14] border border-[#263449]">
        <video ref={videoRef} playsInline muted className="hidden" />
        <canvas
          ref={canvasRef}
          data-testid="bikefit-hud-canvas"
          className="w-full h-full block"
        />

        {/* Top HUD Bar */}
        <div className="pointer-events-none absolute inset-x-2.5 top-2.5 flex items-center justify-between gap-2 flex-wrap">
          {!isFrontView ? (
            <div className="flex items-center gap-1 flex-wrap">
              {PHASE_PILLS.map((pill) => {
                const active = activePhaseKey === pill.key;
                return (
                  <span
                    key={pill.key}
                    data-testid={`bikefit-phase-pill-${pill.key}`}
                    className={`px-2 py-0.5 rounded-md text-[10px] sm:text-xs font-mono-num font-bold transition-colors ${
                      active
                        ? 'bg-[#38BDF8] text-[#0B0F14] shadow-[0_0_12px_rgba(56,189,248,0.65)]'
                        : 'bg-[#0B0F14]/80 text-[#94A3B8] border border-[#263449]/70'
                    }`}
                  >
                    {pill.label}
                  </span>
                );
              })}
            </div>
          ) : (
            <span className="px-2.5 py-0.5 rounded-md text-[10px] sm:text-xs font-mono-num font-bold bg-[#38BDF8] text-[#0B0F14]">
              FRONT-VIEW KNEE TRACKING
            </span>
          )}

          <div
            data-testid="bikefit-cadence-badge"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0B0F14]/85 border border-[#263449] text-[10px] sm:text-xs font-mono-num font-bold text-[#F8FAFC]"
          >
            <span className={`w-2 h-2 rounded-full ${confidenceColor}`} />
            <span>{cadenceRpm > 0 ? `${Math.round(cadenceRpm)} RPM` : '-- RPM'}</span>
            <span className="text-[#64748B]">·</span>
            <span className="text-[#CBD5E1]">{revolutionsAnalyzed} revs</span>
          </div>
        </div>
      </div>

      {/* Playback / Scrub Strip */}
      {captureSource === 'demo' ? (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onToggleDemoPlaying}
              data-testid="bikefit-demo-play-btn"
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#17202D] text-[#F8FAFC] border border-[#263449] hover:border-[#38BDF8]/50 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              {demoPlaying ? (
                <>
                  <Pause className="w-4 h-4 text-[#38BDF8]" aria-hidden="true" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 text-[#22C55E]" aria-hidden="true" />
                  <span>Play</span>
                </>
              )}
            </button>

            {!isFrontView ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {PHASE_PILLS.map((pill) => (
                  <button
                    key={pill.key}
                    type="button"
                    onClick={() => onFreezePhase(pill.deg)}
                    className="min-h-[44px] px-2.5 py-1 rounded-lg bg-[#17202D] text-[#CBD5E1] border border-[#263449] hover:border-[#38BDF8]/50 text-xs font-mono-num font-semibold"
                  >
                    {pill.label}
                  </button>
                ))}
              </div>
            ) : null}

            <div className="flex items-center gap-2 flex-1 min-w-[160px]">
              <input
                type="range"
                min={0}
                max={359}
                step={1}
                value={Math.round(demoPhaseDeg)}
                aria-label="Crank phase angle in degrees"
                onChange={(e) => onScrubDemoPhase(Number(e.target.value))}
                className="lab-slider flex-1"
              />
              <span className="font-mono-num text-xs text-[#94A3B8] w-10 text-right">
                {Math.round(demoPhaseDeg)}°
              </span>
            </div>
          </div>
        </div>
      ) : null}

      {captureSource === 'video' && videoFrameCount > 0 ? (
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onToggleVideoPlaying}
            className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#17202D] text-[#F8FAFC] border border-[#263449] text-xs font-semibold inline-flex items-center gap-1.5"
          >
            {videoPlaying ? (
              <>
                <Pause className="w-4 h-4 text-[#38BDF8]" aria-hidden="true" />
                <span>Pause</span>
              </>
            ) : (
              <>
                <Play className="w-4 h-4 text-[#22C55E]" aria-hidden="true" />
                <span>Play</span>
              </>
            )}
          </button>
          <input
            type="range"
            min={0}
            max={Math.max(videoFrameCount - 1, 0)}
            step={1}
            value={videoScrubIdx}
            aria-label="Analyzed video frame scrubber"
            onChange={(e) => onScrubVideoFrame(Number(e.target.value))}
            className="lab-slider flex-1 min-w-[160px]"
          />
          <span className="font-mono-num text-xs text-[#94A3B8]">
            {videoScrubIdx + 1}/{videoFrameCount}
          </span>
        </div>
      ) : null}

      {/* Overlay Layer Toggles (placed below canvas for clean mobile viewport) */}
      {!isFrontView ? (
        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[#1A2332]">
          <span className="text-[11px] font-medium text-[#94A3B8] uppercase tracking-wider">
            Overlays:
          </span>
          {(
            [
              { key: 'showTrajectories' as const, label: 'Trajectories' },
              { key: 'showKopsPlumb' as const, label: 'KOPS Plumb' },
              { key: 'showAnglePills' as const, label: 'Angle Pills' },
              { key: 'showBikeFrame' as const, label: 'Bike Frame' },
            ] as const
          ).map((item) => {
            const active = toggles[item.key];
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={active}
                onClick={() => onToggleOverlay(item.key)}
                className={`min-h-[44px] px-3 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                  active
                    ? 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/45'
                    : 'bg-[#17202D] text-[#94A3B8] border-[#263449]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Front-View Knee Tracking Readout Strip */}
      {frontResult ? (
        <div
          data-testid="bikefit-front-tracking-card"
          className="rounded-xl bg-[#0B0F14]/70 border border-[#1A2332] p-3.5 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h3 className="text-sm font-bold text-[#F8FAFC]">
                Front-View Lateral Knee Tracking
              </h3>
              <p className="text-xs text-[#94A3B8]">
                Excursion vs Hip→Ankle plumb line (Left {frontResult.leftMaxDevMm.toFixed(1)} mm ·
                Right {frontResult.rightMaxDevMm.toFixed(1)} mm)
              </p>
            </div>
            <span
              className={`px-2.5 py-1 rounded-full text-xs font-mono-num font-bold border ${
                frontResult.status === 'stable'
                  ? 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/40'
                  : frontResult.status === 'medial_valgus'
                    ? 'bg-[#EF4444]/15 text-[#EF4444] border-[#EF4444]/40'
                    : 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/40'
              }`}
            >
              {frontResult.status === 'stable'
                ? 'STABLE'
                : frontResult.status === 'medial_valgus'
                  ? 'MEDIAL VALGUS'
                  : 'LATERAL FLARE'}
            </span>
          </div>

          <TargetRangeSlider
            compact
            label="Peak Lateral Knee Excursion"
            value={frontResult.maxAbsDevMm}
            min={0}
            max={15}
            ideal={4}
            domainMin={0}
            domainMax={30}
            unit=" mm"
            inRangeLabel="Stable Tracking"
            highActionLabel="Check Cleat / Arch Support"
            testId="bikefit-gauge-front-knee"
          />
        </div>
      ) : null}
    </section>
  );
}
