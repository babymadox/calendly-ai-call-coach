/** Bearer API key auth for /api/v1/* plus small JSON response helpers. */
import { NextResponse } from 'next/server';
import { randomToken, sha256Hex } from '@/lib/crypto';
import { createAdminClient } from '@/lib/supabase/admin';

export const API_KEY_PREFIX = 'sk_live_';

export function generateApiKey(): { token: string; prefix: string; hash: string } {
  const token = API_KEY_PREFIX + randomToken(32);
  return { token, prefix: token.slice(0, API_KEY_PREFIX.length + 6), hash: sha256Hex(token) };
}

export function apiError(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ error: { code, message, ...extra } }, { status });
}

export function apiOk(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

export type ApiAuth = { ok: true; hostId: string; keyId: string } | { ok: false; response: NextResponse };

/** Verifies `Authorization: Bearer sk_live_…` against the SHA-256 hash in api_keys. */
export async function authenticateApiKey(req: Request): Promise<ApiAuth> {
  const header = req.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (!match || !match[1].startsWith(API_KEY_PREFIX)) {
    return {
      ok: false,
      response: apiError(401, 'unauthorized', 'Send your API key as "Authorization: Bearer sk_live_…".'),
    };
  }

  const admin = createAdminClient();
  const { data: key } = await admin
    .from('api_keys')
    .select('id, host_id, is_active, last_used_at')
    .eq('key_hash', sha256Hex(match[1]))
    .maybeSingle();
  if (!key || !key.is_active) {
    return { ok: false, response: apiError(401, 'invalid_api_key', 'This API key is invalid or has been revoked.') };
  }

  // Throttle the bookkeeping write to once a minute per key.
  if (!key.last_used_at || Date.now() - Date.parse(key.last_used_at) > 60_000) {
    await admin.from('api_keys').update({ last_used_at: new Date().toISOString() }).eq('id', key.id);
  }
  return { ok: true, hostId: key.host_id, keyId: key.id };
}

export async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await req.json();
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
