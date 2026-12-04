import { createMiddleware } from 'hono/factory';
import { getCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import type { User } from '../../types/user';
import { sha256Hex } from '../utils/crypto';
import { getUserBySessionHash } from '../services/database';

export const SESSION_COOKIE_NAME = 'album_session';

export type AuthEnv = {
  Bindings: Env;
  Variables: {
    user: User;
  };
};

export const sessionAuth = createMiddleware<AuthEnv>(async (c, next) => {
  const rawToken = getCookie(c, SESSION_COOKIE_NAME);
  if (!rawToken) {
    throw new HTTPException(401, { message: 'Unauthorized' });
  }

  const tokenHash = await sha256Hex(rawToken);
  const user = await getUserBySessionHash(c.env, tokenHash);
  if (!user) {
    throw new HTTPException(401, { message: 'Session expired or invalid' });
  }

  c.set('user', user);
  await next();
});

export const requireWrite = createMiddleware<AuthEnv>(async (c, next) => {
  const user = c.get('user');
  if (!user || (user.role !== 'admin' && user.role !== 'readwrite')) {
    throw new HTTPException(403, { message: 'Write access required' });
  }
  await next();
});

export const requireAdmin = createMiddleware<AuthEnv>(async (c, next) => {
  const user = c.get('user');
  if (!user || user.role !== 'admin') {
    throw new HTTPException(403, { message: 'Admin access required' });
  }
  await next();
});
