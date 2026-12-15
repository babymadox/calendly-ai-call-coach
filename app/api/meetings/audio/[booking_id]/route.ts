import { classifyDriveFile, downloadDriveFile, getDriveFile } from '@/lib/google/drive';
import { isUuid } from '@/lib/api/auth';
import { getSessionUser } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/**
 * Streams the Drive recording to the dashboard's <audio> player using the
 * host's OAuth token. Range requests are passed through so seeking works and
 * each response stays small.
 */
export async function GET(req: Request, { params }: { params: Promise<{ booking_id: string }> }) {
  const { booking_id } = await params;
  const { supabase, user } = await getSessionUser();
  if (!user || !isUuid(booking_id)) return new Response('Not found', { status: 404 });

  const { data: artifact } = await supabase
    .from('meeting_artifacts')
    .select('drive_file_id')
    .eq('booking_id', booking_id)
    .maybeSingle();
  if (!artifact?.drive_file_id) return new Response('Not found', { status: 404 });

  try {
    const file = await getDriveFile(user.id, artifact.drive_file_id);
    if (!file || classifyDriveFile(file) !== 'audio') return new Response('Not found', { status: 404 });

    const upstream = await downloadDriveFile(user.id, file.id, req.headers.get('range'));
    const headers = new Headers({
      'Content-Type': file.mimeType.startsWith('audio/') ? file.mimeType : 'audio/webm',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=300',
    });
    for (const name of ['content-length', 'content-range']) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch (err) {
    console.error('[audio]', err);
    return new Response('Recording unavailable', { status: 502 });
  }
}
