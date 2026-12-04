import { describe, expect, it } from 'vitest';
import type { UserRole } from '../../types/user';
import app from '../index';

interface StoredUser {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
  password_salt: string;
  role: UserRole;
  created_at: number;
}

interface StoredSession {
  token_hash: string;
  user_id: string;
  expires_at: number;
  created_at: number;
}

interface StoredInvite {
  code: string;
  created_by: string;
  role: UserRole;
  max_uses: number;
  uses_count: number;
  expires_at: number | null;
  created_at: number;
}

function createInMemoryEnv(): Env {
  const users = new Map<string, StoredUser>();
  const sessions = new Map<string, StoredSession>();
  const invites = new Map<string, StoredInvite>();

  const d1 = {
    prepare(sql: string) {
      let args: unknown[] = [];
      return {
        bind(...values: unknown[]) {
          args = values;
          return this;
        },
        async first<T>() {
          if (sql.includes('SELECT COUNT(*) AS count FROM users')) {
            if (sql.includes("role = 'admin'")) {
              const count = Array.from(users.values()).filter(
                (u) => u.role === 'admin'
              ).length;
              return { count } as T;
            }
            return { count: users.size } as T;
          }
          if (sql.includes('FROM users WHERE id = ?')) {
            const u = users.get(String(args[0]));
            if (!u) return null as T | null;
            return {
              id: u.id,
              username: u.username,
              display_name: u.display_name,
              role: u.role,
              created_at: u.created_at,
            } as T;
          }
          if (sql.includes('FROM users WHERE username = ?')) {
            const target = String(args[0]).toLowerCase();
            for (const u of users.values()) {
              if (u.username.toLowerCase() === target) return u as T;
            }
            return null as T | null;
          }
          if (
            sql.includes('FROM sessions s') &&
            sql.includes('INNER JOIN users u')
          ) {
            const tokenHash = String(args[0]);
            const now = Number(args[1]);
            const s = sessions.get(tokenHash);
            if (!s || s.expires_at <= now) return null as T | null;
            const u = users.get(s.user_id);
            if (!u) return null as T | null;
            return {
              id: u.id,
              username: u.username,
              display_name: u.display_name,
              role: u.role,
              created_at: u.created_at,
            } as T;
          }
          if (
            sql.includes('UPDATE invites') &&
            sql.includes('RETURNING role')
          ) {
            const code = String(args[0]);
            const now = Number(args[1]);
            const inv = invites.get(code);
            if (
              !inv ||
              inv.uses_count >= inv.max_uses ||
              (inv.expires_at !== null && inv.expires_at <= now)
            ) {
              return null as T | null;
            }
            inv.uses_count += 1;
            return { role: inv.role } as T;
          }
          if (
            sql.includes(
              "SELECT COUNT(*) AS count FROM media WHERE status = 'complete'"
            )
          ) {
            return { count: 0 } as T;
          }
          return null as T | null;
        },
        async all<T>() {
          if (sql.includes('FROM users ORDER BY')) {
            return {
              results: Array.from(users.values()).map((u) => ({
                id: u.id,
                username: u.username,
                display_name: u.display_name,
                role: u.role,
                created_at: u.created_at,
              })) as T[],
            };
          }
          if (sql.includes('FROM invites')) {
            return { results: Array.from(invites.values()) as T[] };
          }
          return { results: [] as T[] };
        },
        async run() {
          if (sql.includes('UPDATE users SET role = ? WHERE id = ?')) {
            const role = args[0] as UserRole;
            const id = String(args[1]);
            const u = users.get(id);
            if (!u) return { success: true, meta: { changes: 0 } };
            u.role = role;
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.includes('INSERT INTO users')) {
            const u: StoredUser = {
              id: String(args[0]),
              username: String(args[1]),
              display_name: String(args[2]),
              password_hash: String(args[3]),
              password_salt: String(args[4]),
              role: args[5] as UserRole,
              created_at: Number(args[6]),
            };
            users.set(u.id, u);
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.includes('INSERT INTO sessions')) {
            const s: StoredSession = {
              token_hash: String(args[0]),
              user_id: String(args[1]),
              expires_at: Number(args[2]),
              created_at: Number(args[3]),
            };
            sessions.set(s.token_hash, s);
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.includes('DELETE FROM sessions')) {
            const deleted = sessions.delete(String(args[0])) ? 1 : 0;
            return { success: true, meta: { changes: deleted } };
          }
          if (sql.includes('INSERT INTO invites')) {
            const inv: StoredInvite = {
              code: String(args[0]),
              created_by: String(args[1]),
              role: args[2] as UserRole,
              max_uses: Number(args[3]),
              uses_count: 0,
              expires_at: (args[4] as number | null) ?? null,
              created_at: Number(args[5]),
            };
            invites.set(inv.code, inv);
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.includes('DELETE FROM invites')) {
            const deleted = invites.delete(String(args[0])) ? 1 : 0;
            return { success: true, meta: { changes: deleted } };
          }
          return { success: true, meta: { changes: 0 } };
        },
      };
    },
  };

  return {
    D1: d1 as unknown as D1Database,
    R2: {} as R2Bucket,
    GOOGLE_DRIVE_ROOT_FOLDER_NAME: 'album-pwa',
    BOOTSTRAP_ADMIN_KEY: 'top-secret-bootstrap',
  };
}

