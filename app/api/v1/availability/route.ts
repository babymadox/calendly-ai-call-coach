import { apiError, apiOk, authenticateApiKey, isUuid } from '@/lib/api/auth';
import { loadHost } from '@/lib/bookings/service';
import { getAvailableSlots } from '@/lib/scheduling/availability';
import { addDays, isValidDateString, isValidTimeZone, zonedTimeToUtc } from '@/lib/scheduling/timezone';
import { createAdminClient } from '@/lib/supabase/admin';
import type { EventType } from '@/lib/types';

export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/availability?event_type_id=…&date=YYYY-MM-DD&timezone=Area/City
 * Live slots for one calendar day (interpreted in `timezone`) as ISO timestamps.
 */
export async function GET(req: Request) {
  const auth = await authenticateApiKey(req);
  if (!auth.ok) return auth.response;

  const params = new URL(req.url).searchParams;
  const eventTypeId = params.get('event_type_id');
  const date = params.get('date');
  if (!isUuid(eventTypeId)) return apiError(400, 'invalid_request', 'event_type_id must be a UUID.');
  if (!isValidDateString(date)) return apiError(400, 'invalid_request', 'date must be YYYY-MM-DD.');

  const admin = createAdminClient();
  const { data: eventType } = await admin
    .from('event_types')
    .select('*')
    .eq('id', eventTypeId)
    .eq('host_id', auth.hostId)
    .maybeSingle();
  if (!eventType) return apiError(404, 'event_type_not_found', 'Event type not found.');
  if (!eventType.is_active) return apiError(409, 'event_type_inactive', 'This event type is inactive.');

  const host = await loadHost(auth.hostId);
  const timezoneParam = params.get('timezone');
  if (timezoneParam && !isValidTimeZone(timezoneParam)) {
    return apiError(400, 'invalid_request', 'timezone must be an IANA timezone such as "America/New_York".');
  }
  const timezone = timezoneParam || host.timezone;

  try {
    const slots = await getAvailableSlots(admin, {
      eventType: eventType as EventType,
      host,
      from: zonedTimeToUtc(date, '00:00', timezone),
      to: zonedTimeToUtc(addDays(date, 1), '00:00', timezone),
    });
    return apiOk({
      event_type_id: eventTypeId,
      date,
      timezone,
      duration_minutes: eventType.duration_minutes,
      slots: slots.map((start) => ({
        start,
        end: new Date(Date.parse(start) + eventType.duration_minutes * 60_000).toISOString(),
      })),
    });
  } catch (err) {
    console.error('[v1/availability]', err);
    return apiError(500, 'internal_error', 'Could not compute availability.');
  }
}
