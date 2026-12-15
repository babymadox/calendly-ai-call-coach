import { after, NextResponse } from 'next/server';
import { isCronAuthorized } from '@/lib/env';
import { syncHostRecordings, type SyncResult } from '@/lib/google/drive-sync';
import { triggerAnalysis } from '@/lib/meetings/trigger';
import { createAdminClient } from '@/lib/supabase/admin';
import { getSessionUser } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** Analyses started per run — keeps free-tier Gemini quota and function time in check. */
const MAX_ANALYSES_PER_RUN = 3;
const MAX_HOSTS_PER_RUN = 25;

/**
 * Automated Google Drive discovery.
 *   • Cron (Bearer CRON_SECRET): scans every host with Google connected.
 *   • Signed-in host ("Sync Drive now" button): scans only their own Drive.
 * New files are matched to bookings, registered in meeting_artifacts and the
 * Gemini Call Coach pipeline is started for them. Anything left `pending`
 * (including artifacts whose first trigger was lost) is picked up next run.
 */
async function handle(req: Request) {
  const admin = createAdminClient();
  let hostIds: string[];

  if (isCronAuthorized(req)) {
    const { data, error } = await admin
      .from('profiles')
      .select('id')
      .eq('google_connected', true)
      .limit(MAX_HOSTS_PER_RUN);
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    hostIds = (data ?? []).map((row) => row.id);
  } else {
    const { user } = await getSessionUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    hostIds = [user.id];
  }

  const results: SyncResult[] = [];
  for (const hostId of hostIds) results.push(await syncHostRecordings(hostId));

  // Pending artifacts with something to analyze, oldest first. The 2-minute
  // floor leaves room for a finalize-upload trigger that is still in flight.
  const { data: pending } = hostIds.length
    ? await admin
        .from('meeting_artifacts')
        .select('id, drive_file_id, transcript_text, updated_at')
        .in('host_id', hostIds)
        .eq('processing_status', 'pending')
        .order('created_at')
        .limit(20)
    : { data: [] };
  const newlyRegistered = new Set(results.flatMap((r) => r.registered.map((x) => x.artifact_id)));
  const queue = (pending ?? [])
    .filter((a) => a.drive_file_id || a.transcript_text)
    .filter((a) => newlyRegistered.has(a.id) || Date.now() - Date.parse(a.updated_at) > 2 * 60_000)
    .slice(0, MAX_ANALYSES_PER_RUN)
    .map((a) => a.id);

  after(async () => {
    await Promise.allSettled(queue.map((id) => triggerAnalysis(id, req)));
  });

  return NextResponse.json({
    ok: true,
    hosts: hostIds.length,
    registered: results.reduce((sum, r) => sum + r.registered.length, 0),
    analyses_started: queue.length,
    results,
  });
}

export const GET = handle;
export const POST = handle;
