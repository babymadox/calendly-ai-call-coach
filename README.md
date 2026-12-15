# Calendly Coach

Scheduling with a goal-driven AI call coach. Hosts publish booking pages, record
calls in the browser, and get a scorecard for every call: goal score, what went
well, where it went wrong, the questions they missed, a next-step action plan and
a ready-to-send follow-up email.

Runs entirely on free tiers: **Next.js on Vercel Hobby**, **Supabase** (Postgres +
Auth), the host's own **Google Drive** for recordings, and **Gemini** through a
free Google AI Studio key. Optional **Groq** Whisper for transcription.

## How the recording pipeline works

```
Browser recorder (mic + shared tab audio → audio/webm;codecs=opus, 5 s chunks buffered in IndexedDB)
   │  Stop & Analyze
   ├─ POST /api/drive/init-upload         server opens a Drive resumable session in Calendly_Coach_Recordings
   ├─ PUT  <session URI>                  browser streams the file straight to Google (never through Vercel)
   └─ POST /api/meetings/finalize-upload  saves drive_file_id + link, then auto-invokes ↓
        POST /api/meetings/analyze        Drive download → transcript (Groq Whisper or Gemini File API)
                                          → Gemini coach (strict JSON schema) → meeting_artifacts
                                          → meeting.analyzed webhook

/api/cron/sync-recordings  also discovers files dropped into Calendly_Coach_Recordings or
                           Meet Recordings, matches them to bookings and runs the same analysis.
```

Because the browser uploads directly to Drive, a 60-minute call (about 14 MB at
32 kbps Opus) never touches Vercel's 4.5 MB request-body limit.

## Project structure

```
app/
  page.tsx, login/, auth/                    landing, email+password auth, sign-out
  [username]/, [username]/[event-slug]/      public booking pages
  embed/[username]/[event-slug]/             chrome-free booking view for the widget
  booking/[action_token]/                    invitee self-serve reschedule / cancel
  poll/[id]/                                 sign-in-free meeting poll voting
  dashboard/
    page.tsx                                 overview
    meetings/, meetings/[booking_id]/        list + recorder, scorecard, follow-up, transcript
    insights/                                cross-call insights
    event-types/, event-types/[id]/          builder: limits, intake/routing, call goals, must-asks
    availability/                            weekly hours + date overrides
    polls/                                   create polls, confirm the winning slot
    settings/, settings/api/                 Google, profile, API keys, webhook · API docs + playground
  api/
    google/{connect,callback,disconnect}     OAuth 2.0
    drive/{init-upload,sync}                 resumable session · manual "Sync Drive now"
    meetings/{finalize-upload,analyze,send-followup,audio/[booking_id]}
    cron/{keep-alive,reminders,sync-recordings}
    public/{slots,bookings,bookings/[token]/{reschedule,cancel},polls/[id]/vote}
    polls/[id]/confirm, keys
    v1/{event-types,availability,bookings,bookings/[id],bookings/[id]/analyze}
components/
  booking/   BookingFlow, SlotPicker, TimezoneSelect, ManageBooking
  meetings/  CallRecorder, MeetingWorkspace
  dashboard/ EventTypeEditor, AvailabilityEditor, ApiKeyManager, ApiPlayground, …
  polls/     PollsManager, PollVoteForm
lib/
  scheduling/ slots.ts (engine), timezone.ts, availability.ts (data loading), routing.ts (intake logic)
  google/     oauth.ts, calendar.ts, drive.ts, drive-sync.ts, gmail.ts
  ai/         gemini-coach.ts, transcribe.ts
  meetings/   analyze.ts (pipeline), artifacts.ts, trigger.ts
  bookings/   service.ts (create / reschedule / cancel + side effects)
  api/auth.ts, webhooks.ts, email/{ics,templates}.ts, supabase/{client,server,admin}.ts, crypto.ts, env.ts
public/embed.js                              drop-in embed script
supabase/migrations/001_init.sql             schema, RLS, functions
supabase/snippets/pg_cron_jobs.sql           pg_cron + pg_net jobs
tests/slots.test.ts                          slot engine, routing, Drive matching
vercel.json, .env.example
```

## Setup

### 1. Supabase

1. Create a free project.
2. SQL editor → paste and run `supabase/migrations/001_init.sql`. Run it **before**
   anyone signs up: a trigger creates each host's profile and default availability.
3. Authentication → URL Configuration: set **Site URL** to your app URL and add
   `https://YOUR-APP/auth/callback` to **Redirect URLs**.
4. Project Settings → API: copy the project URL, the `anon` key and the `service_role` key.

### 2. Google Cloud

1. Create a project and enable **Google Calendar API**, **Google Drive API** and **Gmail API**.
2. OAuth consent screen → External. Add the scopes `calendar.events`,
   `calendar.readonly`, `drive.file`, `drive.readonly`, `gmail.send`.
