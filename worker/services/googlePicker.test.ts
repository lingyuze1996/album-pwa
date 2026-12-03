import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createPickerSession,
  deletePickerSession,
  fetchPickerMediaBytes,
  getPickerSession,
  isAllowedPickerBaseUrl,
  listPickerMediaItems,
} from './googlePicker';

describe('googlePicker service', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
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

  it('creates, polls, lists, fetches bytes, and deletes a Picker session with a user access token', async () => {
    fetchMock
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
      .mockResolvedValueOnce(
        new Response(new Uint8Array([1, 2, 3]), { status: 200 })
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }));

    const created = await createPickerSession('user-tok-123');
    expect(created.id).toBe('sess-1');

    const polled = await getPickerSession('user-tok-123', 'sess-1');
    expect(polled.mediaItemsSet).toBe(true);

    const listed = await listPickerMediaItems('user-tok-123', 'sess-1');
    expect(listed.mediaItems).toHaveLength(1);
    expect(listed.mediaItems[0].mediaFile.filename).toBe('IMG_01.jpg');

    const bytesRes = await fetchPickerMediaBytes(
      'user-tok-123',
      'https://lh3.googleusercontent.com/p/item-1',
      '=w400-h400-c'
    );
    expect(bytesRes.ok).toBe(true);
    const [fetchUrl, fetchOpts] = fetchMock.mock.calls[3];
    expect(String(fetchUrl)).toBe(
      'https://lh3.googleusercontent.com/p/item-1=w400-h400-c'
    );
    expect((fetchOpts?.headers as Record<string, string>)['Authorization']).toBe(
      'Bearer user-tok-123'
    );

    await deletePickerSession('user-tok-123', 'sess-1');
    expect(fetchMock.mock.calls[4][1]?.method).toBe('DELETE');
  });

  it('rejects non-googleusercontent baseUrl on fetchPickerMediaBytes', async () => {
    await expect(
      fetchPickerMediaBytes(
        'user-tok-123',
        'https://169.254.169.254/latest',
        '=d'
      )
    ).rejects.toThrow('Invalid Google Photos Picker baseUrl.');
  });
});
