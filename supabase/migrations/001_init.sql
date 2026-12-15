-- ════════════════════════════════════════════════════════════════════════════
-- Calendly + Goal-Driven AI Call Coach — initial schema
-- Run in the Supabase SQL editor or with `supabase db push`.
--
-- Access model
--   • Hosts (role `authenticated`) read/write only their own rows through RLS.
--   • Invitees, poll voters, cron jobs and the /api/v1 REST layer never touch
--     the database directly: they go through Next.js route handlers that use
--     the service-role key (which bypasses RLS). There are therefore NO `anon`
--     policies anywhere in this schema.
-- ════════════════════════════════════════════════════════════════════════════

create extension if not exists pgcrypto;

-- ── 1. profiles ─────────────────────────────────────────────────────────────
create table public.profiles (
  id                          uuid primary key references auth.users (id) on delete cascade,
  full_name                   text not null default '',
  email                       text not null,
  username                    text not null unique,
  timezone                    text not null default 'UTC',
  google_access_token         text,
  google_refresh_token        text,
  google_token_expiry         timestamptz,
  google_email                text,
  google_connected            boolean generated always as (google_refresh_token is not null) stored,
  drive_recordings_folder_id  text,
  default_buffer_before       int not null default 0  check (default_buffer_before between 0 and 240),
  default_buffer_after        int not null default 0  check (default_buffer_after between 0 and 240),
  outbound_webhook_url        text,
  outbound_webhook_secret     text,
  created_at                  timestamptz not null default now(),
  constraint profiles_username_format check (
    username ~ '^[a-z0-9][a-z0-9-]{2,39}$'
    and username not in ('dashboard','login','signup','api','auth','booking','embed','poll','settings','admin','www')
  ),
  constraint profiles_webhook_url_https check (
    outbound_webhook_url is null or outbound_webhook_url ~* '^https://'
  )
);

-- ── 2. api_keys ─────────────────────────────────────────────────────────────
create table public.api_keys (
  id            uuid primary key default gen_random_uuid(),
  host_id       uuid not null references public.profiles (id) on delete cascade,
  name          text not null,
  key_prefix    text not null,
  key_hash      text not null unique,          -- SHA-256 hex of the full sk_live_… token
  last_used_at  timestamptz,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now()
);
create index api_keys_host_idx on public.api_keys (host_id);

-- ── 3. event_types ──────────────────────────────────────────────────────────
create table public.event_types (
  id                    uuid primary key default gen_random_uuid(),
  host_id               uuid not null references public.profiles (id) on delete cascade,
  title                 text not null,
  slug                  text not null check (slug ~ '^[a-z0-9][a-z0-9-]{0,59}$'),
  description           text not null default '',
  duration_minutes      int  not null default 30 check (duration_minutes in (15, 30, 45, 60)),
  location_type         text not null default 'google_meet'
                          check (location_type in ('google_meet', 'custom_link', 'phone')),
  custom_location       text,
  buffer_before         int check (buffer_before is null or buffer_before between 0 and 240),  -- null → profile default
  buffer_after          int check (buffer_after  is null or buffer_after  between 0 and 240),
  min_notice_minutes    int not null default 120 check (min_notice_minutes >= 0),
  max_bookings_per_day  int check (max_bookings_per_day is null or max_bookings_per_day > 0),
  is_active             boolean not null default true,
  custom_questions      jsonb not null default '[]'::jsonb check (jsonb_typeof(custom_questions) = 'array'),
  call_goals            text  not null default '',
  must_ask_questions    jsonb not null default '[]'::jsonb check (jsonb_typeof(must_ask_questions) = 'array'),
  created_at            timestamptz not null default now(),
  unique (host_id, slug)
);
create index event_types_host_active_idx on public.event_types (host_id, is_active);

-- ── 4. availability_rules ───────────────────────────────────────────────────
create table public.availability_rules (
  id           uuid primary key default gen_random_uuid(),
  host_id      uuid not null references public.profiles (id) on delete cascade,
  day_of_week  int  not null check (day_of_week between 0 and 6),   -- 0 = Sunday
  start_time   time not null,
  end_time     time not null,
  is_enabled   boolean not null default true,
  check (end_time > start_time)
);
create index availability_rules_host_idx on public.availability_rules (host_id, day_of_week);

