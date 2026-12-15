-- Sub-hourly jobs for the free tier (Vercel Hobby cron only fires once a day).
-- 1. Dashboard → Database → Extensions → enable `pg_cron` and `pg_net`.
-- 2. Replace https://YOUR-APP.vercel.app and YOUR_CRON_SECRET.
-- 3. Run in the Supabase SQL editor.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 24h + 15m email reminders, every 15 minutes
select cron.schedule(
  'call-coach-reminders',
  '*/15 * * * *',
  $$
  select net.http_get(
    url     := 'https://YOUR-APP.vercel.app/api/cron/reminders',
    headers := jsonb_build_object('Authorization', 'Bearer YOUR_CRON_SECRET'),
    timeout_milliseconds := 30000
  );
  $$
);

-- Drive recording discovery, every 15 minutes (offset from the reminders job)
select cron.schedule(
  'call-coach-sync-recordings',
  '7-59/15 * * * *',
  $$
  select net.http_get(
    url     := 'https://YOUR-APP.vercel.app/api/cron/sync-recordings',
    headers := jsonb_build_object('Authorization', 'Bearer YOUR_CRON_SECRET'),
    timeout_milliseconds := 60000
  );
  $$
);

-- Keep pg_net / pg_cron logs from eating the 500 MB database quota
select cron.schedule(
  'call-coach-prune-cron-logs',
  '30 3 * * *',
  $$
  delete from cron.job_run_details where end_time < now() - interval '3 days';
  delete from net._http_response   where created  < now() - interval '1 day';
  $$
);

-- Inspect / remove:
--   select jobid, jobname, schedule, active from cron.job;
--   select * from cron.job_run_details order by start_time desc limit 20;
--   select cron.unschedule('call-coach-reminders');
