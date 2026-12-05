import { useRef } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Film,
  Pause,
  Play,
  Printer,
  Save,
  Square,
  Upload,
  Video,
  XCircle,
} from 'lucide-react';
import type {
  AnalyzedGymSession,
  ExerciseId,
  GymCalibration,
} from '../../types/biomechanics';
import { clamp } from '../../engine/geometry';

export interface VideoScrubberPanelProps {
  exerciseId: ExerciseId;
  calibration: GymCalibration;
  injectFault: boolean;
  analyzedSession: AnalyzedGymSession | null;
  currentFrameIndex: number;
  isPlaying: boolean;
  playbackSpeed: 0.25 | 0.5 | 1;
  isExtracting: boolean;
  extractionProgress: number; // 0..1
  extractionStatusText: string;
  isRecording: boolean;
  recordingElapsedSec: number;
  canRecordInApp: boolean;
  onUploadVideoFile: (file: File) => void;
  onStartRecording: () => void;
  onStopRecording: () => void;
  onLoadDemoClip: () => void;
  onCancelExtraction: () => void;
  onTogglePlay: () => void;
  onChangeSpeed: (speed: 0.25 | 0.5 | 1) => void;
  onStepFrame: (delta: -1 | 1) => void;
  onSeekFrame: (frameIndex: number) => void;
  onSeekTime: (timeSec: number) => void;
  onOpenPdfModal: () => void;
  onDownloadPdf?: () => void;
  onSaveWorkout: () => void;
}

const SPEEDS: readonly (0.25 | 0.5 | 1)[] = [0.25, 0.5, 1];

