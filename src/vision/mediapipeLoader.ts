import type {
  FilesetResolver,
  ImageSegmenter,
  ImageSegmenterResult,
  MPMask,
  PoseLandmarker,
  PoseLandmarkerResult,
} from '@mediapipe/tasks-vision';

export type VisionDelegate = 'GPU' | 'CPU';
export type VisionRunningMode = 'IMAGE' | 'VIDEO';
export type PoseModelQuality = 'lite' | 'full';
export type SegmenterVariant = 'portrait' | 'landscape';

export const WASM_LOCAL_PATH = './wasm';
export const WASM_CDN_PATH = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm';

export const POSE_MODEL_URLS: Record<PoseModelQuality, string> = {
  lite: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
  full: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
};

export const SEGMENTER_MODEL_URLS: Record<SegmenterVariant, string> = {
  portrait:
    'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
  landscape:
    'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter_landscape/float16/latest/selfie_segmenter_landscape.tflite',
};

export interface VisionLoadResult<T> {
  status: 'ready' | 'demo';
  instance?: T;
  delegate?: VisionDelegate;
  wasmSource?: 'local' | 'cdn';
  error?: string;
}

export interface PoseLoaderOptions {
  quality?: PoseModelQuality; // default 'lite'
  runningMode?: VisionRunningMode; // default 'VIDEO'
  outputSegmentationMasks?: boolean; // default false
  numPoses?: number; // default 1
}

export interface SegmenterLoaderOptions {
  variant?: SegmenterVariant; // default 'portrait'
  runningMode?: VisionRunningMode; // default 'IMAGE'
  outputConfidenceMasks?: boolean; // default true
  outputCategoryMask?: boolean; // default false
}

export interface ExtractedFloatMask {
  data: Float32Array;
  width: number;
  height: number;
}

type VisionWasmFileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;

interface CachedFileset {
  fileset: VisionWasmFileset;
  wasmSource: 'local' | 'cdn';
}

interface CachedPoseEntry {
  instance: PoseLandmarker;
  quality: PoseModelQuality;
  runningMode: VisionRunningMode;
  outputSegmentationMasks: boolean;
  numPoses: number;
  delegate: VisionDelegate;
  wasmSource: 'local' | 'cdn';
}

interface CachedSegmenterEntry {
  instance: ImageSegmenter;
  variant: SegmenterVariant;
  runningMode: VisionRunningMode;
  outputConfidenceMasks: boolean;
  outputCategoryMask: boolean;
  delegate: VisionDelegate;
  wasmSource: 'local' | 'cdn';
}

let filesetPromise: Promise<CachedFileset> | null = null;
let cachedPose: CachedPoseEntry | null = null;
let cachedSegmenter: CachedSegmenterEntry | null = null;
let poseLoadPromise: Promise<VisionLoadResult<PoseLandmarker>> | null = null;
let poseLoadKey: string | null = null;
let segmenterLoadPromise: Promise<VisionLoadResult<ImageSegmenter>> | null = null;
let segmenterLoadKey: string | null = null;
let visionGeneration = 0;

function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string') return err;
  return 'Vision runtime unavailable';
}

async function probeLocalWasm(): Promise<boolean> {
  if (typeof fetch !== 'function') return false;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    controller !== null ? globalThis.setTimeout(() => controller.abort(), 2500) : null;
  try {
    const res = await fetch(`${WASM_LOCAL_PATH}/vision_wasm_internal.wasm`, {
      method: 'HEAD',
      signal: controller?.signal,
    });
    const contentType = res.headers.get('content-type') ?? '';
    return res.ok && !contentType.includes('text/html');
  } catch {
    return false;
  } finally {
    if (timer !== null) {
      globalThis.clearTimeout(timer);
    }
  }
}

