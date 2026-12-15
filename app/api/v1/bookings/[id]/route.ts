import { apiError, apiOk, authenticateApiKey, isUuid } from '@/lib/api/auth';
import { serializeBooking } from '@/lib/bookings/service';
import { serializeArtifact } from '@/lib/meetings/artifacts';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Booking, MeetingArtifact } from '@/lib/types';

export const dynamic = 'force-dynamic';

/** GET /api/v1/bookings/{id} — one booking with its full scorecard (add ?include=transcript for the transcript). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateApiKey(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!isUuid(id)) return apiError(404, 'booking_not_found', 'Booking not found.');

  const { data } = await createAdminClient()
    .from('bookings')
    .select('*, event_types(title, slug), meeting_artifacts(*)')
    .eq('id', id)
    .eq('host_id', auth.hostId)
    .maybeSingle();
  if (!data) return apiError(404, 'booking_not_found', 'Booking not found.');

  const row = data as unknown as Booking & {
    event_types: { title: string; slug: string } | null;
    meeting_artifacts: MeetingArtifact | MeetingArtifact[] | null;
  };
  const artifact = Array.isArray(row.meeting_artifacts) ? row.meeting_artifacts[0] : row.meeting_artifacts;
  const includeTranscript = new URL(req.url).searchParams.get('include') === 'transcript';
  return apiOk({
    data: {
      ...serializeBooking(row, row.event_types),
      meeting_artifact: artifact ? serializeArtifact(artifact, includeTranscript) : null,
    },
  });
}