function formatMMSS(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function VideoScrubberPanel({
  analyzedSession,
  currentFrameIndex,
  isPlaying,
  playbackSpeed,
  isExtracting,
  extractionProgress,
  extractionStatusText,
  isRecording,
  recordingElapsedSec,
  canRecordInApp,
  onUploadVideoFile,
  onStartRecording,
  onStopRecording,
  onLoadDemoClip,
  onCancelExtraction,
  onTogglePlay,
  onChangeSpeed,
  onStepFrame,
  onSeekFrame,
  onSeekTime,
  onOpenPdfModal,
  onDownloadPdf,
  onSaveWorkout,
}: VideoScrubberPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const frames = analyzedSession?.frames ?? [];
  const totalFrames = frames.length;
  const safeIdx = totalFrames > 0 ? clamp(currentFrameIndex, 0, totalFrames - 1) : 0;
  const currentFrame = totalFrames > 0 ? frames[safeIdx] : null;
  const durationSec = analyzedSession?.durationSec ?? 0;

  return (
    <div
      className="rounded-2xl bg-[#121821] border border-[#1A2332] p-4 space-y-3.5 min-w-0"
      data-testid="video-scrubber-panel"
    >
      <div>
        <h3 className="text-sm font-bold text-[#F8FAFC]">Recorded Video Analysis & PDF</h3>
        <p className="text-xs text-[#94A3B8] mt-0.5">
          Upload MP4/WebM/MOV, record live clip, or load a 5-rep Demo Clip for frame-by-frame review.
        </p>
      </div>

      {/* Input Acquisition Buttons */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <input
          ref={fileInputRef}
          type="file"
          accept="video/mp4,video/webm,video/quicktime"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              onUploadVideoFile(file);
            }
            e.target.value = '';
          }}
        />

        <button
          type="button"
          disabled={isExtracting}
          onClick={() => fileInputRef.current?.click()}
          className="min-h-[44px] px-3 py-2 rounded-xl bg-[#17202D] hover:bg-[#1E2A3B] border border-[#263449] text-xs font-bold text-[#F8FAFC] inline-flex items-center justify-center gap-1.5 disabled:opacity-50 transition-colors"
        >
          <Upload className="w-4 h-4 text-[#38BDF8]" />
          Upload Video
        </button>

        <button
          type="button"
          disabled={isExtracting || (!canRecordInApp && !isRecording)}
          onClick={isRecording ? onStopRecording : onStartRecording}
          className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-40 transition-colors ${
            isRecording
              ? 'bg-[#EF4444]/20 border-[#EF4444] text-[#FCA5A5]'
              : 'bg-[#17202D] hover:bg-[#1E2A3B] border-[#263449] text-[#F8FAFC]'
          }`}
        >
          {isRecording ? (
            <>
              <Square className="w-3.5 h-3.5 fill-current" />
              Stop Rec ({formatMMSS(recordingElapsedSec)})
            </>
          ) : (
            <>
              <Video className="w-4 h-4 text-[#EF4444]" />
              Record Clip
            </>
          )}
        </button>

        <button
          type="button"
          disabled={isExtracting}
          onClick={onLoadDemoClip}
          className="min-h-[44px] px-3 py-2 rounded-xl bg-[#38BDF8] hover:bg-[#0EA5E9] text-[#0B0F14] font-bold text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-50 transition-colors"
        >
          <Film className="w-4 h-4" />
          Load 5-Rep Demo Clip
        </button>
      </div>

      {!canRecordInApp ? (
        <p className="text-[11px] text-[#94A3B8]">
          In-app recording unsupported in this browser — use Upload Video or 5-Rep Demo Clip.
        </p>
      ) : null}

      {/* Extraction Progress Banner */}
      {isExtracting ? (
        <div className="rounded-xl bg-[#0B0F14] border border-[#38BDF8]/40 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#38BDF8] truncate">{extractionStatusText}</span>
            <span className="font-mono-num font-bold text-[#F8FAFC]">
              {Math.round(clamp(extractionProgress, 0, 1) * 100)}%
            </span>
          </div>
          <div className="h-2 rounded-full bg-[#17202D] overflow-hidden">
            <div
              className="h-full bg-[#38BDF8] transition-all duration-100"
              style={{ width: `${Math.round(clamp(extractionProgress, 0, 1) * 100)}%` }}
            />
          </div>
          <button
            type="button"
            onClick={onCancelExtraction}
            className="min-h-[36px] px-3 py-1 rounded-lg bg-[#EF4444]/15 border border-[#EF4444]/40 text-xs font-semibold text-[#FCA5A5] inline-flex items-center gap-1.5"
          >
            <XCircle className="w-3.5 h-3.5" />
            Cancel
          </button>
        </div>
      ) : null}

      {/* Scrubber Timeline & Transport Controls */}
      {analyzedSession && totalFrames > 0 ? (
        <div className="rounded-xl bg-[#0B0F14] border border-[#1A2332] p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2 text-xs font-mono-num">
            <span className="text-[#CBD5E1] font-semibold">
              Frame {safeIdx + 1} / {totalFrames}
            </span>
            <span data-testid="video-timestamp" className="text-[#38BDF8] font-bold">
              {(currentFrame?.timeSec ?? 0).toFixed(2)}s / {durationSec.toFixed(2)}s
            </span>
          </div>

          {/* Custom Timeline Rail with Green Concentric Rep Bands */}
          <div className="relative pt-1 pb-1">
            <div className="relative h-4 rounded-full bg-[#17202D] border border-[#263449] overflow-hidden pointer-events-none">
              {durationSec > 0
                ? analyzedSession.reps.map((rep) => {
                    const leftPct = clamp((rep.concentricStartSec / durationSec) * 100, 0, 100);
                    const widthPct = clamp((rep.concentricSec / durationSec) * 100, 1, 100 - leftPct);
                    return (
                      <div
                        key={`band-${rep.repNumber}`}
                        className="absolute inset-y-0 bg-[#22C55E]/40 border-x border-[#22C55E]"
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      />
                    );
                  })
                : null}
            </div>
            <input
              type="range"
              data-testid="video-scrubber"
              aria-label="Video timeline scrubber"
              aria-valuetext={`${(currentFrame?.timeSec ?? 0).toFixed(2)}s`}
              min={0}
              max={Math.max(0, totalFrames - 1)}
              step={1}
              value={safeIdx}
              onChange={(e) => onSeekFrame(Number(e.target.value))}
              className="lab-slider w-full -mt-4 relative z-10 [&::-webkit-slider-runnable-track]:bg-transparent [&::-webkit-slider-runnable-track]:border-0 [&::-moz-range-track]:bg-transparent [&::-moz-range-track]:border-0"
            />
          </div>

          {/* Transport Bar */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="Previous frame"
                disabled={safeIdx <= 0}
                onClick={() => onStepFrame(-1)}
                className="min-h-[40px] min-w-[40px] px-2 rounded-xl bg-[#17202D] border border-[#263449] text-[#F8FAFC] disabled:opacity-35 inline-flex items-center justify-center"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <button
                type="button"
                aria-label={isPlaying ? 'Pause video' : 'Play video'}
                onClick={onTogglePlay}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#38BDF8] text-[#0B0F14] font-bold text-xs inline-flex items-center gap-1.5"
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                {isPlaying ? 'Pause' : 'Play'}
              </button>

              <button
                type="button"
                aria-label="Next frame"
                disabled={safeIdx >= totalFrames - 1}
                onClick={() => onStepFrame(1)}
                className="min-h-[40px] min-w-[40px] px-2 rounded-xl bg-[#17202D] border border-[#263449] text-[#F8FAFC] disabled:opacity-35 inline-flex items-center justify-center"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-1">
              {SPEEDS.map((sp) => (
                <button
                  key={sp}
                  type="button"
                  aria-pressed={playbackSpeed === sp}
                  onClick={() => onChangeSpeed(sp)}
                  className={`min-h-[36px] px-2.5 rounded-lg text-xs font-mono-num font-bold border transition-colors ${
                    playbackSpeed === sp
                      ? 'bg-[#38BDF8]/20 border-[#38BDF8] text-[#38BDF8]'
                      : 'bg-[#17202D] border-[#263449] text-[#94A3B8]'
                  }`}
                >
                  {sp}x
                </button>
              ))}
            </div>
          </div>

          {/* Rep Jump Pills */}
          {analyzedSession.reps.length > 0 ? (
            <div className="flex items-center flex-wrap gap-1.5 pt-1">
              <span className="text-[11px] text-[#94A3B8] mr-1">Jump to rep:</span>
              {analyzedSession.reps.map((rep) => {
                const pillTone =
                  rep.status === 'red'
                    ? 'bg-[#EF4444]/15 border-[#EF4444]/40 text-[#FCA5A5]'
                    : rep.status === 'yellow'
                      ? 'bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#FCD34D]'
                      : 'bg-[#22C55E]/15 border-[#22C55E]/40 text-[#86EFAC]';
                return (
                  <button
                    key={rep.repNumber}
                    type="button"
                    onClick={() => onSeekTime(rep.bottomTimeSec)}
                    className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-xs font-mono-num font-bold ${pillTone}`}
                  >
                    Rep {rep.repNumber} · {rep.score}
                  </button>
                );
              })}
            </div>
          ) : null}

          {/* Report & Save CTAs */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
            <button
              type="button"
              data-testid="btn-download-pdf"
              onClick={onDownloadPdf ?? onOpenPdfModal}
              className="min-h-[44px] px-3 py-2 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-[#0B0F14] font-bold text-xs inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Download className="w-4 h-4" />
              Download PDF Report
            </button>

            <button
              type="button"
              data-testid="btn-print-preview"
              onClick={onOpenPdfModal}
              className="min-h-[44px] px-3 py-2 rounded-xl bg-[#17202D] hover:bg-[#1E2A3B] border border-[#263449] text-[#F8FAFC] font-bold text-xs inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Printer className="w-4 h-4 text-[#38BDF8]" />
              Print Preview
            </button>

            <button
              type="button"
              onClick={onSaveWorkout}
              className="min-h-[44px] px-3 py-2 rounded-xl bg-[#17202D] hover:bg-[#1E2A3B] border border-[#263449] text-[#F8FAFC] font-bold text-xs inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Save className="w-4 h-4 text-[#38BDF8]" />
              Save Workout
            </button>
          </div>
        </div>
      ) : (
        <div className="rounded-xl bg-[#0B0F14] border border-dashed border-[#263449] p-4 text-center text-xs text-[#94A3B8]">
          <FileText className="w-4 h-4 text-[#38BDF8] mx-auto mb-1" aria-hidden="true" />
          Click <strong className="text-[#38BDF8]">Load 5-Rep Demo Clip</strong> or upload a video
          to inspect frame-by-frame pose telemetry & export a 3-page PDF report.
        </div>
      )}
    </div>
  );
}
