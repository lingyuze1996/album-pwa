import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearGoogleTokenCache } from '../googleAuth';
import { googleDriveProvider } from './googleDrive';

function createKvMockEnv(): Env {
  const store = new Map<string, { value: string; expires_at: number | null }>();

  const d1 = {
    prepare(sql: string) {
      let bindings: unknown[] = [];
      return {
        bind(...args: unknown[]) {
          bindings = args;
          return this;
        },
        async first<T>() {
          if (sql.includes('SELECT value, expires_at FROM kv_state')) {
            const row = store.get(String(bindings[0]));
            return (row ?? null) as T | null;
          }
          return null as T | null;
        },
        async run() {
          if (sql.includes('INSERT INTO kv_state')) {
            store.set(String(bindings[0]), {
              value: String(bindings[1]),
              expires_at: (bindings[2] as number | null) ?? null,
            });
          }
          return { success: true, meta: { changes: 1 } };
        },
      };
    },
  };

  return {
    D1: d1 as unknown as D1Database,
    R2: {} as R2Bucket,
    GOOGLE_DRIVE_ROOT_FOLDER_NAME: 'album-pwa',
    GOOGLE_CLIENT_ID: 'client-id',
    GOOGLE_CLIENT_SECRET: 'client-secret',
    GOOGLE_REFRESH_TOKEN: 'refresh-token',
  };
}

describe('googleDriveProvider', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    clearGoogleTokenCache();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('initiates a CORS-enabled resumable upload session and creates month folders', async () => {
    const env = createKvMockEnv();

    fetchMock
      // 1. Refresh OAuth access token
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ access_token: 'tok-123', expires_in: 3600 }),
          { status: 200 }
        )
      )
      // 2. Search root folder (none found)
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ files: [] }), { status: 200 })
      )
      // 3. Create root folder
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'root-folder-id' }), { status: 200 })
      )
      // 4. Search month folder (already exists)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ files: [{ id: 'month-folder-id' }] }),
          { status: 200 }
        )
      )
      // 5. Resumable upload init
      .mockResolvedValueOnce(
        new Response(null, {
          status: 200,
          headers: {
            Location:
              'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=abc123',
          },
        })
      );

    const { uploadUrl } = await googleDriveProvider.initDirectUpload(env, {
      filename: 'vacation/photo?.jpg',
      mimeType: 'image/jpeg',
      totalBytes: 4096,
      takenAt: Date.UTC(2026, 6, 15),
      mediaId: 'media-1',
      origin: 'https://album.example.com',
    });

    expect(uploadUrl).toContain('upload_id=abc123');
    const [initUrl, initOpts] = fetchMock.mock.calls[4];
    expect(String(initUrl)).toContain('uploadType=resumable');
    const headers = initOpts?.headers as Record<string, string>;
    expect(headers['Origin']).toBe('https://album.example.com');
    expect(headers['X-Upload-Content-Type']).toBe('image/jpeg');
    expect(headers['X-Upload-Content-Length']).toBe('4096');
    const body = JSON.parse(String(initOpts?.body)) as {
      name: string;
      parents: string[];
    };
    expect(body.name).toBe('media-1_vacation_photo_.jpg');
    expect(body.parents).toEqual(['month-folder-id']);
  });

  it('verifies uploaded files and rejects trashed or missing files', async () => {
    const env = createKvMockEnv();

    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ access_token: 'tok-123', expires_in: 3600 }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'drive-file-1',
            size: '12345',
            mimeType: 'image/jpeg',
            trashed: false,
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: 'drive-file-2', trashed: true }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response('Not found', { status: 404 }));

    await expect(
      googleDriveProvider.verifyUploadedFile(env, 'drive-file-1')
    ).resolves.toEqual({
      providerFileId: 'drive-file-1',
      size: 12345,
      mimeType: 'image/jpeg',
    });
    await expect(
      googleDriveProvider.verifyUploadedFile(env, 'drive-file-2')
    ).resolves.toBeNull();
    await expect(
      googleDriveProvider.verifyUploadedFile(env, 'missing')
    ).resolves.toBeNull();
  });

  it('forwards Range header on fetchStream and moves files to Trash on deleteFile', async () => {
    const env = createKvMockEnv();

    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ access_token: 'tok-123', expires_in: 3600 }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response('partial', { status: 206 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }));

    const streamRes = await googleDriveProvider.fetchStream(
      env,
      'drive-vid-1',
      'bytes=0-1023'
    );
    expect(streamRes.status).toBe(206);
    const [, streamOpts] = fetchMock.mock.calls[1];
    expect((streamOpts?.headers as Record<string, string>)['Range']).toBe(
      'bytes=0-1023'
    );

    await googleDriveProvider.deleteFile(env, 'drive-vid-1');
    const [delUrl, delOpts] = fetchMock.mock.calls[2];
    expect(String(delUrl)).toContain('/files/drive-vid-1');
    expect(delOpts?.method).toBe('PATCH');
    expect(JSON.parse(String(delOpts?.body))).toEqual({ trashed: true });
  });

  it('streams upstream Response into Google Drive via uploadFromResponse', async () => {
    const env = createKvMockEnv();

    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ access_token: 'tok-123', expires_in: 3600 }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ files: [{ id: 'root-id' }] }), {
          status: 200,
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ files: [{ id: 'month-id' }] }), {
          status: 200,
        })
      )
      .mockResolvedValueOnce(
        new Response(null, {
          status: 200,
          headers: {
            Location:
              'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=srv1',
          },
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'uploaded-drive-id',
            size: '5',
            mimeType: 'image/jpeg',
          }),
          { status: 200 }
        )
      );

    const upstream = new Response(new Uint8Array([1, 2, 3, 4, 5]), {
      status: 200,
      headers: { 'Content-Length': '5', 'Content-Type': 'image/jpeg' },
    });

    const verified = await googleDriveProvider.uploadFromResponse(
      env,
      {
        filename: 'picked.jpg',
        mimeType: 'image/jpeg',
        takenAt: Date.UTC(2026, 11, 3),
        mediaId: 'm-99',
      },
      upstream
    );

    expect(verified).toEqual({
      providerFileId: 'uploaded-drive-id',
      size: 5,
      mimeType: 'image/jpeg',
    });
    const [putUrl, putOpts] = fetchMock.mock.calls[4];
    expect(String(putUrl)).toContain('upload_id=srv1');
    expect(putOpts?.method).toBe('PUT');
    expect((putOpts?.headers as Record<string, string>)['Content-Length']).toBe(
      '5'
    );
  });
});
