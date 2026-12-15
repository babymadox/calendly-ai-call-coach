'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import type { CustomQuestion, EventType, LocationType, RoutingRule } from '@/lib/types';
import CopyButton from './CopyButton';
import { slugify } from './EventTypesList';

interface Props {
  initial: EventType;
  appUrl: string;
  username: string;
  defaultBuffers: { before: number; after: number };
}

const QUESTION_TYPES: Array<{ value: CustomQuestion['type']; label: string }> = [
  { value: 'text', label: 'Short text' },
  { value: 'textarea', label: 'Long text' },
  { value: 'select', label: 'Dropdown' },
  { value: 'radio', label: 'Single choice' },
  { value: 'checkbox', label: 'Multiple choice' },
];

const hasOptions = (type: CustomQuestion['type']) => type === 'select' || type === 'radio' || type === 'checkbox';
const newId = () => `q_${Math.random().toString(36).slice(2, 10)}`;
const toIntOrNull = (value: string) => (value.trim() === '' ? null : Math.max(0, Math.floor(Number(value) || 0)));

export default function EventTypeEditor({ initial, appUrl, username, defaultBuffers }: Props) {
  const router = useRouter();
  const [form, setForm] = useState({
    title: initial.title,
    slug: initial.slug,
    description: initial.description ?? '',
    duration_minutes: initial.duration_minutes,
    location_type: initial.location_type,
    custom_location: initial.custom_location ?? '',
    buffer_before: initial.buffer_before == null ? '' : String(initial.buffer_before),
    buffer_after: initial.buffer_after == null ? '' : String(initial.buffer_after),
    min_notice_minutes: String(initial.min_notice_minutes),
    max_bookings_per_day: initial.max_bookings_per_day == null ? '' : String(initial.max_bookings_per_day),
    is_active: initial.is_active,
    call_goals: initial.call_goals ?? '',
  });
  const [mustAsk, setMustAsk] = useState<string[]>(initial.must_ask_questions ?? []);
  const [questions, setQuestions] = useState<CustomQuestion[]>(initial.custom_questions ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setSaved(false);
  };
  const patchQuestion = (index: number, patch: Partial<CustomQuestion>) => {
    setQuestions((prev) => prev.map((q, i) => (i === index ? { ...q, ...patch } : q)));
    setSaved(false);
  };
  const patchRule = (qIndex: number, rIndex: number, patch: Partial<RoutingRule>) =>
    patchQuestion(qIndex, {
      routing: (questions[qIndex].routing ?? []).map((rule, i) => (i === rIndex ? { ...rule, ...patch } : rule)),
    });

  const bookingUrl = `${appUrl}/${username}/${form.slug}`;
  const embedSnippet = `<div data-calendly-coach="${username}/${form.slug}"></div>\n<script src="${appUrl}/embed.js" async></script>`;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setSaved(false);

    const slug = slugify(form.slug);
    if (!form.title.trim() || !slug) return setError('Title and URL slug are required.');
    if (form.location_type !== 'google_meet' && !form.custom_location.trim()) {
      return setError(form.location_type === 'phone' ? 'Add the phone number or dial-in instructions.' : 'Add the meeting link.');
    }
    if (form.location_type === 'custom_link' && !/^https?:\/\//i.test(form.custom_location.trim())) {
      return setError('The meeting link must start with http:// or https://');
    }

    const cleanQuestions: CustomQuestion[] = [];
    for (const question of questions) {
      const label = question.label.trim();
      if (!label) return setError('Every intake question needs a label.');
      const options = hasOptions(question.type) ? (question.options ?? []).map((o) => o.trim()).filter(Boolean) : undefined;
      if (hasOptions(question.type) && (!options || options.length < 2)) {
        return setError(`"${label}" needs at least two options.`);
      }
      const routing = (question.routing ?? [])
        .map((rule) => ({
          equals: rule.equals.trim(),
          action: rule.action,
          message: rule.message?.trim() || undefined,
          redirect_url: rule.action === 'redirect' ? rule.redirect_url?.trim() || undefined : undefined,
        }))
        .filter((rule) => rule.equals);
      for (const rule of routing) {
        if (rule.action === 'redirect' && !/^https?:\/\//i.test(rule.redirect_url ?? '')) {
          return setError(`The redirect rule on "${label}" needs a full URL (https://…).`);
        }
      }
      const showIf =
        question.show_if?.question_id && question.show_if.equals.trim()
          ? { question_id: question.show_if.question_id, equals: question.show_if.equals.trim() }
          : null;
      cleanQuestions.push({ id: question.id, label, type: question.type, required: question.required, options, show_if: showIf, routing });
    }

    setBusy(true);
    const { error: updateError } = await createClient()
      .from('event_types')
      .update({
        title: form.title.trim(),
        slug,
        description: form.description.trim(),
        duration_minutes: form.duration_minutes,
        location_type: form.location_type,
        custom_location: form.location_type === 'google_meet' ? null : form.custom_location.trim(),
        buffer_before: toIntOrNull(form.buffer_before),
        buffer_after: toIntOrNull(form.buffer_after),
        min_notice_minutes: toIntOrNull(form.min_notice_minutes) ?? 0,
        max_bookings_per_day: toIntOrNull(form.max_bookings_per_day) || null,
        is_active: form.is_active,
        call_goals: form.call_goals.trim(),
        must_ask_questions: mustAsk.map((q) => q.trim()).filter(Boolean),
        custom_questions: cleanQuestions,
      })
      .eq('id', initial.id);
    setBusy(false);

    if (updateError) {
      return setError(updateError.code === '23505' ? 'Another event type already uses this URL slug.' : updateError.message);
    }
    setForm((prev) => ({ ...prev, slug }));
    setQuestions(cleanQuestions);
    setMustAsk((prev) => prev.map((q) => q.trim()).filter(Boolean));
    setSaved(true);
    router.refresh();
  }

  async function remove() {
    if (!window.confirm('Delete this event type? This cannot be undone.')) return;
    setBusy(true);
    const { error: deleteError } = await createClient().from('event_types').delete().eq('id', initial.id);
    setBusy(false);
    if (deleteError) {
      return setError(
        deleteError.code === '23503'
          ? 'This event type has bookings, so it cannot be deleted. Turn it off instead to stop new bookings.'
          : deleteError.message,
      );
    }
    router.push('/dashboard/event-types');
    router.refresh();
  }

  return (
    <form onSubmit={save} className="space-y-6">
      {/* ── Basics ─────────────────────────────────────────────────────── */}
      <section className="card space-y-4">
        <h2 className="section-title">Basics</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="et-title">
              Title
            </label>
            <input id="et-title" className="input" required maxLength={120} value={form.title} onChange={(e) => set('title', e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="et-slug">
              URL slug
            </label>
            <input id="et-slug" className="input" required value={form.slug} onChange={(e) => set('slug', e.target.value.toLowerCase())} />
            <p className="hint break-all">{bookingUrl}</p>
          </div>
        </div>
        <div>
          <label className="label" htmlFor="et-description">
            Description shown to invitees
          </label>
          <textarea id="et-description" className="input" rows={3} value={form.description} onChange={(e) => set('description', e.target.value)} />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="label" htmlFor="et-duration">
              Duration
            </label>
            <select id="et-duration" className="input" value={form.duration_minutes} onChange={(e) => set('duration_minutes', Number(e.target.value))}>
              {[15, 30, 45, 60].map((d) => (
                <option key={d} value={d}>
                  {d} minutes
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="et-location">
              Location
            </label>
            <select id="et-location" className="input" value={form.location_type} onChange={(e) => set('location_type', e.target.value as LocationType)}>
              <option value="google_meet">Google Meet (auto-generated)</option>
              <option value="custom_link">Custom meeting link</option>
              <option value="phone">Phone call</option>
            </select>
          </div>
          {form.location_type !== 'google_meet' && (
            <div>
              <label className="label" htmlFor="et-custom-location">
                {form.location_type === 'phone' ? 'Phone number / instructions' : 'Meeting link'}
              </label>
              <input
                id="et-custom-location"
                className="input"
                value={form.custom_location}
                placeholder={form.location_type === 'phone' ? '+1 555 010 0199' : 'https://zoom.us/j/…'}
                onChange={(e) => set('custom_location', e.target.value)}
              />
            </div>
          )}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.is_active} onChange={(e) => set('is_active', e.target.checked)} />
          Accepting bookings
        </label>
      </section>

      {/* ── Scheduling limits ─────────────────────────────────────────── */}
      <section className="card space-y-4">
        <h2 className="section-title">Scheduling limits</h2>
        <div className="grid gap-4 sm:grid-cols-4">
          <div>
            <label className="label" htmlFor="et-buffer-before">
              Buffer before (min)
            </label>
            <input id="et-buffer-before" type="number" min={0} max={240} className="input" placeholder={`Default (${defaultBuffers.before})`} value={form.buffer_before} onChange={(e) => set('buffer_before', e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="et-buffer-after">
              Buffer after (min)
            </label>
            <input id="et-buffer-after" type="number" min={0} max={240} className="input" placeholder={`Default (${defaultBuffers.after})`} value={form.buffer_after} onChange={(e) => set('buffer_after', e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="et-notice">
              Minimum notice (min)
            </label>
            <input id="et-notice" type="number" min={0} className="input" value={form.min_notice_minutes} onChange={(e) => set('min_notice_minutes', e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="et-cap">
              Max bookings per day
            </label>
            <input id="et-cap" type="number" min={1} className="input" placeholder="Unlimited" value={form.max_bookings_per_day} onChange={(e) => set('max_bookings_per_day', e.target.value)} />
          </div>
        </div>
        <p className="hint">Leave buffers empty to use your account defaults from Settings.</p>
      </section>

      {/* ── AI coach configuration ────────────────────────────────────── */}
      <section className="card space-y-4 border-brand-100">
        <div>
          <h2 className="section-title">Call goals</h2>
          <p className="hint">What does a successful call look like? The AI coach scores every recording against this.</p>
        </div>
        <textarea
          className="input"
          rows={4}
          aria-label="Call goals"
          placeholder="e.g. Qualify budget, authority and timeline. Uncover the main pain behind the inquiry. Leave with a booked demo and the decision process mapped."
          value={form.call_goals}
          onChange={(e) => set('call_goals', e.target.value)}
        />

        <div>
          <h2 className="section-title">Must-ask questions</h2>
          <p className="hint">Questions you must cover on every call. Skipped ones are flagged in the scorecard and tracked in Insights.</p>
        </div>
        <ul className="space-y-2">
          {mustAsk.map((question, index) => (
            <li key={index} className="flex gap-2">
              <input
                className="input"
                aria-label={`Must-ask question ${index + 1}`}
                value={question}
                placeholder="e.g. Who else is involved in this decision?"
                onChange={(e) => {
                  setMustAsk((prev) => prev.map((q, i) => (i === index ? e.target.value : q)));
                  setSaved(false);
                }}
              />
              <button type="button" className="btn-danger btn-sm" onClick={() => setMustAsk((prev) => prev.filter((_, i) => i !== index))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="btn btn-sm" onClick={() => setMustAsk((prev) => [...prev, ''])}>
          + Add must-ask question
        </button>
      </section>

      {/* ── Intake form ───────────────────────────────────────────────── */}
      <section className="card space-y-4">
        <div>
          <h2 className="section-title">Intake questions and routing</h2>
          <p className="hint">
            Asked on the booking page. Use conditions to show follow-up questions, and routing rules to disqualify or
            redirect invitees based on an answer.
          </p>
        </div>

        {questions.map((question, qIndex) => {
          const earlier = questions.slice(0, qIndex);
          return (
            <div key={question.id} className="space-y-3 rounded-lg border border-slate-200 p-4">
              <div className="grid gap-3 sm:grid-cols-[1fr_11rem_auto]">
                <input className="input" aria-label="Question label" placeholder="Question" value={question.label} onChange={(e) => patchQuestion(qIndex, { label: e.target.value })} />
                <select
                  className="input"
                  aria-label="Question type"
                  value={question.type}
                  onChange={(e) => {
                    const type = e.target.value as CustomQuestion['type'];
                    patchQuestion(qIndex, { type, options: hasOptions(type) ? (question.options?.length ? question.options : ['', '']) : undefined });
                  }}
                >
                  {QUESTION_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={question.required} onChange={(e) => patchQuestion(qIndex, { required: e.target.checked })} />
                  Required
                </label>
              </div>

              {hasOptions(question.type) && (
                <div>
                  <label className="label" htmlFor={`opts-${question.id}`}>
                    Options (one per line)
                  </label>
                  <textarea
                    id={`opts-${question.id}`}
                    className="input"
                    rows={3}
                    value={(question.options ?? []).join('\n')}
                    onChange={(e) => patchQuestion(qIndex, { options: e.target.value.split('\n') })}
                  />
                </div>
              )}

              {earlier.length > 0 && (
                <div className="grid items-center gap-2 text-sm sm:grid-cols-[auto_1fr_auto_1fr]">
                  <span className="text-slate-600">Only show when</span>
                  <select
                    className="input"
                    aria-label="Condition question"
                    value={question.show_if?.question_id ?? ''}
                    onChange={(e) =>
                      patchQuestion(qIndex, {
                        show_if: e.target.value ? { question_id: e.target.value, equals: question.show_if?.equals ?? '' } : null,
                      })
                    }
                  >
                    <option value="">Always show</option>
                    {earlier.map((q) => (
                      <option key={q.id} value={q.id}>
                        {q.label || 'Untitled question'}
                      </option>
                    ))}
                  </select>
                  {question.show_if?.question_id && (
                    <>
                      <span className="text-slate-600">is</span>
                      <input
                        className="input"
                        aria-label="Condition answer"
                        placeholder="Answer"
                        value={question.show_if.equals}
                        onChange={(e) => patchQuestion(qIndex, { show_if: { question_id: question.show_if!.question_id, equals: e.target.value } })}
                      />
                    </>
                  )}
                </div>
              )}

              {(question.routing ?? []).map((rule, rIndex) => (
                <div key={rIndex} className="space-y-2 rounded-md bg-slate-50 p-3 text-sm">
                  <div className="grid items-center gap-2 sm:grid-cols-[auto_1fr_auto_10rem_auto]">
                    <span className="text-slate-600">If the answer is</span>
                    <input className="input" aria-label="Rule answer" value={rule.equals} onChange={(e) => patchRule(qIndex, rIndex, { equals: e.target.value })} />
                    <span className="text-slate-600">then</span>
                    <select className="input" aria-label="Rule action" value={rule.action} onChange={(e) => patchRule(qIndex, rIndex, { action: e.target.value as RoutingRule['action'] })}>
                      <option value="disqualify">Disqualify</option>
                      <option value="redirect">Redirect</option>
                    </select>
                    <button
                      type="button"
                      className="btn-danger btn-sm"
                      onClick={() => patchQuestion(qIndex, { routing: (question.routing ?? []).filter((_, i) => i !== rIndex) })}
                    >
                      Remove
                    </button>
                  </div>
                  <input className="input" aria-label="Message shown to the invitee" placeholder="Message shown to the invitee (optional)" value={rule.message ?? ''} onChange={(e) => patchRule(qIndex, rIndex, { message: e.target.value })} />
                  {rule.action === 'redirect' && (
                    <input className="input" aria-label="Redirect URL" placeholder="https://… (another booking page or resource)" value={rule.redirect_url ?? ''} onChange={(e) => patchRule(qIndex, rIndex, { redirect_url: e.target.value })} />
                  )}
                </div>
              ))}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => patchQuestion(qIndex, { routing: [...(question.routing ?? []), { equals: '', action: 'disqualify' }] })}
                >
                  + Routing rule
                </button>
                <button
                  type="button"
                  className="btn-danger btn-sm"
                  onClick={() => {
                    setQuestions((prev) =>
                      prev
                        .filter((_, i) => i !== qIndex)
                        .map((q) => (q.show_if?.question_id === question.id ? { ...q, show_if: null } : q)),
                    );
                    setSaved(false);
                  }}
                >
                  Delete question
                </button>
              </div>
            </div>
          );
        })}

        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setQuestions((prev) => [...prev, { id: newId(), label: '', type: 'text', required: false, routing: [], show_if: null }])}
        >
          + Add intake question
        </button>
      </section>

      {/* ── Share ─────────────────────────────────────────────────────── */}
      <section className="card space-y-3">
        <h2 className="section-title">Share and embed</h2>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <a className="break-all text-brand-600 hover:underline" href={bookingUrl} target="_blank">
            {bookingUrl}
          </a>
          <CopyButton text={bookingUrl} label="Copy link" />
        </div>
        <pre className="overflow-x-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-100">{embedSnippet}</pre>
        <CopyButton text={embedSnippet} label="Copy embed snippet" />
      </section>

      {error && <p className="alert-error">{error}</p>}
      {saved && <p className="alert-ok">Saved.</p>}
      <div className="flex items-center justify-between">
        <button type="button" className="btn-danger" onClick={remove} disabled={busy}>
          Delete event type
        </button>
        <button className="btn-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save changes'}
        </button>
      </div>
    </form>
  );
}
