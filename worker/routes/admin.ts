import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { DERIVATIVE_LIMITS, type MediaKind } from '../../types/metadata';
import { isUserRole, type UserRole } from '../../types/user';
import { requireAdmin, type AuthEnv } from '../middleware/auth';
import {
  attachDerivatives,
  completeMediaUpload,
  countAdmins,
  createInvite,
  deleteInvite,
  deleteKvState,
  deleteMediaRow,
  findUserById,
  getKvState,
  getMediaRowById,
  getTimelineItemById,
  insertPendingMedia,
  listInvites,
  listUsers,
  setKvState,
  updateUserRole,
} from '../services/database';
import {
  buildGoogleAuthUrl,
  buildUserPickerAuthUrl,
  exchangeAuthCodeForTokens,
  getGoogleAccessToken,
  getTokenScopes,
  hasGoogleCredentials,
  PHOTOS_PICKER_SCOPE,
} from '../services/googleAuth';
import {
  createPickerSession,
  deletePickerSession,
  fetchPickerMediaBytes,
  getPickerSession,
  isAllowedPickerBaseUrl,
  listPickerMediaItems,
  type PickedMediaItem,
} from '../services/googlePicker';
import { getStorageProvider } from '../services/storage';
import { generateInviteCode, generateToken } from '../utils/crypto';

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const PICKER_SESSION_SOURCE_TTL_MS = 2 * 60 * 60 * 1000;

type OAuthStatePayload = {
  mode: 'drive_owner' | 'user_picker';
  redirectUri: string;
  userId: string;
};

type PickerTokenSource = 'user' | 'owner';

function userPickerTokenKey(userId: string): string {
  return `user_picker_token:${userId}`;
}

function pickerSessionSourceKey(userId: string, sessionId: string): string {
  return `picker_session_source:${userId}:${sessionId}`;
}

async function resolvePickerAccessToken(
  env: Env,
  userId: string,
  source: PickerTokenSource
): Promise<string> {
  if (source === 'user') {
    const token = await getKvState(env, userPickerTokenKey(userId));
    if (!token) {
      throw new HTTPException(401, {
        message:
          'Your Google Photos session expired. Please click "Sign in with my Google Photos" again.',
      });
    }
    return token;
  }
  return getGoogleAccessToken(env);
}

async function resolveTokenForSession(
  env: Env,
  userId: string,
  sessionId: string
): Promise<string> {
  const storedSource = await getKvState(
    env,
    pickerSessionSourceKey(userId, sessionId)
  );
  if (storedSource === 'user' || storedSource === 'owner') {
    return resolvePickerAccessToken(env, userId, storedSource);
  }
  // Fallback if source marker expired: prefer user token if present, else owner token
  const userToken = await getKvState(env, userPickerTokenKey(userId));
  if (userToken) return userToken;
  return getGoogleAccessToken(env);
}

const admin = new Hono<AuthEnv>();

admin.use('*', requireAdmin);

// ── User Role Management ──────────────────────────────────────────────────────

admin.get('/users', async (c) => {
  const users = await listUsers(c.env);
  return c.json({ users });
});

admin.patch('/users/:id/role', async (c) => {
  const currentUser = c.get('user');
  const targetId = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const role = body.role;

  if (!isUserRole(role)) {
    throw new HTTPException(400, {
      message: 'Role must be "admin", "readwrite", or "readonly".',
    });
  }

  const target = await findUserById(c.env, targetId);
  if (!target) {
    throw new HTTPException(404, { message: 'User not found.' });
  }

  if (target.id === currentUser.id && role !== 'admin') {
    throw new HTTPException(400, {
      message: 'You cannot remove your own admin role.',
    });
  }

  if (target.role === 'admin' && role !== 'admin') {
    const admins = await countAdmins(c.env);
    if (admins <= 1) {
      throw new HTTPException(400, {
        message: 'At least one admin account must remain.',
      });
    }
  }

  await updateUserRole(c.env, targetId, role);
  return c.json({ user: { ...target, role } });
});

// ── Invite Management ─────────────────────────────────────────────────────────

admin.get('/invites', async (c) => {
  const invites = await listInvites(c.env);
  return c.json({ invites });
});