3. Credentials → OAuth client ID → Web application. Authorized redirect URI:
   `https://YOUR-APP/api/google/callback` (and `http://localhost:3000/api/google/callback` for local dev).
4. **Publishing status matters.** While the consent screen is in *Testing*, Google
   expires refresh tokens after 7 days and hosts must reconnect weekly. For
   personal use, switch it to *In production*: you will see an "unverified app"
   screen once when connecting, and tokens stop expiring. Offering this to other
   people's Google accounts requires Google's verification for these scopes.

### 3. AI keys

- `GEMINI_API_KEY`: create one at <https://aistudio.google.com/apikey>.
- `GROQ_API_KEY` (optional): <https://console.groq.com>. When set, audio up to
  25 MB is transcribed with `whisper-large-v3`; larger files and failures fall back to Gemini.

### 4. Environment and deploy

Copy `.env.example` to `.env.local`, fill it in, then:

```bash
npm install
npm run dev
```

To deploy, import the repo into Vercel, add the same variables (set
`NEXT_PUBLIC_APP_URL` to the production URL), and deploy. `vercel.json` registers
two daily crons; Vercel sends `Authorization: Bearer $CRON_SECRET` automatically.

### 5. Sub-hourly jobs (pg_cron)

Vercel Hobby runs each cron at most once a day, so reminders are driven from
Supabase. Enable the `pg_cron` and `pg_net` extensions, then run
`supabase/snippets/pg_cron_jobs.sql` with your app URL and `CRON_SECRET`
substituted. It schedules:

| Job | Schedule | Endpoint |
| --- | --- | --- |
| 24 h and 15 min email reminders | every 15 min | `/api/cron/reminders` |
| Drive recording discovery | every 15 min | `/api/cron/sync-recordings` |
| Prune cron/net logs | daily | (SQL only) |

## Free-tier guardrails

- **Vercel body limit**: recordings go browser → Drive through a resumable upload
  session, in 8 MB chunks with retry and resume.
- **Function time**: analysis routes set `maxDuration = 300`, which Hobby allows
  with Fluid Compute (the default for new projects). If Fluid Compute is off the
  cap is 60 s, which is enough for transcripts but not for long audio.
- **Supabase pausing**: `/api/cron/keep-alive` runs `select 1` daily. This keeps
  the project active in normal use; Supabase does not guarantee it.
- **Database size**: audio lives in Drive. Postgres stores only transcripts and scorecards.
- **Gemini quota**: `gemini-2.5-flash` with automatic retry and fallback to
  `gemini-2.5-flash-lite`; the Drive sync starts at most 3 analyses per run and
  temporary Gemini files are deleted after transcription.

## REST API

All endpoints take `Authorization: Bearer sk_live_…` (create keys in
Dashboard → Settings; only a SHA-256 hash is stored). Interactive docs with a
cURL generator live at `/dashboard/settings/api`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/event-types` | Active event types, goals, intake schema |
| GET | `/api/v1/availability?event_type_id=&date=&timezone=` | Live slots for a day |
| POST | `/api/v1/bookings` | Create a booking (Calendar + Meet + `.ics` email) |
| GET | `/api/v1/bookings`, `/api/v1/bookings/{id}` | Bookings with scorecard and Drive link |
| POST | `/api/v1/bookings/{id}/analyze` | Analyze from `drive_file_id` or `transcript` |

Outbound webhooks (`booking.created`, `booking.rescheduled`, `booking.cancelled`,
`meeting.analyzed`) are signed:
`X-Webhook-Signature: sha256=HMAC_SHA256(secret, timestamp + "." + rawBody)`.

## Embedding

```html
<div data-calendly-coach="yourname/discovery-call"></div>
<script src="https://YOUR-APP/embed.js" async></script>
```

Or open a popup with `CalendlyCoach.open('yourname/discovery-call')`. A
`calendly-coach:booked` event fires on `window` when a booking completes.

## Security model

- Row-level security on every table; hosts only ever see their own rows.
- Google tokens and API key hashes are not readable by the browser at all
  (column-level grants), and tokens are AES-256-GCM encrypted when
  `TOKEN_ENCRYPTION_KEY` is set.
- Public pages, cron jobs and the REST API go through server routes that use the
  service-role key; there are no `anon` policies.
- Invitees manage a booking through an unguessable `action_token` link.

## Good to know

- Capturing the other side of the call needs a Chromium desktop browser: when
  sharing, pick the Meet **tab** and tick "Also share tab audio". Firefox and
  Safari record the microphone only.
- Tell participants they are being recorded; consent rules vary by jurisdiction.
- Meet's own recordings and transcripts require a Google Workspace plan that
  includes them. The built-in recorder works with any account.
- Bookings still work without Google connected, but no calendar event, Meet link
  or email is produced.

## Tests

```bash
npm test          # slot engine, intake routing, Drive file matching
npm run typecheck
npm run build
```