-- ── 5. date_overrides ───────────────────────────────────────────────────────
create table public.date_overrides (
  id                 uuid primary key default gen_random_uuid(),
  host_id            uuid not null references public.profiles (id) on delete cascade,
  override_date      date not null,
  is_unavailable     boolean not null default true,
  custom_start_time  time,
  custom_end_time    time,
  unique (host_id, override_date),
  check (
    is_unavailable
    or (custom_start_time is not null and custom_end_time is not null and custom_end_time > custom_start_time)
  )
);

-- ── 6. bookings ─────────────────────────────────────────────────────────────
create table public.bookings (
  id                   uuid primary key default gen_random_uuid(),
  event_type_id        uuid not null references public.event_types (id) on delete restrict,
  host_id              uuid not null references public.profiles (id) on delete cascade,
  invitee_name         text not null,
  invitee_email        text not null,
  invitee_timezone     text not null default 'UTC',
  start_time_utc       timestamptz not null,
  end_time_utc         timestamptz not null,
  status               text not null default 'confirmed'
                         check (status in ('confirmed', 'rescheduled', 'cancelled', 'completed')),
  google_event_id      text,
  meet_link            text,
  intake_answers       jsonb not null default '{}'::jsonb,
  cancellation_reason  text,
  action_token         uuid not null unique default gen_random_uuid(),
  reminder_24h_sent    boolean not null default false,
  reminder_15m_sent    boolean not null default false,
  created_at           timestamptz not null default now(),
  check (end_time_utc > start_time_utc)
);
create index bookings_host_start_idx  on public.bookings (host_id, start_time_utc);
create index bookings_event_type_idx  on public.bookings (event_type_id, start_time_utc);
create index bookings_invitee_idx     on public.bookings (host_id, lower(invitee_email));
-- Last line of defence against two invitees racing for the same slot.
create unique index bookings_no_double_booking
  on public.bookings (host_id, start_time_utc)
  where status in ('confirmed', 'rescheduled');
-- Keeps the 15-minute reminder cron cheap.
create index bookings_reminders_due_idx
  on public.bookings (start_time_utc)
  where status in ('confirmed', 'rescheduled') and (not reminder_24h_sent or not reminder_15m_sent);

-- ── 7. meeting_artifacts ────────────────────────────────────────────────────
create table public.meeting_artifacts (
  id                      uuid primary key default gen_random_uuid(),
  booking_id              uuid not null unique references public.bookings (id) on delete cascade,
  host_id                 uuid not null references public.profiles (id) on delete cascade,
  source_type             text not null
                            check (source_type in ('browser_to_drive', 'drive_auto_discovered', 'manual_upload', 'api_ingest')),
  drive_file_id           text unique,
  drive_web_view_link     text,
  transcript_text         text,
  ai_model_used           text,
  goal_achievement_score  int check (goal_achievement_score between 0 and 100),
  goal_verdict            text check (goal_verdict in ('Achieved', 'Partially Achieved', 'Missed')),
  executive_summary       jsonb not null default '[]'::jsonb,
  what_went_well          jsonb not null default '[]'::jsonb,
  where_you_went_wrong    jsonb not null default '[]'::jsonb,
  what_to_ask_more        jsonb not null default '[]'::jsonb,
  how_to_make_it_better   jsonb not null default '[]'::jsonb,
  next_call_action_plan   jsonb not null default '[]'::jsonb,   -- [{priority, action, owner, timeline}]
  -- Two small additions that power /dashboard/insights:
  must_ask_coverage       jsonb not null default '[]'::jsonb,   -- [{question, asked, evidence}]
  mistake_categories      jsonb not null default '[]'::jsonb,   -- ["Skipped must-ask question", …]
  draft_followup_subject  text,
  draft_followup_body     text,
  followup_sent_at        timestamptz,
  processing_status       text not null default 'pending'
                            check (processing_status in ('pending', 'uploading', 'transcribing', 'analyzing', 'completed', 'failed')),
  error_message           text,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);
create index meeting_artifacts_host_status_idx on public.meeting_artifacts (host_id, processing_status);
create index meeting_artifacts_host_created_idx on public.meeting_artifacts (host_id, created_at desc);

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger meeting_artifacts_touch
  before update on public.meeting_artifacts
  for each row execute function public.touch_updated_at();

-- Atomic "claim" used by the analysis pipeline so a cron run, a browser retry
-- and an API call can never analyze the same recording at the same time.
-- Returns the row when the caller won the claim, nothing otherwise. A run that
-- has not touched its row for p_stale_after_seconds is considered dead.
create or replace function public.claim_meeting_artifact(p_artifact_id uuid, p_stale_after_seconds int default 360)
returns setof public.meeting_artifacts
language sql
volatile
as $$
  update public.meeting_artifacts
     set processing_status = 'transcribing',
         error_message = null
   where id = p_artifact_id
     and (
       processing_status in ('pending', 'uploading', 'failed', 'completed')
       or updated_at < now() - make_interval(secs => p_stale_after_seconds)
     )
  returning *;
