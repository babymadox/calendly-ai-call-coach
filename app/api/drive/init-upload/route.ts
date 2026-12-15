import { NextResponse } from 'next/server';
import { isUuid, readJson } from '@/lib/api/auth';
import { getAppUrl } from '@/lib/env';
import { ensureRecordingsFolder, initResumableUpload, UPLOAD_MIME_BY_EXT } from '@/lib/google/drive';
import { GoogleNotConnectedError } from '@/lib/google/oauth';
import { createAdminClient } from '@/lib/supabase/admin';
import { getSessionUser } from '@/lib/supabase/server';

const MAX_BYTES = 300 * 1024 * 1024;

const slugify = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'invitee';

/**
 * Step 1 of the recorder flow. Opens a Google Drive resumable upload session
 * inside Calendly_Coach_Recordings and returns its URI. The browser then PUTs
 * the recording straight to Google — the bytes never touch this server.
 */
export async function POST(req: Request) {
  const { user } = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const body = await readJson(req);
  const bookingId = body?.booking_id;
  const extension = typeof body?.extension === 'string' ? body.extension.toLowerCase().replace(/^\./, '') : '';
  const size = typeof body?.size === 'number' && Number.isFinite(body.size) ? Math.floor(body.size) : 0;

  if (!isUuid(bookingId)) return NextResponse.json({ error: 'booking_id is required.' }, { status: 400 });
  const mimeType = UPLOAD_MIME_BY_EXT[extension];
  if (!mimeType) {
    return NextResponse.json({ error: 'Unsupported file type. Use .webm, .mp3, .wav, .m4a, .txt or .vtt.' }, { status: 400 });
  }
  if (size <= 0) return NextResponse.json({ error: 'The file is empty.' }, { status: 400 });
  if (size > MAX_BYTES) return NextResponse.json({ error: 'Files larger than 300 MB are not supported.' }, { status: 413 });

  const admin = createAdminClient();
  const { data: booking } = await admin
    .from('bookings')
    .select('id, invitee_name')
    .eq('id', bookingId)
    .eq('host_id', user.id)
    .maybeSingle();
  if (!booking) return NextResponse.json({ error: 'Booking not found.' }, { status: 404 });

  try {
    const folderId = await ensureRecordingsFolder(user.id);
    const timestamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    const fileName = `booking_${booking.id}_${slugify(booking.invitee_name)}_${timestamp}.${extension}`;
    const uploadUrl = await initResumableUpload(user.id, {
      name: fileName,
      mimeType,
      folderId,
      size,
      origin: req.headers.get('origin') ?? getAppUrl(req),
    });

    // Surface "Uploading to Drive" in the pipeline UI for first-time uploads.
    // An existing scorecard is left untouched until the new file is finalized.
    await admin.from('meeting_artifacts').upsert(
      { booking_id: booking.id, host_id: user.id, source_type: 'browser_to_drive', processing_status: 'uploading' },
      { onConflict: 'booking_id', ignoreDuplicates: true },
    );

    return NextResponse.json({ upload_url: uploadUrl, file_name: fileName, mime_type: mimeType });
  } catch (err) {
    if (err instanceof GoogleNotConnectedError) {
      return NextResponse.json({ error: err.message, code: 'google_not_connected' }, { status: 409 });
    }
    console.error('[init-upload]', err);
    return NextResponse.json({ error: 'Could not start the Google Drive upload.' }, { status: 502 });
  }
}
