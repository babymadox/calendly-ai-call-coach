'use client';

import { useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import type { AvailabilityRule, DateOverride } from '@/lib/types';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const hhmm = (time: string) => time.slice(0, 5);

interface Window {
  key: string;
  start: string;
  end: string;
}
type Week = Record<number, { enabled: boolean; windows: Window[] }>;

const newKey = () => Math.random().toString(36).slice(2);

function toWeek(rules: AvailabilityRule[]): Week {
  const week: Week = {};
  for (let day = 0; day < 7; day++) {
    const dayRules = rules.filter((r) => r.day_of_week === day);
    week[day] = {
      enabled: dayRules.some((r) => r.is_enabled),
      windows: dayRules.length
        ? dayRules.map((r) => ({ key: r.id, start: hhmm(r.start_time), end: hhmm(r.end_time) }))
        : [{ key: newKey(), start: '09:00', end: '17:00' }],
    };
  }
  return week;
}

interface Props {
  hostId: string;
  today: string;
  initialRules: AvailabilityRule[];
  initialOverrides: DateOverride[];
}

export default function AvailabilityEditor({ hostId, today, initialRules, initialOverrides }: Props) {
  const [week, setWeek] = useState<Week>(() => toWeek(initialRules));
  const [overrides, setOverrides] = useState(initialOverrides);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const [ovDate, setOvDate] = useState('');
  const [ovUnavailable, setOvUnavailable] = useState(true);
  const [ovStart, setOvStart] = useState('10:00');
  const [ovEnd, setOvEnd] = useState('14:00');
  const [ovError, setOvError] = useState<string | null>(null);

  const patchDay = (day: number, patch: Partial<Week[number]>) => {
    setWeek((prev) => ({ ...prev, [day]: { ...prev[day], ...patch } }));
    setSaved(false);
  };
  const patchWindow = (day: number, key: string, patch: Partial<Window>) =>
    patchDay(day, { windows: week[day].windows.map((w) => (w.key === key ? { ...w, ...patch } : w)) });

  async function saveWeek() {
    setError(null);
    setSaved(false);
    const rows: Array<Omit<AvailabilityRule, 'id'>> = [];
    for (let day = 0; day < 7; day++) {
      const sorted = [...week[day].windows].sort((a, b) => a.start.localeCompare(b.start));
      for (let i = 0; i < sorted.length; i++) {
        const w = sorted[i];
        if (!w.start || !w.end || w.end <= w.start) return setError(`${DAYS[day]}: each window must end after it starts.`);
        if (i > 0 && w.start < sorted[i - 1].end) return setError(`${DAYS[day]}: time windows overlap.`);
        rows.push({ host_id: hostId, day_of_week: day, start_time: w.start, end_time: w.end, is_enabled: week[day].enabled });
      }
    }

    setBusy(true);
    const supabase = createClient();
    // Replace the whole weekly schedule: insert the new rows first, then drop the old ones,
    // so a failed insert never leaves the host with no availability.
    const { data: old } = await supabase.from('availability_rules').select('id');
    const { error: insertError } = await supabase.from('availability_rules').insert(rows);
    if (insertError) {
      setBusy(false);
      return setError(insertError.message);
    }
    const oldIds = (old ?? []).map((row) => row.id);
    if (oldIds.length) {
      const { error: deleteError } = await supabase.from('availability_rules').delete().in('id', oldIds);
      if (deleteError) {
        setBusy(false);
        return setError(deleteError.message);
      }
    }
    setBusy(false);
    setSaved(true);
  }

  async function addOverride(event: React.FormEvent) {
    event.preventDefault();
    setOvError(null);
    if (!ovDate) return setOvError('Pick a date.');
    if (ovDate < today) return setOvError('Pick today or a future date.');
    if (!ovUnavailable && ovEnd <= ovStart) return setOvError('The custom hours must end after they start.');

    const { data, error: upsertError } = await createClient()
      .from('date_overrides')
      .upsert(
        {
          host_id: hostId,
          override_date: ovDate,
          is_unavailable: ovUnavailable,
          custom_start_time: ovUnavailable ? null : ovStart,
          custom_end_time: ovUnavailable ? null : ovEnd,
        },
        { onConflict: 'host_id,override_date' },
      )
      .select('*')
      .single();
    if (upsertError) return setOvError(upsertError.message);
    setOverrides((prev) =>
      [...prev.filter((o) => o.override_date !== ovDate), data as DateOverride].sort((a, b) => a.override_date.localeCompare(b.override_date)),
    );
    setOvDate('');
  }

  async function removeOverride(id: string) {
    const { error: deleteError } = await createClient().from('date_overrides').delete().eq('id', id);
    if (deleteError) return setOvError(deleteError.message);
    setOverrides((prev) => prev.filter((o) => o.id !== id));
  }

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <section className="card">
        <h2 className="section-title">Weekly hours</h2>
        <ul className="mt-4 divide-y divide-slate-200">
          {DAYS.map((label, day) => (
            <li key={label} className="flex flex-wrap items-start gap-3 py-3">
              <label className="flex w-32 items-center gap-2 pt-2 text-sm font-medium">
                <input type="checkbox" checked={week[day].enabled} onChange={(e) => patchDay(day, { enabled: e.target.checked })} />
                {label}
              </label>
              {week[day].enabled ? (
                <div className="space-y-2">
                  {week[day].windows.map((w, index) => (
                    <div key={w.key} className="flex items-center gap-2">
                      <input type="time" className="input w-32" aria-label={`${label} start`} value={w.start} onChange={(e) => patchWindow(day, w.key, { start: e.target.value })} />
                      <span className="text-slate-400">–</span>
                      <input type="time" className="input w-32" aria-label={`${label} end`} value={w.end} onChange={(e) => patchWindow(day, w.key, { end: e.target.value })} />
                      {index === 0 ? (
                        <button
                          type="button"
                          className="btn btn-sm"
                          aria-label={`Add another window on ${label}`}
                          onClick={() => patchDay(day, { windows: [...week[day].windows, { key: newKey(), start: '13:00', end: '17:00' }] })}
                        >
                          +
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-sm"
                          aria-label={`Remove window on ${label}`}
                          onClick={() => patchDay(day, { windows: week[day].windows.filter((x) => x.key !== w.key) })}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <span className="pt-2 text-sm text-slate-400">Unavailable</span>
              )}
            </li>
          ))}
        </ul>
        {error && <p className="alert-error mt-3">{error}</p>}
        {saved && <p className="alert-ok mt-3">Weekly hours saved.</p>}
        <button type="button" className="btn-primary mt-4" onClick={saveWeek} disabled={busy}>
          {busy ? 'Saving…' : 'Save weekly hours'}
        </button>
      </section>

      <section className="card">
        <h2 className="section-title">Date overrides</h2>
        <p className="hint">Block a specific day, or set different hours for it.</p>
        <form onSubmit={addOverride} className="mt-4 space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="label" htmlFor="ov-date">
                Date
              </label>
              <input id="ov-date" type="date" className="input" min={today} value={ovDate} onChange={(e) => setOvDate(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="ov-kind">
                That day I am
              </label>
              <select id="ov-kind" className="input" value={ovUnavailable ? 'off' : 'custom'} onChange={(e) => setOvUnavailable(e.target.value === 'off')}>
                <option value="off">Unavailable all day</option>
                <option value="custom">Available at custom hours</option>
              </select>
            </div>
            {!ovUnavailable && (
              <div className="flex items-center gap-2">
                <input type="time" className="input w-32" aria-label="Custom start" value={ovStart} onChange={(e) => setOvStart(e.target.value)} />
                <span className="text-slate-400">–</span>
                <input type="time" className="input w-32" aria-label="Custom end" value={ovEnd} onChange={(e) => setOvEnd(e.target.value)} />
              </div>
            )}
            <button className="btn-primary">Add override</button>
          </div>
          {ovError && <p className="alert-error">{ovError}</p>}
        </form>

        <ul className="mt-4 divide-y divide-slate-200">
          {overrides.map((override) => (
            <li key={override.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span>
                <span className="font-medium">
                  {new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(
                    new Date(`${override.override_date}T00:00:00Z`),
                  )}
                </span>{' '}
                <span className="text-slate-600">
                  {override.is_unavailable ? 'Unavailable' : `${hhmm(override.custom_start_time ?? '')} – ${hhmm(override.custom_end_time ?? '')}`}
                </span>
              </span>
              <button type="button" className="btn-danger btn-sm" onClick={() => removeOverride(override.id)}>
                Remove
              </button>
            </li>
          ))}
          {!overrides.length && <li className="py-3 text-sm text-slate-500">No upcoming overrides.</li>}
        </ul>
      </section>
    </div>
  );
}