$$;
revoke all on function public.claim_meeting_artifact(uuid, int) from public, anon, authenticated;
grant execute on function public.claim_meeting_artifact(uuid, int) to service_role;

-- ── 8. polls & poll_votes ───────────────────────────────────────────────────
create table public.polls (
  id                   uuid primary key default gen_random_uuid(),   -- also the public share id
  host_id              uuid not null references public.profiles (id) on delete cascade,
  event_type_id        uuid not null references public.event_types (id) on delete cascade,
  title                text not null,
  description          text not null default '',
  options              jsonb not null default '[]'::jsonb             -- [{id, start_time_utc}]
                         check (jsonb_typeof(options) = 'array'),
  status               text not null default 'open' check (status in ('open', 'confirmed', 'closed')),
  confirmed_option_id  text,
  booking_id           uuid references public.bookings (id) on delete set null,
  created_at           timestamptz not null default now()
);
create index polls_host_idx on public.polls (host_id, created_at desc);

create table public.poll_votes (
  id           uuid primary key default gen_random_uuid(),
  poll_id      uuid not null references public.polls (id) on delete cascade,
  option_id    text not null,
  voter_name   text not null,
  voter_email  text not null,
  created_at   timestamptz not null default now(),
  unique (poll_id, option_id, voter_email)
);
create index poll_votes_poll_idx on public.poll_votes (poll_id);

-- ── New-user bootstrap: profile + Mon–Fri 09:00–17:00 availability ──────────
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  base text;
begin
  base := trim(both '-' from regexp_replace(lower(split_part(new.email, '@', 1)), '[^a-z0-9]+', '-', 'g'));
  if base = '' or base is null then base := 'host'; end if;

  insert into public.profiles (id, email, full_name, username, timezone)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    left(base, 30) || '-' || substr(md5(gen_random_uuid()::text), 1, 5),
    coalesce(nullif(new.raw_user_meta_data ->> 'timezone', ''), 'UTC')
  );

  insert into public.availability_rules (host_id, day_of_week, start_time, end_time)
  select new.id, d, time '09:00', time '17:00' from generate_series(1, 5) as d;

  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ── Keep-alive RPC used by /api/cron/keep-alive (a literal SELECT 1) ────────
create or replace function public.keep_alive()
returns int language sql stable as $$ select 1 $$;
revoke all on function public.keep_alive() from public, anon, authenticated;
grant execute on function public.keep_alive() to service_role;

-- ════════════════════════════════════════════════════════════════════════════
-- Row-Level Security
-- ════════════════════════════════════════════════════════════════════════════
alter table public.profiles           enable row level security;
alter table public.api_keys           enable row level security;
alter table public.event_types        enable row level security;
alter table public.availability_rules enable row level security;
alter table public.date_overrides     enable row level security;
alter table public.bookings           enable row level security;
alter table public.meeting_artifacts  enable row level security;
alter table public.polls              enable row level security;
alter table public.poll_votes         enable row level security;

-- profiles: owner can read/update their row, but Google OAuth tokens are never
-- exposed to the browser — column-level grants hide them even from the owner.
revoke all on public.profiles from anon, authenticated;
grant select (
  id, full_name, email, username, timezone, google_email, google_connected,
  drive_recordings_folder_id, default_buffer_before, default_buffer_after,
  outbound_webhook_url, outbound_webhook_secret, created_at
) on public.profiles to authenticated;
grant update (
  full_name, username, timezone, default_buffer_before, default_buffer_after,
  outbound_webhook_url, outbound_webhook_secret
) on public.profiles to authenticated;

create policy "profiles: owner can read"   on public.profiles
  for select to authenticated using (id = auth.uid());
create policy "profiles: owner can update" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- api_keys: hosts can list their keys (hash column hidden); creation and
-- revocation go through /api/keys so the raw token is hashed server-side.
revoke all on public.api_keys from anon, authenticated;
grant select (id, host_id, name, key_prefix, last_used_at, is_active, created_at)
  on public.api_keys to authenticated;
create policy "api_keys: owner can read" on public.api_keys
  for select to authenticated using (host_id = auth.uid());

