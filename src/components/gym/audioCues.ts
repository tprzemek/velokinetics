export type GymAudioCueType = 'rep_complete' | 'zone_lock' | 'form_fault' | 'drill_captured';

let sharedAudioCtx: AudioContext | null = null;
let lastFaultCueMs = 0;

interface WindowWithWebkitAudio extends Window {
  webkitAudioContext?: typeof AudioContext;
}

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (sharedAudioCtx !== null) return sharedAudioCtx;
  try {
    const win = window as WindowWithWebkitAudio;
    const Ctor = window.AudioContext ?? win.webkitAudioContext;
    if (!Ctor) return null;
    sharedAudioCtx = new Ctor();
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function unlockAudioContext(): void {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
  } catch {
    // Ignore autoplay / restricted audio context errors
  }
}

function playTone(
  ctx: AudioContext,
  freqHz: number,
  startOffsetSec: number,
  durationSec: number,
  peakGain: number,
  wave: OscillatorType = 'sine'
): void {
  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = wave;
  osc.frequency.setValueAtTime(freqHz, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(peakGain, now + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationSec + 0.015);
}

export function playGymAudioCue(type: GymAudioCueType): void {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    if (type === 'form_fault') {
      const nowMs = Date.now();
      if (nowMs - lastFaultCueMs < 1500) return;
      lastFaultCueMs = nowMs;
      playTone(ctx, 330, 0, 0.12, 0.1, 'triangle');
      return;
    }
    if (type === 'rep_complete') {
      playTone(ctx, 880, 0, 0.095, 0.12, 'sine');
      return;
    }
    if (type === 'zone_lock') {
      playTone(ctx, 784, 0, 0.08, 0.1, 'sine');
      playTone(ctx, 1046.5, 0.075, 0.11, 0.12, 'sine');
      return;
    }
    if (type === 'drill_captured') {
      playTone(ctx, 659.25, 0, 0.085, 0.1, 'sine');
      playTone(ctx, 987.77, 0.08, 0.12, 0.12, 'sine');
    }
  } catch {
    // Never throw from Web Audio API in headless/restricted browsers
  }
}
