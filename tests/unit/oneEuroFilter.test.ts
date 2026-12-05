import { describe, expect, it } from 'vitest';
import type { Landmark2D } from '../../src/types/biomechanics';
import { POSE_LANDMARK_COUNT, stdDev } from '../../src/engine/geometry';
import {
  EmaFilter1D,
  OneEuroFilter1D,
  PoseLandmarkFilterBank,
} from '../../src/vision/oneEuroFilter';
import type {
  ImageSegmenterResult,
  MPMask,
  PoseLandmarkerResult,
} from '@mediapipe/tasks-vision';
import {
  MonotonicTimestampClock,
  extractPoseSegmentationMask,
  extractSegmenterConfidenceMask,
  nextMonotonicTimestampMs,
} from '../../src/vision/mediapipeLoader';

function makeFrame(
  overrideIdx?: number,
  overrideVal?: Partial<Landmark2D>
): Landmark2D[] {
  return Array.from({ length: POSE_LANDMARK_COUNT }, (_, i) => {
    const base: Landmark2D = { x: 0.5, y: 0.5, z: 0, visibility: 0.95 };
    if (overrideIdx === i && overrideVal) {
      return { ...base, ...overrideVal };
    }
    return base;
  });
}

describe('OneEuroFilter1D', () => {
  it('passes through the first sample unchanged', () => {
    const filter = new OneEuroFilter1D();
    expect(filter.filter(123.45, 0)).toBe(123.45);
  });

  it('attenuates high-frequency jitter at rest by > 75% variance reduction', () => {
    const filter = new OneEuroFilter1D({ minCutoff: 1.2, beta: 0.04, dCutoff: 1.0 });
    const raw: number[] = [];
    const filtered: number[] = [];

    for (let i = 0; i < 120; i += 1) {
      const t = i * (1000 / 30);
      const val = 100 + 3 * (i % 2 === 0 ? 1 : -1);
      raw.push(val);
      filtered.push(filter.filter(val, t));
    }

    const rawWarm = raw.slice(15);
    const filteredWarm = filtered.slice(15);
    const rawVar = stdDev(rawWarm) ** 2;
    const filtVar = stdDev(filteredWarm) ** 2;

    expect(filtVar).toBeLessThan(rawVar * 0.25);
  });

  it('reduces tracking lag on a fast ramp compared to fixed cutoff (beta = 0)', () => {
    const adaptive = new OneEuroFilter1D({ minCutoff: 1.2, beta: 0.04 });
    const fixed = new OneEuroFilter1D({ minCutoff: 1.2, beta: 0 });

    let lastRaw = 0;
    let lastAdaptive = 0;
    let lastFixed = 0;

    for (let i = 0; i <= 30; i += 1) {
      const t = i * (1000 / 30);
      lastRaw = 200 * (t / 1000);
      lastAdaptive = adaptive.filter(lastRaw, t);
      lastFixed = fixed.filter(lastRaw, t);
    }

    expect(Math.abs(lastRaw - lastAdaptive)).toBeLessThan(Math.abs(lastRaw - lastFixed));
  });

  it('guards duplicate, backwards, and non-finite inputs without NaN', () => {
    const filter = new OneEuroFilter1D();
    expect(filter.filter(50, 100)).toBe(50);
    // Duplicate timestamp
    const dup = filter.filter(80, 100);
    expect(dup).toBe(50);
    // Backwards timestamp
    const back = filter.filter(90, 50);
    expect(back).toBe(50);
    // Non-finite value
    const nanVal = filter.filter(Number.NaN, 133);
    expect(nanVal).toBe(50);
    const infVal = filter.filter(Number.POSITIVE_INFINITY, 166);
    expect(infVal).toBe(50);

    // Subsequent valid forward frame resumes cleanly
    const next = filter.filter(60, 133);
    expect(Number.isFinite(next)).toBe(true);
    expect(next).toBeGreaterThan(50);
    expect(next).toBeLessThanOrEqual(60);
  });

  it('resets internal state cleanly', () => {
    const filter = new OneEuroFilter1D();
    filter.filter(100, 0);
    filter.filter(102, 33);
    filter.reset();
    expect(filter.filter(500, 1000)).toBe(500);
  });
});

describe('EmaFilter1D', () => {
  it('computes exponential moving average accurately and resets cleanly', () => {
    const ema = new EmaFilter1D(0.35);
    expect(ema.filter(10)).toBe(10);
    expect(ema.filter(20)).toBeCloseTo(13.5, 9);
    ema.reset();
    expect(ema.filter(42)).toBe(42);
  });
});

