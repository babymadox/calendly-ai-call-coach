'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { addDays, dayOfWeek, formatTime, groupSlotsByDate, localDateString, zonedTimeToUtc } from '@/lib/scheduling/slots';
import TimezoneSelect from './TimezoneSelect';

interface Props {
  eventTypeId: string;
  timezone: string;
  onTimezoneChange: (timeZone: string) => void;
  selected: string | null;
  onSelect: (slot: string) => void;
  /** Lets the booking being rescheduled keep its own time available. */
  rescheduleToken?: string;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad = (n: number) => String(n).padStart(2, '0');

/** Month calendar + time list. All times render in the invitee's timezone. */
export default function SlotPicker({ eventTypeId, timezone, onTimezoneChange, selected, onSelect, rescheduleToken }: Props) {
  const today = localDateString(new Date(), timezone);
  const [month, setMonth] = useState(() => today.slice(0, 7)); // YYYY-MM
  const [slots, setSlots] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const autoAdvanced = useRef(false);

  const currentMonth = today.slice(0, 7);
  const monthStart = `${month}-01`;
  const nextMonth = useMemo(() => {
    const [y, m] = month.split('-').map(Number);
    return m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`;
  }, [month]);
  const prevMonth = useMemo(() => {
    const [y, m] = month.split('-').map(Number);
    return m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`;
  }, [month]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({
      event_type_id: eventTypeId,
      from: zonedTimeToUtc(monthStart, '00:00', timezone).toISOString(),
      to: zonedTimeToUtc(`${nextMonth}-01`, '00:00', timezone).toISOString(),
    });
    if (rescheduleToken) params.set('reschedule_token', rescheduleToken);

    fetch(`/api/public/slots?${params}`, { signal: controller.signal })
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? 'Could not load availability.');
        const loaded: string[] = body.slots ?? [];
        // First visit late in a fully booked month: jump ahead once.
        if (!loaded.length && month === currentMonth && !autoAdvanced.current) {
          autoAdvanced.current = true;
          setMonth(nextMonth);
          return;
        }
        autoAdvanced.current = true;
        setSlots(loaded);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err.message);
        setSlots([]);
        setLoading(false);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventTypeId, month, timezone, rescheduleToken]);

  const byDate = useMemo(() => groupSlotsByDate(slots, timezone), [slots, timezone]);

  // Keep the selected day valid as data, month or timezone change.
  useEffect(() => {
    if (loading) return;
    if (date && byDate[date]) return;
    setDate(Object.keys(byDate).sort()[0] ?? null);
  }, [byDate, loading, date]);

  const cells = useMemo(() => {
    const out: Array<string | null> = Array.from({ length: dayOfWeek(monthStart) }, () => null);
    for (let d = monthStart; d.slice(0, 7) === month; d = addDays(d, 1)) out.push(d);
    return out;
  }, [month, monthStart]);

  const monthLabel = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${monthStart}T00:00:00Z`),
  );
  const dayLabel = date
    ? new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(
        new Date(`${date}T00:00:00Z`),
      )
    : '';
  const times = date ? (byDate[date] ?? []) : [];

  return (
    <div className="grid gap-6 md:grid-cols-[1fr_13rem]">
      <div>
        <div className="mb-3 flex items-center justify-between">
          <button type="button" className="btn btn-sm" onClick={() => setMonth(prevMonth)} disabled={month <= currentMonth} aria-label="Previous month">
            ‹
          </button>
          <div className="text-sm font-semibold" aria-live="polite">
            {monthLabel}
          </div>
          <button type="button" className="btn btn-sm" onClick={() => setMonth(nextMonth)} aria-label="Next month">
            ›
          </button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-xs text-slate-500">
          {WEEKDAYS.map((day) => (
            <div key={day} className="py-1">
              {day}
            </div>
          ))}
          {cells.map((cell, index) => {
            if (!cell) return <div key={`blank-${index}`} />;
            const available = !!byDate[cell];
            const isSelected = cell === date;
            return (
              <button
                key={cell}
                type="button"
                disabled={!available}
                onClick={() => setDate(cell)}
                aria-pressed={isSelected}
                aria-label={`${cell}${available ? '' : ' (unavailable)'}`}
                className={`aspect-square rounded-full text-sm transition ${
                  isSelected
                    ? 'bg-brand-600 font-semibold text-white'
                    : available
                      ? 'bg-brand-50 font-semibold text-brand-700 hover:bg-brand-100'
                      : 'text-slate-300'
                } ${cell === today && !isSelected ? 'ring-1 ring-slate-300' : ''}`}
              >
                {Number(cell.slice(8))}
              </button>
            );
          })}
        </div>
        <div className="mt-4">
          <div className="label">Timezone</div>
          <TimezoneSelect value={timezone} onChange={onTimezoneChange} />
        </div>
      </div>

      <div>
        <div className="mb-3 text-sm font-semibold">{dayLabel || 'Select a day'}</div>
        {loading ? (
          <p className="text-sm text-slate-500">Loading times…</p>
        ) : error ? (
          <p className="alert-error">{error}</p>
        ) : !slots.length ? (
          <p className="text-sm text-slate-500">No times available this month. Try the next month.</p>
        ) : (
          <ul className="grid max-h-80 grid-cols-2 gap-2 overflow-auto pr-1 md:grid-cols-1">
            {times.map((slot) => (
              <li key={slot}>
                <button
                  type="button"
                  onClick={() => onSelect(slot)}
                  aria-pressed={slot === selected}
                  className={`w-full rounded-lg border px-3 py-2 text-sm font-medium transition ${
                    slot === selected
                      ? 'border-brand-600 bg-brand-600 text-white'
                      : 'border-brand-500 text-brand-700 hover:bg-brand-50'
                  }`}
                >
                  {formatTime(slot, timezone)}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