admin.post('/invites', async (c) => {
  const user = c.get('user');
  const body = await c.req.json().catch(() => ({}));
  const maxUses = Math.min(100, Math.max(1, Number(body.maxUses) || 1));
  const role: UserRole =
    body.role === undefined
      ? 'readonly'
      : isUserRole(body.role)
        ? body.role
        : (() => {
            throw new HTTPException(400, {
              message: 'Invite role must be "admin", "readwrite", or "readonly".',
            });
          })();
  const expiresInDays =
    body.expiresInDays != null && Number(body.expiresInDays) > 0
      ? Math.min(365, Number(body.expiresInDays))
      : null;

  const expiresAt = expiresInDays
    ? Date.now() + expiresInDays * 24 * 60 * 60 * 1000
    : null;

  const invite = await createInvite(c.env, {
    code: generateInviteCode(),
    createdBy: user.id,
    role,
    maxUses,
    expiresAt,
  });

  return c.json({ invite }, 201);
});

admin.delete('/invites/:code', async (c) => {
  const code = c.req.param('code');
  const deleted = await deleteInvite(c.env, code);
  if (!deleted) {
    throw new HTTPException(404, { message: 'Invite code not found.' });
  }
  return c.json({ ok: true });
});

// ── Google Drive & Picker OAuth Status + Setup Helper ─────────────────────────