describe('PoseLandmarkFilterBank', () => {
  it('filters all 33 landmarks and applies 0.45 visibility threshold + 250ms occlusion hold + reset on re-acquisition', () => {
    const bank = new PoseLandmarkFilterBank({
      visibilityThreshold: 0.45,
      occlusionHoldMs: 250,
    });

    // t = 0 ms: visible
    const out0 = bank.filter(makeFrame(25, { x: 0.5, y: 0.5, visibility: 0.95 }), 0);
    expect(out0).toHaveLength(33);
    expect(out0[25].x).toBeCloseTo(0.5, 6);
    expect(out0[25].y).toBeCloseTo(0.5, 6);
    expect(bank.isOccluded(25)).toBe(false);

    // t = 100 ms: drops below 0.45 -> held at (0.5, 0.5), faded vis >= 0.45
    const out100 = bank.filter(makeFrame(25, { x: 0.9, y: 0.9, visibility: 0.2 }), 100);
    expect(out100[25].x).toBeCloseTo(0.5, 6);
    expect(out100[25].y).toBeCloseTo(0.5, 6);
    expect(out100[25].visibility).toBeGreaterThanOrEqual(0.45);
    expect(out100[25].visibility).toBeLessThan(0.95);
    expect(bank.isOccluded(25)).toBe(false);

    // t = 250 ms: exact boundary -> still held
    const out250 = bank.filter(makeFrame(25, { x: 0.9, y: 0.9, visibility: 0.2 }), 250);
    expect(out250[25].x).toBeCloseTo(0.5, 6);
    expect(out250[25].visibility).toBeCloseTo(0.45, 6);
    expect(bank.isOccluded(25)).toBe(false);

    // t = 260 ms: past hold -> flagged occluded with visibility 0
    const out260 = bank.filter(makeFrame(25, { x: 0.9, y: 0.9, visibility: 0.2 }), 260);
    expect(bank.isOccluded(25)).toBe(true);
    expect(bank.getOccludedIndices()).toContain(25);
    expect(out260[25].visibility).toBe(0);

    // t = 300 ms: re-acquired -> filter reset so snaps cleanly to (0.65, 0.65)
    const out300 = bank.filter(makeFrame(25, { x: 0.65, y: 0.65, visibility: 0.92 }), 300);
    expect(bank.isOccluded(25)).toBe(false);
    expect(out300[25].x).toBeCloseTo(0.65, 6);
    expect(out300[25].y).toBeCloseTo(0.65, 6);
    expect(out300[25].visibility).toBe(0.92);
  });

  it('switches smoothing mode and resets occlusion state cleanly', () => {
    const bank = new PoseLandmarkFilterBank({ mode: 'one_euro' });
    expect(bank.getMode()).toBe('one_euro');
    bank.filter(makeFrame(12, { visibility: 0.1 }), 0);
    expect(bank.isOccluded(12)).toBe(true);

    bank.setMode('ema');
    expect(bank.getMode()).toBe('ema');
    expect(bank.isOccluded(12)).toBe(false);
  });
});

describe('MonotonicTimestampClock & nextMonotonicTimestampMs', () => {
  it('enforces strictly increasing positive integer timestamps even on duplicates/backwards/NaN', () => {
    expect(nextMonotonicTimestampMs(100, 100)).toBe(101);
    expect(nextMonotonicTimestampMs(50, 100)).toBe(101);
    expect(nextMonotonicTimestampMs(Number.NaN, 100)).toBe(101);

    const clock = new MonotonicTimestampClock();
    const t1 = clock.next(100);
    const t2 = clock.next(100);
    const t3 = clock.next(40);
    const t4 = clock.next(250);
    expect(t1).toBe(100);
    expect(t2).toBe(101);
    expect(t3).toBe(102);
    expect(t4).toBe(250);
    expect(clock.getLast()).toBe(250);

    clock.reset();
    expect(clock.getLast()).toBe(0);
  });
});

