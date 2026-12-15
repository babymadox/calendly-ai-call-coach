'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import CopyButton from '@/components/dashboard/CopyButton';
import { createClient } from '@/lib/supabase/client';
import { formatDateTimeShort, zonedTimeToUtc } from '@/lib/scheduling/timezone';
import type { Poll, PollOption, PollVote } from '@/lib/types';

interface Props {
  hostId: string;
  hostTimezone: string;
  appUrl: string;
  eventTypes: Array<{ id: string; title: string; duration_minutes: number }>;
  initialPolls: Poll[];
  initialVotes: PollVote[];
}

export default function PollsManager({ hostId, hostTimezone, appUrl, eventTypes, initialPolls, initialVotes }: Props) {
  const router = useRouter();
  const [polls, setPolls] = useState(initialPolls);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [eventTypeId, setEventTypeId] = useState(eventTypes[0]?.id ?? '');
  const [slots, setSlots] = useState<string[]>(['', '']);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (!eventTypeId) return setError('Create an event type first.');

    // datetime-local values are wall-clock times in the host's timezone.
    const starts = [...new Set(slots.filter(Boolean))].map((value) => {
      const [date, time] = value.split('T');
      return zonedTimeToUtc(date, time, hostTimezone);
    });
    if (starts.length < 2) return setError('Offer at least two different times.');
    if (starts.some((start) => start.getTime() <= Date.now())) return setError('All proposed times must be in the future.');

    const options: PollOption[] = starts
      .sort((a, b) => a.getTime() - b.getTime())
      .map((start, index) => ({ id: `opt_${index + 1}_${start.getTime().toString(36)}`, start_time_utc: start.toISOString() }));

    setBusy('create');
    const { data, error: insertError } = await createClient()
      .from('polls')
      .insert({ host_id: hostId, event_type_id: eventTypeId, title: title.trim(), description: description.trim(), options })
      .select('*')
      .single();
    setBusy(null);
    if (insertError) return setError(insertError.message);
    setPolls((prev) => [data as Poll, ...prev]);
    setTitle('');
    setDescription('');
    setSlots(['', '']);
  }

  async function confirm(poll: Poll, option: PollOption) {
    if (!window.confirm(`Confirm ${formatDateTimeShort(option.start_time_utc, hostTimezone)} and invite everyone who voted for it?`)) return;
    setBusy(poll.id);
    setError(null);
    try {
      const res = await fetch(`/api/polls/${poll.id}/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ option_id: option.id }),
      });
      const body = await res.json();
      if (!res.ok) setError(body.error?.message ?? 'Could not confirm the poll.');
      else {
        setPolls((prev) =>
          prev.map((p) => (p.id === poll.id ? { ...p, status: 'confirmed', confirmed_option_id: option.id, booking_id: body.booking_id } : p)),
        );
        router.refresh();
      }
    } catch {
      setError('Network error.');
    }
    setBusy(null);
  }

  async function close(poll: Poll) {
    const { error: updateError } = await createClient().from('polls').update({ status: 'closed' }).eq('id', poll.id);
    if (updateError) return setError(updateError.message);
    setPolls((prev) => prev.map((p) => (p.id === poll.id ? { ...p, status: 'closed' } : p)));
  }

  async function remove(poll: Poll) {
    if (!window.confirm('Delete this poll and its votes?')) return;
    const { error: deleteError } = await createClient().from('polls').delete().eq('id', poll.id);
    if (deleteError) return setError(deleteError.message);
    setPolls((prev) => prev.filter((p) => p.id !== poll.id));
  }

  return (
    <div className="space-y-6">
      <form onSubmit={create} className="card space-y-4">
        <h2 className="section-title">New poll</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="poll-title">
              Title
            </label>
            <input id="poll-title" className="input" required maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Q1 planning kickoff" />
          </div>
          <div>
            <label className="label" htmlFor="poll-event-type">
              Meeting type (sets duration and location)
            </label>
            <select id="poll-event-type" className="input" value={eventTypeId} onChange={(e) => setEventTypeId(e.target.value)}>
              {eventTypes.map((eventType) => (
                <option key={eventType.id} value={eventType.id}>
                  {eventType.title} ({eventType.duration_minutes} min)
                </option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label className="label" htmlFor="poll-description">
            Note for participants (optional)
          </label>
          <textarea id="poll-description" className="input" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <fieldset>
          <legend className="label">Proposed times ({hostTimezone.replace(/_/g, ' ')})</legend>
          <div className="space-y-2">
            {slots.map((value, index) => (
              <div key={index} className="flex items-center gap-2">
                <input
                  type="datetime-local"
                  className="input max-w-xs"
                  aria-label={`Proposed time ${index + 1}`}
                  step={900}
                  value={value}
                  onChange={(e) => setSlots((prev) => prev.map((s, i) => (i === index ? e.target.value : s)))}
                />
                {slots.length > 2 && (
                  <button type="button" className="btn btn-sm" aria-label="Remove time" onClick={() => setSlots((prev) => prev.filter((_, i) => i !== index))}>
                    ×
                  </button>
                )}
              </div>
            ))}
          </div>
          {slots.length < 10 && (
            <button type="button" className="btn btn-sm mt-2" onClick={() => setSlots((prev) => [...prev, ''])}>
              + Add time
            </button>
          )}
        </fieldset>
        <button className="btn-primary" disabled={busy === 'create' || !eventTypes.length}>
          {busy === 'create' ? 'Creating…' : 'Create poll'}
        </button>
      </form>

      {error && <p className="alert-error">{error}</p>}

      <ul className="space-y-4">
        {polls.map((poll) => {
          const votes = initialVotes.filter((vote) => vote.poll_id === poll.id);
          const max = Math.max(1, ...poll.options.map((o) => votes.filter((v) => v.option_id === o.id).length));
          const link = `${appUrl}/poll/${poll.id}`;
          return (
            <li key={poll.id} className="card space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold">{poll.title}</h3>
                  <p className="text-xs text-slate-500">
                    {new Set(votes.map((v) => v.voter_email)).size} participant(s) ·{' '}
                    <span className="capitalize">{poll.status}</span>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <CopyButton text={link} label="Copy voting link" />
                  {poll.status === 'open' && (
                    <button type="button" className="btn btn-sm" onClick={() => close(poll)}>
                      Close
                    </button>
                  )}
                  <button type="button" className="btn-danger btn-sm" onClick={() => remove(poll)}>
                    Delete
                  </button>
                </div>
              </div>

              <ul className="space-y-2">
                {poll.options.map((option) => {
                  const optionVotes = votes.filter((v) => v.option_id === option.id);
                  const confirmed = poll.confirmed_option_id === option.id;
                  return (
                    <li key={option.id} className={`rounded-lg border p-3 text-sm ${confirmed ? 'border-emerald-300 bg-emerald-50' : 'border-slate-200'}`}>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <span className="font-medium">{formatDateTimeShort(option.start_time_utc, hostTimezone)}</span>
                        <span className="flex items-center gap-3">
                          <span className="tabular-nums text-slate-600">
                            {optionVotes.length} vote{optionVotes.length === 1 ? '' : 's'}
                          </span>
                          {confirmed ? (
                            <span className="badge border-emerald-200 bg-white text-emerald-800">Confirmed</span>
                          ) : (
                            poll.status === 'open' && (
                              <button type="button" className="btn-primary btn-sm" disabled={busy === poll.id || !optionVotes.length} onClick={() => confirm(poll, option)}>
                                {busy === poll.id ? 'Booking…' : 'Confirm this time'}
                              </button>
                            )
                          )}
                        </span>
                      </div>
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                        <div className="h-full rounded-full bg-brand-500" style={{ width: `${(optionVotes.length / max) * 100}%` }} />
                      </div>
                      {optionVotes.length > 0 && <p className="mt-1 text-xs text-slate-600">{optionVotes.map((v) => v.voter_name).join(', ')}</p>}
                    </li>
                  );
                })}
              </ul>
              {poll.booking_id && (
                <Link className="text-sm font-medium text-brand-600 hover:underline" href={`/dashboard/meetings/${poll.booking_id}`}>
                  Open the booked meeting →
                </Link>
              )}
            </li>
          );
        })}
        {!polls.length && <li className="card text-center text-sm text-slate-600">No polls yet.</li>}
      </ul>
    </div>
  );
}