async function resolveVisionFileset(): Promise<CachedFileset> {
  if (filesetPromise) return filesetPromise;

  filesetPromise = (async () => {
    const vision = await import('@mediapipe/tasks-vision');
    const localAvailable = await probeLocalWasm();

    if (localAvailable) {
      try {
        const fileset = await vision.FilesetResolver.forVisionTasks(WASM_LOCAL_PATH);
        return { fileset, wasmSource: 'local' as const };
      } catch {
        // Fall through to CDN
      }
    }

    const fileset = await vision.FilesetResolver.forVisionTasks(WASM_CDN_PATH);
    return { fileset, wasmSource: 'cdn' as const };
  })();

  try {
    return await filesetPromise;
  } catch (err) {
    filesetPromise = null;
    throw err;
  }
}

/**
 * Lazy singleton PoseLandmarker loader with `./wasm` -> CDN fallback
 * and `GPU -> CPU -> Demo` 3-tier graceful degradation (never rejects).
 */
export async function loadPoseLandmarker(
  options: PoseLoaderOptions = {}
): Promise<VisionLoadResult<PoseLandmarker>> {
  const quality: PoseModelQuality = options.quality ?? 'lite';
  const runningMode: VisionRunningMode = options.runningMode ?? 'VIDEO';
  const outputSegmentationMasks = options.outputSegmentationMasks ?? false;
  const numPoses = options.numPoses ?? 1;
  const configKey = `${quality}|${runningMode}|${outputSegmentationMasks}|${numPoses}`;

  while (poseLoadPromise !== null) {
    if (poseLoadKey === configKey) {
      return poseLoadPromise;
    }
    await poseLoadPromise;
  }

  const generation = visionGeneration;
  const task = (async (): Promise<VisionLoadResult<PoseLandmarker>> => {
    try {
      if (
        cachedPose !== null &&
        cachedPose.quality === quality &&
        cachedPose.outputSegmentationMasks === outputSegmentationMasks &&
        cachedPose.numPoses === numPoses
      ) {
        if (cachedPose.runningMode !== runningMode) {
          await cachedPose.instance.setOptions({ runningMode });
          cachedPose.runningMode = runningMode;
        }
        return {
          status: 'ready',
          instance: cachedPose.instance,
          delegate: cachedPose.delegate,
          wasmSource: cachedPose.wasmSource,
        };
      }

      if (cachedPose !== null) {
        try {
          cachedPose.instance.close();
        } catch {
          // Ignore teardown errors
        }
        cachedPose = null;
      }

      const vision = await import('@mediapipe/tasks-vision');
      const { fileset, wasmSource } = await resolveVisionFileset();

      const delegates: VisionDelegate[] = ['GPU', 'CPU'];
      let lastError: unknown = null;

      for (const delegate of delegates) {
        try {
          const instance = await vision.PoseLandmarker.createFromOptions(fileset, {
            baseOptions: {
              modelAssetPath: POSE_MODEL_URLS[quality],
              delegate,
            },
            runningMode,
            numPoses,
            minPoseDetectionConfidence: 0.5,
            minPosePresenceConfidence: 0.5,
            minTrackingConfidence: 0.5,
            outputSegmentationMasks,
          });

          if (generation !== visionGeneration) {
            try {
              instance.close();
            } catch {
              // Ignore teardown errors
            }
            return {
              status: 'demo',
              error: 'Vision singleton disposed during initialization',
            };
          }

          cachedPose = {
            instance,
            quality,
            runningMode,
            outputSegmentationMasks,
            numPoses,
            delegate,
            wasmSource,
          };

          return {
            status: 'ready',
            instance,
            delegate,
            wasmSource,
          };
        } catch (err) {
          lastError = err;
        }
      }

      return {
        status: 'demo',
        error: errorMessage(lastError),
      };
    } catch (err) {
      return {
        status: 'demo',
        error: errorMessage(err),
      };
    }
  })();

  poseLoadPromise = task;
  poseLoadKey = configKey;
  try {
    return await task;
  } finally {
    if (poseLoadPromise === task) {
      poseLoadPromise = null;
      poseLoadKey = null;
    }
  }
}

