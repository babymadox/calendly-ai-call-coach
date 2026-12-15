import Link from 'next/link';
import { notFound } from 'next/navigation';
import CopyButton from '@/components/dashboard/CopyButton';
import { StatusBadge } from '@/components/dashboard/ui';
import MeetingWorkspace from '@/components/meetings/MeetingWorkspace';
import { isUuid } from '@/lib/api/auth';
import { getAppUrl } from '@/lib/env';
import { labelledAnswers } from '@/lib/scheduling/routing';
import { formatRange } from '@/lib/scheduling/timezone';
import { getSessionProfile } from '@/lib/supabase/server';
import type { Booking, EventType, MeetingArtifact } from '@/lib/types';

/**
 * Executive call scorecard for one booking: recorder, live pipeline status,
 * goal score, diagnostic cards, action plan, follow-up composer, transcript.
 */
export default async function MeetingPage({ params }: { params: Promise<{ booking_id: string }> }) {
  const { booking_id } = await params;
  if (!isUuid(booking_id)) notFound();
  const { supabase, profile } = await getSessionProfile();
  if (!profile) return null;

  const { data: bookingRow } = await supabase.from('bookings').select('*').eq('id', booking_id).maybeSingle();
  if (!bookingRow) notFound();
  const booking = bookingRow as Booking;

  const [{ data: eventTypeRow }, { data: artifactRow }] = await Promise.all([
    supabase.from('event_types').select('*').eq('id', booking.event_type_id).maybeSingle(),
    supabase.from('meeting_artifacts').select('*').eq('booking_id', booking.id).maybeSingle(),
  ]);
  const eventType = eventTypeRow as EventType | null;
  const answers = labelledAnswers(eventType?.custom_questions ?? [], booking.intake_answers ?? {});
  const manageUrl = `${getAppUrl()}/booking/${booking.action_token}`;
  const location =
    booking.meet_link ?? (eventType?.location_type === 'google_meet' ? null : eventType?.custom_location) ?? null;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/dashboard/meetings" className="text-sm text-brand-600 hover:underline">
          ← Meetings
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="page-title">{booking.invitee_name}</h1>
          <StatusBadge status={booking.status} />
        </div>
        <p className="mt-1 text-sm text-slate-600">
          {eventType?.title} · {formatRange(booking.start_time_utc, booking.end_time_utc, profile.timezone)}
        </p>
      </div>

      <section className="card grid gap-4 text-sm md:grid-cols-2">
        <dl className="grid grid-cols-[6rem_1fr] content-start gap-y-2">
          <dt className="text-slate-500">Email</dt>
          <dd>
            <a className="text-brand-600 hover:underline" href={`mailto:${booking.invitee_email}`}>
              {booking.invitee_email}
            </a>
          </dd>
          <dt className="text-slate-500">Timezone</dt>
          <dd>{booking.invitee_timezone.replace(/_/g, ' ')}</dd>
          <dt className="text-slate-500">Location</dt>
          <dd className="break-all">
            {location && /^https?:\/\//.test(location) ? (
              <a className="text-brand-600 hover:underline" href={location} target="_blank" rel="noreferrer">
                {location}
              </a>
            ) : (
              (location ?? (eventType?.location_type === 'google_meet' ? 'Google Meet — no link was created (Google was not connected when this was booked)' : 'Not set'))
            )}
          </dd>
          {booking.cancellation_reason && (
            <>
              <dt className="text-slate-500">Cancelled</dt>
              <dd>{booking.cancellation_reason}</dd>
            </>
          )}
          <dt className="text-slate-500">Manage</dt>
          <dd className="flex flex-wrap items-center gap-2">
            <a className="text-brand-600 hover:underline" href={manageUrl} target="_blank">
              Reschedule / cancel page
            </a>
            <CopyButton text={manageUrl} label="Copy link" />
          </dd>
        </dl>
        <div className="space-y-3">
          <div>
            <div className="text-slate-500">Call goals</div>
            <p className="whitespace-pre-line">{eventType?.call_goals || 'No goals set for this event type.'}</p>
          </div>
          {!!eventType?.must_ask_questions?.length && (
            <div>
              <div className="text-slate-500">Must-ask questions</div>
              <ul className="list-disc pl-5">
                {eventType.must_ask_questions.map((question) => (
                  <li key={question}>{question}</li>
                ))}
              </ul>
            </div>
          )}
          {answers.length > 0 && (
            <div>
              <div className="text-slate-500">Intake answers</div>
              <ul className="space-y-1">
                {answers.map((a) => (
                  <li key={a.label}>
                    <span className="font-medium">{a.label}:</span> {a.answer}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </section>

      <MeetingWorkspace
        bookingId={booking.id}
        inviteeEmail={booking.invitee_email}
        googleConnected={profile.google_connected}
        cancelled={booking.status === 'cancelled'}
        initialArtifact={(artifactRow as MeetingArtifact | null) ?? null}
      />
    </div>
  );
}
