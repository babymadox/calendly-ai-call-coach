/**
 * Slot calculation engine.
 *
 * Pure and deterministic: given the host's weekly rules, date overrides, busy
 * intervals (existing bookings + Google Calendar free/busy) and the event type
 * constraints, it returns the bookable start times as UTC ISO strings.
 * Data loading lives in ./availability.ts.
 */
import { addDays, dayOfWeek, localDateString, zonedTimeToUtc } from './timezone';

export * from './timezone';

export interface Interval {
  /** epoch ms, inclusive */
  start: number;
  /** epoch ms, exclusive */
  end: number;
}

export interface WeeklyRule {
  day_of_week: number;
  start_time: string;
  end_time: string;
  is_enabled: boolean;
}

export interface Override {
  override_date: string;
  is_unavailable: boolean;
  custom_start_time: string | null;
  custom_end_time: string | null;
}

export interface SlotEngineInput {
  hostTimezone: string;
  durationMinutes: number;
  /** Minutes kept free before / after each meeting. */
  bufferBefore: number;
  bufferAfter: number;
  minNoticeMinutes: number;
  /** Cap on bookings of this event type per host-local day (null = unlimited). */
  maxBookingsPerDay: number | null;
  rules: WeeklyRule[];
  overrides: Override[];
  /** Everything that blocks the host: bookings and calendar events. */
  busy: Interval[];
  /** Start instants (epoch ms) of active bookings of this same event type, for the daily cap. */
  sameTypeBookingStarts: number[];
  rangeStart: Date;
  rangeEnd: Date;
  now?: Date;
  /** Grid step. Defaults to 15 for 15-minute events, otherwise 30. */
  stepMinutes?: number;
}

const MINUTE = 60_000;

export function defaultStepMinutes(durationMinutes: number): number {
  return durationMinutes <= 15 ? 15 : 30;
}

/** Sort and merge overlapping/adjacent intervals. */
export function mergeIntervals(intervals: Interval[]): Interval[] {
  const sorted = intervals.filter((i) => i.end > i.start).sort((a, b) => a.start - b.start);
  const merged: Interval[] = [];
  for (const current of sorted) {
    const last = merged[merged.length - 1];
    if (last && current.start <= last.end) last.end = Math.max(last.end, current.end);
    else merged.push({ ...current });
  }
  return merged;
}

/** Binary search over merged, sorted intervals. */
function overlapsAny(merged: Interval[], start: number, end: number): boolean {
  let lo = 0;
  let hi = merged.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const candidate = merged[mid];
    if (candidate.end <= start) lo = mid + 1;
    else if (candidate.start >= end) hi = mid - 1;
    else return true;
  }
  return false;
}

/** The host's working windows (as wall-clock strings) for one host-local date. */
export function windowsForDate(
  date: string,
  rules: WeeklyRule[],
  overrides: Override[],
): Array<{ start: string; end: string }> {
  const override = overrides.find((o) => o.override_date === date);
  if (override) {
    if (override.is_unavailable || !override.custom_start_time || !override.custom_end_time) return [];
    return [{ start: override.custom_start_time, end: override.custom_end_time }];
  }
  const dow = dayOfWeek(date);
  return rules
    .filter((r) => r.is_enabled && r.day_of_week === dow)
    .map((r) => ({ start: r.start_time, end: r.end_time }))
    .sort((a, b) => a.start.localeCompare(b.start));
}

export function computeSlots(input: SlotEngineInput): string[] {
  const now = (input.now ?? new Date()).getTime();
  const duration = input.durationMinutes * MINUTE;
  const step = (input.stepMinutes ?? defaultStepMinutes(input.durationMinutes)) * MINUTE;
  const earliest = Math.max(input.rangeStart.getTime(), now + input.minNoticeMinutes * MINUTE);
  const latest = input.rangeEnd.getTime();
  if (!(latest > earliest) || duration <= 0 || step <= 0) return [];

  const busy = mergeIntervals(input.busy);

  const bookingsPerDay = new Map<string, number>();
  for (const start of input.sameTypeBookingStarts) {
    const key = localDateString(start, input.hostTimezone);
    bookingsPerDay.set(key, (bookingsPerDay.get(key) ?? 0) + 1);
  }

  const slots = new Set<number>();
  const lastDate = localDateString(latest, input.hostTimezone);
  // Start one day early: a late-evening window can spill past the range start.
  for (
    let date = addDays(localDateString(earliest, input.hostTimezone), -1);
    date <= lastDate;
    date = addDays(date, 1)
  ) {
    if (input.maxBookingsPerDay != null && (bookingsPerDay.get(date) ?? 0) >= input.maxBookingsPerDay) continue;

    for (const window of windowsForDate(date, input.rules, input.overrides)) {
      const windowStart = zonedTimeToUtc(date, window.start, input.hostTimezone).getTime();
      const windowEnd = zonedTimeToUtc(date, window.end, input.hostTimezone).getTime();
      for (let start = windowStart; start + duration <= windowEnd; start += step) {
        if (start < earliest || start >= latest) continue;
        const blockedFrom = start - input.bufferBefore * MINUTE;
        const blockedUntil = start + duration + input.bufferAfter * MINUTE;
        if (overlapsAny(busy, blockedFrom, blockedUntil)) continue;
        slots.add(start);
      }
    }
  }

  return [...slots].sort((a, b) => a - b).map((ms) => new Date(ms).toISOString());
}

/** Group UTC slot ISO strings by calendar date in the viewer's timezone. */
export function groupSlotsByDate(slots: string[], timeZone: string): Record<string, string[]> {
  const grouped: Record<string, string[]> = {};
  for (const slot of slots) {
    (grouped[localDateString(new Date(slot), timeZone)] ??= []).push(slot);
  }
  return grouped;
}