admin.get('/google/status', async (c) => {
  const user = c.get('user');
  const { hasClientConfig, hasRefreshToken } = hasGoogleCredentials(c.env);
  const userPickerToken = await getKvState(c.env, userPickerTokenKey(user.id));
  const userPickerConnected = Boolean(userPickerToken);

  if (!hasClientConfig || !hasRefreshToken) {
    return c.json({
      configured: hasClientConfig,
      connected: false,
      pickerEnabled: userPickerConnected,
      ownerPickerEnabled: false,
      userPickerConnected,
      error: !hasClientConfig
        ? 'GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET not configured.'
        : 'GOOGLE_REFRESH_TOKEN not set yet. Use "Connect Google Account" below.',
    });
  }

  try {
    const accessToken = await getGoogleAccessToken(c.env);
    const [aboutRes, scopes] = await Promise.all([
      fetch(
        'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName),storageQuota(limit,usage,usageInDrive,usageInDriveTrash)',
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      ),
      getTokenScopes(accessToken),
    ]);

    if (!aboutRes.ok) {
      const detail = await aboutRes.text();
      return c.json({
        configured: true,
        connected: false,
        pickerEnabled: userPickerConnected,
        ownerPickerEnabled: false,
        userPickerConnected,
        error: `Google Drive API error (${aboutRes.status}): ${detail.slice(0, 200)}`,
      });
    }

    const data = (await aboutRes.json()) as {
      user?: { emailAddress?: string; displayName?: string };
      storageQuota?: {
        limit?: string;
        usage?: string;
        usageInDrive?: string;
        usageInDriveTrash?: string;
      };
    };

    const ownerPickerEnabled = scopes.includes(PHOTOS_PICKER_SCOPE);

    return c.json({
      configured: true,
      connected: true,
      pickerEnabled: ownerPickerEnabled || userPickerConnected,
      ownerPickerEnabled,
      userPickerConnected,
      account: data.user ?? null,
      storageQuota: data.storageQuota ?? null,
    });
  } catch (err) {
    return c.json({
      configured: true,
      connected: false,
      pickerEnabled: userPickerConnected,
      ownerPickerEnabled: false,
      userPickerConnected,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

admin.get('/google/connect', async (c) => {
  const user = c.get('user');
  const { hasClientConfig } = hasGoogleCredentials(c.env);
  if (!hasClientConfig) {
    throw new HTTPException(400, {
      message: 'Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET first.',
    });
  }

  const state = generateToken(16);
  const origin = new URL(c.req.url).origin;
  const redirectUri = `${origin}/api/admin/google/callback`;
  const payload: OAuthStatePayload = {
    mode: 'drive_owner',
    redirectUri,
    userId: user.id,
  };

  await setKvState(
    c.env,
    `google_oauth_state:${state}`,
    JSON.stringify(payload),
    Date.now() + OAUTH_STATE_TTL_MS
  );

  const url = buildGoogleAuthUrl(c.env, redirectUri, state);
  return c.redirect(url);
});

admin.get('/picker/connect', async (c) => {
  const user = c.get('user');
  const { hasClientConfig } = hasGoogleCredentials(c.env);
  if (!hasClientConfig) {
    throw new HTTPException(400, {
      message: 'Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET first.',
    });
  }

  const state = generateToken(16);
  const origin = new URL(c.req.url).origin;
  // Reuse the same registered Google OAuth callback URI
  const redirectUri = `${origin}/api/admin/google/callback`;
  const payload: OAuthStatePayload = {
    mode: 'user_picker',
    redirectUri,
    userId: user.id,
  };

  await setKvState(
    c.env,
    `google_oauth_state:${state}`,
    JSON.stringify(payload),
    Date.now() + OAUTH_STATE_TTL_MS
  );

  const url = buildUserPickerAuthUrl(c.env, redirectUri, state);
  return c.redirect(url);
});

admin.post('/picker/disconnect', async (c) => {
  const user = c.get('user');
  await deleteKvState(c.env, userPickerTokenKey(user.id));
  return c.json({ ok: true });
});

admin.get('/google/callback', async (c) => {
  const currentUser = c.get('user');
  const error = c.req.query('error');
  if (error) {
    return c.html(
      `<h1>Google OAuth Cancelled</h1><p>${escapeHtml(error)}</p><p><a href="/">Back to Ruby &amp; Co.</a></p>`,
      400
    );
  }

  const code = c.req.query('code');
  const state = c.req.query('state');
  if (!code || !state) {
    throw new HTTPException(400, { message: 'Missing OAuth code or state.' });
  }

  const stateKey = `google_oauth_state:${state}`;
  const rawState = await getKvState(c.env, stateKey);
  await deleteKvState(c.env, stateKey);

  if (!rawState) {
    throw new HTTPException(400, {
      message: 'OAuth state expired or invalid. Please start again.',
    });
  }

  let parsedState: OAuthStatePayload;
  try {
    parsedState = JSON.parse(rawState) as OAuthStatePayload;
  } catch {
    parsedState = {
      mode: 'drive_owner',
      redirectUri: rawState,
      userId: currentUser.id,
    };
  }

  if (parsedState.userId !== currentUser.id) {
    throw new HTTPException(403, {
      message: 'OAuth state does not match the signed-in user.',
    });
  }

  const tokens = await exchangeAuthCodeForTokens(
    c.env,
    code,
    parsedState.redirectUri
  );

  if (parsedState.mode === 'user_picker') {
    const grantedScopes = tokens.scope
      ? tokens.scope.split(/\s+/).filter(Boolean)
      : await getTokenScopes(tokens.accessToken);
    if (!grantedScopes.includes(PHOTOS_PICKER_SCOPE)) {
      return c.html(
        `<h1>Google Photos Permission Not Granted</h1>
         <p>Please check the Google Photos Picker permission box when signing in.</p>
         <p><a href="/api/admin/picker/connect">Try again</a> · <a href="/">Back to Ruby &amp; Co.</a></p>`,
        400
      );
    }

    const ttlMs = Math.max(60_000, (tokens.expiresIn - 120) * 1000);
    await setKvState(
      c.env,
      userPickerTokenKey(currentUser.id),
      tokens.accessToken,
      Date.now() + ttlMs
    );

    return c.redirect('/?openAdmin=picker');
  }

  if (!tokens.refreshToken) {
    return c.html(
      `<h1>No Refresh Token Returned</h1>
       <p>Google did not return a refresh token. Revoke this app in your Google Account permissions and reconnect with <code>prompt=consent</code>.</p>
       <p><a href="/">Back to Ruby &amp; Co.</a></p>`,
      400
    );
  }

  return c.html(
    `<!doctype html>
    <html lang="en">
      <head><meta charset="utf-8"><title>Google Connected</title></head>
      <body style="font-family: system-ui, sans-serif; max-width: 720px; margin: 40px auto; padding: 0 16px;">
        <h1>Google Refresh Token</h1>
        <p>Granted scopes: <code>${escapeHtml(tokens.scope || 'drive.file + photospicker.mediaitems.readonly')}</code></p>
        <p>Save this token as your <code>GOOGLE_REFRESH_TOKEN</code> secret and close this page:</p>
        <pre style="background:#111;color:#0f0;padding:16px;border-radius:8px;overflow:auto;word-break:break-all;">${escapeHtml(tokens.refreshToken)}</pre>
        <p><strong>Local dev (<code>.dev.vars</code>):</strong> <code>GOOGLE_REFRESH_TOKEN=${escapeHtml(tokens.refreshToken)}</code></p>
        <p><strong>Production:</strong> <code>npx wrangler secret put GOOGLE_REFRESH_TOKEN</code></p>
        <p><a href="/">Return to Ruby &amp; Co.</a></p>
      </body>
    </html>`
  );
});

// ── Google Photos Picker → Google Drive Import ────────────────────────────────

function extFromContentType(contentType: string): 'jpg' | 'webp' | 'png' {
  if (contentType.includes('webp')) return 'webp';
  if (contentType.includes('png')) return 'png';
  return 'jpg';
}

async function fetchSizedPickerDerivative(
  accessToken: string,
  baseUrl: string,
  suffixes: string[],
  maxBytes: number
): Promise<{ data: ArrayBuffer; contentType: string } | null> {
  for (const suffix of suffixes) {
    const res = await fetchPickerMediaBytes(accessToken, baseUrl, suffix);
    if (!res.ok) continue;
    const buf = await res.arrayBuffer();
    if (buf.byteLength > 0 && buf.byteLength <= maxBytes) {
      const contentType = res.headers.get('Content-Type') || 'image/jpeg';
      return { data: buf, contentType };
    }
  }
  return null;
}

admin.post('/picker/sessions', async (c) => {
  const user = c.get('user');
  const body = (await c.req.json().catch(() => ({}))) as {
    source?: PickerTokenSource;
  };

  let source: PickerTokenSource;
  if (body.source === 'user' || body.source === 'owner') {
    source = body.source;
  } else {
    const hasUserToken = Boolean(
      await getKvState(c.env, userPickerTokenKey(user.id))
    );
    source = hasUserToken ? 'user' : 'owner';
  }

  const accessToken = await resolvePickerAccessToken(c.env, user.id, source);
  const session = await createPickerSession(accessToken);

  await setKvState(
    c.env,
    pickerSessionSourceKey(user.id, session.id),
    source,
    Date.now() + PICKER_SESSION_SOURCE_TTL_MS
  );

  return c.json({ session, source }, 201);
});

admin.get('/picker/sessions/:sessionId', async (c) => {
  const user = c.get('user');
  const sessionId = c.req.param('sessionId');
  const accessToken = await resolveTokenForSession(c.env, user.id, sessionId);
  const session = await getPickerSession(accessToken, sessionId);
  return c.json({ session });
});

admin.get('/picker/sessions/:sessionId/items', async (c) => {
  const user = c.get('user');
  const sessionId = c.req.param('sessionId');
  const pageToken = c.req.query('pageToken') || undefined;
  const accessToken = await resolveTokenForSession(c.env, user.id, sessionId);
  const result = await listPickerMediaItems(accessToken, sessionId, pageToken);
  return c.json(result);
});

admin.delete('/picker/sessions/:sessionId', async (c) => {
  const user = c.get('user');
  const sessionId = c.req.param('sessionId');
  const accessToken = await resolveTokenForSession(c.env, user.id, sessionId);
  await deletePickerSession(accessToken, sessionId);
  await deleteKvState(c.env, pickerSessionSourceKey(user.id, sessionId));
  return c.json({ ok: true });
});

admin.post('/picker/sessions/:sessionId/import-item', async (c) => {
  const user = c.get('user');
  const sessionId = c.req.param('sessionId');
  const body = (await c.req.json().catch(() => ({}))) as {
    item?: PickedMediaItem;
  };
  const item = body.item;

  if (!item?.id || !item.mediaFile?.baseUrl || !item.mediaFile?.filename) {
    throw new HTTPException(400, {
      message:
        'Valid PickedMediaItem (id, mediaFile.baseUrl, filename) is required.',
    });
  }
  if (!isAllowedPickerBaseUrl(item.mediaFile.baseUrl)) {
    throw new HTTPException(400, {
      message: 'Invalid Picker media baseUrl.',
    });
  }

  // Dedupe: skip if already imported by this user and still present in the album
  const dedupeKey = `picker_imported:${user.id}:${item.id}`;
  const existingMediaId = await getKvState(c.env, dedupeKey);
  if (existingMediaId) {
    const existingRow = await getMediaRowById(c.env, existingMediaId);
    if (existingRow && existingRow.status === 'complete') {
      const existingItem = await getTimelineItemById(
        c.env,
        existingMediaId,
        user
      );
      return c.json({
        status: 'skipped',
        reason: 'Already imported',
        media: existingItem,
      });
    }
  }

  const pickerAccessToken = await resolveTokenForSession(
    c.env,
    user.id,
    sessionId
  );

  const isVideo =
    item.type === 'VIDEO' || item.mediaFile.mimeType.startsWith('video/');
  const mediaKind: MediaKind = isVideo ? 'video' : 'image';
  const mimeType =
    item.mediaFile.mimeType || (isVideo ? 'video/mp4' : 'image/jpeg');
  const parsedCreateTime = item.createTime ? Date.parse(item.createTime) : NaN;
  const takenAt = Number.isFinite(parsedCreateTime)
    ? parsedCreateTime
    : Date.now();
  const width = item.mediaFile.mediaFileMetadata?.width ?? null;
  const height = item.mediaFile.mediaFileMetadata?.height ?? null;

  const mediaId = crypto.randomUUID();
  const provider = getStorageProvider('google_drive');

  // 1. Download original (or transcoded video via =dv) using picker token and stream into shared Google Drive
  const originalRes = await fetchPickerMediaBytes(
    pickerAccessToken,
    item.mediaFile.baseUrl,
    isVideo ? '=dv' : '=d'
  );
  if (!originalRes.ok) {
    throw new HTTPException(502, {
      message: `Failed to fetch media from Google Photos Picker (${originalRes.status}).`,
    });
  }

  const uploaded = await provider.uploadFromResponse(
    c.env,
    {
      filename: item.mediaFile.filename,
      mimeType,
      takenAt,
      mediaId,
    },
    originalRes
  );

  // 2. Insert D1 record and cache Google-resized thumb & preview in R2
  await insertPendingMedia(c.env, {
    id: mediaId,
    name: item.mediaFile.filename,
    size: uploaded.size,
    mimeType: uploaded.mimeType || mimeType,
    mediaKind,
    width,
    height,
    durationMs: null,
    takenAt,
    storageProvider: provider.name,
    uploadedBy: user.id,
  });

  try {
    const [thumbResult, previewResult] = await Promise.all([
      fetchSizedPickerDerivative(
        pickerAccessToken,
        item.mediaFile.baseUrl,
        ['=w400-h400-c', '=w300-h300-c'],
        DERIVATIVE_LIMITS.thumbMaxBytes
      ),
      isVideo
        ? Promise.resolve(null)
        : fetchSizedPickerDerivative(
            pickerAccessToken,
            item.mediaFile.baseUrl,
            ['=w1600', '=w1200', '=w800'],
            DERIVATIVE_LIMITS.previewMaxBytes
          ),
    ]);

    let thumbKey: string | null = null;
    let previewKey: string | null = null;

    if (thumbResult) {
      thumbKey = `thumbs/${mediaId}.${extFromContentType(thumbResult.contentType)}`;
      await c.env.R2.put(thumbKey, thumbResult.data, {
        httpMetadata: { contentType: thumbResult.contentType },
      });
    }
    if (previewResult) {
      previewKey = `previews/${mediaId}.${extFromContentType(previewResult.contentType)}`;
      await c.env.R2.put(previewKey, previewResult.data, {
        httpMetadata: { contentType: previewResult.contentType },
      });
    }

    if (thumbKey || previewKey) {
      await attachDerivatives(c.env, mediaId, { thumbKey, previewKey });
    }

    await completeMediaUpload(
      c.env,
      mediaId,
      uploaded.providerFileId,
      uploaded.size
    );
    await setKvState(c.env, dedupeKey, mediaId);

    const mediaItem = await getTimelineItemById(c.env, mediaId, user);
    return c.json({ status: 'imported', media: mediaItem }, 201);
  } catch (err) {
    await deleteMediaRow(c.env, mediaId).catch(() => {});
    await provider.deleteFile(c.env, uploaded.providerFileId).catch(() => {});
    throw err;
  }
});

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export default admin;
