'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { evaluateRouting, isQuestionVisible, missingRequired, type Answers } from '@/lib/scheduling/routing';
import { formatRange, isValidTimeZone } from '@/lib/scheduling/timezone';
import type { CustomQuestion, LocationType } from '@/lib/types';
import SlotPicker from './SlotPicker';

export interface PublicEventType {
  id: string;
  title: string;
  description: string;
  duration_minutes: number;
  location_type: LocationType;
  custom_questions: CustomQuestion[];
}

interface Props {
  eventType: PublicEventType;
  hostName: string;
  hostTimezone: string;
  /** Chrome-free mode for the embeddable widget. */
  embed?: boolean;
}

interface Confirmed {
  start_time_utc: string;
  end_time_utc: string;
  location: string;
  action_token: string;
  invitee_email: string;
}

const LOCATION_LABEL: Record<LocationType, string> = {
  google_meet: 'Google Meet',
  custom_link: 'Online meeting',
  phone: 'Phone call',
};

export default function BookingFlow({ eventType, hostName, hostTimezone, embed = false }: Props) {
  const [timezone, setTimezone] = useState(hostTimezone);
  const [slot, setSlot] = useState<string | null>(null);
  const [step, setStep] = useState<'pick' | 'details' | 'done'>('pick');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [answers, setAnswers] = useState<Answers>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<Confirmed | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // Auto-detect the invitee's timezone after hydration.
  useEffect(() => {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (isValidTimeZone(detected)) setTimezone(detected);
  }, []);

  // Embedded: report height to embed.js so the iframe can size itself.
  useEffect(() => {
    if (!embed || !rootRef.current || window.parent === window) return;
    const post = () =>
      window.parent.postMessage({ type: 'calendly-coach:resize', height: document.documentElement.scrollHeight }, '*');
    const observer = new ResizeObserver(post);
    observer.observe(rootRef.current);
    post();
    return () => observer.disconnect();
  }, [embed]);

  const questions = eventType.custom_questions ?? [];
  const routing = useMemo(() => evaluateRouting(questions, answers), [questions, answers]);
  const end = slot ? new Date(Date.parse(slot) + eventType.duration_minutes * 60_000).toISOString() : null;

  function setAnswer(id: string, value: string) {
    setAnswers((prev) => ({ ...prev, [id]: value }));
  }

  function toggleCheckbox(id: string, option: string) {
    const current = (answers[id] ?? '').split(',').map((v) => v.trim()).filter(Boolean);
    const next = current.includes(option) ? current.filter((v) => v !== option) : [...current, option];
    setAnswer(id, next.join(', '));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!slot || routing.action !== 'proceed') return;
    const missing = missingRequired(questions, answers);
    if (missing.length) {
      setError(`Please answer: ${missing.join(', ')}`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/public/bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event_type_id: eventType.id, start: slot, name, email, timezone, answers }),
      });
      const body = await res.json();
      if (!res.ok) {
        setError(body.error?.message ?? 'Could not complete the booking.');
        if (body.error?.code === 'slot_unavailable') {
          setSlot(null);
          setStep('pick');
        }
        return;
      }
      setConfirmed(body.booking);
      setStep('done');
      if (embed && window.parent !== window) {
        window.parent.postMessage(
          { type: 'calendly-coach:booked', booking: { id: body.booking.id, start_time_utc: body.booking.start_time_utc } },
          '*',
        );
      }
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={rootRef} className={embed ? 'p-4' : ''}>
      <div className="card mx-auto max-w-3xl">
        <header className="border-b border-slate-200 pb-4">
          <div className="text-sm text-slate-500">{hostName}</div>
          <h1 className="text-xl font-semibold">{eventType.title}</h1>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-600">
            <span>{eventType.duration_minutes} min</span>
            <span>{LOCATION_LABEL[eventType.location_type]}</span>
          </div>
          {eventType.description && <p className="mt-3 whitespace-pre-line text-sm text-slate-600">{eventType.description}</p>}
        </header>

        {step === 'pick' && (
          <div className="pt-5">
            {error && <p className="alert-error mb-4">{error}</p>}
            <SlotPicker
              eventTypeId={eventType.id}
              timezone={timezone}
              onTimezoneChange={setTimezone}
              selected={slot}
              onSelect={(value) => {
                setSlot(value);
                setError(null);
              }}
            />
            <div className="mt-5 flex items-center justify-between gap-3 border-t border-slate-200 pt-4">
              <p className="text-sm text-slate-600">{slot && end ? formatRange(slot, end, timezone) : 'Pick a day and time.'}</p>
              <button type="button" className="btn-primary" disabled={!slot} onClick={() => setStep('details')}>
                Continue
              </button>
            </div>
          </div>
        )}

        {step === 'details' && slot && end && (
          <form onSubmit={submit} className="space-y-4 pt-5">
            <div className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2 text-sm">
              <span>{formatRange(slot, end, timezone)}</span>
              <button type="button" className="font-medium text-brand-600 hover:underline" onClick={() => setStep('pick')}>
                Change
              </button>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="invitee-name">
                  Your name
                </label>
                <input id="invitee-name" className="input" required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
              </div>
              <div>
                <label className="label" htmlFor="invitee-email">
                  Email
                </label>
                <input id="invitee-email" type="email" className="input" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
              </div>
            </div>

            {questions
              .filter((question) => isQuestionVisible(question, answers))
              .map((question) => {
                const id = `q-${question.id}`;
                const value = answers[question.id] ?? '';
                return (
                  <div key={question.id}>
                    <label className="label" htmlFor={id}>
                      {question.label}
                      {question.required && <span className="text-red-600"> *</span>}
                    </label>
                    {question.type === 'text' && (
                      <input id={id} className="input" value={value} required={question.required} onChange={(e) => setAnswer(question.id, e.target.value)} />
                    )}
                    {question.type === 'textarea' && (
                      <textarea id={id} className="input" rows={3} value={value} required={question.required} onChange={(e) => setAnswer(question.id, e.target.value)} />
                    )}
                    {question.type === 'select' && (
                      <select id={id} className="input" value={value} required={question.required} onChange={(e) => setAnswer(question.id, e.target.value)}>
                        <option value="">Select…</option>
                        {(question.options ?? []).map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </select>
                    )}
                    {(question.type === 'radio' || question.type === 'checkbox') && (
                      <div id={id} role="group" className="space-y-1.5">
                        {(question.options ?? []).map((option) => (
                          <label key={option} className="flex items-center gap-2 text-sm text-slate-700">
                            <input
                              type={question.type}
                              name={id}
                              checked={
                                question.type === 'radio'
                                  ? value === option
                                  : value.split(',').map((v) => v.trim()).includes(option)
                              }
                              onChange={() =>
                                question.type === 'radio' ? setAnswer(question.id, option) : toggleCheckbox(question.id, option)
                              }
                            />
                            {option}
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}

            {routing.action === 'disqualify' && <p className="alert-warn">{routing.message}</p>}
            {routing.action === 'redirect' && (
              <p className="alert-warn">
                {routing.message}{' '}
                <a className="font-medium underline" href={routing.redirect_url} target={embed ? '_blank' : undefined} rel="noreferrer">
                  Continue →
                </a>
              </p>
            )}
            {error && <p className="alert-error">{error}</p>}

            <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
              <button type="button" className="btn" onClick={() => setStep('pick')}>
                Back
              </button>
              <button className="btn-primary" disabled={busy || routing.action !== 'proceed'}>
                {busy ? 'Booking…' : 'Confirm booking'}
              </button>
            </div>
          </form>
        )}

        {step === 'done' && confirmed && (
          <div className="pt-5">
            <h2 className="text-lg font-semibold text-emerald-700">You are booked.</h2>
            <p className="mt-1 text-sm text-slate-600">
              A confirmation with a calendar invite is on its way to {confirmed.invitee_email}.
            </p>
            <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-[6rem_1fr]">
              <dt className="text-slate-500">When</dt>
              <dd>{formatRange(confirmed.start_time_utc, confirmed.end_time_utc, timezone)}</dd>
              <dt className="text-slate-500">Where</dt>
              <dd className="break-words">
                {/^https?:\/\//.test(confirmed.location) ? (
                  <a className="text-brand-600 underline" href={confirmed.location} target="_blank" rel="noreferrer">
                    {confirmed.location}
                  </a>
                ) : (
                  confirmed.location
                )}
              </dd>
            </dl>
            <a className="btn mt-5" href={`/booking/${confirmed.action_token}`} target={embed ? '_blank' : undefined} rel="noreferrer">
              Reschedule or cancel
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
