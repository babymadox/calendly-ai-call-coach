import { NextResponse } from 'next/server';
import { disconnectGoogleAccount } from '@/lib/google/oauth';
import { getSessionUser } from '@/lib/supabase/server';

export async function POST() {
  const { user } = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  await disconnectGoogleAccount(user.id);
  return NextResponse.json({ ok: true });
}
