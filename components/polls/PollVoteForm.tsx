'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import TimezoneSelect from '@/components/booking/TimezoneSelect';
import { formatDateLong, formatTime, isValidTimeZone } from '@/lib/scheduling/timezone';
import type { Poll } from '@/lib/types';

interface Props {
  poll: Pick<Poll, 'id' | 'title' | 'description' | 'options' | 'status' | 'confirmed_option_id'>;
  counts: Record<string, number>;
  hostName: string;
  hostTimezone: string;
  durationMinutes: number;
}

export default function PollVoteForm({ poll, counts, hostName, hostTimezone, durationMinutes }: Props) {
  const router = useRouter();
  const [timezone, setTimezone] = useState(hostTimezone);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (isValidTimeZone(detected)) setTimezone(detected);
  }, []);

  const open = poll.status === 'open';
  const options = [...poll.options].sort((a, b) => a.start_time_utc.localeCompare(b.start_time_utc));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/public/polls/${poll.id}/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, option_ids: chosen }),
      });
      const body = await res.json();
      if (!res.ok) setError(body.error ?? 'Could not save your vote.');
      else {
        setDone(true);
        router.refresh();
      }
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="card mx-auto max-w-xl">
      <div className="text-sm text-slate-500">{hostName} is finding a time</div>
      <h1 className="text-xl font-semibold">{poll.title}</h1>
      <p className="mt-1 text-sm text-slate-600">{durationMinutes} min</p>
      {poll.description && <p className="mt-2 whitespace-pre-line text-sm text-slate-600">{poll.description}</p>}

      {!open && (
        <p className="alert-ok mt-4">
          {poll.status === 'confirmed' ? 'A time has been confirmed. Check your email for the invite.' : 'This poll is closed.'}
        </p>
      )}

      <div className="mt-4">
        <div className="label">Timezone</div>
        <TimezoneSelect value={timezone} onChange={setTimezone} />
      </div>

      <fieldset className="mt-4 space-y-2" disabled={!open}>
        <legend className="label">Select every time that works for you</legend>
        {options.map((option) => {
          const end = new Date(Date.parse(option.start_time_utc) + durationMinutes * 60_000);
          const checked = chosen.includes(option.id);
          const confirmed = poll.confirmed_option_id === option.id;
          return (
            <label
              key={option.id}
              className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm ${
                confirmed ? 'border-emerald-300 bg-emerald-50' : checked ? 'border-brand-500 bg-brand-50' : 'border-slate-200'
              }`}
            >
              <span className="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => setChosen((prev) => (checked ? prev.filter((id) => id !== option.id) : [...prev, option.id]))}
                />
                <span>
                  <span className="font-medium">{formatDateLong(option.start_time_utc, timezone)}</span>
                  <br />
                  <span className="text-slate-600">
                    {formatTime(option.start_time_utc, timezone)} – {formatTime(end, timezone)}
                  </span>
                </span>
              </span>
              <span className="shrink-0 text-xs text-slate-500">
                {confirmed ? 'Confirmed' : `${counts[option.id] ?? 0} vote${(counts[option.id] ?? 0) === 1 ? '' : 's'}`}
              </span>
            </label>
          );
        })}
      </fieldset>

      {open && (
        <>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="voter-name">
                Your name
              </label>
              <input id="voter-name" className="input" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="voter-email">
                Email
              </label>
              <input id="voter-email" type="email" className="input" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
          </div>
          {error && <p className="alert-error mt-4">{error}</p>}
          {done && <p className="alert-ok mt-4">Thanks — your vote is saved. Submit again with the same email to change it.</p>}
          <button className="btn-primary mt-4" disabled={busy || !chosen.length}>
            {busy ? 'Saving…' : 'Submit vote'}
          </button>
        </>
      )}
    </form>
  );
}
