'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { formatRange, isValidTimeZone } from '@/lib/scheduling/timezone';
import type { BookingStatus } from '@/lib/types';
import SlotPicker from './SlotPicker';

interface Props {
  token: string;
  booking: {
    status: BookingStatus;
    start_time_utc: string;
    end_time_utc: string;
    invitee_name: string;
    invitee_timezone: string;
    cancellation_reason: string | null;
    location: string;
  };
  eventType: { id: string; title: string; duration_minutes: number };
  hostName: string;
}

export default function ManageBooking({ token, booking, eventType, hostName }: Props) {
  const router = useRouter();
  const [timezone, setTimezone] = useState(booking.invitee_timezone);
  const [mode, setMode] = useState<'view' | 'reschedule' | 'cancel'>('view');
  const [slot, setSlot] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (isValidTimeZone(detected)) setTimezone(detected);
  }, []);

  const active = booking.status === 'confirmed' || booking.status === 'rescheduled';
  const upcoming = Date.parse(booking.start_time_utc) > Date.now();
  const canModify = active && upcoming;

  async function call(action: 'reschedule' | 'cancel', payload: Record<string, unknown>, success: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/public/bookings/${token}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = await res.json();
      if (!res.ok) {
        setError(body.error?.message ?? 'Something went wrong.');
        return;
      }
      setNotice(success);
      setMode('view');
      setSlot(null);
      router.refresh();
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const statusBadge: Record<BookingStatus, string> = {
    confirmed: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    rescheduled: 'border-sky-200 bg-sky-50 text-sky-800',
    cancelled: 'border-red-200 bg-red-50 text-red-800',
    completed: 'border-slate-200 bg-slate-100 text-slate-700',
  };

  return (
    <div className="card mx-auto max-w-3xl">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-sm text-slate-500">{hostName}</div>
          <h1 className="text-xl font-semibold">{eventType.title}</h1>
        </div>
        <span className={`badge capitalize ${statusBadge[booking.status]}`}>{booking.status}</span>
      </div>

      <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-[6rem_1fr]">
        <dt className="text-slate-500">When</dt>
        <dd className={booking.status === 'cancelled' ? 'line-through' : ''}>
          {formatRange(booking.start_time_utc, booking.end_time_utc, timezone)}
        </dd>
        <dt className="text-slate-500">Where</dt>
        <dd className="break-words">{booking.location}</dd>
        <dt className="text-slate-500">Invitee</dt>
        <dd>{booking.invitee_name}</dd>
        {booking.status === 'cancelled' && booking.cancellation_reason && (
          <>
            <dt className="text-slate-500">Reason</dt>
            <dd>{booking.cancellation_reason}</dd>
          </>
        )}
      </dl>

      {notice && <p className="alert-ok mt-4">{notice}</p>}
      {error && <p className="alert-error mt-4">{error}</p>}

      {!canModify && (
        <p className="mt-5 text-sm text-slate-600">
          {booking.status === 'cancelled'
            ? 'This meeting was cancelled.'
            : 'This meeting has already taken place and can no longer be changed.'}
        </p>
      )}

      {canModify && mode === 'view' && (
        <div className="mt-5 flex gap-2 border-t border-slate-200 pt-4">
          <button className="btn-primary" onClick={() => setMode('reschedule')}>
            Reschedule
          </button>
          <button className="btn-danger" onClick={() => setMode('cancel')}>
            Cancel meeting
          </button>
        </div>
      )}

      {canModify && mode === 'reschedule' && (
        <div className="mt-5 border-t border-slate-200 pt-4">
          <h2 className="section-title mb-3">Pick a new time</h2>
          <SlotPicker
            eventTypeId={eventType.id}
            timezone={timezone}
            onTimezoneChange={setTimezone}
            selected={slot}
            onSelect={setSlot}
            rescheduleToken={token}
          />
          <div className="mt-4 flex justify-end gap-2">
            <button className="btn" onClick={() => setMode('view')} disabled={busy}>
              Keep current time
            </button>
            <button
              className="btn-primary"
              disabled={!slot || busy}
              onClick={() => call('reschedule', { start: slot }, 'Your meeting was rescheduled. A new invite is on its way.')}
            >
              {busy ? 'Rescheduling…' : 'Confirm new time'}
            </button>
          </div>
        </div>
      )}

      {canModify && mode === 'cancel' && (
        <form
          className="mt-5 border-t border-slate-200 pt-4"
          onSubmit={(event) => {
            event.preventDefault();
            call('cancel', { reason }, 'Your meeting was cancelled and the host has been notified.');
          }}
        >
          <label className="label" htmlFor="cancel-reason">
            Reason for cancelling
          </label>
          <textarea
            id="cancel-reason"
            className="input"
            rows={3}
            required
            maxLength={2000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Let the host know why you can't make it"
          />
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" className="btn" onClick={() => setMode('view')} disabled={busy}>
              Keep meeting
            </button>
            <button className="btn-danger" disabled={busy}>
              {busy ? 'Cancelling…' : 'Cancel meeting'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
