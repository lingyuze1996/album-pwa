import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../index';
import type { MediaRow } from '../services/database';
import { clearGoogleTokenCache } from '../services/googleAuth';
import { sha256Hex } from '../utils/crypto';

function createMockEdgeCache() {
  const entries = new Map<string, { body: ArrayBuffer; status: number; headers: [string, string][] }>();

  const cache = {
    async match(req: Request | string): Promise<Response | undefined> {
      const key = typeof req === 'string' ? req : req.url;
      const hit = entries.get(key);
      if (!hit) return undefined;
      return new Response(hit.body.slice(0), {
        status: hit.status,
        headers: hit.headers,
      });
    },
    async put(req: Request | string, res: Response): Promise<void> {
      const key = typeof req === 'string' ? req : req.url;
      const body = await res.arrayBuffer();
      const headers: [string, string][] = [];
      res.headers.forEach((v, k) => headers.push([k, v]));
      entries.set(key, { body, status: res.status, headers });
    },
    async delete(req: Request | string): Promise<boolean> {
      const key = typeof req === 'string' ? req : req.url;
      return entries.delete(key);
    },
  };

  return { cache, entries };
}

async function createMediaTestEnv(initialRows: MediaRow[]) {
  const rows = new Map<string, MediaRow>(initialRows.map((r) => [r.id, r]));
  const sessionToken = 'valid-session-token';
  const tokenHash = await sha256Hex(sessionToken);

  const r2Get = vi.fn(async (key: string) => {
    const bytes = new TextEncoder().encode(`r2-bytes:${key}`);
    return {
      body: new Response(bytes).body,
      httpEtag: `"etag-${key}"`,
      writeHttpMetadata(headers: Headers) {
        headers.set('Content-Type', 'image/webp');
      },
    };
  });

  const d1 = {
    prepare(sql: string) {
      let args: unknown[] = [];
      return {
        bind(...values: unknown[]) {
          args = values;
          return this;
        },
        async first<T>() {
          if (sql.includes('FROM sessions s') && sql.includes('INNER JOIN users u')) {
            if (String(args[0]) !== tokenHash) return null as T | null;
            return {
              id: 'user-1',
              username: 'alice',
              display_name: 'Alice',
              role: 'readonly',
              created_at: 1000,
            } as T;
          }
          if (sql.includes('SELECT * FROM media WHERE id = ?')) {
            return (rows.get(String(args[0])) ?? null) as T | null;
          }
          if (sql.includes('SELECT value, expires_at FROM kv_state')) {
            return { value: 'google-access-tok', expires_at: Date.now() + 60_000 } as T;
          }
          return null as T | null;
        },
        async run() {
          if (sql.includes('DELETE FROM media WHERE id = ?')) {
            rows.delete(String(args[0]));
          }
          return { success: true, meta: { changes: 1 } };
        },
      };
    },
  };

  const env: Env = {
    D1: d1 as unknown as D1Database,
    R2: { get: r2Get, delete: vi.fn() } as unknown as R2Bucket,
    GOOGLE_DRIVE_ROOT_FOLDER_NAME: 'album-pwa',
  };

  return { env, rows, r2Get, cookie: `album_session=${sessionToken}` };
}

