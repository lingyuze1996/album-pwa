import exifr from 'exifr';

const THUMB_MAX_SIDE = 400;
const PREVIEW_MAX_SIDE = 1600;

export interface ProcessedMedia {
  width: number | null;
  height: number | null;
  durationMs: number | null;
  takenAt: number;
  thumb: Blob | null;
  preview: Blob | null;
}

function canvasToWebpBlob(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  maxSide: number,
  quality: number
): Promise<Blob | null> {
  const scale = Math.min(1, maxSide / Math.max(srcWidth, srcHeight));
  const width = Math.max(1, Math.round(srcWidth * scale));
  const height = Math.max(1, Math.round(srcHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.resolve(null);

  ctx.drawImage(source, 0, 0, width, height);

  return new Promise((resolve) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
          return;
        }
        // Fallback to JPEG if browser cannot encode WebP
        canvas.toBlob((fallback) => resolve(fallback), 'image/jpeg', quality);
      },
      'image/webp',
      quality
    );
  });
}

async function extractTakenAt(file: File): Promise<number> {
  if (file.type.startsWith('image/')) {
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
  try {
    const bitmap = await createImageBitmap(file);
    try {
      const width = bitmap.width;
      const height = bitmap.height;
      const [thumb, preview] = await Promise.all([
        canvasToWebpBlob(bitmap, width, height, THUMB_MAX_SIDE, 0.78),
        canvasToWebpBlob(bitmap, width, height, PREVIEW_MAX_SIDE, 0.84),
      ]);
      return { width, height, durationMs: null, takenAt, thumb, preview };
    } finally {
      bitmap.close();
    }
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
        thumb = await canvasToWebpBlob(video, width, height, THUMB_MAX_SIDE, 0.78);
      } catch {
        // Ignore poster-frame failures; original video still uploads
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
  const takenAt = await extractTakenAt(file);
  if (file.type.startsWith('image/')) {
    return processImage(file, takenAt);
  }
  if (file.type.startsWith('video/')) {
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
