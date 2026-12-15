/**
 * Booking lifecycle: create, reschedule, cancel. Shared by the public booking
 * page, the self-serve manage page, polls and the /api/v1 REST layer so that
 * Google Calendar, email and webhook side effects always stay in sync.
 * Server only.
 */
import { buildIcs } from '@/lib/email/ics';
import {
  cancellationEmail,
  hostNotificationEmail,
  inviteeConfirmationEmail,
  type BookingEmailContext,
} from '@/lib/email/templates';
import { getAppUrl } from '@/lib/env';
import { createCalendarEvent, deleteCalendarEvent, moveCalendarEvent } from '@/lib/google/calendar';
import { sendEmail } from '@/lib/google/gmail';
import { getAvailableSlots, type HostSchedulingProfile } from '@/lib/scheduling/availability';
import { evaluateRouting, labelledAnswers, missingRequired, sanitizeAnswers } from '@/lib/scheduling/routing';
import { isValidTimeZone } from '@/lib/scheduling/timezone';
import { createAdminClient } from '@/lib/supabase/admin';
import { ACTIVE_BOOKING_STATUSES, type Booking, type EventType } from '@/lib/types';
import { dispatchWebhook } from '@/lib/webhooks';

export class BookingError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'BookingError';
  }
}

export interface HostProfile extends HostSchedulingProfile {
  full_name: string;
  email: string;
  username: string;
  google_email: string | null;
}

const HOST_COLUMNS =
  'id, full_name, email, username, timezone, google_email, google_connected, default_buffer_before, default_buffer_after';

const EMAIL_RE = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
const MINUTE = 60_000;

export async function loadHost(hostId: string): Promise<HostProfile> {
  const { data, error } = await createAdminClient().from('profiles').select(HOST_COLUMNS).eq('id', hostId).single();
  if (error || !data) throw new BookingError('host_not_found', 'Host not found.', 404);
  return data as HostProfile;
}

export async function loadEventType(eventTypeId: string): Promise<EventType> {
  const { data } = await createAdminClient().from('event_types').select('*').eq('id', eventTypeId).maybeSingle();
  if (!data) throw new BookingError('event_type_not_found', 'Event type not found.', 404);
  return data as EventType;
}

export function locationText(eventType: EventType, meetLink: string | null): string {
  if (eventType.location_type === 'google_meet') return meetLink ?? 'Google Meet (the host will share the link)';
  if (eventType.location_type === 'phone') {
    return eventType.custom_location ? `Phone: ${eventType.custom_location}` : 'Phone call';
  }
  return eventType.custom_location || 'Location to be shared by the host';
}

export const manageUrl = (booking: Pick<Booking, 'action_token'>) => `${getAppUrl()}/booking/${booking.action_token}`;

/** Shape returned by the REST API and sent in webhooks. */
export function serializeBooking(booking: Booking, eventType?: Pick<EventType, 'title' | 'slug'> | null) {
  return {
    id: booking.id,
    event_type_id: booking.event_type_id,
    event_type_title: eventType?.title ?? undefined,
    status: booking.status,
    invitee_name: booking.invitee_name,
    invitee_email: booking.invitee_email,
    invitee_timezone: booking.invitee_timezone,
    start_time_utc: booking.start_time_utc,
    end_time_utc: booking.end_time_utc,
    meet_link: booking.meet_link,
    google_event_id: booking.google_event_id,
    intake_answers: booking.intake_answers,
    cancellation_reason: booking.cancellation_reason,
    manage_url: manageUrl(booking),
    created_at: booking.created_at,
  };
}

function emailContext(
  booking: Booking,
  eventType: EventType,
  host: HostProfile,
  timezone: string,
): BookingEmailContext {
  return {
    eventTitle: eventType.title,
    hostName: host.full_name || host.email,
    inviteeName: booking.invitee_name,
    inviteeEmail: booking.invitee_email,
    start: booking.start_time_utc,
    end: booking.end_time_utc,
    timezone,
    location: locationText(eventType, booking.meet_link),
    manageUrl: manageUrl(booking),
    answers: labelledAnswers(eventType.custom_questions ?? [], booking.intake_answers ?? {}),
    reason: booking.cancellation_reason,
  };
}

