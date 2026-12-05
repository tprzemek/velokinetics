export type CameraFacingMode = 'user' | 'environment';

export type CameraErrorCode =
  | 'insecure_context'
  | 'unsupported_browser'
  | 'permission_denied'
  | 'no_device'
  | 'device_busy'
  | 'overconstrained'
  | 'unknown';

export interface CameraErrorInfo {
  code: CameraErrorCode;
  message: string;
  userMessage: string;
}

export interface CameraStartOptions {
  facingMode?: CameraFacingMode; // default 'environment'
  idealWidth?: number; // default 1280
  idealHeight?: number; // default 720
  idealFps?: number; // default 30
}

export type CameraStreamOutcome =
  | {
      ok: true;
      stream: MediaStream;
      facingMode: CameraFacingMode;
      shouldMirror: boolean;
      settings: { width: number; height: number; frameRate?: number };
    }
  | {
      ok: false;
      error: CameraErrorInfo;
    };

export function shouldMirrorCamera(facingMode: CameraFacingMode): boolean {
  return facingMode === 'user';
}

export function categorizeCameraError(err: unknown): CameraErrorInfo {
  const errObj = err as { name?: unknown; message?: unknown } | null;
  const name = typeof errObj?.name === 'string' ? errObj.name : '';
  const message =
    typeof errObj?.message === 'string' && errObj.message.length > 0
      ? errObj.message
      : name || 'Camera error';

  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return {
        code: 'permission_denied',
        message,
        userMessage:
          'Camera permission denied. Switched to Demo Mode — enable camera access in browser settings or upload a video.',
      };
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return {
        code: 'no_device',
        message,
        userMessage:
          'Camera unavailable — no camera device detected. Switched to Demo Mode (or upload a video).',
      };
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return {
        code: 'device_busy',
        message,
        userMessage:
          'Camera unavailable — currently in use by another app or failed to start. Switched to Demo Mode.',
      };
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return {
        code: 'overconstrained',
        message,
        userMessage:
          'Camera unavailable — requested resolution or lens is unsupported. Switched to Demo Mode.',
      };
    default:
      return {
        code: 'unknown',
        message,
        userMessage:
          'Camera unavailable — could not start live camera. Switched to Demo Mode or upload a recorded video.',
      };
  }
}

export async function startCameraStream(
  options: CameraStartOptions = {}
): Promise<CameraStreamOutcome> {
  const facingMode: CameraFacingMode = options.facingMode ?? 'environment';
  const idealWidth = options.idealWidth ?? 1280;
  const idealHeight = options.idealHeight ?? 720;
  const idealFps = options.idealFps ?? 30;

  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return {
      ok: false,
      error: {
        code: 'insecure_context',
        message: 'Camera requires HTTPS or localhost',
        userMessage:
          'Live camera requires HTTPS (or localhost). Switch to Demo Mode or upload a video.',
      },
    };
  }

  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function'
  ) {
    return {
      ok: false,
      error: {
        code: 'unsupported_browser',
        message: 'MediaDevices.getUserMedia is not available',
        userMessage:
          'This browser does not support live camera capture. Switch to Demo Mode or upload a video.',
      },
    };
  }

  const constraintLadder: MediaStreamConstraints[] = [
    {
      audio: false,
      video: {
        facingMode: { ideal: facingMode },
        width: { ideal: idealWidth },
        height: { ideal: idealHeight },
        frameRate: { ideal: idealFps },
      },
    },
    {
      audio: false,
      video: { facingMode },
    },
    {
      audio: false,
      video: true,
    },
  ];

  let lastError: unknown = null;

  for (let i = 0; i < constraintLadder.length; i += 1) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraintLadder[i]);
      const track = stream.getVideoTracks()[0];
      const settings = track ? track.getSettings() : {};
      return {
        ok: true,
        stream,
        facingMode,
        shouldMirror: shouldMirrorCamera(facingMode),
        settings: {
          width: settings.width ?? idealWidth,
          height: settings.height ?? idealHeight,
          frameRate: settings.frameRate,
        },
      };
    } catch (err) {
      lastError = err;
      const categorized = categorizeCameraError(err);
      if (categorized.code !== 'overconstrained') {
        return { ok: false, error: categorized };
      }
    }
  }

  return {
    ok: false,
    error: categorizeCameraError(lastError),
  };
}

export function stopCameraStream(
  stream: MediaStream | null | undefined,
  videoEl?: HTMLVideoElement | null
): void {
  if (stream) {
    const tracks = stream.getTracks();
    for (let i = 0; i < tracks.length; i += 1) {
      try {
        tracks[i].stop();
      } catch {
        // Ignore teardown errors
      }
    }
  }
  if (videoEl) {
    try {
      videoEl.pause();
      videoEl.srcObject = null;
    } catch {
      // Ignore video element teardown errors
    }
  }
}

export async function toggleCameraFacing(
  currentStream: MediaStream | null,
  currentFacing: CameraFacingMode,
  options: Omit<CameraStartOptions, 'facingMode'> = {}
): Promise<CameraStreamOutcome> {
  // Always release current hardware track BEFORE opening opposite lens on mobile Safari/Chrome
  stopCameraStream(currentStream);
  const nextFacing: CameraFacingMode = currentFacing === 'user' ? 'environment' : 'user';
  return startCameraStream({ ...options, facingMode: nextFacing });
}

export async function attachStreamToVideo(
  videoEl: HTMLVideoElement,
  stream: MediaStream
): Promise<void> {
  videoEl.playsInline = true;
  videoEl.muted = true;
  videoEl.autoplay = true;
  videoEl.srcObject = stream;

  if (videoEl.readyState < 1) {
    await new Promise<void>((resolve) => {
      const onLoaded = (): void => {
        videoEl.removeEventListener('loadedmetadata', onLoaded);
        resolve();
      };
      videoEl.addEventListener('loadedmetadata', onLoaded, { once: true });
    });
  }

  await videoEl.play();
}

const RECORDER_MIME_CANDIDATES = [
  'video/mp4',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
] as const;

export function probeSupportedRecorderMimeType(): string | null {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return null;
  }
  for (const mime of RECORDER_MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // Continue probing
    }
  }
  return null;
}
