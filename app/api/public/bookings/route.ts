import { NextResponse } from 'next/server';
import { isUuid, readJson } from '@/lib/api/auth';
import { bookingErrorResponse, createBooking, locationText } from '@/lib/bookings/service';

export const maxDuration = 60;

/** Public booking creation from the booking page / embed widget. */
export async function POST(req: Request) {
  const body = await readJson(req);
  if (!body || !isUuid(body.event_type_id)) {
    return NextResponse.json({ error: { code: 'invalid_request', message: 'event_type_id is required.' } }, { status: 400 });
  }
  try {
    const { booking, eventType } = await createBooking({
      eventTypeId: body.event_type_id,
      start: body.start,
      inviteeName: body.name,
      inviteeEmail: body.email,
      inviteeTimezone: body.timezone,
      intakeAnswers: body.answers,
    });
    return NextResponse.json(
      {
        booking: {
          id: booking.id,
          start_time_utc: booking.start_time_utc,
          end_time_utc: booking.end_time_utc,
          invitee_name: booking.invitee_name,
          invitee_email: booking.invitee_email,
          location: locationText(eventType, booking.meet_link),
          action_token: booking.action_token,
        },
      },
      { status: 201 },
    );
  } catch (err) {
    const { status, body: errorBody } = bookingErrorResponse(err);
    return NextResponse.json(errorBody, { status });
  }
}
