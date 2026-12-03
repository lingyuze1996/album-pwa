import { getGoogleAccessToken } from './googleAuth';

const PICKER_API_BASE = 'https://photospicker.googleapis.com/v1';

export interface PickerPollingConfig {
  pollInterval?: string;
  timeoutIn?: string;
}

export interface PickerSession {
  id: string;
  pickerUri: string;
  pollingConfig?: PickerPollingConfig;
  expireTime?: string;
  mediaItemsSet?: boolean;
}

export interface PickedMediaFileMetadata {
  width?: number;
  height?: number;
  cameraMake?: string;
  cameraModel?: string;
  videoMetadata?: {
    fps?: number;
    processingStatus?: string;
  };
}

export interface PickedMediaItem {
  id: string;
  createTime?: string;
  type: 'PHOTO' | 'VIDEO' | 'TYPE_UNSPECIFIED';
  mediaFile: {
    baseUrl: string;
    mimeType: string;
    filename: string;
    mediaFileMetadata?: PickedMediaFileMetadata;
  };
}

export function isAllowedPickerBaseUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return (
      parsed.hostname === 'googleusercontent.com' ||
      parsed.hostname.endsWith('.googleusercontent.com')
    );
  } catch {
    return false;
  }
}

export async function createPickerSession(env: Env): Promise<PickerSession> {
  const accessToken = await getGoogleAccessToken(env);
  const res = await fetch(`${PICKER_API_BASE}/sessions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
  });

  if (!res.ok) {
    const detail = await res.text();
    throw new Error(
      `Failed to create Google Photos Picker session (${res.status}): ${detail}`
    );
  }

  return (await res.json()) as PickerSession;
}

export async function getPickerSession(
  env: Env,
  sessionId: string
): Promise<PickerSession> {
  const accessToken = await getGoogleAccessToken(env);
  const res = await fetch(
    `${PICKER_API_BASE}/sessions/${encodeURIComponent(sessionId)}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  if (!res.ok) {
    const detail = await res.text();
    throw new Error(
      `Failed to fetch Google Photos Picker session (${res.status}): ${detail}`
    );
  }

  return (await res.json()) as PickerSession;
}

export async function listPickerMediaItems(
  env: Env,
  sessionId: string,
  pageToken?: string
): Promise<{ mediaItems: PickedMediaItem[]; nextPageToken?: string }> {
  const accessToken = await getGoogleAccessToken(env);
  const url = new URL(`${PICKER_API_BASE}/mediaItems`);
  url.searchParams.set('sessionId', sessionId);
  url.searchParams.set('pageSize', '100');
  if (pageToken) {
    url.searchParams.set('pageToken', pageToken);
  }

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!res.ok) {
    const detail = await res.text();
    throw new Error(
      `Failed to list Picker media items (${res.status}): ${detail}`
    );
  }

  const data = (await res.json()) as {
    mediaItems?: PickedMediaItem[];
    nextPageToken?: string;
  };

  return {
    mediaItems: data.mediaItems ?? [],
    nextPageToken: data.nextPageToken,
  };
}

export async function deletePickerSession(
  env: Env,
  sessionId: string
): Promise<void> {
  const accessToken = await getGoogleAccessToken(env);
  const res = await fetch(
    `${PICKER_API_BASE}/sessions/${encodeURIComponent(sessionId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  if (!res.ok && res.status !== 404) {
    const detail = await res.text();
    throw new Error(
      `Failed to delete Google Photos Picker session (${res.status}): ${detail}`
    );
  }
}

export async function fetchPickerMediaBytes(
  env: Env,
  baseUrl: string,
  paramSuffix: string
): Promise<Response> {
  if (!isAllowedPickerBaseUrl(baseUrl)) {
    throw new Error('Invalid Google Photos Picker baseUrl.');
  }

  const accessToken = await getGoogleAccessToken(env);
  return fetch(`${baseUrl}${paramSuffix}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}
