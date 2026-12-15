import EventTypesList from '@/components/dashboard/EventTypesList';
import { getAppUrl } from '@/lib/env';
import { getSessionProfile } from '@/lib/supabase/server';
import type { EventType } from '@/lib/types';

export default async function EventTypesPage() {
  const { supabase, profile } = await getSessionProfile();
  if (!profile) return null;
  const { data } = await supabase.from('event_types').select('*').order('created_at');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">Event types</h1>
        <p className="mt-1 text-sm text-slate-600">
          Each event type has its own booking link, call goals and must-ask questions the AI coach scores against.
        </p>
      </div>
      <EventTypesList initial={(data ?? []) as EventType[]} hostId={profile.id} baseUrl={`${getAppUrl()}/${profile.username}`} />
    </div>
  );
}
