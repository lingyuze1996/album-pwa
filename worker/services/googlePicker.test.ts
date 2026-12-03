import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearGoogleTokenCache } from './googleAuth';
import {
  createPickerSession,
  deletePickerSession,
  fetchPickerMediaBytes,
  getPickerSession,
  isAllowedPickerBaseUrl,
  listPickerMediaItems,
} from './googlePicker';

function createKvEnv(): Env {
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
            return (store.get(String(bindings[0])) ?? null) as T | null;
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

describe('googlePicker service', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    clearGoogleTokenCache();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('validates allowed Google Photos Picker baseUrls (SSRF guard)', () => {
    expect(
      isAllowedPickerBaseUrl('https://lh3.googleusercontent.com/lr/abc123')
    ).toBe(true);
    expect(
      isAllowedPickerBaseUrl('https://video-downloads.googleusercontent.com/xyz')
    ).toBe(true);
    expect(
      isAllowedPickerBaseUrl('http://lh3.googleusercontent.com/insecure')
    ).toBe(false);
    expect(
      isAllowedPickerBaseUrl('https://evil.example.com/googleusercontent.com')
    ).toBe(false);
    expect(isAllowedPickerBaseUrl('not-a-url')).toBe(false);
  });

  it('creates, polls, lists, fetches bytes, and deletes a Picker session', async () => {
    const env = createKvEnv();

    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ access_token: 'tok-picker', expires_in: 3600 }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'sess-1',
            pickerUri: 'https://photospicker.google.com/v1/picker/sess-1',
            pollingConfig: { pollInterval: '3s' },
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'sess-1',
            pickerUri: 'https://photospicker.google.com/v1/picker/sess-1',
            mediaItemsSet: true,
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            mediaItems: [
              {
                id: 'item-1',
                type: 'PHOTO',
                mediaFile: {
                  baseUrl: 'https://lh3.googleusercontent.com/p/item-1',
                  mimeType: 'image/jpeg',
                  filename: 'IMG_01.jpg',
                },
              },
            ],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3]), { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));

    const created = await createPickerSession(env);
    expect(created.id).toBe('sess-1');

    const polled = await getPickerSession(env, 'sess-1');
    expect(polled.mediaItemsSet).toBe(true);

    const listed = await listPickerMediaItems(env, 'sess-1');
    expect(listed.mediaItems).toHaveLength(1);
    expect(listed.mediaItems[0].mediaFile.filename).toBe('IMG_01.jpg');

    const bytesRes = await fetchPickerMediaBytes(
      env,
      'https://lh3.googleusercontent.com/p/item-1',
      '=w400-h400-c'
    );
    expect(bytesRes.ok).toBe(true);
    const [fetchUrl, fetchOpts] = fetchMock.mock.calls[4];
    expect(String(fetchUrl)).toBe(
      'https://lh3.googleusercontent.com/p/item-1=w400-h400-c'
    );
    expect((fetchOpts?.headers as Record<string, string>)['Authorization']).toBe(
      'Bearer tok-picker'
    );

    await deletePickerSession(env, 'sess-1');
    expect(fetchMock.mock.calls[5][1]?.method).toBe('DELETE');
  });

  it('rejects non-googleusercontent baseUrl on fetchPickerMediaBytes', async () => {
    const env = createKvEnv();
    await expect(
      fetchPickerMediaBytes(env, 'https://169.254.169.254/latest', '=d')
    ).rejects.toThrow('Invalid Google Photos Picker baseUrl.');
  });
});
