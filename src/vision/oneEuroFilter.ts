import type { Landmark2D } from '../types/biomechanics';
import { clamp, POSE_LANDMARK_COUNT } from '../engine/geometry';

export interface OneEuroOptions {
  minCutoff?: number; // Hz, default 1.2
  beta?: number; // speed coefficient, default 0.04
  dCutoff?: number; // derivative cutoff Hz, default 1.0
  minDtSec?: number; // floor for dt in seconds, default 1 / 120
}

export type SmoothingMode = 'one_euro' | 'ema';

export interface PoseFilterBankOptions extends OneEuroOptions {
  mode?: SmoothingMode; // default 'one_euro'
  emaAlpha?: number; // default 0.35
  visibilityThreshold?: number; // default 0.45
  occlusionHoldMs?: number; // default 250
  landmarkCount?: number; // default 33
}

interface ScalarFilter1D {
  filter(value: number, timestampMs: number): number;
  reset(): void;
}

function computeAlpha(dtSec: number, cutoffHz: number): number {
  const tau = 1 / (2 * Math.PI * Math.max(cutoffHz, 1e-6));
  return 1 / (1 + tau / dtSec);
}

/**
 * Casiez et al. (2012) One-Euro adaptive low-pass filter.
 * Attenuates high-frequency jitter at low velocity while raising cutoff during fast motion.
 */
export class OneEuroFilter1D implements ScalarFilter1D {
  private minCutoff: number;
  private beta: number;
  private dCutoff: number;
  private minDtSec: number;

  private xPrev: number | null = null;
  private dxPrev = 0;
  private lastTimestampMs: number | null = null;

  constructor(options: OneEuroOptions = {}) {
    this.minCutoff =
      options.minCutoff !== undefined &&
      Number.isFinite(options.minCutoff) &&
      options.minCutoff > 0
        ? Math.max(options.minCutoff, 1e-4)
        : 1.2;
    this.beta =
      options.beta !== undefined && Number.isFinite(options.beta) && options.beta >= 0
        ? options.beta
        : 0.04;
    this.dCutoff =
      options.dCutoff !== undefined &&
      Number.isFinite(options.dCutoff) &&
      options.dCutoff > 0
        ? Math.max(options.dCutoff, 1e-4)
        : 1.0;
    this.minDtSec =
      options.minDtSec !== undefined &&
      Number.isFinite(options.minDtSec) &&
      options.minDtSec > 0
        ? Math.max(options.minDtSec, 1e-5)
        : 1 / 120;
  }

  filter(value: number, timestampMs: number): number {
    if (!Number.isFinite(value)) {
      return this.xPrev ?? 0;
    }

    if (this.xPrev === null || this.lastTimestampMs === null) {
      this.xPrev = value;
      this.dxPrev = 0;
      this.lastTimestampMs = Number.isFinite(timestampMs) ? timestampMs : 0;
      return value;
    }

    if (!Number.isFinite(timestampMs)) {
      return this.xPrev;
    }

    const rawDtSec = (timestampMs - this.lastTimestampMs) / 1000;
    if (rawDtSec <= 0) {
      return this.xPrev;
    }

    const dtSec = Math.max(rawDtSec, this.minDtSec);
    this.lastTimestampMs = timestampMs;

    const dx = (value - this.xPrev) / dtSec;
    const alphaD = computeAlpha(dtSec, this.dCutoff);
    const dxHat = alphaD * dx + (1 - alphaD) * this.dxPrev;

    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const alpha = computeAlpha(dtSec, cutoff);
    const xHat = alpha * value + (1 - alpha) * this.xPrev;

    this.xPrev = xHat;
    this.dxPrev = dxHat;
    return xHat;
  }

  updateOptions(options: Partial<OneEuroOptions>): void {
    if (options.minCutoff !== undefined && Number.isFinite(options.minCutoff)) {
      this.minCutoff = Math.max(options.minCutoff, 1e-4);
    }
    if (options.beta !== undefined && Number.isFinite(options.beta)) {
      this.beta = Math.max(options.beta, 0);
    }
    if (options.dCutoff !== undefined && Number.isFinite(options.dCutoff)) {
      this.dCutoff = Math.max(options.dCutoff, 1e-4);
    }
    if (options.minDtSec !== undefined && Number.isFinite(options.minDtSec)) {
      this.minDtSec = Math.max(options.minDtSec, 1e-5);
    }
  }

  reset(): void {
    this.xPrev = null;
    this.dxPrev = 0;
    this.lastTimestampMs = null;
  }
}

/**
 * Simple Exponential Moving Average fallback filter.
 */
export class EmaFilter1D implements ScalarFilter1D {
  private readonly alpha: number;
  private prev: number | null = null;

  constructor(alpha = 0.35) {
    this.alpha = clamp(Number.isFinite(alpha) ? alpha : 0.35, 0.01, 1);
  }

  filter(value: number, _timestampMs = 0): number {
    if (!Number.isFinite(value)) {
      return this.prev ?? 0;
    }
    if (this.prev === null) {
      this.prev = value;
      return value;
    }
    this.prev = this.alpha * value + (1 - this.alpha) * this.prev;
    return this.prev;
  }

  reset(): void {
    this.prev = null;
  }
}

interface LandmarkFilterSlot {
  x: ScalarFilter1D;
  y: ScalarFilter1D;
  z: ScalarFilter1D;
  lastValid: Landmark2D | null;
  lastValidTsMs: number | null;
  occluded: boolean;
}

/**
 * 33-landmark pose smoothing bank with visibility threshold gating (`0.45`),
 * brief occlusion hold (`250 ms`), and clean filter reset upon re-acquisition.
 */
