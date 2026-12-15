import PollsManager from '@/components/polls/PollsManager';
import { getAppUrl } from '@/lib/env';
import { getSessionProfile } from '@/lib/supabase/server';
import type { Poll, PollVote } from '@/lib/types';

export default async function PollsPage() {
  const { supabase, profile } = await getSessionProfile();
  if (!profile) return null;

  const [{ data: polls }, { data: eventTypes }] = await Promise.all([
    supabase.from('polls').select('*').order('created_at', { ascending: false }).limit(50),
    supabase.from('event_types').select('id, title, duration_minutes').order('created_at'),
  ]);
  const pollIds = (polls ?? []).map((p) => p.id);
  const { data: votes } = pollIds.length
    ? await supabase.from('poll_votes').select('*').in('poll_id', pollIds)
    : { data: [] as PollVote[] };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">Meeting polls</h1>
        <p className="mt-1 text-sm text-slate-600">
          Offer a few times, let people vote without signing in, then confirm the winner into a real booking.
        </p>
      </div>
      <PollsManager
        hostId={profile.id}
        hostTimezone={profile.timezone}
        appUrl={getAppUrl()}
        eventTypes={eventTypes ?? []}
        initialPolls={(polls ?? []) as Poll[]}
        initialVotes={(votes ?? []) as PollVote[]}
      />
    </div>
  );
}
