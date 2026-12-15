'use client';

import { useMemo, useState } from 'react';
import CopyButton from './CopyButton';

interface Field {
  name: string;
  in: 'path' | 'query';
  required?: boolean;
  placeholder?: string;
  description: string;
}

interface Endpoint {
  id: string;
  method: 'GET' | 'POST';
  path: string;
  summary: string;
  description: string;
  fields: Field[];
  body?: string;
  responseExample: string;
}

interface Props {
  baseUrl: string;
  timezone: string;
  sampleEventTypeId: string;
  sampleBookingId: string;
}

const pretty = (value: unknown) => JSON.stringify(value, null, 2);

function buildEndpoints({ timezone, sampleEventTypeId }: Props): Endpoint[] {
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const eventTypeId = sampleEventTypeId || '<event_type_id>';
  return [
    {
      id: 'list-event-types',
      method: 'GET',
      path: '/api/v1/event-types',
      summary: 'List event types',
      description: 'Active event types with their call goals, must-ask questions and intake form schema.',
      fields: [],
      responseExample: pretty({
        data: [
          {
            id: 'uuid',
            title: 'Discovery Call',
            slug: 'discovery-call',
            duration_minutes: 30,
            location_type: 'google_meet',
            call_goals: 'Qualify budget, authority and timeline…',
            must_ask_questions: ['Who else is involved in this decision?'],
            custom_questions: [{ id: 'q_ab12', label: 'Company size', type: 'select', required: true, options: ['1-10', '11-50'] }],
            booking_url: 'https://…/yourname/discovery-call',
          },
        ],
      }),
    },
    {
      id: 'availability',
      method: 'GET',
      path: '/api/v1/availability',
      summary: 'Get available slots',
      description: 'Live slots for one day: weekly hours and overrides, minus bookings (with buffers), minus Google Calendar busy time.',
      fields: [
        { name: 'event_type_id', in: 'query', required: true, placeholder: eventTypeId, description: 'Event type UUID' },
        { name: 'date', in: 'query', required: true, placeholder: tomorrow, description: 'Day to check, YYYY-MM-DD' },
        { name: 'timezone', in: 'query', placeholder: timezone, description: 'IANA zone the date is interpreted in (default: your timezone)' },
      ],
      responseExample: pretty({
        event_type_id: 'uuid',
        date: tomorrow,
        timezone,
        duration_minutes: 30,
        slots: [{ start: `${tomorrow}T14:00:00.000Z`, end: `${tomorrow}T14:30:00.000Z` }],
      }),
    },
    {
      id: 'create-booking',
      method: 'POST',
      path: '/api/v1/bookings',
      summary: 'Create a booking',
      description:
        'Books a slot returned by the availability endpoint. Creates the Google Calendar event and Meet link, emails the .ics confirmation and fires booking.created. Returns 409 slot_unavailable if the time was taken.',
      fields: [],
      body: pretty({
        event_type_id: eventTypeId,
        start: `${tomorrow}T14:00:00.000Z`,
        invitee: { name: 'Dana Whitfield', email: 'dana@example.com', timezone },
        intake_answers: {},
      }),
      responseExample: pretty({
        data: {
          id: 'uuid',
          status: 'confirmed',
          start_time_utc: `${tomorrow}T14:00:00.000Z`,
          end_time_utc: `${tomorrow}T14:30:00.000Z`,
          meet_link: 'https://meet.google.com/abc-defg-hij',
          manage_url: 'https://…/booking/<action_token>',
          meeting_artifact: null,
        },
      }),
    },
    {
      id: 'list-bookings',
      method: 'GET',
      path: '/api/v1/bookings',
      summary: 'List bookings',
      description: 'Newest first, each with its AI Call Coach scorecard and Drive link when available.',
      fields: [
        { name: 'status', in: 'query', placeholder: 'completed', description: 'confirmed | rescheduled | cancelled | completed' },
        { name: 'event_type_id', in: 'query', description: 'Filter by event type' },
        { name: 'from', in: 'query', placeholder: `${tomorrow}T00:00:00Z`, description: 'Start time ≥ (ISO 8601)' },
        { name: 'to', in: 'query', description: 'Start time ≤ (ISO 8601)' },
        { name: 'limit', in: 'query', placeholder: '25', description: '1–100 (default 25)' },
        { name: 'offset', in: 'query', placeholder: '0', description: 'Pagination offset' },
      ],
      responseExample: pretty({
        data: [
          {
            id: 'uuid',
            status: 'completed',
            invitee_name: 'Dana Whitfield',
            meeting_artifact: {
              processing_status: 'completed',
              drive_web_view_link: 'https://drive.google.com/file/d/…/view',
              goal_achievement_score: 72,
              goal_verdict: 'Partially Achieved',
              where_you_went_wrong: ['You never asked who signs off…'],
              next_call_action_plan: [{ priority: 1, action: 'Send pricing one-pager', owner: 'Host', timeline: 'Within 24 hours' }],
            },
          },
        ],
        pagination: { total: 1, limit: 25, offset: 0 },
      }),
    },
    {
      id: 'get-booking',
      method: 'GET',
      path: '/api/v1/bookings/{id}',
      summary: 'Get one booking',
      description: 'A single booking with the full scorecard. Add include=transcript to also return the transcript text.',
      fields: [
        { name: 'id', in: 'path', required: true, description: 'Booking UUID' },
        { name: 'include', in: 'query', placeholder: 'transcript', description: 'Set to "transcript" to include transcript_text' },
      ],
      responseExample: pretty({ data: { id: 'uuid', status: 'completed', meeting_artifact: { goal_achievement_score: 72, transcript_text: '[00:00] Host: …' } } }),
    },
    {
      id: 'analyze-booking',
      method: 'POST',
      path: '/api/v1/bookings/{id}/analyze',
      summary: 'Analyze a call',
      description:
        'Runs the Gemini Call Coach synchronously from a Drive file (audio, .txt/.vtt or Google Doc) or raw transcript text and returns the full scorecard. Can take a few minutes for long audio. Fires meeting.analyzed.',
      fields: [{ name: 'id', in: 'path', required: true, description: 'Booking UUID' }],
      body: pretty({ transcript: '[00:00] Host: Thanks for joining…\n[00:12] Invitee: Happy to be here…' }),
      responseExample: pretty({
        data: {
          processing_status: 'completed',
          goal_achievement_score: 72,
          goal_verdict: 'Partially Achieved',
          executive_summary: ['…'],
          what_went_well: ['…'],
          where_you_went_wrong: ['…'],
          what_to_ask_more: ['…'],
          how_to_make_it_better: ['…'],
          next_call_action_plan: [{ priority: 1, action: '…', owner: 'Host', timeline: 'Within 24 hours' }],
          must_ask_coverage: [{ question: '…', asked: false, evidence: '…' }],
          draft_followup_subject: '…',
          draft_followup_body: '…',
        },
      }),
    },
  ];
}

