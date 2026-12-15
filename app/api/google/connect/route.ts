import { NextResponse } from 'next/server';
import { randomToken } from '@/lib/crypto';
import { getAppUrl } from '@/lib/env';
import { buildGoogleAuthUrl } from '@/lib/google/oauth';
import { getSessionUser } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/** Starts the Google OAuth consent flow for the signed-in host. */
export async function GET(req: Request) {
  const { user } = await getSessionUser();
  if (!user) return NextResponse.redirect(`${getAppUrl(req)}/login?next=/dashboard/settings`);

  const state = randomToken(24);
  const response = NextResponse.redirect(buildGoogleAuthUrl(state, req));
  response.cookies.set('google_oauth_state', state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 600,
    path: '/api/google',
  });
  return response;
}
