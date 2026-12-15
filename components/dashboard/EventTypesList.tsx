'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import type { EventType } from '@/lib/types';
import CopyButton from './CopyButton';

export const slugify = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

export default function EventTypesList({ initial, hostId, baseUrl }: { initial: EventType[]; hostId: string; baseUrl: string }) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [title, setTitle] = useState('');
  const [duration, setDuration] = useState(30);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    const slug = slugify(title);
    if (!slug) {
      setError('Give the event type a title with letters or numbers.');
      return;
    }
    setBusy(true);
    setError(null);
    const { data, error: insertError } = await createClient()
      .from('event_types')
      .insert({ host_id: hostId, title: title.trim(), slug, duration_minutes: duration })
      .select('*')
      .single();
    setBusy(false);
    if (insertError) {
      setError(insertError.code === '23505' ? 'You already have an event type with this URL. Pick another title.' : insertError.message);
      return;
    }
    router.push(`/dashboard/event-types/${data.id}`);
  }

  async function toggle(item: EventType) {
    const next = !item.is_active;
    setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, is_active: next } : i)));
    const { error: updateError } = await createClient().from('event_types').update({ is_active: next }).eq('id', item.id);
    if (updateError) {
      setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, is_active: !next } : i)));
      setError(updateError.message);
    }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={create} className="card flex flex-wrap items-end gap-3">
        <div className="min-w-[14rem] flex-1">
          <label className="label" htmlFor="new-title">
            New event type
          </label>
          <input id="new-title" className="input" placeholder="e.g. Discovery Call" required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="new-duration">
            Duration
          </label>
          <select id="new-duration" className="input" value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
            {[15, 30, 45, 60].map((d) => (
              <option key={d} value={d}>
                {d} min
              </option>
            ))}
          </select>
        </div>
        <button className="btn-primary" disabled={busy}>
          {busy ? 'Creating…' : 'Create'}
        </button>
      </form>
      {error && <p className="alert-error">{error}</p>}

      <ul className="grid gap-4 lg:grid-cols-2">
        {items.map((item) => (
          <li key={item.id} className={`card ${item.is_active ? '' : 'opacity-70'}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Link href={`/dashboard/event-types/${item.id}`} className="font-semibold hover:underline">
                  {item.title}
                </Link>
                <div className="text-sm text-slate-500">
                  {item.duration_minutes} min · {item.must_ask_questions?.length ?? 0} must-ask · {item.custom_questions?.length ?? 0} intake
                </div>
              </div>
              <label className="flex shrink-0 items-center gap-2 text-xs text-slate-600">
                <input type="checkbox" checked={item.is_active} onChange={() => toggle(item)} />
                Active
              </label>
            </div>
            <p className="mt-2 line-clamp-2 text-sm text-slate-600">
              {item.call_goals ? `Goal: ${item.call_goals}` : 'No call goals yet — add them so the AI coach has something to score against.'}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Link href={`/dashboard/event-types/${item.id}`} className="btn btn-sm">
                Edit
              </Link>
              <CopyButton text={`${baseUrl}/${item.slug}`} label="Copy link" />
              <a className="text-xs text-brand-600 hover:underline" href={`${baseUrl}/${item.slug}`} target="_blank">
                /{item.slug}
              </a>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
