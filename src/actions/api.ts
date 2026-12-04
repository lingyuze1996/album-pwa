import type { ListMediaResponse, MediaItem } from '../../types/metadata';
import type { Invite, User, UserRole } from '../../types/user';
import { inferMimeType, processMediaFile } from '../utils/mediaProcessor';

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      // Non-JSON error body
    }
    throw new ApiError(res.status, message);
  }

  return (await res.json()) as T;
}

// ── Auth ──────────────────────────────────────────────────────────────────────

export function getMe(): Promise<{ user: User | null; needsBootstrap: boolean }> {
  return apiFetch('/api/auth/me');
}

export function bootstrapAdmin(params: {
  bootstrapKey: string;
  username: string;
  displayName: string;
  password: string;
}): Promise<{ user: User }> {
  return apiFetch('/api/auth/bootstrap', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export function login(params: {
  username: string;
  password: string;
}): Promise<{ user: User }> {
  return apiFetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export function register(params: {
  inviteCode: string;
  username: string;
  displayName: string;
  password: string;
}): Promise<{ user: User }> {
  return apiFetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export function logout(): Promise<{ ok: boolean }> {
  return apiFetch('/api/auth/logout', { method: 'POST' });
}

// ── Admin ─────────────────────────────────────────────────────────────────────

export interface GoogleDriveStatus {
  configured: boolean;
  connected: boolean;
  pickerEnabled: boolean;
  ownerPickerEnabled: boolean;
  userPickerConnected: boolean;
  account?: { emailAddress?: string; displayName?: string } | null;
  storageQuota?: {
    limit?: string;
    usage?: string;
    usageInDrive?: string;
    usageInDriveTrash?: string;
  } | null;
  error?: string;
}

export interface PickerSession {
  id: string;
  pickerUri: string;
  pollingConfig?: {
    pollInterval?: string;
    timeoutIn?: string;
  };
  expireTime?: string;
  mediaItemsSet?: boolean;
}

export interface PickedMediaItem {
  id: string;
  createTime?: string;
  type: 'PHOTO' | 'VIDEO' | 'TYPE_UNSPECIFIED';
  mediaFile: {
    baseUrl: string;
    mimeType: string;
    filename: string;
    mediaFileMetadata?: {
      width?: number;
      height?: number;
    };
  };
}

export function listUsers(): Promise<{ users: User[] }> {
  return apiFetch('/api/admin/users');
}

export function updateUserRole(
  userId: string,
  role: UserRole
): Promise<{ user: User }> {
  return apiFetch(`/api/admin/users/${encodeURIComponent(userId)}/role`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role }),
  });
}

export function listInvites(): Promise<{ invites: Invite[] }> {
  return apiFetch('/api/admin/invites');
}

export function createInvite(params: {
  role: UserRole;
  maxUses: number;
  expiresInDays?: number | null;
}): Promise<{ invite: Invite }> {
  return apiFetch('/api/admin/invites', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export function deleteInvite(code: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/admin/invites/${encodeURIComponent(code)}`, {
    method: 'DELETE',
  });
}

export function getGoogleStatus(): Promise<GoogleDriveStatus> {
  return apiFetch('/api/admin/google/status');
}

export function createPickerSession(
  source?: 'user' | 'owner'
): Promise<{ session: PickerSession; source: 'user' | 'owner' }> {
  return apiFetch('/api/admin/picker/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(source ? { source } : {}),
  });
}

export function disconnectUserPicker(): Promise<{ ok: boolean }> {
  return apiFetch('/api/admin/picker/disconnect', { method: 'POST' });
}

export function getPickerSession(
  sessionId: string
): Promise<{ session: PickerSession }> {
  return apiFetch(
    `/api/admin/picker/sessions/${encodeURIComponent(sessionId)}`
  );
}

export async function listAllPickerItems(
  sessionId: string
): Promise<PickedMediaItem[]> {
  const all: PickedMediaItem[] = [];
  let pageToken: string | undefined;

  do {
    const params = new URLSearchParams();
    if (pageToken) params.set('pageToken', pageToken);
    const qs = params.toString();
    const res = await apiFetch<{
      mediaItems: PickedMediaItem[];
      nextPageToken?: string;
    }>(
      `/api/admin/picker/sessions/${encodeURIComponent(sessionId)}/items${qs ? `?${qs}` : ''}`
    );
    all.push(...res.mediaItems);
    pageToken = res.nextPageToken;
  } while (pageToken);

  return all;
}

export function importPickerItem(
  sessionId: string,
  item: PickedMediaItem
): Promise<{
  status: 'imported' | 'skipped';
  reason?: string;
  media: MediaItem | null;
}> {
  return apiFetch(
    `/api/admin/picker/sessions/${encodeURIComponent(sessionId)}/import-item`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ item }),
    }
  );
}

export function deletePickerSession(
  sessionId: string
): Promise<{ ok: boolean }> {
  return apiFetch(
    `/api/admin/picker/sessions/${encodeURIComponent(sessionId)}`,
    { method: 'DELETE' }
  );
}

// ── Media & Direct-to-Drive Upload ────────────────────────────────────────────

export interface UploadProgressEvent {
  stage: 'processing' | 'uploading' | 'finalizing';
  percent: number;
}

function putFileDirectToDrive(
  uploadUrl: string,
  file: File,
  mimeType: string,
  onProgress: (percent: number) => void
): Promise<{ id: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl);
    if (mimeType) {
      xhr.setRequestHeader('Content-Type', mimeType);
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        onProgress(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const data = JSON.parse(xhr.responseText) as { id?: string };
          if (!data.id) {
            reject(new Error('Google Drive response missing file ID.'));
            return;
          }
          onProgress(100);
          resolve({ id: data.id });
        } catch {
          reject(new Error('Failed to parse Google Drive upload response.'));
        }
      } else {
        reject(
          new Error(
            `Google Drive upload failed (${xhr.status}): ${xhr.responseText.slice(0, 200)}`
          )
        );
      }
    };

    xhr.onerror = () => {
      reject(
        new Error(
          'Network error uploading directly to Google Drive. Check your connection to googleapis.com.'
        )
      );
    };

    xhr.send(file);
  });
}

async function uploadDerivatives(
  mediaId: string,
  thumb: Blob | null,
  preview: Blob | null
): Promise<void> {
  if (!thumb && !preview) return;
  const form = new FormData();
  if (thumb) {
    const ext = thumb.type === 'image/jpeg' ? 'jpg' : 'webp';
    form.append('thumb', thumb, `thumb.${ext}`);
  }
  if (preview) {
    const ext = preview.type === 'image/jpeg' ? 'jpg' : 'webp';
    form.append('preview', preview, `preview.${ext}`);
  }
  await apiFetch(`/api/upload/${encodeURIComponent(mediaId)}/derivatives`, {
    method: 'PUT',
    body: form,
  });
}

export async function uploadFileWithProgress(
  file: File,
  onProgress: (event: UploadProgressEvent) => void
): Promise<MediaItem> {
  onProgress({ stage: 'processing', percent: 0 });
  const processed = await processMediaFile(file);

  const mimeType = inferMimeType(file) || 'application/octet-stream';
  const init = await apiFetch<{ id: string; uploadUrl: string }>(
    '/api/upload/init',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: file.name,
        size: file.size,
        mimeType,
        width: processed.width,
        height: processed.height,
        durationMs: processed.durationMs,
        takenAt: processed.takenAt,
      }),
    }
  );

  try {
    onProgress({ stage: 'uploading', percent: 0 });
    const [driveResult] = await Promise.all([
      putFileDirectToDrive(init.uploadUrl, file, mimeType, (percent) =>
        onProgress({ stage: 'uploading', percent })
      ),
      uploadDerivatives(init.id, processed.thumb, processed.preview),
    ]);

    onProgress({ stage: 'finalizing', percent: 100 });
    const completed = await apiFetch<{
      status: string;
      id: string;
      media: MediaItem;
    }>(`/api/upload/${encodeURIComponent(init.id)}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerFileId: driveResult.id }),
    });

    return completed.media;
  } catch (err) {
    // Best-effort cleanup of pending record & R2 derivatives
    fetch(`/api/upload/${encodeURIComponent(init.id)}/abort`, {
      method: 'DELETE',
      credentials: 'include',
    }).catch(() => {});
    throw err;
  }
}

export function listMedia(options?: {
  page?: number;
  pageSize?: number;
}): Promise<ListMediaResponse> {
  const params = new URLSearchParams();
  if (options?.page != null) params.set('page', String(options.page));
  if (options?.pageSize != null)
    params.set('pageSize', String(options.pageSize));
  const qs = params.toString();
  return apiFetch(`/api/list${qs ? `?${qs}` : ''}`);
}

export function deleteMedia(id: string): Promise<{ ok: boolean; id: string }> {
  return apiFetch(`/api/media/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}
