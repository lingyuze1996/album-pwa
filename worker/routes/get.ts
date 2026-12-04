import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AuthEnv } from '../middleware/auth';
import { deleteMediaRow, getMediaRowById } from '../services/database';
import { getStorageProvider } from '../services/storage';

const media = new Hono<AuthEnv>();

function serveR2Object(
  object: R2ObjectBody,
  ifNoneMatch: string | undefined,
  fallbackType = 'image/webp'
): Response {
  const etag = object.httpEtag;
  if (ifNoneMatch && etag && ifNoneMatch === etag) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: etag,
        'Cache-Control': 'private, max-age=31536000, immutable',
      },
    });
  }

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', fallbackType);
  }
  if (etag) {
    headers.set('ETag', etag);
  }
  headers.set('Cache-Control', 'private, max-age=31536000, immutable');

  return new Response(object.body, { status: 200, headers });
}

async function streamOriginal(
  env: Env,
  mediaRow: NonNullable<Awaited<ReturnType<typeof getMediaRowById>>>,
  rangeHeader: string | undefined,
  asAttachment: boolean
): Promise<Response> {
  if (!mediaRow.provider_file_id) {
    throw new HTTPException(404, { message: 'Original file is not available.' });
  }

  const provider = getStorageProvider(mediaRow.storage_provider);
  const upstream = await provider.fetchStream(
    env,
    mediaRow.provider_file_id,
    rangeHeader ?? null
  );

  if (!upstream.ok && upstream.status !== 206) {
    throw new HTTPException(upstream.status === 404 ? 404 : 502, {
      message: `Failed to fetch media from storage provider (${upstream.status}).`,
    });
  }

  const headers = new Headers();
  headers.set(
    'Content-Type',
    mediaRow.mime_type ||
      upstream.headers.get('Content-Type') ||
      'application/octet-stream'
  );
  const passthroughHeaders = [
    'Content-Length',
    'Content-Range',
    'Accept-Ranges',
    'ETag',
  ];
  for (const name of passthroughHeaders) {
    const val = upstream.headers.get(name);
    if (val) headers.set(name, val);
  }
  if (!headers.has('Accept-Ranges')) {
    headers.set('Accept-Ranges', 'bytes');
  }
  headers.set('Cache-Control', 'private, max-age=3600');

  if (asAttachment) {
    const safeName = mediaRow.name.replace(/["\r\n]/g, '_');
    headers.set(
      'Content-Disposition',
      `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(mediaRow.name)}`
    );
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers,
  });
}

media.get('/:id/thumb', async (c) => {
  const row = await getMediaRowById(c.env, c.req.param('id'));
  if (!row || row.status !== 'complete') {
    throw new HTTPException(404, { message: 'Media not found.' });
  }
  if (!row.r2_thumb_key) {
    throw new HTTPException(404, { message: 'Thumbnail not available.' });
  }

  const obj = await c.env.R2.get(row.r2_thumb_key);
  if (!obj) {
    throw new HTTPException(404, { message: 'Thumbnail object missing.' });
  }

  return serveR2Object(obj, c.req.header('If-None-Match'));
});

media.get('/:id/preview', async (c) => {
  const row = await getMediaRowById(c.env, c.req.param('id'));
  if (!row || row.status !== 'complete') {
    throw new HTTPException(404, { message: 'Media not found.' });
  }

  if (row.r2_preview_key) {
    const obj = await c.env.R2.get(row.r2_preview_key);
    if (obj) {
      return serveR2Object(obj, c.req.header('If-None-Match'));
    }
  }

  // Fallback to streaming the original from Google Drive when no R2 preview exists
  return streamOriginal(c.env, row, c.req.header('Range'), false);
});

media.get('/:id/original', async (c) => {
  const row = await getMediaRowById(c.env, c.req.param('id'));
  if (!row || row.status !== 'complete') {
    throw new HTTPException(404, { message: 'Media not found.' });
  }

  const asAttachment = c.req.query('download') === '1';
  return streamOriginal(c.env, row, c.req.header('Range'), asAttachment);
});

media.delete('/:id', async (c) => {
  const user = c.get('user');
  if (user.role === 'readonly') {
    throw new HTTPException(403, {
      message: 'Read-only users cannot delete media.',
    });
  }

  const id = c.req.param('id');
  const row = await getMediaRowById(c.env, id);

  if (!row) {
    throw new HTTPException(404, { message: 'Media not found.' });
  }
  if (row.uploaded_by !== user.id && user.role !== 'admin') {
    throw new HTTPException(403, {
      message: 'You can only delete your own uploads.',
    });
  }

  if (row.provider_file_id) {
    const provider = getStorageProvider(row.storage_provider);
    await provider.deleteFile(c.env, row.provider_file_id);
  }

  const r2Keys = [row.r2_thumb_key, row.r2_preview_key].filter(
    (k): k is string => Boolean(k)
  );
  if (r2Keys.length > 0) {
    await c.env.R2.delete(r2Keys);
  }

  await deleteMediaRow(c.env, id);
  return c.json({ ok: true, id });
});

export default media;