/**
 * Lazy singleton ImageSegmenter loader with `./wasm` -> CDN fallback
 * and `GPU -> CPU -> Demo` 3-tier graceful degradation (never rejects).
 */
export async function loadImageSegmenter(
  options: SegmenterLoaderOptions = {}
): Promise<VisionLoadResult<ImageSegmenter>> {
  const variant: SegmenterVariant = options.variant ?? 'portrait';
  const runningMode: VisionRunningMode = options.runningMode ?? 'IMAGE';
  const outputConfidenceMasks = options.outputConfidenceMasks ?? true;
  const outputCategoryMask = options.outputCategoryMask ?? false;
  const configKey = `${variant}|${runningMode}|${outputConfidenceMasks}|${outputCategoryMask}`;

  while (segmenterLoadPromise !== null) {
    if (segmenterLoadKey === configKey) {
      return segmenterLoadPromise;
    }
    await segmenterLoadPromise;
  }

  const generation = visionGeneration;
  const task = (async (): Promise<VisionLoadResult<ImageSegmenter>> => {
    try {
      if (
        cachedSegmenter !== null &&
        cachedSegmenter.variant === variant &&
        cachedSegmenter.outputConfidenceMasks === outputConfidenceMasks &&
        cachedSegmenter.outputCategoryMask === outputCategoryMask
      ) {
        if (cachedSegmenter.runningMode !== runningMode) {
          await cachedSegmenter.instance.setOptions({ runningMode });
          cachedSegmenter.runningMode = runningMode;
        }
        return {
          status: 'ready',
          instance: cachedSegmenter.instance,
          delegate: cachedSegmenter.delegate,
          wasmSource: cachedSegmenter.wasmSource,
        };
      }

      if (cachedSegmenter !== null) {
        try {
          cachedSegmenter.instance.close();
        } catch {
          // Ignore teardown errors
        }
        cachedSegmenter = null;
      }

      const vision = await import('@mediapipe/tasks-vision');
      const { fileset, wasmSource } = await resolveVisionFileset();

      const delegates: VisionDelegate[] = ['GPU', 'CPU'];
      let lastError: unknown = null;

      for (const delegate of delegates) {
        try {
          const instance = await vision.ImageSegmenter.createFromOptions(fileset, {
            baseOptions: {
              modelAssetPath: SEGMENTER_MODEL_URLS[variant],
              delegate,
            },
            runningMode,
            outputConfidenceMasks,
            outputCategoryMask,
          });

          if (generation !== visionGeneration) {
            try {
              instance.close();
            } catch {
              // Ignore teardown errors
            }
            return {
              status: 'demo',
              error: 'Vision singleton disposed during initialization',
            };
          }

          cachedSegmenter = {
            instance,
            variant,
            runningMode,
            outputConfidenceMasks,
            outputCategoryMask,
            delegate,
            wasmSource,
          };

          return {
            status: 'ready',
            instance,
            delegate,
            wasmSource,
          };
        } catch (err) {
          lastError = err;
        }
      }

      return {
        status: 'demo',
        error: errorMessage(lastError),
      };
    } catch (err) {
      return {
        status: 'demo',
        error: errorMessage(err),
      };
    }
  })();

  segmenterLoadPromise = task;
  segmenterLoadKey = configKey;
  try {
    return await task;
  } finally {
    if (segmenterLoadPromise === task) {
      segmenterLoadPromise = null;
      segmenterLoadKey = null;
    }
  }
}

export function disposeVisionSingletons(): void {
  visionGeneration += 1;
  poseLoadPromise = null;
  poseLoadKey = null;
  segmenterLoadPromise = null;
  segmenterLoadKey = null;
  if (cachedPose !== null) {
    try {
      cachedPose.instance.close();
    } catch {
      // Ignore teardown errors
    }
    cachedPose = null;
  }
  if (cachedSegmenter !== null) {
    try {
      cachedSegmenter.instance.close();
    } catch {
      // Ignore teardown errors
    }
    cachedSegmenter = null;
  }
  filesetPromise = null;
}

