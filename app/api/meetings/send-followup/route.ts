import { NextResponse } from 'next/server';
import { isUuid, readJson } from '@/lib/api/auth';
import { plainTextToHtml } from '@/lib/email/templates';
import { sendEmail } from '@/lib/google/gmail';
import { GoogleNotConnectedError } from '@/lib/google/oauth';
import { createAdminClient } from '@/lib/supabase/admin';
import { getSessionUser } from '@/lib/supabase/server';

/** 1-click "Send via Gmail" for the (edited) follow-up draft. */
export async function POST(req: Request) {
  const { user } = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const body = await readJson(req);
  const bookingId = body?.booking_id;
  const subject = typeof body?.subject === 'string' ? body.subject.trim().slice(0, 300) : '';
  const text = typeof body?.body === 'string' ? body.body.trim().slice(0, 20000) : '';
  if (!isUuid(bookingId) || !subject || !text) {
    return NextResponse.json({ error: 'booking_id, subject and body are required.' }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: booking } = await admin
    .from('bookings')
    .select('id, invitee_email')
    .eq('id', bookingId)
    .eq('host_id', user.id)
    .maybeSingle();
  if (!booking) return NextResponse.json({ error: 'Booking not found.' }, { status: 404 });

  try {
    await sendEmail(user.id, { to: booking.invitee_email, subject, text, html: plainTextToHtml(text) });
  } catch (err) {
    if (err instanceof GoogleNotConnectedError) return NextResponse.json({ error: err.message }, { status: 409 });
    console.error('[send-followup]', err);
    return NextResponse.json({ error: 'Gmail refused the message. Try again.' }, { status: 502 });
  }

  const sentAt = new Date().toISOString();
  await admin
    .from('meeting_artifacts')
    .update({ draft_followup_subject: subject, draft_followup_body: text, followup_sent_at: sentAt })
    .eq('booking_id', bookingId)
    .eq('host_id', user.id);
  return NextResponse.json({ ok: true, sent_at: sentAt, to: booking.invitee_email });
}
