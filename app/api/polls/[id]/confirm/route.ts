import { NextResponse } from 'next/server';
import { isUuid, readJson } from '@/lib/api/auth';
import { bookingErrorResponse, createBooking } from '@/lib/bookings/service';
import { createAdminClient } from '@/lib/supabase/admin';
import { getSessionUser } from '@/lib/supabase/server';
import type { Poll, PollVote } from '@/lib/types';

export const maxDuration = 60;

/**
 * Host confirms the winning poll option. Creates a real booking (calendar
 * event, Meet link, confirmation emails) with every voter for that slot invited.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { user } = await getSessionUser();
  if (!user) return NextResponse.json({ error: { message: 'Not signed in' } }, { status: 401 });
  if (!isUuid(id)) return NextResponse.json({ error: { message: 'Poll not found.' } }, { status: 404 });

  const body = await readJson(req);
  const optionId = typeof body?.option_id === 'string' ? body.option_id : '';

  const admin = createAdminClient();
  const { data } = await admin.from('polls').select('*').eq('id', id).eq('host_id', user.id).maybeSingle();
  const poll = data as Poll | null;
  if (!poll) return NextResponse.json({ error: { message: 'Poll not found.' } }, { status: 404 });
  if (poll.status !== 'open') return NextResponse.json({ error: { message: 'This poll has already been closed.' } }, { status: 409 });

  const option = poll.options.find((o) => o.id === optionId);
  if (!option) return NextResponse.json({ error: { message: 'Unknown poll option.' } }, { status: 400 });

  const { data: voteRows } = await admin
    .from('poll_votes')
    .select('*')
    .eq('poll_id', id)
    .eq('option_id', optionId)
    .order('created_at');
  const votes = (voteRows ?? []) as PollVote[];
  if (!votes.length) {
    return NextResponse.json({ error: { message: 'Nobody voted for this time yet, so there is no one to invite.' } }, { status: 400 });
  }
  const [primary, ...others] = votes;

  try {
    const { booking } = await createBooking({
      eventTypeId: poll.event_type_id,
      hostId: user.id,
      start: option.start_time_utc,
      inviteeName: primary.voter_name,
      inviteeEmail: primary.voter_email,
      extraAttendees: others.map((vote) => ({ email: vote.voter_email, displayName: vote.voter_name })),
      trusted: true,
    });
    await admin
      .from('polls')
      .update({ status: 'confirmed', confirmed_option_id: optionId, booking_id: booking.id })
      .eq('id', id);
    return NextResponse.json({ booking_id: booking.id });
  } catch (err) {
    const { status, body: errorBody } = bookingErrorResponse(err);
    return NextResponse.json(errorBody, { status });
  }
}
