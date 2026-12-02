import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { requireAdmin, type AuthEnv } from '../middleware/auth';
import {
  createInvite,
  deleteInvite,
  deleteKvState,
  getKvState,
  listInvites,
  setKvState,
} from '../services/database';
import {
  buildGoogleAuthUrl,
  exchangeAuthCodeForTokens,
  getGoogleAccessToken,
  hasGoogleCredentials,
} from '../services/googleAuth';
import { generateInviteCode, generateToken } from '../utils/crypto';

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

const admin = new Hono<AuthEnv>();

admin.use('*', requireAdmin);

// ── Invite Management ─────────────────────────────────────────────────────────

admin.get('/invites', async (c) => {
  const invites = await listInvites(c.env);
  return c.json({ invites });
});

admin.post('/invites', async (c) => {
  const user = c.get('user');
  const body = await c.req.json().catch(() => ({}));
  const maxUses = Math.min(
    100,
    Math.max(1, Number(body.maxUses) || 1)
  );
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

// ── Google Drive OAuth Status & Setup Helper ──────────────────────────────────

admin.get('/google/status', async (c) => {
  const { hasClientConfig, hasRefreshToken } = hasGoogleCredentials(c.env);
  if (!hasClientConfig || !hasRefreshToken) {
    return c.json({
      configured: hasClientConfig,
      connected: false,
      error: !hasClientConfig
        ? 'GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET not configured.'
        : 'GOOGLE_REFRESH_TOKEN not set yet. Use "Connect Google Drive" below.',
    });
  }

  try {
    const accessToken = await getGoogleAccessToken(c.env);
    const res = await fetch(
      'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName),storageQuota(limit,usage,usageInDrive,usageInDriveTrash)',
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (!res.ok) {
      const detail = await res.text();
      return c.json({
        configured: true,
        connected: false,
        error: `Google Drive API error (${res.status}): ${detail.slice(0, 200)}`,
      });
    }

    const data = (await res.json()) as {
      user?: { emailAddress?: string; displayName?: string };
      storageQuota?: {
        limit?: string;
        usage?: string;
        usageInDrive?: string;
        usageInDriveTrash?: string;
      };
    };

    return c.json({
      configured: true,
      connected: true,
      account: data.user ?? null,
      storageQuota: data.storageQuota ?? null,
    });
  } catch (err) {
    return c.json({
      configured: true,
      connected: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

admin.get('/google/connect', async (c) => {
  const { hasClientConfig } = hasGoogleCredentials(c.env);
  if (!hasClientConfig) {
    throw new HTTPException(400, {
      message: 'Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET first.',
    });
  }

  const state = generateToken(16);
  const origin = new URL(c.req.url).origin;
  const redirectUri = `${origin}/api/admin/google/callback`;

  await setKvState(
    c.env,
    `google_oauth_state:${state}`,
    redirectUri,
    Date.now() + OAUTH_STATE_TTL_MS
  );

  const url = buildGoogleAuthUrl(c.env, redirectUri, state);
  return c.redirect(url);
});

admin.get('/google/callback', async (c) => {
  const error = c.req.query('error');
  if (error) {
    return c.html(
      `<h1>Google OAuth Cancelled</h1><p>${escapeHtml(error)}</p><p><a href="/">Back to Album</a></p>`,
      400
    );
  }

  const code = c.req.query('code');
  const state = c.req.query('state');
  if (!code || !state) {
    throw new HTTPException(400, { message: 'Missing OAuth code or state.' });
  }

  const stateKey = `google_oauth_state:${state}`;
  const redirectUri = await getKvState(c.env, stateKey);
  await deleteKvState(c.env, stateKey);

  if (!redirectUri) {
    throw new HTTPException(400, {
      message: 'OAuth state expired or invalid. Please start again.',
    });
  }

  const tokens = await exchangeAuthCodeForTokens(c.env, code, redirectUri);
  if (!tokens.refreshToken) {
    return c.html(
      `<h1>No Refresh Token Returned</h1>
       <p>Google did not return a refresh token. Revoke this app in your Google Account permissions and reconnect with <code>prompt=consent</code>.</p>
       <p><a href="/">Back to Album</a></p>`,
      400
    );
  }

  return c.html(
    `<!doctype html>
    <html lang="en">
      <head><meta charset="utf-8"><title>Google Drive Connected</title></head>
      <body style="font-family: system-ui, sans-serif; max-width: 720px; margin: 40px auto; padding: 0 16px;">
        <h1>Google Drive Refresh Token</h1>
        <p>Save this token as your <code>GOOGLE_REFRESH_TOKEN</code> secret and close this page:</p>
        <pre style="background:#111;color:#0f0;padding:16px;border-radius:8px;overflow:auto;word-break:break-all;">${escapeHtml(tokens.refreshToken)}</pre>
        <p><strong>Local dev (<code>.dev.vars</code>):</strong> <code>GOOGLE_REFRESH_TOKEN=${escapeHtml(tokens.refreshToken)}</code></p>
        <p><strong>Production:</strong> <code>npx wrangler secret put GOOGLE_REFRESH_TOKEN</code></p>
        <p><a href="/">Return to Album</a></p>
      </body>
    </html>`
  );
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