export class PoseLandmarkFilterBank {
  private mode: SmoothingMode;
  private readonly oneEuroOptions: OneEuroOptions;
  private readonly emaAlpha: number;
  private readonly visibilityThreshold: number;
  private readonly occlusionHoldMs: number;
  private slots: LandmarkFilterSlot[];

  constructor(options: PoseFilterBankOptions = {}) {
    this.mode = options.mode ?? 'one_euro';
    this.oneEuroOptions = {
      minCutoff: options.minCutoff ?? 1.2,
      beta: options.beta ?? 0.04,
      dCutoff: options.dCutoff ?? 1.0,
      minDtSec: options.minDtSec ?? 1 / 120,
    };
    this.emaAlpha = options.emaAlpha ?? 0.35;
    this.visibilityThreshold =
      options.visibilityThreshold !== undefined && Number.isFinite(options.visibilityThreshold)
        ? clamp(options.visibilityThreshold, 0, 1)
        : 0.45;
    this.occlusionHoldMs =
      options.occlusionHoldMs !== undefined &&
      Number.isFinite(options.occlusionHoldMs) &&
      options.occlusionHoldMs >= 0
        ? options.occlusionHoldMs
        : 250;

    const count = Math.max(1, options.landmarkCount ?? POSE_LANDMARK_COUNT);
    this.slots = Array.from({ length: count }, () => this.createSlot());
  }

  private createChannelFilter(): ScalarFilter1D {
    return this.mode === 'one_euro'
      ? new OneEuroFilter1D(this.oneEuroOptions)
      : new EmaFilter1D(this.emaAlpha);
  }

  private createSlot(): LandmarkFilterSlot {
    return {
      x: this.createChannelFilter(),
      y: this.createChannelFilter(),
      z: this.createChannelFilter(),
      lastValid: null,
      lastValidTsMs: null,
      occluded: false,
    };
  }

  filter(landmarks: readonly Landmark2D[], timestampMs: number): Landmark2D[] {
    while (this.slots.length < landmarks.length) {
      this.slots.push(this.createSlot());
    }

    const result: Landmark2D[] = new Array(landmarks.length);
    const hasFiniteTs = Number.isFinite(timestampMs);

    for (let i = 0; i < landmarks.length; i += 1) {
      const slot = this.slots[i];
      const lm = landmarks[i];
      const vis = Number.isFinite(lm.visibility) ? lm.visibility : 0;

      if (vis >= this.visibilityThreshold) {
        if (slot.occluded) {
          slot.x.reset();
          slot.y.reset();
          slot.z.reset();
        }

        const filterTs = hasFiniteTs ? timestampMs : (slot.lastValidTsMs ?? 0);
        const fx = slot.x.filter(lm.x, filterTs);
        const fy = slot.y.filter(lm.y, filterTs);
        const fz =
          lm.z !== undefined && Number.isFinite(lm.z)
            ? slot.z.filter(lm.z, filterTs)
            : undefined;

        const filtered: Landmark2D =
          fz !== undefined
            ? { x: fx, y: fy, z: fz, visibility: vis }
            : { x: fx, y: fy, visibility: vis };

        slot.lastValid = filtered;
        if (hasFiniteTs) {
          if (slot.lastValidTsMs === null || timestampMs >= slot.lastValidTsMs) {
            slot.lastValidTsMs = timestampMs;
          }
        } else if (slot.lastValidTsMs === null) {
          slot.lastValidTsMs = 0;
        }
        slot.occluded = false;
        result[i] = filtered;
      } else if (slot.lastValid !== null && slot.lastValidTsMs !== null) {
        const elapsedMs = hasFiniteTs ? Math.max(0, timestampMs - slot.lastValidTsMs) : 0;
        if (elapsedMs <= this.occlusionHoldMs) {
          slot.occluded = false;
          const t = this.occlusionHoldMs > 0 ? Math.min(1, elapsedMs / this.occlusionHoldMs) : 1;
          const heldVis =
            slot.lastValid.visibility + (this.visibilityThreshold - slot.lastValid.visibility) * t;
          result[i] = {
            ...slot.lastValid,
            visibility: heldVis,
          };
        } else {
          slot.occluded = true;
          result[i] = {
            ...slot.lastValid,
            visibility: 0,
          };
        }
      } else {
        slot.occluded = true;
        const safeX = Number.isFinite(lm.x) ? lm.x : 0;
        const safeY = Number.isFinite(lm.y) ? lm.y : 0;
        const safeZ = lm.z !== undefined && Number.isFinite(lm.z) ? lm.z : undefined;
        result[i] =
          safeZ !== undefined
            ? { x: safeX, y: safeY, z: safeZ, visibility: 0 }
            : { x: safeX, y: safeY, visibility: 0 };
      }
    }

    return result;
  }

  isOccluded(index: number): boolean {
    return this.slots[index]?.occluded ?? true;
  }

  getOccludedIndices(): number[] {
    const indices: number[] = [];
    for (let i = 0; i < this.slots.length; i += 1) {
      if (this.slots[i].occluded) {
        indices.push(i);
      }
    }
    return indices;
  }

  getMode(): SmoothingMode {
    return this.mode;
  }

  setMode(mode: SmoothingMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.slots = this.slots.map(() => this.createSlot());
  }

  reset(): void {
    for (let i = 0; i < this.slots.length; i += 1) {
      const slot = this.slots[i];
      slot.x.reset();
      slot.y.reset();
      slot.z.reset();
      slot.lastValid = null;
      slot.lastValidTsMs = null;
      slot.occluded = false;
    }
  }
}
