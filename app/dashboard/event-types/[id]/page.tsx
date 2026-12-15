import Link from 'next/link';
import { notFound } from 'next/navigation';
import EventTypeEditor from '@/components/dashboard/EventTypeEditor';
import { isUuid } from '@/lib/api/auth';
import { getAppUrl } from '@/lib/env';
import { getSessionProfile } from '@/lib/supabase/server';
import type { EventType } from '@/lib/types';

export default async function EventTypePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const { supabase, profile } = await getSessionProfile();
  if (!profile) return null;
  const { data } = await supabase.from('event_types').select('*').eq('id', id).maybeSingle();
  if (!data) notFound();

  return (
    <div className="space-y-6">
      <div>
        <Link href="/dashboard/event-types" className="text-sm text-brand-600 hover:underline">
          ← Event types
        </Link>
        <h1 className="page-title mt-1">{data.title}</h1>
      </div>
      <EventTypeEditor
        initial={data as EventType}
        appUrl={getAppUrl()}
        username={profile.username}
        defaultBuffers={{ before: profile.default_buffer_before, after: profile.default_buffer_after }}
      />
    </div>
  );
}
