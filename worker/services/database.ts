import type {
  MediaItem,
  MediaKind,
  StorageProviderName,
} from '../../types/metadata';
import type { Invite, User, UserRole } from '../../types/user';

export interface UserRow {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
  password_salt: string;
  role: UserRole;
  created_at: number;
}

export interface MediaRow {
  id: string;
  name: string;
  size: number;
  mime_type: string;
  media_kind: MediaKind;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  taken_at: number;
  storage_provider: StorageProviderName;
  provider_file_id: string | null;
  r2_thumb_key: string | null;
  r2_preview_key: string | null;
  uploaded_by: string;
  status: 'pending' | 'complete' | 'failed';
  created_at: number;
  updated_at: number;
}

interface MediaTimelineRow extends MediaRow {
  uploader_name: string;
}

interface InviteRow {
  code: string;
  created_by: string;
  role: UserRole;
  max_uses: number;
  uses_count: number;
  expires_at: number | null;
  created_at: number;
}

export function toPublicUser(row: Omit<UserRow, 'password_hash' | 'password_salt'>): User {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    createdAt: row.created_at,
  };
}

export function toMediaItem(row: MediaTimelineRow, viewer: User): MediaItem {
  return {
    id: row.id,
    name: row.name,
    size: row.size,
    mimeType: row.mime_type,
    mediaKind: row.media_kind,
    width: row.width,
    height: row.height,
    durationMs: row.duration_ms,
    takenAt: row.taken_at,
    uploadedBy: row.uploaded_by,
    uploaderName: row.uploader_name,
    hasThumb: Boolean(row.r2_thumb_key),
    hasPreview: Boolean(row.r2_preview_key),
    createdAt: row.created_at,
    canDelete:
      viewer.role === 'admin' ||
      (viewer.role === 'readwrite' && row.uploaded_by === viewer.id),
  };
}

// ── Users ─────────────────────────────────────────────────────────────────────

export async function countUsers(env: Env): Promise<number> {
  const res = await env.D1.prepare('SELECT COUNT(*) AS count FROM users').first<{
    count: number;
  }>();
  return res?.count ?? 0;
}

export async function countAdmins(env: Env): Promise<number> {
  const res = await env.D1.prepare(
    "SELECT COUNT(*) AS count FROM users WHERE role = 'admin'"
  ).first<{ count: number }>();
  return res?.count ?? 0;
}

export async function listUsers(env: Env): Promise<User[]> {
  const res = await env.D1.prepare(
    'SELECT id, username, display_name, role, created_at FROM users ORDER BY created_at ASC'
  ).all<Omit<UserRow, 'password_hash' | 'password_salt'>>();
  return (res.results ?? []).map(toPublicUser);
}

export async function findUserById(env: Env, id: string): Promise<User | null> {
  const row = await env.D1.prepare(
    'SELECT id, username, display_name, role, created_at FROM users WHERE id = ?'
  )
    .bind(id)
    .first<Omit<UserRow, 'password_hash' | 'password_salt'>>();
  return row ? toPublicUser(row) : null;
}

