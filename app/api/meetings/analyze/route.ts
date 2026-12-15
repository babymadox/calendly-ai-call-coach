import { NextResponse } from 'next/server';
import { isUuid, readJson } from '@/lib/api/auth';
import { isCronAuthorized } from '@/lib/env';
import { analyzeArtifact } from '@/lib/meetings/analyze';
import { createAdminClient } from '@/lib/supabase/admin';
import { getSessionUser } from '@/lib/supabase/server';

// Long recordings need time: download from Drive → transcribe → coach.
// 300 s is available on Vercel Hobby with Fluid Compute (the default for new projects).
export const maxDuration = 300;
export const dynamic = 'force-dynamic';

/**
 * Gemini Call Coach & Planning pipeline for one meeting.
 *
 * Body: { artifact_id } or { booking_id }, optional { retranscribe: true }.
 * Auth: the signed-in host who owns the booking, or an internal caller
 * (finalize-upload, cron) presenting `Authorization: Bearer <CRON_SECRET>`.
 */
export async function POST(req: Request) {
  const body = await readJson(req);
  const artifactId = body?.artifact_id;
  const bookingId = body?.booking_id;
  if (!isUuid(artifactId) && !isUuid(bookingId)) {
    return NextResponse.json({ error: 'artifact_id or booking_id is required.' }, { status: 400 });
  }

  const internal = isCronAuthorized(req);
  let hostId: string | null = null;
  if (!internal) {
    const { user } = await getSessionUser();
    if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
    hostId = user.id;
  }

  let query = createAdminClient().from('meeting_artifacts').select('id, host_id');
  query = isUuid(artifactId) ? query.eq('id', artifactId) : query.eq('booking_id', bookingId as string);
  if (hostId) query = query.eq('host_id', hostId);
  const { data: artifact } = await query.maybeSingle();
  if (!artifact) return NextResponse.json({ error: 'No recording or transcript is linked to this meeting yet.' }, { status: 404 });

  const outcome = await analyzeArtifact(artifact.id, { forceRetranscribe: body?.retranscribe === true });

  switch (outcome.status) {
    case 'completed':
      return NextResponse.json({ status: 'completed', artifact_id: outcome.artifact.id });
    case 'in_progress':
      return NextResponse.json(
        { status: outcome.artifact.processing_status, message: 'Analysis is already running for this meeting.' },
        { status: 409 },
      );
    case 'failed':
      return NextResponse.json({ status: 'failed', error: outcome.error }, { status: 422 });
    default:
      return NextResponse.json({ error: 'Recording not found.' }, { status: 404 });
  }
}
