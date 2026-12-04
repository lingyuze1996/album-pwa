import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import { SESSION_COOKIE_NAME } from '../middleware/auth';
import {
  consumeInvite,
  countUsers,
  createSession,
  createUser,
  deleteSession,
  findUserByUsername,
  getUserBySessionHash,
  toPublicUser,
} from '../services/database';
import {
  generateToken,
  hashPassword,
  sha256Hex,
  timingSafeEqualStrings,
  verifyPassword,
} from '../utils/crypto';

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
const USERNAME_PATTERN = /^[a-zA-Z0-9_.-]{3,32}$/;

const auth = new Hono<{ Bindings: Env }>();

function isSecureRequest(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return true;
  }
}

async function issueSessionCookie(
  c: Context<{ Bindings: Env }>,
  userId: string
): Promise<void> {
  const rawToken = generateToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = Date.now() + SESSION_TTL_SECONDS * 1000;

  await createSession(c.env, { tokenHash, userId, expiresAt });

  setCookie(c, SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
    secure: isSecureRequest(c.req.url),
  });
}

function validateRegistrationFields(body: {
  username?: unknown;
  displayName?: unknown;
  password?: unknown;
}): { username: string; displayName: string; password: string } {
  const username =
    typeof body.username === 'string' ? body.username.trim() : '';
  const displayName =
    typeof body.displayName === 'string' ? body.displayName.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!USERNAME_PATTERN.test(username)) {
    throw new HTTPException(400, {
      message:
        'Username must be 3-32 characters (letters, numbers, ., _, or -).',
    });
  }
  if (displayName.length < 1 || displayName.length > 64) {
    throw new HTTPException(400, {
      message: 'Display name must be 1-64 characters.',
    });
  }
  if (password.length < 8 || password.length > 128) {
    throw new HTTPException(400, {
      message: 'Password must be between 8 and 128 characters.',
    });
  }

  return { username, displayName, password };
}

auth.get('/me', async (c) => {
  const rawToken = getCookie(c, SESSION_COOKIE_NAME);
  if (rawToken) {
    const tokenHash = await sha256Hex(rawToken);
    const user = await getUserBySessionHash(c.env, tokenHash);
    if (user) {
      return c.json({ user, needsBootstrap: false });
    }
  }

  const totalUsers = await countUsers(c.env);
  return c.json({ user: null, needsBootstrap: totalUsers === 0 });
});

auth.post('/bootstrap', async (c) => {
  const totalUsers = await countUsers(c.env);
  if (totalUsers > 0) {
    throw new HTTPException(403, {
      message: 'Admin account has already been initialized.',
    });
  }

  const expectedKey = c.env.BOOTSTRAP_ADMIN_KEY;
  if (!expectedKey) {
    throw new HTTPException(500, {
      message: 'BOOTSTRAP_ADMIN_KEY secret is not configured on the server.',
    });
  }

  const body = await c.req.json().catch(() => ({}));
  const providedKey =
    typeof body.bootstrapKey === 'string' ? body.bootstrapKey : '';
  if (!timingSafeEqualStrings(providedKey, expectedKey)) {
    throw new HTTPException(403, { message: 'Invalid bootstrap key.' });
  }

  const { username, displayName, password } = validateRegistrationFields(body);
  const { hash, salt } = await hashPassword(password);
  const user = await createUser(c.env, {
    id: crypto.randomUUID(),
    username,
    displayName,
    passwordHash: hash,
    passwordSalt: salt,
    role: 'admin',
  });

  await issueSessionCookie(c, user.id);
  return c.json({ user }, 201);
});

auth.post('/login', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const username =
    typeof body.username === 'string' ? body.username.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!username || !password) {
    throw new HTTPException(400, {
      message: 'Username and password are required.',
    });
  }

  const userRow = await findUserByUsername(c.env, username);
  if (!userRow) {
    throw new HTTPException(401, { message: 'Invalid username or password.' });
  }

  const valid = await verifyPassword(
    password,
    userRow.password_hash,
    userRow.password_salt
  );
  if (!valid) {
    throw new HTTPException(401, { message: 'Invalid username or password.' });
  }

  await issueSessionCookie(c, userRow.id);
  return c.json({ user: toPublicUser(userRow) });
});

auth.post('/register', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const { username, displayName, password } = validateRegistrationFields(body);
  const inviteCode =
    typeof body.inviteCode === 'string'
      ? body.inviteCode.trim().toUpperCase()
      : '';

  if (!inviteCode) {
    throw new HTTPException(400, { message: 'An invite code is required.' });
  }

  const existing = await findUserByUsername(c.env, username);
  if (existing) {
    throw new HTTPException(409, { message: 'Username is already taken.' });
  }

  const consumed = await consumeInvite(c.env, inviteCode);
  if (!consumed) {
    throw new HTTPException(400, {
      message: 'Invite code is invalid, expired, or has reached its max uses.',
    });
  }

  const { hash, salt } = await hashPassword(password);
  const user = await createUser(c.env, {
    id: crypto.randomUUID(),
    username,
    displayName,
    passwordHash: hash,
    passwordSalt: salt,
    role: consumed.role,
  });

  await issueSessionCookie(c, user.id);
  return c.json({ user }, 201);
});

auth.post('/logout', async (c) => {
  const rawToken = getCookie(c, SESSION_COOKIE_NAME);
  if (rawToken) {
    const tokenHash = await sha256Hex(rawToken);
    await deleteSession(c.env, tokenHash);
  }
  deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
  return c.json({ ok: true });
});

export default auth;