export async function updateUserRole(
  env: Env,
  userId: string,
  role: UserRole
): Promise<boolean> {
  const res = await env.D1.prepare('UPDATE users SET role = ? WHERE id = ?')
    .bind(role, userId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function findUserByUsername(
  env: Env,
  username: string
): Promise<UserRow | null> {
  const row = await env.D1.prepare(
    'SELECT id, username, display_name, password_hash, password_salt, role, created_at FROM users WHERE username = ? COLLATE NOCASE'
  )
    .bind(username)
    .first<UserRow>();
  return row ?? null;
}

export async function createUser(
  env: Env,
  params: {
    id: string;
    username: string;
    displayName: string;
    passwordHash: string;
    passwordSalt: string;
    role: UserRole;
    createdAt?: number;
  }
): Promise<User> {
  const createdAt = params.createdAt ?? Date.now();
  await env.D1.prepare(
    `INSERT INTO users (id, username, display_name, password_hash, password_salt, role, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      params.id,
      params.username,
      params.displayName,
      params.passwordHash,
      params.passwordSalt,
      params.role,
      createdAt
    )
    .run();

  return {
    id: params.id,
    username: params.username,
    displayName: params.displayName,
    role: params.role,
    createdAt,
  };
}

// ── Sessions ──────────────────────────────────────────────────────────────────

export async function createSession(
  env: Env,
  params: { tokenHash: string; userId: string; expiresAt: number }
): Promise<void> {
  await env.D1.prepare(
    'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
  )
    .bind(params.tokenHash, params.userId, params.expiresAt, Date.now())
    .run();
}

export async function getUserBySessionHash(
  env: Env,
  tokenHash: string
): Promise<User | null> {
  const row = await env.D1.prepare(
    `SELECT u.id, u.username, u.display_name, u.role, u.created_at
     FROM sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`
  )
    .bind(tokenHash, Date.now())
    .first<Omit<UserRow, 'password_hash' | 'password_salt'>>();

  return row ? toPublicUser(row) : null;
}

export async function deleteSession(
  env: Env,
  tokenHash: string
): Promise<void> {
  await env.D1.prepare('DELETE FROM sessions WHERE token_hash = ?')
    .bind(tokenHash)
    .run();
}

// ── Invites ───────────────────────────────────────────────────────────────────

export async function createInvite(
  env: Env,
  params: {
    code: string;
    createdBy: string;
    role: UserRole;
    maxUses: number;
    expiresAt: number | null;
  }
): Promise<Invite> {
  const createdAt = Date.now();
  await env.D1.prepare(
    `INSERT INTO invites (code, created_by, role, max_uses, uses_count, expires_at, created_at)
     VALUES (?, ?, ?, ?, 0, ?, ?)`
  )
    .bind(
      params.code,
      params.createdBy,
      params.role,
      params.maxUses,
      params.expiresAt,
      createdAt
    )
    .run();

  return {
    code: params.code,
    createdBy: params.createdBy,
    role: params.role,
    maxUses: params.maxUses,
    usesCount: 0,
    expiresAt: params.expiresAt,
    createdAt,
  };
}

export async function listInvites(env: Env): Promise<Invite[]> {
  const res = await env.D1.prepare(
    `SELECT code, created_by, role, max_uses, uses_count, expires_at, created_at
     FROM invites
     ORDER BY created_at DESC`
  ).all<InviteRow>();

  return (res.results ?? []).map((r) => ({
    code: r.code,
    createdBy: r.created_by,
    role: r.role,
    maxUses: r.max_uses,
    usesCount: r.uses_count,
    expiresAt: r.expires_at,
    createdAt: r.created_at,
  }));
}

export async function deleteInvite(env: Env, code: string): Promise<boolean> {
  const res = await env.D1.prepare('DELETE FROM invites WHERE code = ?')
    .bind(code)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function consumeInvite(
  env: Env,
  code: string
): Promise<{ role: UserRole } | null> {
  const row = await env.D1.prepare(
    `UPDATE invites
     SET uses_count = uses_count + 1
     WHERE code = ?
       AND uses_count < max_uses
       AND (expires_at IS NULL OR expires_at > ?)
     RETURNING role`
  )
    .bind(code, Date.now())
    .first<{ role: UserRole }>();

  return row ? { role: row.role } : null;
}

// ── Media ─────────────────────────────────────────────────────────────────────

export async function insertPendingMedia(
  env: Env,
  params: {
    id: string;
    name: string;
    size: number;
    mimeType: string;
    mediaKind: MediaKind;
    width: number | null;
    height: number | null;
    durationMs: number | null;
    takenAt: number;
    storageProvider: StorageProviderName;
    uploadedBy: string;
  }
): Promise<void> {
  const now = Date.now();
  await env.D1.prepare(
    `INSERT INTO media (
      id, name, size, mime_type, media_kind, width, height, duration_ms,
      taken_at, storage_provider, uploaded_by, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
  )
    .bind(
      params.id,
      params.name,
      params.size,
      params.mimeType,
      params.mediaKind,
      params.width,
      params.height,
      params.durationMs,
      params.takenAt,
      params.storageProvider,
      params.uploadedBy,
      now,
      now
    )
    .run();
}

export async function attachDerivatives(
  env: Env,
  id: string,
  keys: { thumbKey?: string | null; previewKey?: string | null }
): Promise<void> {
  await env.D1.prepare(
    `UPDATE media
     SET r2_thumb_key = COALESCE(?, r2_thumb_key),
         r2_preview_key = COALESCE(?, r2_preview_key),
         updated_at = ?
     WHERE id = ?`
  )
    .bind(keys.thumbKey ?? null, keys.previewKey ?? null, Date.now(), id)
    .run();
}

export async function completeMediaUpload(
  env: Env,
  id: string,
  providerFileId: string,
  verifiedSize?: number
): Promise<void> {
  if (verifiedSize !== undefined && verifiedSize > 0) {
    await env.D1.prepare(
      `UPDATE media
       SET status = 'complete',
           provider_file_id = ?,
           size = ?,
           updated_at = ?
       WHERE id = ?`
    )
      .bind(providerFileId, verifiedSize, Date.now(), id)
      .run();
    return;
  }

  await env.D1.prepare(
    `UPDATE media
     SET status = 'complete',
         provider_file_id = ?,
         updated_at = ?
     WHERE id = ?`
  )
    .bind(providerFileId, Date.now(), id)
    .run();
}

export async function getMediaRowById(
  env: Env,
  id: string
): Promise<MediaRow | null> {
  const row = await env.D1.prepare('SELECT * FROM media WHERE id = ?')
    .bind(id)
    .first<MediaRow>();
  return row ?? null;
}

export async function getTimelineItemById(
  env: Env,
  id: string,
  viewer: User
): Promise<MediaItem | null> {
  const row = await env.D1.prepare(
    `SELECT m.*, u.display_name AS uploader_name
     FROM media m
     INNER JOIN users u ON u.id = m.uploaded_by
     WHERE m.id = ? AND m.status = 'complete'`
  )
    .bind(id)
    .first<MediaTimelineRow>();

  return row ? toMediaItem(row, viewer) : null;
}

export async function listSharedTimeline(
  env: Env,
  viewer: User,
  page = 1,
  pageSize = 24
): Promise<{ items: MediaItem[]; total: number }> {
  const countRes = await env.D1.prepare(
    "SELECT COUNT(*) AS count FROM media WHERE status = 'complete'"
  ).first<{ count: number }>();
  const total = countRes?.count ?? 0;

  const offset = Math.max(0, (page - 1) * pageSize);
  const res = await env.D1.prepare(
    `SELECT m.*, u.display_name AS uploader_name
     FROM media m
     INNER JOIN users u ON u.id = m.uploaded_by
     WHERE m.status = 'complete'
     ORDER BY m.taken_at DESC, m.created_at DESC
     LIMIT ? OFFSET ?`
  )
    .bind(pageSize, offset)
    .all<MediaTimelineRow>();

  const items = (res.results ?? []).map((row) => toMediaItem(row, viewer));
  return { items, total };
}

export async function deleteMediaRow(env: Env, id: string): Promise<void> {
  await env.D1.prepare('DELETE FROM media WHERE id = ?').bind(id).run();
}

// ── KV State (OAuth access token & Drive folder ID cache) ─────────────────────

export async function getKvState(
  env: Env,
  key: string
): Promise<string | null> {
  const row = await env.D1.prepare(
    'SELECT value, expires_at FROM kv_state WHERE key = ?'
  )
    .bind(key)
    .first<{ value: string; expires_at: number | null }>();

  if (!row) return null;
  if (row.expires_at !== null && row.expires_at <= Date.now()) {
    return null;
  }
  return row.value;
}

export async function setKvState(
  env: Env,
  key: string,
  value: string,
  expiresAt: number | null = null
): Promise<void> {
  await env.D1.prepare(
    `INSERT INTO kv_state (key, value, expires_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`
  )
    .bind(key, value, expiresAt)
    .run();
}

export async function deleteKvState(env: Env, key: string): Promise<void> {
  await env.D1.prepare('DELETE FROM kv_state WHERE key = ?').bind(key).run();
}
