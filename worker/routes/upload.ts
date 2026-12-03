import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { DERIVATIVE_LIMITS, type MediaKind } from '../../types/metadata';
import type { AuthEnv } from '../middleware/auth';
import {
  attachDerivatives,
  completeMediaUpload,
  deleteMediaRow,
  getMediaRowById,
  getTimelineItemById,
  insertPendingMedia,
} from '../services/database';
import { getStorageProvider } from '../services/storage';

const upload = new Hono<AuthEnv>();

function derivativeExt(contentType: string): 'jpg' | 'webp' {
  return contentType === 'image/jpeg' ? 'jpg' : 'webp';
}

function resolveMediaKind(mimeType: string): MediaKind {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  throw new HTTPException(400, {
    message: 'Only image/* and video/* files are supported.',
  });
}

upload.post('/init', async (c) => {
  const user = c.get('user');
  const body = await c.req.json().catch(() => ({}));

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const mimeType =
    typeof body.mimeType === 'string' ? body.mimeType.trim() : '';
  const size = Number(body.size);

  if (!name || !mimeType || !Number.isFinite(size) || size <= 0) {
    throw new HTTPException(400, {
      message: 'Valid name, mimeType, and positive size are required.',
    });
  }

  const mediaKind = resolveMediaKind(mimeType);
  const takenAt =
    Number.isFinite(Number(body.takenAt)) && Number(body.takenAt) > 0
      ? Math.floor(Number(body.takenAt))
      : Date.now();
  const width =
    Number.isFinite(Number(body.width)) && Number(body.width) > 0
      ? Math.floor(Number(body.width))
      : null;
  const height =
    Number.isFinite(Number(body.height)) && Number(body.height) > 0
      ? Math.floor(Number(body.height))
      : null;
  const durationMs =
    Number.isFinite(Number(body.durationMs)) && Number(body.durationMs) >= 0
      ? Math.floor(Number(body.durationMs))
      : null;

  const id = crypto.randomUUID();
  const provider = getStorageProvider('google_drive');
  const origin = c.req.header('Origin') ?? new URL(c.req.url).origin;

  const { uploadUrl } = await provider.initDirectUpload(c.env, {
    filename: name,
    mimeType,
    totalBytes: size,
    takenAt,
    mediaId: id,
    origin,
  });

  await insertPendingMedia(c.env, {
    id,
    name,
    size,
    mimeType,
    mediaKind,
    width,
    height,
    durationMs,
    takenAt,
    storageProvider: provider.name,
    uploadedBy: user.id,
  });

  return c.json({ id, uploadUrl, status: 'pending' }, 201);
});

upload.put('/:id/derivatives', async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');
  const media = await getMediaRowById(c.env, id);

  if (!media) {
    throw new HTTPException(404, { message: 'Upload record not found.' });
  }
  if (media.uploaded_by !== user.id && user.role !== 'admin') {
    throw new HTTPException(403, { message: 'Forbidden' });
  }

  const form = await c.req.formData();
  const thumbEntry = form.get('thumb');
  const previewEntry = form.get('preview');

  let thumbKey: string | null = null;
  let previewKey: string | null = null;

  if (thumbEntry instanceof File && thumbEntry.size > 0) {
    if (thumbEntry.size > DERIVATIVE_LIMITS.thumbMaxBytes) {
      throw new HTTPException(400, {
        message: `Thumbnail exceeds maximum allowed size (${Math.round(DERIVATIVE_LIMITS.thumbMaxBytes / 1024)} KiB).`,
      });
    }
    const contentType = thumbEntry.type || 'image/webp';
    thumbKey = `thumbs/${id}.${derivativeExt(contentType)}`;
    await c.env.R2.put(thumbKey, await thumbEntry.arrayBuffer(), {
      httpMetadata: { contentType },
    });
  }

  if (previewEntry instanceof File && previewEntry.size > 0) {
    if (previewEntry.size > DERIVATIVE_LIMITS.previewMaxBytes) {
      throw new HTTPException(400, {
        message: `Preview exceeds maximum allowed size (${(DERIVATIVE_LIMITS.previewMaxBytes / (1024 * 1024)).toFixed(1)} MiB).`,
      });
    }
    const contentType = previewEntry.type || 'image/webp';
    previewKey = `previews/${id}.${derivativeExt(contentType)}`;
    await c.env.R2.put(previewKey, await previewEntry.arrayBuffer(), {
      httpMetadata: { contentType },
    });
  }

  await attachDerivatives(c.env, id, { thumbKey, previewKey });
  return c.json({
    ok: true,
    hasThumb: Boolean(thumbKey || media.r2_thumb_key),
    hasPreview: Boolean(previewKey || media.r2_preview_key),
  });
});

upload.post('/:id/complete', async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');
  const media = await getMediaRowById(c.env, id);

  if (!media) {
    throw new HTTPException(404, { message: 'Upload record not found.' });
  }
  if (media.uploaded_by !== user.id && user.role !== 'admin') {
    throw new HTTPException(403, { message: 'Forbidden' });
  }

  const body = await c.req.json().catch(() => ({}));
  const providerFileId =
    typeof body.providerFileId === 'string' ? body.providerFileId.trim() : '';

  if (!providerFileId) {
    throw new HTTPException(400, {
      message: 'providerFileId is required to complete upload.',
    });
  }

  const provider = getStorageProvider(media.storage_provider);
  const verified = await provider.verifyUploadedFile(c.env, providerFileId);
  if (!verified) {
    throw new HTTPException(400, {
      message: 'Uploaded file could not be verified in Google Drive.',
    });
  }

  await completeMediaUpload(c.env, id, verified.providerFileId, verified.size);
  const item = await getTimelineItemById(c.env, id, user);

  return c.json({ status: 'complete', id, media: item });
});

upload.delete('/:id/abort', async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');
  const media = await getMediaRowById(c.env, id);

  if (!media) {
    return c.json({ ok: true });
  }
  if (media.uploaded_by !== user.id && user.role !== 'admin') {
    throw new HTTPException(403, { message: 'Forbidden' });
  }
  if (media.status !== 'pending') {
    throw new HTTPException(400, {
      message: 'Only pending uploads can be aborted.',
    });
  }

  const r2Keys = [media.r2_thumb_key, media.r2_preview_key].filter(
    (k): k is string => Boolean(k)
  );
  if (r2Keys.length > 0) {
    await c.env.R2.delete(r2Keys);
  }
  await deleteMediaRow(c.env, id);

  return c.json({ ok: true });
});

export default upload;