function icsFor(booking: Booking, eventType: EventType, host: HostProfile, method: 'REQUEST' | 'CANCEL', sequence: number) {
  return {
    filename: method === 'CANCEL' ? 'cancelled.ics' : 'invite.ics',
    method,
    content: buildIcs({
      uid: `${booking.id}@calendly-coach`,
      sequence,
      method,
      start: new Date(booking.start_time_utc),
      end: new Date(booking.end_time_utc),
      summary: `${eventType.title}: ${booking.invitee_name} & ${host.full_name || host.email}`,
      description: `${eventType.description ? `${eventType.description}\n\n` : ''}Reschedule or cancel: ${manageUrl(booking)}`,
      location: locationText(eventType, booking.meet_link),
      organizer: { name: host.full_name, email: host.google_email ?? host.email },
      attendee: { name: booking.invitee_name, email: booking.invitee_email },
    }),
  };
}

/** Email failures (e.g. Google not connected) are logged, never fatal. */
async function safeSend(hostId: string, email: Parameters<typeof sendEmail>[1], label: string) {
  try {
    await sendEmail(hostId, email);
  } catch (err) {
    console.error(`[bookings] ${label} email failed:`, err instanceof Error ? err.message : err);
  }
}

async function assertSlotAvailable(eventType: EventType, host: HostProfile, start: Date, excludeBookingId?: string) {
  const slots = await getAvailableSlots(createAdminClient(), {
    eventType,
    host,
    from: new Date(start.getTime() - MINUTE),
    to: new Date(start.getTime() + MINUTE),
    excludeBookingId,
  });
  if (!slots.includes(start.toISOString())) {
    throw new BookingError('slot_unavailable', 'That time is no longer available. Please pick another slot.', 409);
  }
}

export interface CreateBookingInput {
  eventTypeId: string;
  /** When set, the event type must belong to this host (API key scope). */
  hostId?: string;
  start: unknown;
  inviteeName: unknown;
  inviteeEmail: unknown;
  inviteeTimezone?: unknown;
  intakeAnswers?: unknown;
  /** Extra calendar attendees (poll participants). */
  extraAttendees?: Array<{ email: string; displayName?: string }>;
  /** Host-confirmed poll slots skip availability rules and intake validation. */
  trusted?: boolean;
}

