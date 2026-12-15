import { apiError, apiOk, authenticateApiKey, isUuid, readJson } from '@/lib/api/auth';
import { bookingErrorResponse, createBooking, serializeBooking } from '@/lib/bookings/service';
import { serializeArtifact } from '@/lib/meetings/artifacts';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Booking, MeetingArtifact } from '@/lib/types';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const STATUSES = ['confirmed', 'rescheduled', 'cancelled', 'completed'];

type Row = Booking & {
  event_types: { title: string; slug: string } | null;
  meeting_artifacts: MeetingArtifact | MeetingArtifact[] | null;
};

function serializeRow(row: Row, includeTranscript = false) {
  const artifact = Array.isArray(row.meeting_artifacts) ? row.meeting_artifacts[0] : row.meeting_artifacts;
  return {
    ...serializeBooking(row, row.event_types),
    meeting_artifact: artifact ? serializeArtifact(artifact, includeTranscript) : null,
  };
}

/**
 * GET /api/v1/bookings?status=&event_type_id=&from=&to=&limit=&offset=
 * Bookings with their AI Call Coach scorecard and Drive link.
 */
export async function GET(req: Request) {
  const auth = await authenticateApiKey(req);
  if (!auth.ok) return auth.response;

  const params = new URL(req.url).searchParams;
  const limit = Math.min(100, Math.max(1, Number(params.get('limit')) || 25));
  const offset = Math.max(0, Number(params.get('offset')) || 0);

  let query = createAdminClient()
    .from('bookings')
    .select('*, event_types(title, slug), meeting_artifacts(*)', { count: 'exact' })
    .eq('host_id', auth.hostId)
    .order('start_time_utc', { ascending: false })
    .range(offset, offset + limit - 1);

  const status = params.get('status');
  if (status) {
    if (!STATUSES.includes(status)) return apiError(400, 'invalid_request', `status must be one of ${STATUSES.join(', ')}.`);
    query = query.eq('status', status);
  }
  const eventTypeId = params.get('event_type_id');
  if (eventTypeId) {
    if (!isUuid(eventTypeId)) return apiError(400, 'invalid_request', 'event_type_id must be a UUID.');
    query = query.eq('event_type_id', eventTypeId);
  }
  for (const [name, op] of [['from', 'gte'], ['to', 'lte']] as const) {
    const value = params.get(name);
    if (!value) continue;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return apiError(400, 'invalid_request', `${name} must be an ISO 8601 timestamp.`);
    query = op === 'gte' ? query.gte('start_time_utc', date.toISOString()) : query.lte('start_time_utc', date.toISOString());
  }

  const { data, error, count } = await query;
  if (error) return apiError(500, 'internal_error', 'Could not load bookings.');
  return apiOk({
    data: ((data ?? []) as unknown as Row[]).map((row) => serializeRow(row)),
    pagination: { total: count ?? 0, limit, offset },
  });
}

/**
 * POST /api/v1/bookings
 * { event_type_id, start, invitee: { name, email, timezone? }, intake_answers? }
 * Runs the same pipeline as the public page: slot check, Google Calendar +
 * Meet, .ics confirmation email, booking.created webhook.
 */
export async function POST(req: Request) {
  const auth = await authenticateApiKey(req);
  if (!auth.ok) return auth.response;

  const body = await readJson(req);
  if (!body) return apiError(400, 'invalid_request', 'Request body must be a JSON object.');
  if (!isUuid(body.event_type_id)) return apiError(400, 'invalid_request', 'event_type_id must be a UUID.');
  const invitee = (body.invitee && typeof body.invitee === 'object' ? body.invitee : {}) as Record<string, unknown>;

  try {
    const { booking, eventType } = await createBooking({
      eventTypeId: body.event_type_id,
      hostId: auth.hostId,
      start: body.start,
      inviteeName: invitee.name,
      inviteeEmail: invitee.email,
      inviteeTimezone: invitee.timezone,
      intakeAnswers: body.intake_answers,
    });
    return apiOk({ data: { ...serializeBooking(booking, eventType), meeting_artifact: null } }, 201);
  } catch (err) {
    const { status, body: errorBody } = bookingErrorResponse(err);
    return NextResponse.json(errorBody, { status });
  }
}
