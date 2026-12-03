import { afterEach, describe, expect, it, vi } from 'vitest';
import { DERIVATIVE_LIMITS } from '../../types/metadata';
import {
  encodeCanvasBlob,
  inferMimeType,
  renderSizedDerivative,
} from './mediaProcessor';

function mockDocumentCanvas() {
  const drawImage = vi.fn();
  const fakeCanvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => ({ drawImage })),
    toBlob: vi.fn(),
  };

  vi.stubGlobal('document', {
    createElement: vi.fn(() => fakeCanvas),
  });

  return { fakeCanvas, drawImage };
}

describe('mediaProcessor', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('re-encodes as JPEG when Safari silently falls back to image/png for image/webp', async () => {
    const calls: string[] = [];
    const fakeCanvas = {
      toBlob(cb: (blob: Blob | null) => void, type?: string) {
        calls.push(type ?? '');
        if (type === 'image/webp') {
          // Simulate Safari returning uncompressed image/png instead of webp
          cb(new Blob([new Uint8Array(4_000_000)], { type: 'image/png' }));
          return;
        }
        cb(new Blob([new Uint8Array(120_000)], { type: 'image/jpeg' }));
      },
    } as unknown as HTMLCanvasElement;

    const blob = await encodeCanvasBlob(fakeCanvas, 0.84);
    expect(calls).toEqual(['image/webp', 'image/jpeg']);
    expect(blob?.type).toBe('image/jpeg');
    expect(blob?.size).toBe(120_000);
  });

  it('adaptively reduces quality and dimensions until derivative fits DERIVATIVE_LIMITS', async () => {
    mockDocumentCanvas();
    const seenDims: Array<{ w: number; h: number; q: number }> = [];

    // Synthetic encoder whose output scales linearly with pixel area * quality
    const encoder = async (canvas: HTMLCanvasElement, quality: number) => {
      seenDims.push({ w: canvas.width, h: canvas.height, q: quality });
      const bytes = Math.round(canvas.width * canvas.height * quality * 3);
      return new Blob([new Uint8Array(bytes)], { type: 'image/webp' });
    };

    const blob = await renderSizedDerivative(
      {} as CanvasImageSource,
      4000,
      3000,
      DERIVATIVE_LIMITS.previewMaxSide,
      0.84,
      DERIVATIVE_LIMITS.previewMaxBytes,
      encoder
    );

    expect(blob.size).toBeLessThanOrEqual(DERIVATIVE_LIMITS.previewMaxBytes);
    // Must have started at 1600x1200 and reduced quality/dimensions to converge
    expect(seenDims[0]).toEqual({ w: 1600, h: 1200, q: 0.84 });
    expect(seenDims.length).toBeGreaterThan(1);
  });

  it('infers MIME type from extension when browser leaves file.type empty', () => {
    const heic = { name: 'IMG_001.HEIC', type: '' } as File;
    const mov = { name: 'clip.MOV', type: '' } as File;
    expect(inferMimeType(heic)).toBe('image/heic');
    expect(inferMimeType(mov)).toBe('video/quicktime');
  });
});
