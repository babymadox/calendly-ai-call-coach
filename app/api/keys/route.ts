import { NextResponse } from 'next/server';
import { generateApiKey, isUuid, readJson } from '@/lib/api/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { getSessionUser } from '@/lib/supabase/server';

const MAX_KEYS = 20;

/** Create an API key. The raw token is returned exactly once; only its SHA-256 hash is stored. */
export async function POST(req: Request) {
  const { user } = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const body = await readJson(req);
  const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 80) : '';
  if (!name) return NextResponse.json({ error: 'Give the key a name.' }, { status: 400 });

  const admin = createAdminClient();
  const { count } = await admin
    .from('api_keys')
    .select('id', { count: 'exact', head: true })
    .eq('host_id', user.id)
    .eq('is_active', true);
  if ((count ?? 0) >= MAX_KEYS) {
    return NextResponse.json({ error: `You can have at most ${MAX_KEYS} active keys. Revoke one first.` }, { status: 400 });
  }

  const key = generateApiKey();
  const { data, error } = await admin
    .from('api_keys')
    .insert({ host_id: user.id, name, key_prefix: key.prefix, key_hash: key.hash })
    .select('id, name, key_prefix, last_used_at, is_active, created_at')
    .single();
  if (error) return NextResponse.json({ error: 'Could not create the key.' }, { status: 500 });

  return NextResponse.json({ key: data, token: key.token }, { status: 201 });
}

/** Revoke a key (soft delete so the audit trail of prefixes remains). */
export async function DELETE(req: Request) {
  const { user } = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const id = new URL(req.url).searchParams.get('id');
  if (!isUuid(id)) return NextResponse.json({ error: 'Invalid key id.' }, { status: 400 });

  const { data } = await createAdminClient()
    .from('api_keys')
    .update({ is_active: false })
    .eq('id', id)
    .eq('host_id', user.id)
    .select('id');
  if (!data?.length) return NextResponse.json({ error: 'Key not found.' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
