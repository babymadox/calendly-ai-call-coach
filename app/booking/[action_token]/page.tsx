import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import ManageBooking from '@/components/booking/ManageBooking';
import { isUuid } from '@/lib/api/auth';
import { locationText } from '@/lib/bookings/service';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Booking, EventType } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Manage your booking', robots: { index: false } };

/** Self-serve reschedule / cancel. The unguessable action_token is the invitee's credential. */
export default async function ManageBookingPage({ params }: { params: Promise<{ action_token: string }> }) {
  const { action_token } = await params;
  if (!isUuid(action_token)) notFound();

  const admin = createAdminClient();
  const { data } = await admin.from('bookings').select('*').eq('action_token', action_token).maybeSingle();
  if (!data) notFound();
  const booking = data as Booking;

  const [{ data: eventType }, { data: host }] = await Promise.all([
    admin.from('event_types').select('*').eq('id', booking.event_type_id).single(),
    admin.from('profiles').select('full_name, username').eq('id', booking.host_id).single(),
  ]);
  if (!eventType || !host) notFound();
  const et = eventType as EventType;

  return (
    <main className="px-4 py-10">
      <ManageBooking
        token={action_token}
        booking={{
          status: booking.status,
          start_time_utc: booking.start_time_utc,
          end_time_utc: booking.end_time_utc,
          invitee_name: booking.invitee_name,
          invitee_timezone: booking.invitee_timezone,
          cancellation_reason: booking.cancellation_reason,
          location: locationText(et, booking.meet_link),
        }}
        eventType={{ id: et.id, title: et.title, duration_minutes: et.duration_minutes }}
        hostName={host.full_name || host.username}
      />
    </main>
  );
}