-- event_types / availability_rules / date_overrides: full owner CRUD.
revoke all on public.event_types, public.availability_rules, public.date_overrides from anon;

create policy "event_types: owner full access" on public.event_types
  for all to authenticated using (host_id = auth.uid()) with check (host_id = auth.uid());
create policy "availability_rules: owner full access" on public.availability_rules
  for all to authenticated using (host_id = auth.uid()) with check (host_id = auth.uid());
create policy "date_overrides: owner full access" on public.date_overrides
  for all to authenticated using (host_id = auth.uid()) with check (host_id = auth.uid());

-- bookings: hosts read their own. All writes (create / reschedule / cancel)
-- run server-side so calendar, email and webhook side effects stay in sync.
revoke all on public.bookings from anon, authenticated;
grant select on public.bookings to authenticated;
create policy "bookings: owner can read" on public.bookings
  for select to authenticated using (host_id = auth.uid());

-- meeting_artifacts: hosts read their own and may edit only the follow-up draft.
revoke all on public.meeting_artifacts from anon, authenticated;
grant select on public.meeting_artifacts to authenticated;
grant update (draft_followup_subject, draft_followup_body) on public.meeting_artifacts to authenticated;
create policy "meeting_artifacts: owner can read" on public.meeting_artifacts
  for select to authenticated using (host_id = auth.uid());
create policy "meeting_artifacts: owner can edit draft" on public.meeting_artifacts
  for update to authenticated using (host_id = auth.uid()) with check (host_id = auth.uid());

-- polls: owner CRUD. poll_votes: owner reads votes on their polls; voters
-- submit through /api/public/polls/[id]/vote (service role).
revoke all on public.polls, public.poll_votes from anon;
revoke all on public.poll_votes from authenticated;
grant select on public.poll_votes to authenticated;

create policy "polls: owner full access" on public.polls
  for all to authenticated using (host_id = auth.uid()) with check (host_id = auth.uid());
create policy "poll_votes: poll owner can read" on public.poll_votes
  for select to authenticated using (
    exists (select 1 from public.polls p where p.id = poll_votes.poll_id and p.host_id = auth.uid())
  );

-- ════════════════════════════════════════════════════════════════════════════
-- pg_cron + pg_net: sub-hourly jobs (Vercel Hobby cron only runs once a day)
--
-- Run this block SEPARATELY after deploying, with your real values substituted.
-- It is commented out so the migration never schedules calls to a placeholder
-- URL. A ready-to-run copy lives in supabase/snippets/pg_cron_jobs.sql.
--
--   1. Dashboard → Database → Extensions → enable `pg_cron` and `pg_net`.
--   2. Replace https://YOUR-APP.vercel.app and YOUR_CRON_SECRET below.
--   3. Run it in the SQL editor.
-- ════════════════════════════════════════════════════════════════════════════
-- create extension if not exists pg_cron;
-- create extension if not exists pg_net;
--
-- -- 24h + 15m email reminders, every 15 minutes
-- select cron.schedule(
--   'call-coach-reminders',
--   '*/15 * * * *',
--   $$
--   select net.http_get(
--     url     := 'https://YOUR-APP.vercel.app/api/cron/reminders',
--     headers := jsonb_build_object('Authorization', 'Bearer YOUR_CRON_SECRET'),
--     timeout_milliseconds := 30000
--   );
--   $$
-- );
--
-- -- Optional but recommended: Drive recording discovery every 15 minutes
-- -- (vercel.json only runs it once a day on the Hobby plan)
-- select cron.schedule(
--   'call-coach-sync-recordings',
--   '7-59/15 * * * *',
--   $$
--   select net.http_get(
--     url     := 'https://YOUR-APP.vercel.app/api/cron/sync-recordings',
--     headers := jsonb_build_object('Authorization', 'Bearer YOUR_CRON_SECRET'),
--     timeout_milliseconds := 60000
--   );
--   $$
-- );
--
-- -- Housekeeping: keep the pg_net / pg_cron logs from eating the 500 MB quota
-- select cron.schedule(
--   'call-coach-prune-cron-logs',
--   '30 3 * * *',
--   $$
--   delete from cron.job_run_details where end_time < now() - interval '3 days';
--   delete from net._http_response   where created  < now() - interval '1 day';
--   $$
-- );
--
-- -- Inspect / remove:
-- --   select jobid, jobname, schedule, active from cron.job;
-- --   select * from cron.job_run_details order by start_time desc limit 20;
-- --   select cron.unschedule('call-coach-reminders');
