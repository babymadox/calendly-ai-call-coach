/**
 * Loads everything the slot engine needs from Supabase + Google Calendar.
 * Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { freeBusy } from '@/lib/google/calendar';
import { ACTIVE_BOOKING_STATUSES, type EventType } from '@/lib/types';
import { addDays, computeSlots, localDateString, type Interval } from './slots';

export const MAX_ADVANCE_DAYS = 60;
const DAY = 86_400_000;

export interface HostSchedulingProfile {
  id: string;
  timezone: string;
  default_buffer_before: number;
  default_buffer_after: number;
  google_connected: boolean;
}

export interface SlotQuery {
  eventType: EventType;
  host: HostSchedulingProfile;
  from: Date;
  to: Date;
  /** Ignore this booking (and its calendar event) — used when rescheduling. */
  excludeBookingId?: string;
  now?: Date;
}

export async function getAvailableSlots(admin: SupabaseClient, query: SlotQuery): Promise<string[]> {
  const { eventType, host } = query;
  const now = query.now ?? new Date();
  const from = new Date(Math.max(query.from.getTime(), now.getTime()));
  const to = new Date(Math.min(query.to.getTime(), now.getTime() + MAX_ADVANCE_DAYS * DAY));
  if (!(to > from)) return [];

  const padFrom = new Date(from.getTime() - DAY);
  const padTo = new Date(to.getTime() + DAY);

  const [rulesRes, overridesRes, bookingsRes, googleBusy] = await Promise.all([
    admin.from('availability_rules').select('day_of_week, start_time, end_time, is_enabled').eq('host_id', host.id),
    admin
      .from('date_overrides')
      .select('override_date, is_unavailable, custom_start_time, custom_end_time')
      .eq('host_id', host.id)
      .gte('override_date', addDays(localDateString(from, host.timezone), -1))
      .lte('override_date', addDays(localDateString(to, host.timezone), 1)),
    admin
      .from('bookings')
      .select('id, event_type_id, start_time_utc, end_time_utc')
      .eq('host_id', host.id)
      .in('status', ACTIVE_BOOKING_STATUSES)
      .lt('start_time_utc', padTo.toISOString())
      .gt('end_time_utc', padFrom.toISOString()),
    // A Google outage must not take the booking page down: fall back to DB-only.
    host.google_connected
      ? freeBusy(host.id, padFrom, padTo).catch((err) => {
          console.error('[availability] freebusy failed', err);
          return [] as Interval[];
        })
      : Promise.resolve([] as Interval[]),
  ]);

  if (rulesRes.error) throw rulesRes.error;
  if (overridesRes.error) throw overridesRes.error;
  if (bookingsRes.error) throw bookingsRes.error;

  const allBookings = bookingsRes.data ?? [];
  const excluded = allBookings.find((b) => b.id === query.excludeBookingId);
  const bookings = allBookings.filter((b) => b.id !== query.excludeBookingId);

  const busy: Interval[] = bookings.map((b) => ({
    start: Date.parse(b.start_time_utc),
    end: Date.parse(b.end_time_utc),
  }));
  for (const interval of googleBusy) {
    // The booking being rescheduled still has its own calendar event; don't let it block itself.
    if (
      excluded &&
      interval.start === Date.parse(excluded.start_time_utc) &&
      interval.end === Date.parse(excluded.end_time_utc)
    ) {
      continue;
    }
    busy.push(interval);
  }

  return computeSlots({
    hostTimezone: host.timezone,
    durationMinutes: eventType.duration_minutes,
    bufferBefore: eventType.buffer_before ?? host.default_buffer_before ?? 0,
    bufferAfter: eventType.buffer_after ?? host.default_buffer_after ?? 0,
    minNoticeMinutes: eventType.min_notice_minutes,
    maxBookingsPerDay: eventType.max_bookings_per_day,
    rules: rulesRes.data ?? [],
    overrides: overridesRes.data ?? [],
    busy,
    sameTypeBookingStarts: bookings
      .filter((b) => b.event_type_id === eventType.id)
      .map((b) => Date.parse(b.start_time_utc)),
    rangeStart: from,
    rangeEnd: to,
    now,
  });
}
