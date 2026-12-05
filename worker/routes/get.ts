import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AuthEnv } from '../middleware/auth';
import {
  deleteMediaRow,
  getMediaRowById,
  type MediaRow,
} from '../services/database';
import { getStorageProvider } from '../services/storage';

const EDGE_CACHE_MAX_ORIGINAL_BYTES = 25 * 1024 * 1024; // 25 MiB
const EDGE_DERIVATIVE_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days at edge PoP
const EDGE_ORIGINAL_TTL_SECONDS = 60 * 60 * 24; // 24 hours at edge PoP

type CacheVariant = 'thumb' | 'preview' | 'original';

const media = new Hono<AuthEnv>();

function getEdgeCache(): Cache | null {
  try {
    const cacheStorage = (globalThis as { caches?: { default?: Cache } })
      .caches;
    return cacheStorage?.default ?? null;
  } catch {
    return null;
  }
}

function buildEdgeCacheRequest(
  reqUrl: string,
  mediaId: string,
  variant: CacheVariant
): Request {
  const origin = new URL(reqUrl).origin;
  return new Request(
    `${origin}/__edge_cache/media/${encodeURIComponent(mediaId)}/${variant}`,
    { method: 'GET' }
  );
}

function runInBackground(c: Context<AuthEnv>, task: Promise<unknown>): void {
  const safeTask = task.catch((err) => {
    console.warn('Edge cache background op failed:', err);
  });
  try {
    c.executionCtx.waitUntil(safeTask);
  } catch {
    // Non-Worker test environment without ExecutionContext
  }
}

function applyAttachmentHeader(headers: Headers, filename: string): void {
  const safeName = filename.replace(/["\r\n]/g, '_');
  headers.set(
    'Content-Disposition',
    `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(filename)}`
  );
}

function buildClientResponseFromCached(
  cached: Response,
  ifNoneMatch: string | undefined,
  browserCacheControl: string,
  attachmentFilename?: string
): Response {
  const etag = cached.headers.get('ETag');
  if (ifNoneMatch && etag && ifNoneMatch === etag && !attachmentFilename) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: etag,
        'Cache-Control': browserCacheControl,
        'X-Edge-Cache': 'HIT',
      },
    });
  }

  const headers = new Headers(cached.headers);
  headers.set('Cache-Control', browserCacheControl);
  headers.set('X-Edge-Cache', 'HIT');
  if (attachmentFilename) {
    applyAttachmentHeader(headers, attachmentFilename);
  }

  return new Response(cached.body, {
    status: cached.status,
    headers,
  });
}

async function serveR2WithEdgeCache(
  c: Context<AuthEnv>,
  mediaId: string,
  variant: 'thumb' | 'preview',
  r2Key: string,
  fallbackType = 'image/webp'
): Promise<Response> {
  const browserCacheControl = 'private, max-age=31536000, immutable';
  const ifNoneMatch = c.req.header('If-None-Match');
  const cache = getEdgeCache();
  const cacheKey = cache
    ? buildEdgeCacheRequest(c.req.url, mediaId, variant)
    : null;

  if (cache && cacheKey) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return buildClientResponseFromCached(
        cached,
        ifNoneMatch,
        browserCacheControl
      );
    }
  }

  const object = await c.env.R2.get(r2Key);
  if (!object) {
    throw new HTTPException(404, {
      message: `${variant === 'thumb' ? 'Thumbnail' : 'Preview'} object missing.`,
    });
  }

  const cacheStatus: 'MISS' | 'BYPASS' = cache ? 'MISS' : 'BYPASS';

  const etag = object.httpEtag;
  if (ifNoneMatch && etag && ifNoneMatch === etag) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: etag,
        'Cache-Control': browserCacheControl,
        'X-Edge-Cache': cacheStatus,
      },
    });
  }

  const baseHeaders = new Headers();
  object.writeHttpMetadata(baseHeaders);
  if (!baseHeaders.has('Content-Type')) {
    baseHeaders.set('Content-Type', fallbackType);
  }
  if (etag) {
    baseHeaders.set('ETag', etag);
  }

  const clientHeaders = new Headers(baseHeaders);
  clientHeaders.set('Cache-Control', browserCacheControl);
  clientHeaders.set('X-Edge-Cache', cacheStatus);

  const response = new Response(object.body, {
    status: 200,
    headers: clientHeaders,
  });

  if (cache && cacheKey) {
    const edgeHeaders = new Headers(baseHeaders);
    edgeHeaders.set(
      'Cache-Control',
      `public, max-age=${EDGE_DERIVATIVE_TTL_SECONDS}`
    );
    const cacheable = new Response(response.clone().body, {
      status: 200,
      headers: edgeHeaders,
    });
    runInBackground(c, cache.put(cacheKey, cacheable));
  }

  return response;
}