describe('OneEuroFilter1D & PoseLandmarkFilterBank adversarial regressions', () => {
  it('sanitizes NaN/negative/zero constructor options in OneEuroFilter1D', () => {
    const filter = new OneEuroFilter1D({
      minCutoff: Number.NaN,
      beta: Number.NaN,
      dCutoff: -5,
      minDtSec: 0,
    });
    expect(filter.filter(10, 0)).toBe(10);
    const s2 = filter.filter(20, 33);
    const s3 = filter.filter(30, 66);
    expect(Number.isFinite(s2)).toBe(true);
    expect(Number.isFinite(s3)).toBe(true);
    expect(s2).toBeGreaterThan(10);
    expect(s2).toBeLessThanOrEqual(20);
  });

  it('preserves monotonic lastValidTsMs when a visible frame arrives with NaN or backward timestamp', () => {
    const bank = new PoseLandmarkFilterBank({
      visibilityThreshold: 0.45,
      occlusionHoldMs: 250,
    });

    // t = 1000 ms: visible landmark
    bank.filter(makeFrame(12, { x: 0.4, y: 0.6, visibility: 0.95 }), 1000);
    expect(bank.isOccluded(12)).toBe(false);

    // Visible frames with NaN and backward timestamps must NOT reset lastValidTsMs
    const outNan = bank.filter(makeFrame(12, { x: 0.41, y: 0.61, visibility: 0.95 }), Number.NaN);
    expect(Number.isFinite(outNan[12].x)).toBe(true);
    bank.filter(makeFrame(12, { x: 0.42, y: 0.62, visibility: 0.95 }), 500);

    // t = 1033 ms (only 33ms after t = 1000ms): brief dip below visibility threshold stays HELD
    const outDip = bank.filter(makeFrame(12, { x: 0.9, y: 0.9, visibility: 0.1 }), 1033);
    expect(bank.isOccluded(12)).toBe(false);
    expect(outDip[12].visibility).toBeGreaterThanOrEqual(0.45);
    expect(outDip[12].x).toBeCloseTo(0.4, 3);

    // t = 1260 ms (260ms after t = 1000ms): now exceeds 250ms hold -> occluded
    const outExpired = bank.filter(makeFrame(12, { x: 0.9, y: 0.9, visibility: 0.1 }), 1260);
    expect(bank.isOccluded(12)).toBe(true);
    expect(outExpired[12].visibility).toBe(0);
  });

  it('returns finite 0 coordinates for never-seen occluded landmarks with NaN/Infinity coords', () => {
    const bank = new PoseLandmarkFilterBank();
    const frame = makeFrame(7, {
      x: Number.NaN,
      y: Number.POSITIVE_INFINITY,
      z: Number.NEGATIVE_INFINITY,
      visibility: 0.1,
    });
    const out = bank.filter(frame, 100);
    expect(bank.isOccluded(7)).toBe(true);
    expect(out[7].x).toBe(0);
    expect(out[7].y).toBe(0);
    expect(out[7].z).toBeUndefined();
    expect(out[7].visibility).toBe(0);
  });
});

describe('mediapipeLoader multi-mask cleanup safety', () => {
  function makeMockMask(options: {
    data?: Float32Array;
    throwOnRead?: boolean;
    width?: number;
    height?: number;
  }) {
    let closeCalls = 0;
    const mask = {
      width: options.width ?? 2,
      height: options.height ?? 2,
      hasFloat32Array: () => true,
      hasUint8Array: () => false,
      getAsFloat32Array: () => {
        if (options.throwOnRead) {
          throw new Error('Simulated WebGL read failure');
        }
        return options.data ?? new Float32Array([0.2, 0.8, 0.9, 0.1]);
      },
      getAsUint8Array: () => new Uint8Array([0, 255, 255, 0]),
      close: () => {
        closeCalls += 1;
      },
    } as unknown as MPMask;
    return { mask, getCloseCalls: () => closeCalls };
  }

  it('closes every sibling mask and result in extractPoseSegmentationMask even when extraction throws', () => {
    const m0 = makeMockMask({ throwOnRead: true });
    const m1 = makeMockMask({});
    let resultCloseCalls = 0;
    const result = {
      segmentationMasks: [m0.mask, m1.mask],
      close: () => {
        resultCloseCalls += 1;
      },
    } as unknown as PoseLandmarkerResult;

    expect(() => extractPoseSegmentationMask(result)).toThrow('Simulated WebGL read failure');
    expect(m0.getCloseCalls()).toBe(1);
    expect(m1.getCloseCalls()).toBe(1);
    expect(resultCloseCalls).toBe(1);

    // Happy path copies data and closes all masks once
    const ok0 = makeMockMask({ data: new Float32Array([0.1, 0.9, 0.5, 0.7]) });
    const ok1 = makeMockMask({});
    let okResClosed = 0;
    const okResult = {
      segmentationMasks: [ok0.mask, ok1.mask],
      close: () => {
        okResClosed += 1;
      },
    } as unknown as PoseLandmarkerResult;
    const extracted = extractPoseSegmentationMask(okResult);
    expect(extracted?.data).toEqual(new Float32Array([0.1, 0.9, 0.5, 0.7]));
    expect(ok0.getCloseCalls()).toBe(1);
    expect(ok1.getCloseCalls()).toBe(1);
    expect(okResClosed).toBe(1);
  });

  it('closes every confidenceMask, categoryMask, and result in extractSegmenterConfidenceMask even when extraction throws', () => {
    const bg = makeMockMask({});
    const fg = makeMockMask({ throwOnRead: true });
    const cat = makeMockMask({});
    let resultCloseCalls = 0;
    const result = {
      confidenceMasks: [bg.mask, fg.mask],
      categoryMask: cat.mask,
      close: () => {
        resultCloseCalls += 1;
      },
    } as unknown as ImageSegmenterResult;

    expect(() => extractSegmenterConfidenceMask(result)).toThrow('Simulated WebGL read failure');
    expect(bg.getCloseCalls()).toBe(1);
    expect(fg.getCloseCalls()).toBe(1);
    expect(cat.getCloseCalls()).toBe(1);
    expect(resultCloseCalls).toBe(1);
  });
});