function extractCookie(res: Response): string {
  const header = res.headers.get('Set-Cookie') ?? '';
  return header.split(';')[0];
}

describe('auth & access management routes', () => {
  it('enforces bootstrap, invite roles, and 3-tier access (admin, readwrite, readonly)', async () => {
    const env = createInMemoryEnv();

    // Unauthenticated requests to protected routes return 401
    const unauthList = await app.request('/api/list', {}, env);
    expect(unauthList.status).toBe(401);
    const unauthThumb = await app.request('/api/media/abc/thumb', {}, env);
    expect(unauthThumb.status).toBe(401);

    // /api/auth/me reports needsBootstrap on empty DB
    const meInit = await app.request('/api/auth/me', {}, env);
    expect(await meInit.json()).toEqual({ user: null, needsBootstrap: true });

    // Wrong bootstrap key fails
    const badBootstrap = await app.request(
      '/api/auth/bootstrap',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bootstrapKey: 'wrong',
          username: 'roger',
          displayName: 'Roger',
          password: 'password123',
        }),
      },
      env
    );
    expect(badBootstrap.status).toBe(403);

    // Valid bootstrap succeeds and sets HttpOnly cookie
    const okBootstrap = await app.request(
      '/api/auth/bootstrap',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bootstrapKey: 'top-secret-bootstrap',
          username: 'roger',
          displayName: 'Roger',
          password: 'password123',
        }),
      },
      env
    );
    expect(okBootstrap.status).toBe(201);
    const setCookie = okBootstrap.headers.get('Set-Cookie') ?? '';
    expect(setCookie).toContain('HttpOnly');
    const adminCookie = extractCookie(okBootstrap);

    // Second bootstrap attempt is permanently locked
    const secondBootstrap = await app.request(
      '/api/auth/bootstrap',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bootstrapKey: 'top-secret-bootstrap',
          username: 'other',
          displayName: 'Other',
          password: 'password123',
        }),
      },
      env
    );
    expect(secondBootstrap.status).toBe(403);

    // Admin creates a single-use readonly invite
    const createInvRes = await app.request(
      '/api/admin/invites',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: adminCookie,
        },
        body: JSON.stringify({ role: 'readonly', maxUses: 1 }),
      },
      env
    );
    expect(createInvRes.status).toBe(201);
    const { invite } = (await createInvRes.json()) as {
      invite: { code: string; role: UserRole };
    };
    expect(invite.role).toBe('readonly');

    // Alice registers with readonly invite code
    const regRes = await app.request(
      '/api/auth/register',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inviteCode: invite.code,
          username: 'alice',
          displayName: 'Alice',
          password: 'alicepassword',
        }),
      },
      env
    );
    expect(regRes.status).toBe(201);
    const regBody = (await regRes.json()) as { user: { role: UserRole } };
    expect(regBody.user.role).toBe('readonly');
    const aliceCookie = extractCookie(regRes);

    // Reusing the single-use invite fails
    const reuseRes = await app.request(
      '/api/auth/register',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inviteCode: invite.code,
          username: 'bob',
          displayName: 'Bob',
          password: 'bobpassword',
        }),
      },
      env
    );
    expect(reuseRes.status).toBe(400);

    // Readonly user can list media, but gets 403 on upload, delete, and admin routes
    const aliceList = await app.request(
      '/api/list',
      { headers: { Cookie: aliceCookie } },
      env
    );
    expect(aliceList.status).toBe(200);

    const aliceUpload = await app.request(
      '/api/upload/init',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
        body: JSON.stringify({ name: 'a.jpg', size: 10, mimeType: 'image/jpeg' }),
      },
      env
    );
    expect(aliceUpload.status).toBe(403);

    const aliceDelete = await app.request(
      '/api/media/some-id',
      { method: 'DELETE', headers: { Cookie: aliceCookie } },
      env
    );
    expect(aliceDelete.status).toBe(403);

    const aliceAdmin = await app.request(
      '/api/admin/invites',
      { headers: { Cookie: aliceCookie } },
      env
    );
    expect(aliceAdmin.status).toBe(403);

    // Admin lists users
    const usersRes = await app.request(
      '/api/admin/users',
      { headers: { Cookie: adminCookie } },
      env
    );
    expect(usersRes.status).toBe(200);
    const { users: allUsers } = (await usersRes.json()) as {
      users: Array<{ id: string; username: string; role: UserRole }>;
    };
    const rogerUser = allUsers.find((u) => u.username === 'roger')!;
    const aliceUser = allUsers.find((u) => u.username === 'alice')!;
    expect(allUsers).toHaveLength(2);

    // Self-demotion is rejected
    const selfDemote = await app.request(
      `/api/admin/users/${rogerUser.id}/role`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ role: 'readwrite' }),
      },
      env
    );
    expect(selfDemote.status).toBe(400);

    // Promote Alice to readwrite -> passes requireWrite (hits 400 validation instead of 403), still blocked on admin
    const toReadWrite = await app.request(
      `/api/admin/users/${aliceUser.id}/role`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ role: 'readwrite' }),
      },
      env
    );
    expect(toReadWrite.status).toBe(200);

    const aliceUploadAfterPromote = await app.request(
      '/api/upload/init',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
        body: JSON.stringify({}),
      },
      env
    );
    expect(aliceUploadAfterPromote.status).toBe(400);

    const aliceStillNotAdmin = await app.request(
      '/api/admin/users',
      { headers: { Cookie: aliceCookie } },
      env
    );
    expect(aliceStillNotAdmin.status).toBe(403);

    // Promote Alice to admin -> immediately gains admin access
    const toAdmin = await app.request(
      `/api/admin/users/${aliceUser.id}/role`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ role: 'admin' }),
      },
      env
    );
    expect(toAdmin.status).toBe(200);

    const aliceAsAdmin = await app.request(
      '/api/admin/users',
      { headers: { Cookie: aliceCookie } },
      env
    );
    expect(aliceAsAdmin.status).toBe(200);

    // Demote Alice back to readonly -> admin and write revoked immediately
    const toReadOnly = await app.request(
      `/api/admin/users/${aliceUser.id}/role`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ role: 'readonly' }),
      },
      env
    );
    expect(toReadOnly.status).toBe(200);

    const aliceAfterDemote = await app.request(
      '/api/admin/users',
      { headers: { Cookie: aliceCookie } },
      env
    );
    expect(aliceAfterDemote.status).toBe(403);

    // Logout invalidates session
    await app.request(
      '/api/auth/logout',
      { method: 'POST', headers: { Cookie: aliceCookie } },
      env
    );
    const afterLogout = await app.request(
      '/api/list',
      { headers: { Cookie: aliceCookie } },
      env
    );
    expect(afterLogout.status).toBe(401);
  });
});
