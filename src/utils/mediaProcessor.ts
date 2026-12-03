import exifr from 'exifr';
import { DERIVATIVE_LIMITS } from '../../types/metadata';

const MIN_DERIVATIVE_SIDE = 64;
const QUALITY_STEPS = [0.84, 0.72, 0.58, 0.45, 0.35] as const;

const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
  avif: 'image/avif',
  bmp: 'image/bmp',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  '3gp': 'video/3gpp',
};

export function inferMimeType(file: File): string {
  if (
    file.type &&
    (file.type.startsWith('image/') || file.type.startsWith('video/'))
  ) {
    return file.type;
  }
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return MIME_BY_EXT[ext] ?? file.type ?? '';
}

export function isSupportedMediaFile(file: File): boolean {
  const mime = inferMimeType(file);
  return mime.startsWith('image/') || mime.startsWith('video/');
}

export interface ProcessedMedia {
  width: number | null;
  height: number | null;
  durationMs: number | null;
  takenAt: number;
  thumb: Blob | null;
  preview: Blob | null;
}

export function encodeCanvasBlob(
  canvas: HTMLCanvasElement,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(
      (blob) => {
        // Safari silently falls back to uncompressed image/png when asked for image/webp;
        // detect that and re-encode as JPEG instead.
        if (blob && blob.type === 'image/webp') {
          resolve(blob);
          return;
        }
        canvas.toBlob((jpeg) => resolve(jpeg), 'image/jpeg', quality);
      },
      'image/webp',
      quality
    );
  });
}

export async function renderSizedDerivative(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  initialMaxSide: number,
  initialQuality: number,
  maxBytes: number,
  encodeFn: (canvas: HTMLCanvasElement, quality: number) => Promise<Blob | null> = encodeCanvasBlob
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  let maxSide = Math.min(initialMaxSide, Math.max(srcWidth, srcHeight));

  const drawAtMaxSide = (side: number): boolean => {
    const scale = Math.min(1, side / Math.max(srcWidth, srcHeight));
    const width = Math.max(1, Math.round(srcWidth * scale));
    const height = Math.max(1, Math.round(srcHeight * scale));
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.drawImage(source, 0, 0, width, height);
    return true;
  };

  // Phase 1: Try quality steps at full target maxSide
  if (!drawAtMaxSide(maxSide)) {
    throw new Error('Failed to initialize 2D canvas context for derivative.');
  }

  const qualities = [
    initialQuality,
    ...QUALITY_STEPS.filter((q) => q < initialQuality),
  ];

  let lastBlob: Blob | null = null;
  for (const quality of qualities) {
    const blob = await encodeFn(canvas, quality);
    if (!blob || blob.size === 0) {
      throw new Error('Failed to encode image derivative.');
    }
    if (blob.size <= maxBytes) {
      return blob;
    }
    lastBlob = blob;
  }

  // Phase 2: Adaptively shrink dimensions using area ratio until within maxBytes
  const minQuality = qualities[qualities.length - 1];
  for (let round = 0; round < 6 && lastBlob && maxSide > MIN_DERIVATIVE_SIDE; round++) {
    const ratio = Math.min(0.85, Math.sqrt(maxBytes / lastBlob.size) * 0.9);
    const nextSide = Math.max(MIN_DERIVATIVE_SIDE, Math.floor(maxSide * ratio));
    if (nextSide >= maxSide) break;
    maxSide = nextSide;

    if (!drawAtMaxSide(maxSide)) {
      throw new Error('Failed to resize 2D canvas context for derivative.');
    }

    const blob = await encodeFn(canvas, minQuality);
    if (!blob || blob.size === 0) {
      throw new Error('Failed to encode resized image derivative.');
    }
    if (blob.size <= maxBytes) {
      return blob;
    }
    lastBlob = blob;
  }

  throw new Error(
    `Could not compress derivative under ${Math.round(maxBytes / 1024)} KiB (final size: ${Math.round((lastBlob?.size ?? 0) / 1024)} KiB).`
  );
}

async function extractTakenAt(file: File, mimeType: string): Promise<number> {
  if (mimeType.startsWith('image/')) {
    try {
      const exif = await exifr.parse(file, ['DateTimeOriginal', 'CreateDate']);
      const date: unknown = exif?.DateTimeOriginal ?? exif?.CreateDate;
      if (date instanceof Date && !Number.isNaN(date.getTime())) {
        return date.getTime();
      }
    } catch {
      // Ignore EXIF parse failures for non-EXIF formats
    }
  }
  return file.lastModified > 0 ? file.lastModified : Date.now();
}

async function processImage(
  file: File,
  takenAt: number
): Promise<ProcessedMedia> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    // Browser cannot decode format (e.g., HEIC on non-Safari); still allow original upload
    return {
      width: null,
      height: null,
      durationMs: null,
      takenAt,
      thumb: null,
      preview: null,
    };
  }

  try {
    const width = bitmap.width;
    const height = bitmap.height;
    const [thumb, preview] = await Promise.all([
      renderSizedDerivative(
        bitmap,
        width,
        height,
        DERIVATIVE_LIMITS.thumbMaxSide,
        0.78,
        DERIVATIVE_LIMITS.thumbMaxBytes
      ),
      renderSizedDerivative(
        bitmap,
        width,
        height,
        DERIVATIVE_LIMITS.previewMaxSide,
        0.84,
        DERIVATIVE_LIMITS.previewMaxBytes
      ),
    ]);
    return { width, height, durationMs: null, takenAt, thumb, preview };
  } finally {
    bitmap.close();
  }
}

async function processVideo(
  file: File,
  takenAt: number
): Promise<ProcessedMedia> {
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'metadata';

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(
        () => reject(new Error('Video metadata timeout')),
        10_000
      );
      video.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Video load failed'));
      };
      video.src = objectUrl;
    });

    const width = video.videoWidth || null;
    const height = video.videoHeight || null;
    const durationMs =
      Number.isFinite(video.duration) && video.duration > 0
        ? Math.round(video.duration * 1000)
        : null;

    let thumb: Blob | null = null;
    if (width && height) {
      try {
        const targetTime =
          Number.isFinite(video.duration) && video.duration > 0.2
            ? Math.min(0.5, video.duration / 4)
            : 0;
        await new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(
            () => reject(new Error('Seek timeout')),
            6_000
          );
          video.onseeked = () => {
            window.clearTimeout(timer);
            resolve();
          };
          video.onerror = () => {
            window.clearTimeout(timer);
            reject(new Error('Seek failed'));
          };
          video.currentTime = targetTime;
        });
        thumb = await renderSizedDerivative(
          video,
          width,
          height,
          DERIVATIVE_LIMITS.thumbMaxSide,
          0.78,
          DERIVATIVE_LIMITS.thumbMaxBytes
        );
      } catch {
        // Ignore poster-frame capture failures on unsupported video codecs
      }
    }

    return { width, height, durationMs, takenAt, thumb, preview: null };
  } catch {
    return {
      width: null,
      height: null,
      durationMs: null,
      takenAt,
      thumb: null,
      preview: null,
    };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}

export async function processMediaFile(file: File): Promise<ProcessedMedia> {
  const mimeType = inferMimeType(file);
  const takenAt = await extractTakenAt(file, mimeType);
  if (mimeType.startsWith('image/')) {
    return processImage(file, takenAt);
  }
  if (mimeType.startsWith('video/')) {
    return processVideo(file, takenAt);
  }
  return {
    width: null,
    height: null,
    durationMs: null,
    takenAt,
    thumb: null,
    preview: null,
  };
}
