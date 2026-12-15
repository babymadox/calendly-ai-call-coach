import { NextResponse } from 'next/server';
import { isCronAuthorized } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

/**
 * Daily Vercel Cron. Runs `select 1` (public.keep_alive) so the free Supabase
 * project keeps registering activity and is not auto-paused after 7 idle days.
 */
export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data, error } = await createAdminClient().rpc('keep_alive');
  if (error) {
    console.error('[keep-alive]', error);
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, result: data, at: new Date().toISOString() });
}