describe('media edge caching routes', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    clearGoogleTokenCache();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('caches R2 thumbnails in caches.default after auth and serves subsequent hits without R2 reads', async () => {
    const { cache } = createMockEdgeCache();
    vi.stubGlobal('caches', { default: cache });

    const photoRow: MediaRow = {
      id: 'photo-1',
      name: 'ruby.jpg',
      size: 500_000,
      mime_type: 'image/jpeg',
      media_kind: 'image',
      width: 1200,
      height: 800,
      duration_ms: null,
      taken_at: 1700000000000,
      storage_provider: 'google_drive',
      provider_file_id: 'drive-photo-1',
      r2_thumb_key: 'thumbs/photo-1.webp',
      r2_preview_key: 'previews/photo-1.webp',
      uploaded_by: 'admin-1',
      status: 'complete',
      created_at: 1700000000000,
      updated_at: 1700000000000,
    };

    const { env, rows, r2Get, cookie } = await createMediaTestEnv([photoRow]);
    const waitUntilPromises: Promise<unknown>[] = [];
    const execCtx = {
      waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;

    // First request: MISS -> reads R2 and populates edge cache
    const res1 = await app.request(
      'https://album.example.com/api/media/photo-1/thumb',
      { headers: { Cookie: cookie } },
      env,
      execCtx
    );
    expect(res1.status).toBe(200);
    expect(res1.headers.get('X-Edge-Cache')).toBe('MISS');
    expect(res1.headers.get('Cache-Control')).toBe(
      'private, max-age=31536000, immutable'
    );
    expect(await res1.text()).toBe('r2-bytes:thumbs/photo-1.webp');
    expect(r2Get).toHaveBeenCalledTimes(1);

    await Promise.all(waitUntilPromises);

    // Second request: HIT -> served from caches.default without hitting R2
    const res2 = await app.request(
      'https://album.example.com/api/media/photo-1/thumb',
      { headers: { Cookie: cookie } },
      env,
      execCtx
    );
    expect(res2.status).toBe(200);
    expect(res2.headers.get('X-Edge-Cache')).toBe('HIT');
    expect(res2.headers.get('Cache-Control')).toBe(
      'private, max-age=31536000, immutable'
    );
    expect(await res2.text()).toBe('r2-bytes:thumbs/photo-1.webp');
    expect(r2Get).toHaveBeenCalledTimes(1);

    // Unauthenticated request still gets 401 even when edge cache is warm
    const unauth = await app.request(
      'https://album.example.com/api/media/photo-1/thumb',
      {},
      env,
      execCtx
    );
    expect(unauth.status).toBe(401);

    // Deleting row in D1 immediately returns 404 even if edge cache still has entry
    rows.delete('photo-1');
    const afterDelete = await app.request(
      'https://album.example.com/api/media/photo-1/thumb',
      { headers: { Cookie: cookie } },
      env,
      execCtx
    );
    expect(afterDelete.status).toBe(404);
  });

  it('caches original images <= 25 MiB at edge and bypasses videos', async () => {
    const { cache } = createMockEdgeCache();
    vi.stubGlobal('caches', { default: cache });

    const photoRow: MediaRow = {
      id: 'img-1',
      name: 'original.jpg',
      size: 1024,
      mime_type: 'image/jpeg',
      media_kind: 'image',
      width: 1000,
      height: 1000,
      duration_ms: null,
      taken_at: 1700000000000,
      storage_provider: 'google_drive',
      provider_file_id: 'drive-img-1',
      r2_thumb_key: null,
      r2_preview_key: null,
      uploaded_by: 'admin-1',
      status: 'complete',
      created_at: 1700000000000,
      updated_at: 1700000000000,
    };

    const videoRow: MediaRow = {
      ...photoRow,
      id: 'vid-1',
      name: 'clip.mp4',
      size: 5_000_000,
      mime_type: 'video/mp4',
      media_kind: 'video',
      provider_file_id: 'drive-vid-1',
    };

    const { env, cookie } = await createMediaTestEnv([photoRow, videoRow]);
    const waitUntilPromises: Promise<unknown>[] = [];
    const execCtx = {
      waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;

    fetchMock
      .mockResolvedValueOnce(
        new Response('jpeg-binary-data', {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg', 'Content-Length': '16' },
        })
      )
      .mockResolvedValueOnce(
        new Response('mp4-binary-data', {
          status: 200,
          headers: { 'Content-Type': 'video/mp4', 'Content-Length': '15' },
        })
      );

    // First original image request -> MISS (fetches Drive & populates edge cache)
    const img1 = await app.request(
      'https://album.example.com/api/media/img-1/original',
      { headers: { Cookie: cookie } },
      env,
      execCtx
    );
    expect(img1.status).toBe(200);
    expect(img1.headers.get('X-Edge-Cache')).toBe('MISS');
    expect(await img1.text()).toBe('jpeg-binary-data');

    await Promise.all(waitUntilPromises);

    // Second original image request with ?download=1 -> HIT + Content-Disposition attachment, 0 extra Drive calls
    const img2 = await app.request(
      'https://album.example.com/api/media/img-1/original?download=1',
      { headers: { Cookie: cookie } },
      env,
      execCtx
    );
    expect(img2.status).toBe(200);
    expect(img2.headers.get('X-Edge-Cache')).toBe('HIT');
    expect(img2.headers.get('Content-Disposition')).toContain('attachment');
    expect(await img2.text()).toBe('jpeg-binary-data');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Video request -> BYPASS (streams directly from Drive, never edge-cached)
    const vid = await app.request(
      'https://album.example.com/api/media/vid-1/original',
      { headers: { Cookie: cookie } },
      env,
      execCtx
    );
    expect(vid.status).toBe(200);
    expect(vid.headers.get('X-Edge-Cache')).toBe('BYPASS');
    expect(await vid.text()).toBe('mp4-binary-data');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
