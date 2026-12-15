import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import PollVoteForm from '@/components/polls/PollVoteForm';
import { isUuid } from '@/lib/api/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Poll } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Meeting poll', robots: { index: false } };

/** Public, sign-in-free voting page for a meeting poll. */
export default async function PollPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();

  const admin = createAdminClient();
  const { data } = await admin.from('polls').select('*').eq('id', id).maybeSingle();
  if (!data) notFound();
  const poll = data as Poll;

  const [{ data: host }, { data: eventType }, { data: votes }] = await Promise.all([
    admin.from('profiles').select('full_name, username, timezone').eq('id', poll.host_id).single(),
    admin.from('event_types').select('duration_minutes').eq('id', poll.event_type_id).single(),
    admin.from('poll_votes').select('option_id').eq('poll_id', id),
  ]);

  // Only counts are public; voter names and emails stay with the host.
  const counts: Record<string, number> = {};
  for (const vote of votes ?? []) counts[vote.option_id] = (counts[vote.option_id] ?? 0) + 1;

  return (
    <main className="px-4 py-10">
      <PollVoteForm
        poll={{
          id: poll.id,
          title: poll.title,
          description: poll.description,
          options: poll.options,
          status: poll.status,
          confirmed_option_id: poll.confirmed_option_id,
        }}
        counts={counts}
        hostName={host?.full_name || host?.username || 'Host'}
        hostTimezone={host?.timezone ?? 'UTC'}
        durationMinutes={eventType?.duration_minutes ?? 30}
      />
    </main>
  );
}