export async function createBooking(input: CreateBookingInput): Promise<{ booking: Booking; eventType: EventType }> {
  const admin = createAdminClient();
  const eventType = await loadEventType(input.eventTypeId);
  if (input.hostId && eventType.host_id !== input.hostId) {
    throw new BookingError('event_type_not_found', 'Event type not found.', 404);
  }
  if (!eventType.is_active) throw new BookingError('event_type_inactive', 'This event type is not accepting bookings.', 409);
  const host = await loadHost(eventType.host_id);

  const name = typeof input.inviteeName === 'string' ? input.inviteeName.trim().slice(0, 200) : '';
  const email = typeof input.inviteeEmail === 'string' ? input.inviteeEmail.trim().toLowerCase() : '';
  if (!name) throw new BookingError('invalid_name', 'Invitee name is required.');
  if (!EMAIL_RE.test(email) || email.length > 320) throw new BookingError('invalid_email', 'A valid invitee email is required.');
  const timezone = isValidTimeZone(input.inviteeTimezone) ? input.inviteeTimezone : host.timezone;

  const start = new Date(typeof input.start === 'string' ? input.start : NaN);
  if (Number.isNaN(start.getTime())) throw new BookingError('invalid_start', 'start must be an ISO 8601 timestamp.');
  const end = new Date(start.getTime() + eventType.duration_minutes * MINUTE);

  const questions = eventType.custom_questions ?? [];
  const answers = sanitizeAnswers(questions, input.intakeAnswers);
  if (!input.trusted) {
    const missing = missingRequired(questions, answers);
    if (missing.length) {
      throw new BookingError('missing_answers', `Please answer: ${missing.join(', ')}`, 422, { missing });
    }
    const routing = evaluateRouting(questions, answers);
    if (routing.action !== 'proceed') {
      throw new BookingError('not_qualified', routing.message ?? 'This booking cannot be completed.', 422, {
        routing,
      });
    }
    await assertSlotAvailable(eventType, host, start);
  } else if (start.getTime() <= Date.now()) {
    throw new BookingError('invalid_start', 'The selected time is in the past.');
  }

  const { data: inserted, error } = await admin
    .from('bookings')
    .insert({
      event_type_id: eventType.id,
      host_id: host.id,
      invitee_name: name,
      invitee_email: email,
      invitee_timezone: timezone,
      start_time_utc: start.toISOString(),
      end_time_utc: end.toISOString(),
      status: 'confirmed',
      intake_answers: answers,
    })
    .select('*')
    .single();
  if (error) {
    if (error.code === '23505') {
      throw new BookingError('slot_unavailable', 'That time was just booked by someone else. Please pick another slot.', 409);
    }
    throw error;
  }
  let booking = inserted as Booking;

  // Google Calendar event (+ Meet link). The booking stands even if Google is unavailable.
  if (host.google_connected) {
    try {
      const answerLines = labelledAnswers(questions, answers).map((a) => `${a.label}: ${a.answer}`);
      const event = await createCalendarEvent(host.id, {
        summary: `${eventType.title}: ${name} & ${host.full_name || host.email}`,
        description: [
          eventType.description,
          answerLines.length ? `Intake answers\n${answerLines.join('\n')}` : '',
          `Reschedule or cancel: ${manageUrl(booking)}`,
        ]
          .filter(Boolean)
          .join('\n\n'),
        start,
        end,
        attendees: [{ email, displayName: name }, ...(input.extraAttendees ?? [])],
        withMeet: eventType.location_type === 'google_meet',
        location: eventType.location_type === 'google_meet' ? null : locationText(eventType, null),
        requestId: booking.id,
      });
      const { data: updated } = await admin
        .from('bookings')
        .update({ google_event_id: event.id, meet_link: event.meetLink })
        .eq('id', booking.id)
        .select('*')
        .single();
      if (updated) booking = updated as Booking;
    } catch (err) {
      console.error('[bookings] calendar event creation failed:', err instanceof Error ? err.message : err);
    }
  }

  const ics = icsFor(booking, eventType, host, 'REQUEST', 0);
  const inviteeMail = inviteeConfirmationEmail(emailContext(booking, eventType, host, timezone));
  const hostMail = hostNotificationEmail(
    emailContext(booking, eventType, host, host.timezone),
    `${getAppUrl()}/dashboard/meetings/${booking.id}`,
  );
  const extraRecipients = (input.extraAttendees ?? []).map((a) => a.email);
  await Promise.all([
    safeSend(host.id, { ...inviteeMail, to: [email, ...extraRecipients], replyTo: host.google_email ?? host.email, ics }, 'confirmation'),
    safeSend(host.id, { ...hostMail, to: host.email, replyTo: email }, 'host notification'),
    dispatchWebhook(host.id, 'booking.created', { booking: serializeBooking(booking, eventType) }),
  ]);

  return { booking, eventType };
}

async function loadBookingByToken(token: string): Promise<Booking> {
  const { data } = await createAdminClient().from('bookings').select('*').eq('action_token', token).maybeSingle();
  if (!data) throw new BookingError('booking_not_found', 'Booking not found.', 404);
  return data as Booking;
}

function assertModifiable(booking: Booking) {
  if (!ACTIVE_BOOKING_STATUSES.includes(booking.status)) {
    throw new BookingError('booking_not_active', `This booking is already ${booking.status}.`, 409);
  }
  if (Date.parse(booking.start_time_utc) <= Date.now()) {
    throw new BookingError('booking_in_past', 'This meeting has already started.', 409);
  }
}

