import { NextResponse } from 'next/server';
import { locationText, manageUrl } from '@/lib/bookings/service';
import { reminderEmail } from '@/lib/email/templates';
import { isCronAuthorized } from '@/lib/env';
import { sendEmail } from '@/lib/google/gmail';
import { createAdminClient } from '@/lib/supabase/admin';
import { ACTIVE_BOOKING_STATUSES, type Booking, type EventType } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const BATCH = 40;

type Row = Booking & {
  event_types: EventType;
  profiles: { full_name: string; email: string; google_email: string | null; google_connected: boolean };
};

/**
 * Pinged every 15 minutes by Supabase pg_cron + pg_net (see the SQL snippet).
 * Sends the 24-hour and 15-minute reminder emails through the host's Gmail.
 *
 * The flag is claimed with a conditional UPDATE before sending, so overlapping
 * runs can never email the same reminder twice.
 */
export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const admin = createAdminClient();
  const now = Date.now();
  const select = '*, event_types(*), profiles(full_name, email, google_email, google_connected)';

  const [due24, due15] = await Promise.all([
    admin
      .from('bookings')
      .select(select)
      .in('status', ACTIVE_BOOKING_STATUSES)
      .eq('reminder_24h_sent', false)
      // More than an hour out (the 15-minute reminder covers the rest), at most 24 h out.
      .gt('start_time_utc', new Date(now + HOUR).toISOString())
      .lte('start_time_utc', new Date(now + 24 * HOUR).toISOString())
      .order('start_time_utc')
      .limit(BATCH),
    admin
      .from('bookings')
      .select(select)
      .in('status', ACTIVE_BOOKING_STATUSES)
      .eq('reminder_15m_sent', false)
      .gt('start_time_utc', new Date(now).toISOString())
      // 20 minutes so a 15-minute cron cadence never skips a meeting.
      .lte('start_time_utc', new Date(now + 20 * MINUTE).toISOString())
      .order('start_time_utc')
      .limit(BATCH),
  ]);
  if (due24.error || due15.error) {
    console.error('[reminders]', due24.error ?? due15.error);
    return NextResponse.json({ ok: false }, { status: 500 });
  }

  const stats = { sent_24h: 0, sent_15m: 0, skipped: 0, failed: 0 };

  async function process(row: Row, kind: '24h' | '15m') {
    const flag = kind === '24h' ? 'reminder_24h_sent' : 'reminder_15m_sent';
    const { data: claimed } = await admin
      .from('bookings')
      .update({ [flag]: true })
      .eq('id', row.id)
      .eq(flag, false)
      .in('status', ACTIVE_BOOKING_STATUSES)
      .select('id');
    if (!claimed?.length) return;

    // A booking made less than ~2 h ahead doesn't need a "tomorrow" reminder.
    const bookedLate = kind === '24h' && Date.parse(row.start_time_utc) - Date.parse(row.created_at) < 2 * HOUR;
    if (!row.profiles?.google_connected || bookedLate) {
      stats.skipped++;
      return;
    }

    try {
      const mail = reminderEmail(
        {
          eventTitle: row.event_types.title,
          hostName: row.profiles.full_name || row.profiles.email,
          inviteeName: row.invitee_name,
          inviteeEmail: row.invitee_email,
          start: row.start_time_utc,
          end: row.end_time_utc,
          timezone: row.invitee_timezone,
          location: locationText(row.event_types, row.meet_link),
          manageUrl: manageUrl(row),
        },
        kind,
      );
      await sendEmail(row.host_id, { ...mail, to: row.invitee_email, replyTo: row.profiles.google_email ?? row.profiles.email });
      if (kind === '24h') stats.sent_24h++;
      else stats.sent_15m++;
    } catch (err) {
      stats.failed++;
      console.error(`[reminders] ${kind} for booking ${row.id} failed:`, err instanceof Error ? err.message : err);
      // Release the claim so the next run retries (while the meeting is still ahead).
      await admin.from('bookings').update({ [flag]: false }).eq('id', row.id);
    }
  }

  for (const row of (due24.data ?? []) as unknown as Row[]) await process(row, '24h');
  for (const row of (due15.data ?? []) as unknown as Row[]) await process(row, '15m');

  return NextResponse.json({ ok: true, ...stats, at: new Date().toISOString() });
}
