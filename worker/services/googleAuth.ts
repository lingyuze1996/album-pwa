import { getKvState, setKvState } from './database';

export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const PHOTOS_PICKER_SCOPE =
  'https://www.googleapis.com/auth/photospicker.mediaitems.readonly';
export const GOOGLE_OAUTH_SCOPES = `${DRIVE_FILE_SCOPE} ${PHOTOS_PICKER_SCOPE}`;

const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKENINFO_ENDPOINT = 'https://oauth2.googleapis.com/tokeninfo';
const ACCESS_TOKEN_KV_KEY = 'google_access_token';
const SAFETY_MARGIN_MS = 5 * 60 * 1000;

let memoryCache: { token: string; expiresAt: number } | null = null;

export function clearGoogleTokenCache(): void {
  memoryCache = null;
}

export function hasGoogleCredentials(env: Env): {
  hasClientConfig: boolean;
  hasRefreshToken: boolean;
} {
  return {
    hasClientConfig: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    hasRefreshToken: Boolean(env.GOOGLE_REFRESH_TOKEN),
  };
}

export function buildGoogleAuthUrl(
  env: Env,
  redirectUri: string,
  state: string
): string {
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID ?? '',
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GOOGLE_OAUTH_SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
}

export function buildUserPickerAuthUrl(
  env: Env,
  redirectUri: string,
  state: string
): string {
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID ?? '',
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: PHOTOS_PICKER_SCOPE,
    access_type: 'online',
    prompt: 'select_account consent',
    state,
  });
  return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
}

export async function exchangeAuthCodeForTokens(
  env: Env,
  code: string,
  redirectUri: string
): Promise<{
  accessToken: string;
  refreshToken?: string;
  expiresIn: number;
  scope?: string;
}> {
  const body = new URLSearchParams({
    code,
    client_id: env.GOOGLE_CLIENT_ID ?? '',
    client_secret: env.GOOGLE_CLIENT_SECRET ?? '',
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });

  const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  if (!res.ok) {
    const detail = await res.text();
    throw new Error(
      `Failed to exchange Google OAuth code (${res.status}): ${detail}`
    );
  }

  const data = (await res.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    scope?: string;
  };

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresIn: data.expires_in,
    scope: data.scope,
  };
}

export async function getTokenScopes(accessToken: string): Promise<string[]> {
  try {
    const res = await fetch(
      `${GOOGLE_TOKENINFO_ENDPOINT}?access_token=${encodeURIComponent(accessToken)}`
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { scope?: string };
    return data.scope ? data.scope.split(/\s+/).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export async function getGoogleAccessToken(env: Env): Promise<string> {
  const now = Date.now();
  if (memoryCache && memoryCache.expiresAt > now) {
    return memoryCache.token;
  }

  const cachedFromDb = await getKvState(env, ACCESS_TOKEN_KV_KEY);
  if (cachedFromDb) {
    memoryCache = { token: cachedFromDb, expiresAt: now + 60 * 1000 };
    return cachedFromDb;
  }

  if (
    !env.GOOGLE_CLIENT_ID ||
    !env.GOOGLE_CLIENT_SECRET ||
    !env.GOOGLE_REFRESH_TOKEN
  ) {
    throw new Error(
      'Google Drive OAuth secrets (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN) are not configured.'
    );
  }

  const body = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    refresh_token: env.GOOGLE_REFRESH_TOKEN,
    grant_type: 'refresh_token',
  });

  const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  if (!res.ok) {
    const detail = await res.text();
    throw new Error(
      `Failed to refresh Google access token (${res.status}): ${detail}`
    );
  }

  const data = (await res.json()) as {
    access_token: string;
    expires_in: number;
  };

  const expiresAt =
    now + Math.max(60_000, data.expires_in * 1000 - SAFETY_MARGIN_MS);
  memoryCache = { token: data.access_token, expiresAt };
  await setKvState(env, ACCESS_TOKEN_KV_KEY, data.access_token, expiresAt);

  return data.access_token;
}