async function streamOriginal(
  c: Context<AuthEnv>,
  mediaRow: MediaRow,
  rangeHeader: string | undefined,
  asAttachment: boolean
): Promise<Response> {
  if (!mediaRow.provider_file_id) {
    throw new HTTPException(404, { message: 'Original file is not available.' });
  }

  const browserCacheControl = 'private, max-age=3600';
  const eligibleForEdgeCache =
    mediaRow.media_kind === 'image' &&
    mediaRow.size <= EDGE_CACHE_MAX_ORIGINAL_BYTES &&
    !rangeHeader;

  const cache = eligibleForEdgeCache ? getEdgeCache() : null;
  const cacheKey = cache
    ? buildEdgeCacheRequest(c.req.url, mediaRow.id, 'original')
    : null;

  if (cache && cacheKey) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return buildClientResponseFromCached(
        cached,
        c.req.header('If-None-Match'),
        browserCacheControl,
        asAttachment ? mediaRow.name : undefined
      );
    }
  }

  const provider = getStorageProvider(mediaRow.storage_provider);
  const upstream = await provider.fetchStream(
    c.env,
    mediaRow.provider_file_id,
    rangeHeader ?? null
  );

  if (!upstream.ok && upstream.status !== 206) {
    throw new HTTPException(upstream.status === 404 ? 404 : 502, {
      message: `Failed to fetch media from storage provider (${upstream.status}).`,
    });
  }

  const baseHeaders = new Headers();
  baseHeaders.set(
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
    if (val) baseHeaders.set(name, val);
  }
  if (!baseHeaders.has('Accept-Ranges')) {
    baseHeaders.set('Accept-Ranges', 'bytes');
  }

  const upstreamLength = Number(upstream.headers.get('Content-Length') ?? 0);
  const shouldStoreInEdge =
    Boolean(cache && cacheKey) &&
    upstream.status === 200 &&
    (upstreamLength === 0 || upstreamLength <= EDGE_CACHE_MAX_ORIGINAL_BYTES);

  const cacheStatus: 'MISS' | 'BYPASS' = shouldStoreInEdge ? 'MISS' : 'BYPASS';

  const clientHeaders = new Headers(baseHeaders);
  clientHeaders.set('Cache-Control', browserCacheControl);
  clientHeaders.set('X-Edge-Cache', cacheStatus);
  if (asAttachment) {
    applyAttachmentHeader(clientHeaders, mediaRow.name);
  }

  const response = new Response(upstream.body, {
    status: upstream.status,
    headers: clientHeaders,
  });

  if (shouldStoreInEdge && cache && cacheKey) {
    const edgeHeaders = new Headers(baseHeaders);
    edgeHeaders.set(
      'Cache-Control',
      `public, max-age=${EDGE_ORIGINAL_TTL_SECONDS}`
    );
    const cacheable = new Response(response.clone().body, {
      status: 200,
      headers: edgeHeaders,
    });
    runInBackground(c, cache.put(cacheKey, cacheable));
  }

  return response;
}

media.get('/:id/thumb', async (c) => {
  const row = await getMediaRowById(c.env, c.req.param('id'));
  if (!row || row.status !== 'complete') {
    throw new HTTPException(404, { message: 'Media not found.' });
  }
  if (!row.r2_thumb_key) {
    throw new HTTPException(404, { message: 'Thumbnail not available.' });
  }

  return serveR2WithEdgeCache(c, row.id, 'thumb', row.r2_thumb_key);
});

media.get('/:id/preview', async (c) => {
  const row = await getMediaRowById(c.env, c.req.param('id'));
  if (!row || row.status !== 'complete') {
    throw new HTTPException(404, { message: 'Media not found.' });
  }

  if (row.r2_preview_key) {
    try {
      return await serveR2WithEdgeCache(
        c,
        row.id,
        'preview',
        row.r2_preview_key
      );
    } catch (err) {
      if (!(err instanceof HTTPException) || err.status !== 404) {
        throw err;
      }
    }
  }

  // Fallback to streaming the original from Google Drive when no R2 preview exists
  return streamOriginal(c, row, c.req.header('Range'), false);
});

media.get('/:id/original', async (c) => {
  const row = await getMediaRowById(c.env, c.req.param('id'));
  if (!row || row.status !== 'complete') {
    throw new HTTPException(404, { message: 'Media not found.' });
  }

  const asAttachment = c.req.query('download') === '1';
  return streamOriginal(c, row, c.req.header('Range'), asAttachment);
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

  // Best-effort eviction on the current PoP; other PoPs immediately 404 via the D1 check
  const cache = getEdgeCache();
  if (cache) {
    const variants: CacheVariant[] = ['thumb', 'preview', 'original'];
    runInBackground(
      c,
      Promise.all(
        variants.map((v) =>
          cache.delete(buildEdgeCacheRequest(c.req.url, id, v))
        )
      )
    );
  }

  return c.json({ ok: true, id });
});

export default media;