const shellQuote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

export default function ApiPlayground(props: Props) {
  const endpoints = useMemo(() => buildEndpoints(props), [props]);
  const [activeId, setActiveId] = useState(endpoints[0].id);
  const [apiKey, setApiKey] = useState('');
  const [values, setValues] = useState<Record<string, Record<string, string>>>({
    availability: { event_type_id: props.sampleEventTypeId },
    'get-booking': { id: props.sampleBookingId },
    'analyze-booking': { id: props.sampleBookingId },
  });
  const [bodies, setBodies] = useState<Record<string, string>>({});
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{ status: number; ms: number; text: string } | null>(null);
  const [runError, setRunError] = useState<string | null>(null);

  const endpoint = endpoints.find((e) => e.id === activeId)!;
  const fieldValues = values[endpoint.id] ?? {};
  const body = bodies[endpoint.id] ?? endpoint.body ?? '';

  let path = endpoint.path;
  const query = new URLSearchParams();
  for (const field of endpoint.fields) {
    const value = (fieldValues[field.name] ?? '').trim();
    if (field.in === 'path') path = path.replace(`{${field.name}}`, value ? encodeURIComponent(value) : `{${field.name}}`);
    else if (value) query.set(field.name, value);
  }
  const queryString = query.toString();
  const url = `${props.baseUrl}${path}${queryString ? `?${queryString}` : ''}`;

  const curl = [
    `curl -X ${endpoint.method} ${shellQuote(url)}`,
    `  -H ${shellQuote(`Authorization: Bearer ${apiKey || 'sk_live_YOUR_KEY'}`)}`,
    ...(endpoint.body ? [`  -H 'Content-Type: application/json'`, `  -d ${shellQuote(body)}`] : []),
  ].join(' \\\n');

  const missing = endpoint.fields.filter((f) => f.required && !(fieldValues[f.name] ?? '').trim()).map((f) => f.name);

  async function run() {
    setRunError(null);
    setResult(null);
    if (!apiKey.trim()) return setRunError('Paste an API key to send a live request.');
    if (missing.length) return setRunError(`Fill in: ${missing.join(', ')}`);
    if (endpoint.body) {
      try {
        JSON.parse(body);
      } catch {
        return setRunError('The request body is not valid JSON.');
      }
    }
    if (endpoint.method === 'POST' && !window.confirm('This sends a real request against your account (it can create bookings, send emails or use AI quota). Continue?')) {
      return;
    }

    setRunning(true);
    const started = performance.now();
    try {
      const res = await fetch(`${path}${queryString ? `?${queryString}` : ''}`, {
        method: endpoint.method,
        headers: {
          Authorization: `Bearer ${apiKey.trim()}`,
          ...(endpoint.body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: endpoint.body ? body : undefined,
      });
      const text = await res.text();
      let formatted = text;
      try {
        formatted = pretty(JSON.parse(text));
      } catch {
        /* non-JSON response: show as-is */
      }
      setResult({ status: res.status, ms: Math.round(performance.now() - started), text: formatted });
    } catch {
      setRunError('The request could not be sent.');
    }
    setRunning(false);
  }

  return (
    <div className="space-y-6">
      <section className="card">
        <label className="label" htmlFor="pg-key">
          API key for the playground
        </label>
        <input
          id="pg-key"
          type="password"
          className="input font-mono"
          placeholder="sk_live_…"
          autoComplete="off"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
        />
        <p className="hint">Kept in this page&apos;s memory only. It is sent only to this app&apos;s own API.</p>
      </section>

      <div className="grid gap-6 lg:grid-cols-[15rem_1fr]">
        <nav aria-label="Endpoints">
          <ul className="space-y-1">
            {endpoints.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => {
                    setActiveId(item.id);
                    setResult(null);
                    setRunError(null);
                  }}
                  aria-current={item.id === activeId ? 'true' : undefined}
                  className={`w-full rounded-lg px-3 py-2 text-left text-sm ${
                    item.id === activeId ? 'bg-brand-50 text-brand-700' : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span className={`mr-2 font-mono text-[11px] font-bold ${item.method === 'GET' ? 'text-emerald-700' : 'text-amber-700'}`}>{item.method}</span>
                  {item.summary}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <section className="card min-w-0 space-y-4">
          <div>
            <div className="font-mono text-sm">
              <span className={`mr-2 font-bold ${endpoint.method === 'GET' ? 'text-emerald-700' : 'text-amber-700'}`}>{endpoint.method}</span>
              {endpoint.path}
            </div>
            <p className="mt-1 text-sm text-slate-600">{endpoint.description}</p>
          </div>

          {endpoint.fields.length > 0 && (
            <div className="space-y-3">
              {endpoint.fields.map((field) => (
                <div key={field.name} className="grid items-start gap-2 sm:grid-cols-[11rem_1fr]">
                  <label className="pt-2 font-mono text-xs" htmlFor={`pg-${endpoint.id}-${field.name}`}>
                    {field.name}
                    {field.required && <span className="text-red-600"> *</span>}
                    <span className="ml-1 text-slate-400">({field.in})</span>
                  </label>
                  <div>
                    <input
                      id={`pg-${endpoint.id}-${field.name}`}
                      className="input font-mono text-xs"
                      placeholder={field.placeholder}
                      value={fieldValues[field.name] ?? ''}
                      onChange={(e) => setValues((prev) => ({ ...prev, [endpoint.id]: { ...prev[endpoint.id], [field.name]: e.target.value } }))}
                    />
                    <p className="hint">{field.description}</p>
                  </div>
                </div>
              ))}
            </div>
          )}

          {endpoint.body && (
            <div>
              <label className="label" htmlFor={`pg-${endpoint.id}-body`}>
                JSON body
              </label>
              <textarea
                id={`pg-${endpoint.id}-body`}
                className="input font-mono text-xs"
                rows={Math.min(14, body.split('\n').length + 1)}
                spellCheck={false}
                value={body}
                onChange={(e) => setBodies((prev) => ({ ...prev, [endpoint.id]: e.target.value }))}
              />
              {endpoint.id === 'analyze-booking' && (
                <p className="hint">
                  Or send <code>{'{ "drive_file_id": "…" }'}</code> to analyze a recording or transcript already in your Drive.
                </p>
              )}
            </div>
          )}

          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="label mb-0">cURL</span>
              <CopyButton text={curl} />
            </div>
            <pre className="overflow-x-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-100">{curl}</pre>
          </div>

          <div className="flex items-center gap-3">
            <button type="button" className="btn-primary" onClick={run} disabled={running}>
              {running ? 'Sending…' : 'Send request'}
            </button>
            {result && (
              <span className={`badge ${result.status < 300 ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-800'}`}>
                {result.status} · {result.ms} ms
              </span>
            )}
          </div>
          {runError && <p className="alert-error">{runError}</p>}

          <div>
            <div className="label">{result ? 'Response' : 'Example response'}</div>
            <pre className="max-h-96 overflow-auto rounded-lg bg-slate-50 p-3 text-xs text-slate-800">{result ? result.text : endpoint.responseExample}</pre>
          </div>
        </section>
      </div>

      <section className="card space-y-3 text-sm">
        <h2 className="section-title">Errors</h2>
        <p className="text-slate-600">
          Errors use standard HTTP status codes with a JSON body: <code>{'{ "error": { "code": "slot_unavailable", "message": "…" } }'}</code>
        </p>
        <ul className="list-disc space-y-1 pl-5 text-slate-600">
          <li><code>401 unauthorized</code> / <code>invalid_api_key</code> — missing, malformed or revoked key</li>
          <li><code>400 invalid_request</code> — a parameter is missing or malformed</li>
          <li><code>404 *_not_found</code> — the resource does not exist or belongs to another account</li>
          <li><code>409 slot_unavailable</code> / <code>analysis_in_progress</code> / <code>google_not_connected</code></li>
          <li><code>422 missing_answers</code> / <code>not_qualified</code> / <code>analysis_failed</code></li>
        </ul>
      </section>

      <section className="card space-y-3 text-sm">
        <h2 className="section-title">Outbound webhooks</h2>
        <p className="text-slate-600">
          Set an endpoint URL in Settings to receive <code>booking.created</code>, <code>booking.rescheduled</code>,{' '}
          <code>booking.cancelled</code> and <code>meeting.analyzed</code>. Each delivery is a JSON POST with these headers:
        </p>
        <pre className="overflow-x-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-100">{`X-Webhook-Event: meeting.analyzed
X-Webhook-Timestamp: 1765785600
X-Webhook-Signature: sha256=<hex HMAC-SHA256(secret, timestamp + "." + rawBody)>

{
  "id": "delivery-uuid",
  "event": "meeting.analyzed",
  "created_at": "2026-12-15T08:00:00.000Z",
  "data": { "booking_id": "…", "scorecard": { "goal_achievement_score": 72, … } }
}`}</pre>
        <p className="text-slate-600">Verify in Node.js:</p>
        <pre className="overflow-x-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-100">{`import { createHmac, timingSafeEqual } from 'node:crypto';

function verify(rawBody, headers, secret) {
  const timestamp = headers['x-webhook-timestamp'];
  const expected = 'sha256=' + createHmac('sha256', secret).update(timestamp + '.' + rawBody).digest('hex');
  const given = headers['x-webhook-signature'] ?? '';
  const fresh = Math.abs(Date.now() / 1000 - Number(timestamp)) < 300; // reject replays
  return fresh && given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}`}</pre>
        <p className="text-slate-600">Respond with any 2xx within 8 seconds. Deliveries are not retried.</p>
      </section>
    </div>
  );
}
