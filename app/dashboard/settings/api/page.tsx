import Link from 'next/link';
import ApiPlayground from '@/components/dashboard/ApiPlayground';
import { getAppUrl } from '@/lib/env';
import { getSessionProfile } from '@/lib/supabase/server';

export default async function ApiDocsPage() {
  const { supabase, profile } = await getSessionProfile();
  if (!profile) return null;
  const { data: eventTypes } = await supabase.from('event_types').select('id, title').eq('is_active', true).order('created_at');
  const { data: bookings } = await supabase.from('bookings').select('id, invitee_name').order('created_at', { ascending: false }).limit(1);

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <Link href="/dashboard/settings" className="text-sm text-brand-600 hover:underline">
          ← Settings
        </Link>
        <h1 className="page-title mt-1">API docs and playground</h1>
        <p className="mt-1 text-sm text-slate-600">
          JSON REST API under <code>{getAppUrl()}/api/v1</code>. Authenticate every request with{' '}
          <code>Authorization: Bearer sk_live_…</code>. Create keys in{' '}
          <Link className="text-brand-600 underline" href="/dashboard/settings">
            Settings
          </Link>
          .
        </p>
      </div>
      <ApiPlayground
        baseUrl={getAppUrl()}
        timezone={profile.timezone}
        sampleEventTypeId={eventTypes?.[0]?.id ?? ''}
        sampleBookingId={bookings?.[0]?.id ?? ''}
      />
    </div>
  );
}
