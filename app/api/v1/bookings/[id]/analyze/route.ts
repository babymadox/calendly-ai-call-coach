import { apiError, apiOk, authenticateApiKey, isUuid, readJson } from '@/lib/api/auth';
import { classifyDriveFile, getDriveFile } from '@/lib/google/drive';
import { GoogleNotConnectedError } from '@/lib/google/oauth';
import { analyzeArtifact } from '@/lib/meetings/analyze';
import { ArtifactConflictError, linkArtifact, serializeArtifact } from '@/lib/meetings/artifacts';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const MAX_TRANSCRIPT_CHARS = 600_000;

/**
 * POST /api/v1/bookings/{id}/analyze
 * Body: { "drive_file_id": "…" }  or  { "transcript": "raw transcript text" }
 * Runs the Gemini Call Coach synchronously and returns the full scorecard.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateApiKey(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!isUuid(id)) return apiError(404, 'booking_not_found', 'Booking not found.');

  const body = await readJson(req);
  const driveFileId = typeof body?.drive_file_id === 'string' ? body.drive_file_id.trim() : '';
  const transcript = typeof body?.transcript === 'string' ? body.transcript.trim() : '';
  if (!driveFileId === !transcript) {
    return apiError(400, 'invalid_request', 'Provide exactly one of drive_file_id or transcript.');
  }
  if (transcript.length > MAX_TRANSCRIPT_CHARS) {
    return apiError(413, 'transcript_too_large', `transcript must be under ${MAX_TRANSCRIPT_CHARS} characters.`);
  }

  const { data: booking } = await createAdminClient()
    .from('bookings')
    .select('id')
    .eq('id', id)
    .eq('host_id', auth.hostId)
    .maybeSingle();
  if (!booking) return apiError(404, 'booking_not_found', 'Booking not found.');

  try {
    let webViewLink: string | null = null;
    if (driveFileId) {
      const file = await getDriveFile(auth.hostId, driveFileId);
      if (!file || file.trashed) return apiError(404, 'drive_file_not_found', 'That file was not found in the connected Google Drive.');
      if (classifyDriveFile(file) === 'unsupported') {
        return apiError(415, 'unsupported_file', 'Use a .webm, .mp3, .wav, .m4a, .txt, .vtt file or a Google Doc transcript.');
      }
      webViewLink = file.webViewLink ?? `https://drive.google.com/file/d/${file.id}/view`;
    }

    const artifact = await linkArtifact({
      bookingId: id,
      hostId: auth.hostId,
      sourceType: 'api_ingest',
      driveFileId: driveFileId || null,
      driveWebViewLink: webViewLink,
      transcriptText: transcript || null,
    });

    const outcome = await analyzeArtifact(artifact.id);
    if (outcome.status === 'completed') return apiOk({ data: serializeArtifact(outcome.artifact, true) });
    if (outcome.status === 'in_progress') {
      return apiError(409, 'analysis_in_progress', 'An analysis is already running for this booking. Poll GET /api/v1/bookings/{id}.');
    }
    if (outcome.status === 'failed') return apiError(422, 'analysis_failed', outcome.error);
    return apiError(404, 'booking_not_found', 'Booking not found.');
  } catch (err) {
    if (err instanceof GoogleNotConnectedError) return apiError(409, 'google_not_connected', err.message);
    if (err instanceof ArtifactConflictError) return apiError(409, 'drive_file_in_use', err.message);
    console.error('[v1/analyze]', err);
    return apiError(500, 'internal_error', 'Analysis could not be started.');
  }
}
