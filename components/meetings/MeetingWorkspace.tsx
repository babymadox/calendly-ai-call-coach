'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { scoreTone } from '@/components/dashboard/ui';
import { createClient } from '@/lib/supabase/client';
import type { MeetingArtifact, ProcessingStatus } from '@/lib/types';
import CallRecorder from './CallRecorder';

interface Props {
  bookingId: string;
  inviteeEmail: string;
  googleConnected: boolean;
  cancelled: boolean;
  initialArtifact: MeetingArtifact | null;
}

const IN_PROGRESS: ProcessingStatus[] = ['pending', 'uploading', 'transcribing', 'analyzing'];
const STEPS: Array<{ label: string; statuses: ProcessingStatus[] }> = [
  { label: 'Uploading to Drive', statuses: ['uploading', 'pending'] },
  { label: 'Transcribing', statuses: ['transcribing'] },
  { label: 'Coaching', statuses: ['analyzing'] },
];

function Pipeline({ status }: { status: ProcessingStatus }) {
  const activeIndex = status === 'completed' ? STEPS.length : STEPS.findIndex((step) => step.statuses.includes(status));
  return (
    <ol className="flex flex-wrap items-center gap-2 text-sm" aria-label="Analysis progress">
      {STEPS.map((step, index) => {
        const done = activeIndex > index;
        const active = activeIndex === index;
        return (
          <li key={step.label} className="flex items-center gap-2">
            <span
              className={`badge ${
                done
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : active
                    ? 'border-sky-300 bg-sky-50 text-sky-800'
                    : 'border-slate-200 bg-white text-slate-400'
              }`}
            >
              {done ? '✓ ' : active ? '● ' : ''}
              {step.label}
              {active && status !== 'failed' ? '…' : ''}
            </span>
            {index < STEPS.length - 1 && (
              <span aria-hidden className="text-slate-300">
                →
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function DiagnosticCard({ title, tone, items, ordered = false }: { title: string; tone: string; items: string[]; ordered?: boolean }) {
  const List = ordered ? 'ol' : 'ul';
  return (
    <section className={`rounded-xl border p-5 ${tone}`}>
      <h3 className="font-semibold">{title}</h3>
      {items.length ? (
        <List className={`mt-2 space-y-2 pl-5 text-sm ${ordered ? 'list-decimal' : 'list-disc'}`}>
          {items.map((item, index) => (
            <li key={index}>{item}</li>
          ))}
        </List>
      ) : (
        <p className="mt-2 text-sm opacity-70">Nothing flagged.</p>
      )}
    </section>
  );
}

/** Searchable transcript with match highlighting. */
function TranscriptViewer({ text }: { text: string }) {
  const [query, setQuery] = useState('');
  const lines = useMemo(() => text.split(/\r?\n/).filter((line) => line.trim()), [text]);
  const needle = query.trim().toLowerCase();
  const visible = needle ? lines.filter((line) => line.toLowerCase().includes(needle)) : lines;

  function highlight(line: string) {
    if (!needle) return line;
    const parts: React.ReactNode[] = [];
    const lower = line.toLowerCase();
    let cursor = 0;
    for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, cursor)) {
      if (at > cursor) parts.push(line.slice(cursor, at));
      parts.push(
        <mark key={at} className="rounded bg-yellow-200 px-0.5">
          {line.slice(at, at + needle.length)}
        </mark>,
      );
      cursor = at + needle.length;
    }
    parts.push(line.slice(cursor));
    return parts;
  }

  return (
    <section className="card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="section-title">Transcript</h2>
        <div className="flex items-center gap-2">
          <input
            type="search"
            className="input w-56"
            placeholder="Search transcript…"
            aria-label="Search transcript"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {needle && (
            <span className="whitespace-nowrap text-xs text-slate-500" aria-live="polite">
              {visible.length} line{visible.length === 1 ? '' : 's'}
            </span>
          )}
        </div>
      </div>
      <div className="mt-3 max-h-[28rem] space-y-2 overflow-auto rounded-lg bg-slate-50 p-4 text-sm leading-relaxed">
        {visible.map((line, index) => (
          <p key={index}>{highlight(line)}</p>
        ))}
        {!visible.length && <p className="text-slate-500">No lines match “{query}”.</p>}
      </div>
    </section>
  );
}

function FollowUpComposer({ bookingId, inviteeEmail, artifact, googleConnected }: { bookingId: string; inviteeEmail: string; artifact: MeetingArtifact; googleConnected: boolean }) {
  const [subject, setSubject] = useState(artifact.draft_followup_subject ?? '');
  const [body, setBody] = useState(artifact.draft_followup_body ?? '');
  const [sentAt, setSentAt] = useState(artifact.followup_sent_at);
  const [busy, setBusy] = useState<'save' | 'send' | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  async function saveDraft() {
    setBusy('save');
    setMessage(null);
    const { error } = await createClient()
      .from('meeting_artifacts')
      .update({ draft_followup_subject: subject, draft_followup_body: body })
      .eq('id', artifact.id);
    setBusy(null);
    setMessage(error ? { kind: 'error', text: error.message } : { kind: 'ok', text: 'Draft saved.' });
  }

  async function send() {
    if (sentAt && !window.confirm('This follow-up was already sent. Send it again?')) return;
    setBusy('send');
    setMessage(null);
    try {
      const res = await fetch('/api/meetings/send-followup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ booking_id: bookingId, subject, body }),
      });
      const data = await res.json();
      if (!res.ok) setMessage({ kind: 'error', text: data.error ?? 'Could not send the email.' });
      else {
        setSentAt(data.sent_at);
        setMessage({ kind: 'ok', text: `Sent to ${data.to}.` });
      }
    } catch {
      setMessage({ kind: 'error', text: 'Network error.' });
    }
    setBusy(null);
  }

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="section-title">Follow-up email</h2>
        <span className="text-xs text-slate-500">
          To {inviteeEmail}
          {sentAt ? ` · sent ${new Date(sentAt).toLocaleString()}` : ''}
        </span>
      </div>
      <div>
        <label className="label" htmlFor="fu-subject">
          Subject
        </label>
        <input id="fu-subject" className="input" value={subject} onChange={(e) => setSubject(e.target.value)} />
      </div>
      <div>
        <label className="label" htmlFor="fu-body">
          Message
        </label>
        <textarea id="fu-body" className="input font-sans" rows={12} value={body} onChange={(e) => setBody(e.target.value)} />
      </div>
      {message && <p className={message.kind === 'ok' ? 'alert-ok' : 'alert-error'}>{message.text}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn" onClick={saveDraft} disabled={busy !== null}>
          {busy === 'save' ? 'Saving…' : 'Save draft'}
        </button>
        <button type="button" className="btn-primary" onClick={send} disabled={busy !== null || !googleConnected || !subject.trim() || !body.trim()}>
          {busy === 'send' ? 'Sending…' : 'Send via Gmail'}
        </button>
      </div>
    </section>
  );
}

export default function MeetingWorkspace({ bookingId, inviteeEmail, googleConnected, cancelled, initialArtifact }: Props) {
  const [artifact, setArtifact] = useState<MeetingArtifact | null>(initialArtifact);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  // Hidden when the linked Drive file is a transcript rather than audio.
  const [audioOk, setAudioOk] = useState(true);
  const supabaseRef = useRef(createClient());

  const refresh = useCallback(async () => {
    const { data } = await supabaseRef.current.from('meeting_artifacts').select('*').eq('booking_id', bookingId).maybeSingle();
    if (data) {
      setArtifact((prev) => {
        if (prev?.drive_file_id !== data.drive_file_id) setAudioOk(true);
        return data as MeetingArtifact;
      });
    }
    return data as MeetingArtifact | null;
  }, [bookingId]);

  // Live pipeline status: poll while the artifact is moving through the pipeline.
  const status = artifact?.processing_status;
  const inProgress = !!status && IN_PROGRESS.includes(status);
  useEffect(() => {
    if (!inProgress && !retrying) return;
    const timer = setInterval(refresh, 4000);
    return () => clearInterval(timer);
  }, [inProgress, retrying, refresh]);

  async function rerun(retranscribe: boolean) {
    setRetrying(true);
    setRetryError(null);
    try {
      const res = await fetch('/api/meetings/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ booking_id: bookingId, retranscribe }),
      });
      if (!res.ok && res.status !== 409) {
        const data = await res.json().catch(() => ({}));
        setRetryError(data.error ?? 'The analysis failed.');
      }
    } catch {
      // A dropped connection does not stop the server-side run; polling picks up the result.
    }
    await refresh();
    setRetrying(false);
  }

  // "Queued" for a while usually means the background trigger was lost — let the host nudge it.
  const stuck =
    !!artifact && inProgress && Date.now() - Date.parse(artifact.updated_at) > 7 * 60_000 && (!!artifact.drive_file_id || !!artifact.transcript_text);
  const completed = status === 'completed' && artifact;
  const isAudio = !!artifact?.drive_file_id && artifact.source_type !== 'api_ingest';
  const skipped = (artifact?.must_ask_coverage ?? []).filter((item) => !item.asked);

  return (
    <div className="space-y-6">
      {!cancelled && <CallRecorder bookingId={bookingId} googleConnected={googleConnected} onUploaded={refresh} />}

      {artifact && (
        <section className="card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="section-title">Recording and analysis</h2>
            {artifact.drive_web_view_link && (
              <a className="btn btn-sm" href={artifact.drive_web_view_link} target="_blank" rel="noreferrer">
                Open in Google Drive
              </a>
            )}
          </div>

          {status === 'failed' ? (
            <div className="alert-error">
              <p className="font-medium">Analysis failed</p>
              <p>{artifact.error_message ?? 'Unknown error.'}</p>
            </div>
          ) : (
            <Pipeline status={status!} />
          )}

          {isAudio && audioOk && status !== 'uploading' && (
            // eslint-disable-next-line jsx-a11y/media-has-caption
            <audio controls preload="metadata" className="w-full" src={`/api/meetings/audio/${bookingId}?v=${artifact.drive_file_id}`} onError={() => setAudioOk(false)}>
              Your browser does not support audio playback.
            </audio>
          )}

          {retryError && <p className="alert-error">{retryError}</p>}
          {(status === 'failed' || status === 'completed' || stuck) && (
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="btn btn-sm" onClick={() => rerun(false)} disabled={retrying}>
                {retrying ? 'Running…' : status === 'completed' ? 'Re-run coaching' : 'Retry analysis'}
              </button>
              {artifact.drive_file_id && artifact.transcript_text && (
                <button type="button" className="btn btn-sm" onClick={() => rerun(true)} disabled={retrying}>
                  Re-transcribe and re-run
                </button>
              )}
              {artifact.ai_model_used && <span className="text-xs text-slate-500">Model: {artifact.ai_model_used}</span>}
            </div>
          )}
          {inProgress && !stuck && (
            <p className="hint">This usually takes one to three minutes for a long call. You can leave this page; the analysis keeps running.</p>
          )}
        </section>
      )}

      {completed && (
        <>
          <section className="card">
            <div className="flex flex-wrap items-start gap-5">
              <div className={`flex h-24 w-24 shrink-0 flex-col items-center justify-center rounded-2xl border ${scoreTone(completed.goal_achievement_score)}`}>
                <span className="text-3xl font-bold tabular-nums">{completed.goal_achievement_score}</span>
                <span className="text-[11px] uppercase tracking-wide">Goal score</span>
              </div>
              <div className="min-w-0 flex-1">
                <span className={`badge ${scoreTone(completed.goal_achievement_score)}`}>{completed.goal_verdict}</span>
                <h2 className="section-title mt-2">Executive summary</h2>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-700">
                  {completed.executive_summary.map((item, index) => (
                    <li key={index}>{item}</li>
                  ))}
                </ul>
              </div>
            </div>

            {completed.must_ask_coverage.length > 0 && (
              <div className="mt-5 border-t border-slate-200 pt-4">
                <h3 className="text-sm font-semibold">
                  Must-ask questions · {completed.must_ask_coverage.length - skipped.length}/{completed.must_ask_coverage.length} covered
                </h3>
                <ul className="mt-2 space-y-2 text-sm">
                  {completed.must_ask_coverage.map((item, index) => (
                    <li key={index} className="flex gap-2">
                      <span className={`badge h-fit shrink-0 ${item.asked ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-800'}`}>
                        {item.asked ? 'Asked' : 'Skipped'}
                      </span>
                      <span>
                        <span className="font-medium">{item.question}</span>
                        {item.evidence && <span className="block text-slate-600">{item.evidence}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            <DiagnosticCard title="What went well" tone="border-emerald-200 bg-emerald-50 text-emerald-950" items={completed.what_went_well} />
            <DiagnosticCard title="Where you went wrong" tone="border-red-200 bg-red-50 text-red-950" items={completed.where_you_went_wrong} />
            <DiagnosticCard title="What to ask more" tone="border-amber-200 bg-amber-50 text-amber-950" items={completed.what_to_ask_more} />
            <DiagnosticCard title="How to make it better" tone="border-sky-200 bg-sky-50 text-sky-950" items={completed.how_to_make_it_better} />
          </div>

          <section className="rounded-xl border border-violet-200 bg-violet-50 p-5 text-violet-950">
            <h3 className="font-semibold">Next-step action plan</h3>
            {completed.next_call_action_plan.length ? (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide opacity-70">
                    <tr>
                      <th className="py-1 pr-3 font-medium">#</th>
                      <th className="py-1 pr-3 font-medium">Action</th>
                      <th className="py-1 pr-3 font-medium">Owner</th>
                      <th className="py-1 font-medium">Deadline</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-violet-200">
                    {completed.next_call_action_plan.map((step) => (
                      <tr key={step.priority}>
                        <td className="py-2 pr-3 align-top font-semibold tabular-nums">{step.priority}</td>
                        <td className="py-2 pr-3 align-top">{step.action}</td>
                        <td className="whitespace-nowrap py-2 pr-3 align-top">{step.owner}</td>
                        <td className="whitespace-nowrap py-2 align-top">{step.timeline}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="mt-2 text-sm opacity-70">No plan generated.</p>
            )}
          </section>

          <FollowUpComposer bookingId={bookingId} inviteeEmail={inviteeEmail} artifact={completed} googleConnected={googleConnected} />
        </>
      )}

      {artifact?.transcript_text && <TranscriptViewer text={artifact.transcript_text} />}
    </div>
  );
}