export async function rescheduleBooking(actionToken: string, newStart: unknown): Promise<Booking> {
  const admin = createAdminClient();
  const current = await loadBookingByToken(actionToken);
  assertModifiable(current);
  const eventType = await loadEventType(current.event_type_id);
  const host = await loadHost(current.host_id);

  const start = new Date(typeof newStart === 'string' ? newStart : NaN);
  if (Number.isNaN(start.getTime())) throw new BookingError('invalid_start', 'start must be an ISO 8601 timestamp.');
  if (start.toISOString() === new Date(current.start_time_utc).toISOString()) {
    throw new BookingError('same_slot', 'Pick a different time to reschedule.');
  }
  await assertSlotAvailable(eventType, host, start, current.id);
  const end = new Date(start.getTime() + eventType.duration_minutes * MINUTE);

  const { data: updated, error } = await admin
    .from('bookings')
    .update({
      start_time_utc: start.toISOString(),
      end_time_utc: end.toISOString(),
      status: 'rescheduled',
      reminder_24h_sent: false,
      reminder_15m_sent: false,
    })
    .eq('id', current.id)
    .in('status', ACTIVE_BOOKING_STATUSES)
    .select('*')
    .single();
  if (error) {
    if (error.code === '23505') {
      throw new BookingError('slot_unavailable', 'That time was just booked by someone else. Please pick another slot.', 409);
    }
    throw error;
  }
  const booking = updated as Booking;

  if (booking.google_event_id) {
    try {
      await moveCalendarEvent(host.id, booking.google_event_id, start, end);
    } catch (err) {
      console.error('[bookings] calendar update failed:', err instanceof Error ? err.message : err);
    }
  }

  // SEQUENCE must increase for calendar clients to apply the update.
  const ics = icsFor(booking, eventType, host, 'REQUEST', Math.floor(Date.now() / 1000));
  await Promise.all([
    safeSend(
      host.id,
      {
        ...inviteeConfirmationEmail(emailContext(booking, eventType, host, booking.invitee_timezone), true),
        to: booking.invitee_email,
        replyTo: host.google_email ?? host.email,
        ics,
      },
      'reschedule confirmation',
    ),
    safeSend(
      host.id,
      {
        ...hostNotificationEmail(
          emailContext(booking, eventType, host, host.timezone),
          `${getAppUrl()}/dashboard/meetings/${booking.id}`,
          true,
        ),
        to: host.email,
        replyTo: booking.invitee_email,
      },
      'host reschedule notification',
    ),
    dispatchWebhook(host.id, 'booking.rescheduled', {
      booking: serializeBooking(booking, eventType),
      previous_start_time_utc: current.start_time_utc,
    }),
  ]);
  return booking;
}

export async function cancelBooking(actionToken: string, reason: unknown): Promise<Booking> {
  const admin = createAdminClient();
  const current = await loadBookingByToken(actionToken);
  assertModifiable(current);
  const eventType = await loadEventType(current.event_type_id);
  const host = await loadHost(current.host_id);
  const cleanReason = typeof reason === 'string' ? reason.trim().slice(0, 2000) : '';

  const { data: updated, error } = await admin
    .from('bookings')
    .update({ status: 'cancelled', cancellation_reason: cleanReason || null })
    .eq('id', current.id)
    .in('status', ACTIVE_BOOKING_STATUSES)
    .select('*')
    .single();
  if (error) throw error;
  const booking = updated as Booking;

  if (booking.google_event_id) {
    try {
      await deleteCalendarEvent(host.id, booking.google_event_id);
    } catch (err) {
      console.error('[bookings] calendar delete failed:', err instanceof Error ? err.message : err);
    }
  }

  const ics = icsFor(booking, eventType, host, 'CANCEL', Math.floor(Date.now() / 1000));
  await Promise.all([
    safeSend(
      host.id,
      { ...cancellationEmail(emailContext(booking, eventType, host, host.timezone), 'host'), to: host.email, replyTo: booking.invitee_email },
      'host cancellation notice',
    ),
    safeSend(
      host.id,
      {
        ...cancellationEmail(emailContext(booking, eventType, host, booking.invitee_timezone), 'invitee'),
        to: booking.invitee_email,
        replyTo: host.google_email ?? host.email,
        ics,
      },
      'invitee cancellation notice',
    ),
    dispatchWebhook(host.id, 'booking.cancelled', { booking: serializeBooking(booking, eventType) }),
  ]);
  return booking;
}

/** Maps service errors to a JSON response body + status for route handlers. */
export function bookingErrorResponse(err: unknown): { status: number; body: { error: Record<string, unknown> } } {
  if (err instanceof BookingError) {
    return { status: err.status, body: { error: { code: err.code, message: err.message, ...err.extra } } };
  }
  console.error('[bookings] unexpected error', err);
  return { status: 500, body: { error: { code: 'internal_error', message: 'Something went wrong. Please try again.' } } };
}