// ============================================================================
// Strict Monotonic Timestamp Guard (MediaPipe VIDEO mode requirement)
// ============================================================================

export function nextMonotonicTimestampMs(
  rawTimestampMs: number,
  lastTimestampMs: number
): number {
  const candidate = Number.isFinite(rawTimestampMs) ? Math.round(rawTimestampMs) : 0;
  const minNext = Number.isFinite(lastTimestampMs) ? Math.floor(lastTimestampMs) + 1 : 1;
  return Math.max(minNext, candidate, 1);
}

export class MonotonicTimestampClock {
  private lastTsMs = 0;

  next(rawTimestampMs?: number): number {
    const raw =
      rawTimestampMs !== undefined
        ? rawTimestampMs
        : typeof performance !== 'undefined'
          ? performance.now()
          : Date.now();
    this.lastTsMs = nextMonotonicTimestampMs(raw, this.lastTsMs);
    return this.lastTsMs;
  }

  getLast(): number {
    return this.lastTsMs;
  }

  reset(): void {
    this.lastTsMs = 0;
  }
}

// ============================================================================
// Safe MPMask Extraction (Copies before mask.close() in try/finally)
// ============================================================================

export function extractFloat32Mask(
  mask: MPMask | null | undefined
): ExtractedFloatMask | null {
  if (!mask) return null;
  try {
    let copied: Float32Array;
    if (mask.hasFloat32Array()) {
      copied = new Float32Array(mask.getAsFloat32Array());
    } else if (mask.hasUint8Array()) {
      const u8 = mask.getAsUint8Array();
      copied = new Float32Array(u8.length);
      for (let i = 0; i < u8.length; i += 1) {
        copied[i] = u8[i] / 255;
      }
    } else {
      copied = new Float32Array(mask.getAsFloat32Array());
    }
    return {
      data: copied,
      width: mask.width,
      height: mask.height,
    };
  } finally {
    try {
      mask.close();
    } catch {
      // Ignore double-close errors
    }
  }
}

export function extractPoseSegmentationMask(
  result: PoseLandmarkerResult
): ExtractedFloatMask | null {
  const masks = result.segmentationMasks ?? [];
  const closed = new Set<MPMask>();
  try {
    if (masks.length === 0) return null;
    const primary = masks[0];
    if (primary) {
      closed.add(primary);
    }
    return extractFloat32Mask(primary);
  } finally {
    for (let i = 0; i < masks.length; i += 1) {
      const m = masks[i];
      if (!m || closed.has(m)) continue;
      closed.add(m);
      try {
        m.close();
      } catch {
        // Ignore
      }
    }
    try {
      result.close?.();
    } catch {
      // Ignore
    }
  }
}

export function extractSegmenterConfidenceMask(
  result: ImageSegmenterResult
): ExtractedFloatMask | null {
  const masks = result.confidenceMasks ?? [];
  const closed = new Set<MPMask>();
  try {
    if (masks.length === 0) return null;
    const targetIndex = masks.length >= 2 ? 1 : 0;
    const primary = masks[targetIndex];
    if (primary) {
      closed.add(primary);
    }
    return extractFloat32Mask(primary);
  } finally {
    for (let i = 0; i < masks.length; i += 1) {
      const m = masks[i];
      if (!m || closed.has(m)) continue;
      closed.add(m);
      try {
        m.close();
      } catch {
        // Ignore
      }
    }
    if (result.categoryMask && !closed.has(result.categoryMask)) {
      closed.add(result.categoryMask);
      try {
        result.categoryMask.close();
      } catch {
        // Ignore
      }
    }
    try {
      result.close?.();
    } catch {
      // Ignore
    }
  }
}
