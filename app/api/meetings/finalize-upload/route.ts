import { after, NextResponse } from 'next/server';
import { isUuid, readJson } from '@/lib/api/auth';
import { getDriveFile } from '@/lib/google/drive';
import { GoogleNotConnectedError } from '@/lib/google/oauth';
import { ArtifactConflictError, linkArtifact } from '@/lib/meetings/artifacts';
import { triggerAnalysis } from '@/lib/meetings/trigger';
import { createAdminClient } from '@/lib/supabase/admin';
import { getSessionUser } from '@/lib/supabase/server';

// `after()` keeps this invocation alive while the analysis route is running.
export const maxDuration = 300;

/**
 * Step 3 of the recorder flow. Verifies the uploaded Drive file, links it to
 * the booking in meeting_artifacts and automatically starts the analysis.
 */
export async function POST(req: Request) {
  const { user } = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const body = await readJson(req);
  const bookingId = body?.booking_id;
  const driveFileId = typeof body?.drive_file_id === 'string' ? body.drive_file_id.trim() : '';
  const sourceType = body?.source_type === 'manual_upload' ? 'manual_upload' : 'browser_to_drive';
  if (!isUuid(bookingId) || !driveFileId) {
    return NextResponse.json({ error: 'booking_id and drive_file_id are required.' }, { status: 400 });
  }

  const { data: booking } = await createAdminClient()
    .from('bookings')
    .select('id')
    .eq('id', bookingId)
    .eq('host_id', user.id)
    .maybeSingle();
  if (!booking) return NextResponse.json({ error: 'Booking not found.' }, { status: 404 });

  try {
    const file = await getDriveFile(user.id, driveFileId);
    if (!file || file.trashed) {
      return NextResponse.json({ error: 'The uploaded file was not found in Google Drive.' }, { status: 404 });
    }
    // The upload session named the file for this booking; refuse anything else.
    if (!file.name.startsWith(`booking_${bookingId}_`)) {
      return NextResponse.json({ error: 'This Drive file does not belong to this booking.' }, { status: 400 });
    }

    const artifact = await linkArtifact({
      bookingId,
      hostId: user.id,
      sourceType,
      driveFileId: file.id,
      driveWebViewLink: file.webViewLink ?? `https://drive.google.com/file/d/${file.id}/view`,
      status: 'pending',
    });

    after(() => triggerAnalysis(artifact.id, req));

    return NextResponse.json({
      artifact_id: artifact.id,
      drive_file_id: artifact.drive_file_id,
      drive_web_view_link: artifact.drive_web_view_link,
      processing_status: artifact.processing_status,
    });
  } catch (err) {
    if (err instanceof GoogleNotConnectedError) return NextResponse.json({ error: err.message }, { status: 409 });
    if (err instanceof ArtifactConflictError) return NextResponse.json({ error: err.message }, { status: 409 });
    console.error('[finalize-upload]', err);
    return NextResponse.json({ error: 'Could not save the recording.' }, { status: 500 });
  }
}
