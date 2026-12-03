import { getKvState, setKvState } from '../database';
import { getGoogleAccessToken } from '../googleAuth';
import type {
  ServerUploadParams,
  StorageProvider,
  UploadInitParams,
  VerifiedFile,
} from './types';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

function sanitizeFilename(name: string): string {
  const cleaned = name
    .replace(/[/\\?%*:|"<>]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || 'file').slice(0, 140);
}

function formatMonthFolder(timestampMs: number): string {
  const date = new Date(timestampMs);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

function escapeDriveQueryValue(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll("'", "\\'");
}

async function ensureFolder(
  env: Env,
  accessToken: string,
  cacheKey: string,
  folderName: string,
  parentId?: string
): Promise<string> {
  const cached = await getKvState(env, cacheKey);
  if (cached) return cached;

  const queryParts = [
    `mimeType='${FOLDER_MIME}'`,
    `name='${escapeDriveQueryValue(folderName)}'`,
    'trashed=false',
  ];
  if (parentId) {
    queryParts.push(`'${escapeDriveQueryValue(parentId)}' in parents`);
  }

  const searchUrl = new URL(`${DRIVE_API_BASE}/files`);
  searchUrl.searchParams.set('q', queryParts.join(' and '));
  searchUrl.searchParams.set('fields', 'files(id)');
  searchUrl.searchParams.set('pageSize', '1');

  const searchRes = await fetch(searchUrl.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (searchRes.ok) {
    const data = (await searchRes.json()) as { files?: Array<{ id: string }> };
    const existingId = data.files?.[0]?.id;
    if (existingId) {
      await setKvState(env, cacheKey, existingId);
      return existingId;
    }
  }

  const createRes = await fetch(`${DRIVE_API_BASE}/files?fields=id`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: FOLDER_MIME,
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  });

  if (!createRes.ok) {
    const detail = await createRes.text();
    throw new Error(
      `Failed to create Google Drive folder "${folderName}" (${createRes.status}): ${detail}`
    );
  }

  const created = (await createRes.json()) as { id: string };
  await setKvState(env, cacheKey, created.id);
  return created.id;
}

export const googleDriveProvider: StorageProvider = {
  name: 'google_drive',

  async initDirectUpload(
    env: Env,
    params: UploadInitParams
  ): Promise<{ uploadUrl: string }> {
    const accessToken = await getGoogleAccessToken(env);
    const rootName = env.GOOGLE_DRIVE_ROOT_FOLDER_NAME || 'album-pwa';
    const rootFolderId = await ensureFolder(
      env,
      accessToken,
      `drive_folder:root:${rootName}`,
      rootName
    );

    const monthName = formatMonthFolder(params.takenAt);
    const monthFolderId = await ensureFolder(
      env,
      accessToken,
      `drive_folder:${rootFolderId}:${monthName}`,
      monthName,
      rootFolderId
    );

    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': params.mimeType,
      'X-Upload-Content-Length': String(params.totalBytes),
    };
    if (params.origin) {
      headers['Origin'] = params.origin;
    }

    const res = await fetch(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,size,mimeType`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: `${params.mediaId}_${sanitizeFilename(params.filename)}`,
          parents: [monthFolderId],
        }),
      }
    );

    if (!res.ok) {
      const detail = await res.text();
      throw new Error(
        `Failed to initialize Google Drive upload (${res.status}): ${detail}`
      );
    }

    const uploadUrl = res.headers.get('Location');
    if (!uploadUrl) {
      throw new Error(
        'Google Drive did not return a resumable upload Location header.'
      );
    }

    return { uploadUrl };
  },

  async uploadFromResponse(
    env: Env,
    params: ServerUploadParams,
    upstream: Response
  ): Promise<VerifiedFile> {
    const contentLengthHeader = upstream.headers.get('Content-Length');
    const parsedLength = contentLengthHeader ? Number(contentLengthHeader) : NaN;

    let bodyToSend: ReadableStream<Uint8Array> | ArrayBuffer;
    let totalBytes: number;

    if (
      Number.isFinite(parsedLength) &&
      parsedLength > 0 &&
      upstream.body !== null
    ) {
      bodyToSend = upstream.body;
      totalBytes = parsedLength;
    } else {
      const buf = await upstream.arrayBuffer();
      if (buf.byteLength === 0) {
        throw new Error('Upstream media response was empty.');
      }
      bodyToSend = buf;
      totalBytes = buf.byteLength;
    }

    const { uploadUrl } = await this.initDirectUpload(env, {
      filename: params.filename,
      mimeType: params.mimeType,
      totalBytes,
      takenAt: params.takenAt,
      mediaId: params.mediaId,
    });

    const putRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': params.mimeType,
        'Content-Length': String(totalBytes),
      },
      body: bodyToSend,
    });

    if (!putRes.ok) {
      const detail = await putRes.text();
      throw new Error(
        `Failed to stream file into Google Drive (${putRes.status}): ${detail}`
      );
    }

    const data = (await putRes.json()) as {
      id?: string;
      size?: string;
      mimeType?: string;
    };
    if (!data.id) {
      throw new Error('Google Drive upload response missing file id.');
    }

    return {
      providerFileId: data.id,
      size: Number(data.size) || totalBytes,
      mimeType: data.mimeType || params.mimeType,
    };
  },

  async verifyUploadedFile(
    env: Env,
    providerFileId: string
  ): Promise<VerifiedFile | null> {
    const accessToken = await getGoogleAccessToken(env);
    const res = await fetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(providerFileId)}?fields=id,size,mimeType,trashed`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );

    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(
        `Failed to verify Google Drive file (${res.status}): ${detail}`
      );
    }

    const data = (await res.json()) as {
      id: string;
      size?: string;
      mimeType?: string;
      trashed?: boolean;
    };

    if (data.trashed) {
      return null;
    }

    return {
      providerFileId: data.id,
      size: Number(data.size) || 0,
      mimeType: data.mimeType,
    };
  },

  async fetchStream(
    env: Env,
    providerFileId: string,
    rangeHeader?: string | null
  ): Promise<Response> {
    const accessToken = await getGoogleAccessToken(env);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
    };
    if (rangeHeader) {
      headers['Range'] = rangeHeader;
    }

    return fetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(providerFileId)}?alt=media`,
      { headers }
    );
  },

  async deleteFile(env: Env, providerFileId: string): Promise<void> {
    const accessToken = await getGoogleAccessToken(env);
    const res = await fetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(providerFileId)}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: JSON.stringify({ trashed: true }),
      }
    );

    if (res.status === 404) {
      return;
    }
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(
        `Failed to trash Google Drive file (${res.status}): ${detail}`
      );
    }
  },
};
