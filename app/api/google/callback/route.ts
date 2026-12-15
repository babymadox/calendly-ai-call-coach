import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { getAppUrl } from '@/lib/env';
import { ensureRecordingsFolder } from '@/lib/google/drive';
import { connectGoogleAccount } from '@/lib/google/oauth';
import { getSessionUser } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/** OAuth redirect target: stores tokens and makes sure the Drive recordings folder exists. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const settings = `${getAppUrl(req)}/dashboard/settings`;
  const fail = (reason: string) => {
    const response = NextResponse.redirect(`${settings}?google_error=${encodeURIComponent(reason)}`);
    response.cookies.delete({ name: 'google_oauth_state', path: '/api/google' });
    return response;
  };

  const { user } = await getSessionUser();
  if (!user) return NextResponse.redirect(`${getAppUrl(req)}/login?next=/dashboard/settings`);

  if (url.searchParams.get('error')) return fail('Google sign-in was cancelled.');

  const cookieStore = await cookies();
  const expectedState = cookieStore.get('google_oauth_state')?.value;
  const state = url.searchParams.get('state');
  const code = url.searchParams.get('code');
  if (!code || !state || !expectedState || state !== expectedState) {
    return fail('The sign-in session expired. Please try connecting again.');
  }

  try {
    await connectGoogleAccount(user.id, code, req);
  } catch (err) {
    console.error('[google] connect failed', err);
    return fail(err instanceof Error ? err.message : 'Could not connect Google.');
  }

  let warning = '';
  try {
    await ensureRecordingsFolder(user.id);
  } catch (err) {
    console.error('[google] folder setup failed', err);
    warning = '&google_error=' + encodeURIComponent('Connected, but the Drive folder could not be created. Make sure you granted Drive access.');
  }

  const response = NextResponse.redirect(`${settings}?google=connected${warning}`);
  response.cookies.delete({ name: 'google_oauth_state', path: '/api/google' });
  return response;
}
