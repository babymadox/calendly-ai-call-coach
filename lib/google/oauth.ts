/**
 * Google OAuth 2.0 (authorization-code flow, offline access) and token
 * lifecycle. Tokens live in `profiles` and are only ever read with the
 * service-role client. Server only.
 */
import { decryptSecret, encryptSecret } from '@/lib/crypto';
import { getAppUrl, requireEnv } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase/admin';

export const GOOGLE_SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/gmail.send',
];

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';

export class GoogleNotConnectedError extends Error {
  constructor(message = 'Google account is not connected. Connect it in Dashboard → Settings.') {
    super(message);
    this.name = 'GoogleNotConnectedError';
  }
}

export class GoogleApiError extends Error {
  constructor(
    public status: number,
    public body: string,
    url: string,
  ) {
    super(`Google API ${status} for ${url.split('?')[0]}: ${body.slice(0, 300)}`);
    this.name = 'GoogleApiError';
  }
}

export function googleRedirectUri(req?: Request): string {
  return `${getAppUrl(req)}/api/google/callback`;
}

export function buildGoogleAuthUrl(state: string, req?: Request): string {
  const params = new URLSearchParams({
    client_id: requireEnv('GOOGLE_CLIENT_ID'),
    redirect_uri: googleRedirectUri(req),
    response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '),
    access_type: 'offline',
    include_granted_scopes: 'true',
    // Forces a refresh_token to be issued even on re-connect.
    prompt: 'consent',
    state,
  });
  return `${AUTH_URL}?${params}`;
}

interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
}

async function tokenRequest(body: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: requireEnv('GOOGLE_CLIENT_ID'),
      client_secret: requireEnv('GOOGLE_CLIENT_SECRET'),
      ...body,
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new GoogleApiError(res.status, text, TOKEN_URL);
  return JSON.parse(text) as TokenResponse;
}

/** Exchange the callback `code`, store tokens on the host's profile. */
export async function connectGoogleAccount(hostId: string, code: string, req?: Request): Promise<void> {
  const tokens = await tokenRequest({
    code,
    grant_type: 'authorization_code',
    redirect_uri: googleRedirectUri(req),
  });

  let googleEmail: string | null = null;
  const info = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (info.ok) googleEmail = ((await info.json()) as { email?: string }).email ?? null;

  const update: Record<string, unknown> = {
    google_access_token: encryptSecret(tokens.access_token),
    google_token_expiry: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
    google_email: googleEmail,
  };
  if (tokens.refresh_token) update.google_refresh_token = encryptSecret(tokens.refresh_token);

  const admin = createAdminClient();
  const { data, error } = await admin
    .from('profiles')
    .update(update)
    .eq('id', hostId)
    .select('google_refresh_token')
    .single();
  if (error) throw error;
  if (!data.google_refresh_token) {
    throw new Error('Google did not return a refresh token. Remove the app at myaccount.google.com/permissions and connect again.');
  }
}

async function clearTokens(hostId: string) {
  await createAdminClient()
    .from('profiles')
    .update({
      google_access_token: null,
      google_refresh_token: null,
      google_token_expiry: null,
      google_email: null,
    })
    .eq('id', hostId);
}

export async function disconnectGoogleAccount(hostId: string): Promise<void> {
  const admin = createAdminClient();
  const { data } = await admin.from('profiles').select('google_refresh_token').eq('id', hostId).single();
  if (data?.google_refresh_token) {
    try {
      await fetch(REVOKE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: decryptSecret(data.google_refresh_token) }),
      });
    } catch (err) {
      console.error('[google] revoke failed', err);
    }
  }
  await clearTokens(hostId);
}

/** Returns a non-expired access token, refreshing and persisting it when needed. */
export async function getValidAccessToken(hostId: string): Promise<string> {
  const admin = createAdminClient();
  const { data: profile, error } = await admin
    .from('profiles')
    .select('google_access_token, google_refresh_token, google_token_expiry')
    .eq('id', hostId)
    .single();
  if (error) throw error;
  if (!profile?.google_refresh_token) throw new GoogleNotConnectedError();

  const expiry = profile.google_token_expiry ? Date.parse(profile.google_token_expiry) : 0;
  if (profile.google_access_token && expiry - Date.now() > 90_000) {
    return decryptSecret(profile.google_access_token);
  }

  let tokens: TokenResponse;
  try {
    tokens = await tokenRequest({
      grant_type: 'refresh_token',
      refresh_token: decryptSecret(profile.google_refresh_token),
    });
  } catch (err) {
    if (err instanceof GoogleApiError && /invalid_grant/.test(err.body)) {
      // The host revoked access or the refresh token expired.
      await clearTokens(hostId);
      throw new GoogleNotConnectedError('Google access was revoked or expired. Reconnect Google in Dashboard → Settings.');
    }
    throw err;
  }

  await admin
    .from('profiles')
    .update({
      google_access_token: encryptSecret(tokens.access_token),
      google_token_expiry: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
    })
    .eq('id', hostId);
  return tokens.access_token;
}

/** fetch() with the host's bearer token attached. */
export async function googleFetch(hostId: string, url: string, init: RequestInit = {}): Promise<Response> {
  const token = await getValidAccessToken(hostId);
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  return fetch(url, { ...init, headers });
}

/** googleFetch + JSON parsing + error mapping. */
export async function googleJson<T>(hostId: string, url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const res = await googleFetch(hostId, url, { ...init, headers });
  if (!res.ok) throw new GoogleApiError(res.status, await res.text(), url);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}
