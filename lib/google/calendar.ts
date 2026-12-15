/** Google Calendar: free/busy lookups and event lifecycle. Server only. */
import type { Interval } from '@/lib/scheduling/slots';
import { GoogleApiError, googleJson } from './oauth';

const BASE = 'https://www.googleapis.com/calendar/v3';

/** Busy intervals on the host's primary calendar. */
export async function freeBusy(hostId: string, timeMin: Date, timeMax: Date): Promise<Interval[]> {
  const data = await googleJson<{
    calendars?: Record<string, { busy?: Array<{ start: string; end: string }> }>;
  }>(hostId, `${BASE}/freeBusy`, {
    method: 'POST',
    body: JSON.stringify({
      timeMin: timeMin.toISOString(),
      timeMax: timeMax.toISOString(),
      items: [{ id: 'primary' }],
    }),
  });
  return (data.calendars?.primary?.busy ?? []).map((b) => ({
    start: Date.parse(b.start),
    end: Date.parse(b.end),
  }));
}

export interface CalendarEventInput {
  summary: string;
  description: string;
  start: Date;
  end: Date;
  attendees: Array<{ email: string; displayName?: string }>;
  /** Create a Google Meet conference for the event. */
  withMeet: boolean;
  location?: string | null;
  /** Idempotency key for the Meet conference request. */
  requestId: string;
}

export interface CalendarEventResult {
  id: string;
  meetLink: string | null;
  htmlLink: string | null;
}

interface GoogleEvent {
  id: string;
  htmlLink?: string;
  hangoutLink?: string;
  conferenceData?: { entryPoints?: Array<{ entryPointType: string; uri: string }> };
}

export async function createCalendarEvent(hostId: string, input: CalendarEventInput): Promise<CalendarEventResult> {
  const body: Record<string, unknown> = {
    summary: input.summary,
    description: input.description,
    start: { dateTime: input.start.toISOString() },
    end: { dateTime: input.end.toISOString() },
    attendees: input.attendees,
    reminders: { useDefault: true },
  };
  if (input.location) body.location = input.location;
  if (input.withMeet) {
    body.conferenceData = {
      createRequest: { requestId: input.requestId, conferenceSolutionKey: { type: 'hangoutsMeet' } },
    };
  }

  // sendUpdates=none: the app sends its own confirmation email with an .ics attachment.
  const event = await googleJson<GoogleEvent>(
    hostId,
    `${BASE}/calendars/primary/events?conferenceDataVersion=1&sendUpdates=none`,
    { method: 'POST', body: JSON.stringify(body) },
  );
  const meetLink =
    event.hangoutLink ?? event.conferenceData?.entryPoints?.find((e) => e.entryPointType === 'video')?.uri ?? null;
  return { id: event.id, meetLink, htmlLink: event.htmlLink ?? null };
}

export async function moveCalendarEvent(hostId: string, eventId: string, start: Date, end: Date): Promise<void> {
  await googleJson(hostId, `${BASE}/calendars/primary/events/${encodeURIComponent(eventId)}?sendUpdates=none`, {
    method: 'PATCH',
    body: JSON.stringify({
      start: { dateTime: start.toISOString() },
      end: { dateTime: end.toISOString() },
    }),
  });
}

export async function deleteCalendarEvent(hostId: string, eventId: string): Promise<void> {
  try {
    await googleJson(hostId, `${BASE}/calendars/primary/events/${encodeURIComponent(eventId)}?sendUpdates=none`, {
      method: 'DELETE',
    });
  } catch (err) {
    // Already deleted by the host — nothing left to do.
    if (err instanceof GoogleApiError && (err.status === 404 || err.status === 410)) return;
    throw err;
  }
}
