/**
 * Automatic Drive discovery: finds recordings/transcripts in the host's
 * `Calendly_Coach_Recordings` and `Meet Recordings` folders that are not yet
 * linked in meeting_artifacts, matches them to bookings and registers them.
 * Server only.
 */
import { createAdminClient } from '@/lib/supabase/admin';
import type { Booking } from '@/lib/types';
import { ArtifactConflictError, linkArtifact } from '@/lib/meetings/artifacts';
import {
  classifyDriveFile,
  ensureRecordingsFolder,
  findFolderByName,
  listFolderFiles,
  MEET_RECORDINGS_FOLDER_NAME,
  type DriveFile,
} from './drive';

const LOOKBACK_DAYS = 14;
const MATCH_WINDOW_MS = 2 * 60 * 60_000;
const UUID_SOURCE = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const BOOKING_TAG = new RegExp(`^booking_(${UUID_SOURCE})_`, 'i');

export interface SyncResult {
  host_id: string;
  scanned: number;
  registered: Array<{ artifact_id: string; booking_id: string; file: string }>;
  unmatched: string[];
  error?: string;
}

const normalize = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

type Candidate = Pick<Booking, 'id' | 'invitee_name' | 'invitee_email' | 'start_time_utc' | 'end_time_utc'> & {
  event_title: string;
};

/**
 * Match a Drive file to a booking:
 *   1. `booking_<uuid>_…` filename tag (files uploaded by this app), else
 *   2. file created within ±2 h of the meeting, preferring a filename that
 *      contains the invitee's name or the event title; a lone candidate in the
 *      window is accepted even without a name hit.
 */
export function matchFileToBooking(file: Pick<DriveFile, 'name' | 'createdTime'>, bookings: Candidate[]): Candidate | null {
  const tag = BOOKING_TAG.exec(file.name);
  if (tag) return bookings.find((b) => b.id.toLowerCase() === tag[1].toLowerCase()) ?? null;

  const created = file.createdTime ? Date.parse(file.createdTime) : NaN;
  if (Number.isNaN(created)) return null;

  const inWindow = bookings.filter(
    (b) =>
      created >= Date.parse(b.start_time_utc) - MATCH_WINDOW_MS && created <= Date.parse(b.end_time_utc) + MATCH_WINDOW_MS,
  );
  if (!inWindow.length) return null;

  const haystack = ` ${normalize(file.name)} `;
  const scored = inWindow
    .map((b) => {
      let score = 0;
      const name = normalize(b.invitee_name);
      if (name && haystack.includes(` ${name} `)) score += 3;
      else {
        const parts = name.split(' ').filter((part) => part.length >= 3);
        if (parts.some((part) => haystack.includes(` ${part} `))) score += 2;
      }
      const title = normalize(b.event_title);
      if (title && haystack.includes(title)) score += 1;
      // Tie-break on how close the file is to the end of the meeting.
      const distance = Math.abs(created - Date.parse(b.end_time_utc));
      return { booking: b, score, distance };
    })
    .sort((a, b) => b.score - a.score || a.distance - b.distance);

  if (scored[0].score > 0) return scored[0].booking;
  return inWindow.length === 1 ? inWindow[0] : null;
}

export async function syncHostRecordings(hostId: string): Promise<SyncResult> {
  const result: SyncResult = { host_id: hostId, scanned: 0, registered: [], unmatched: [] };
  const admin = createAdminClient();
  const since = new Date(Date.now() - LOOKBACK_DAYS * 86_400_000);

  try {
    const folderIds = [await ensureRecordingsFolder(hostId)];
    const meetFolder = await findFolderByName(hostId, MEET_RECORDINGS_FOLDER_NAME);
    if (meetFolder) folderIds.push(meetFolder.id);

    const files = (await Promise.all(folderIds.map((id) => listFolderFiles(hostId, id, since))))
      .flat()
      .filter((file) => classifyDriveFile(file) !== 'unsupported');
    result.scanned = files.length;
    if (!files.length) return result;

    const [{ data: linked }, { data: bookingRows }] = await Promise.all([
      admin.from('meeting_artifacts').select('drive_file_id, booking_id').eq('host_id', hostId),
      admin
        .from('bookings')
        .select('id, invitee_name, invitee_email, start_time_utc, end_time_utc, status, event_types(title)')
        .eq('host_id', hostId)
        .neq('status', 'cancelled')
        .gte('end_time_utc', new Date(since.getTime() - MATCH_WINDOW_MS).toISOString())
        .lte('start_time_utc', new Date(Date.now() + MATCH_WINDOW_MS).toISOString()),
    ]);

    const linkedFileIds = new Set((linked ?? []).map((row) => row.drive_file_id).filter(Boolean));
    const bookingsWithArtifact = new Set((linked ?? []).map((row) => row.booking_id));
    const candidates: Candidate[] = (bookingRows ?? []).map((row) => {
      const eventType = row.event_types as unknown as { title?: string } | Array<{ title?: string }> | null;
      const title = Array.isArray(eventType) ? eventType[0]?.title : eventType?.title;
      return { ...row, event_title: title ?? '' };
    });

    // Transcripts first: when Meet saved both a transcript and a recording, the
    // transcript is cheaper and faster to analyze.
    const rank = (file: DriveFile) => (classifyDriveFile(file) === 'audio' ? 1 : 0);
    const unlinked = files.filter((file) => !linkedFileIds.has(file.id)).sort((a, b) => rank(a) - rank(b));

    for (const file of unlinked) {
      const booking = matchFileToBooking(file, candidates);
      if (!booking) {
        result.unmatched.push(file.name);
        continue;
      }
      if (bookingsWithArtifact.has(booking.id)) continue; // booking already has its recording
      try {
        const artifact = await linkArtifact({
          bookingId: booking.id,
          hostId,
          sourceType: 'drive_auto_discovered',
          driveFileId: file.id,
          driveWebViewLink: file.webViewLink ?? `https://drive.google.com/file/d/${file.id}/view`,
          status: 'pending',
        });
        bookingsWithArtifact.add(booking.id);
        result.registered.push({ artifact_id: artifact.id, booking_id: booking.id, file: file.name });
      } catch (err) {
        if (!(err instanceof ArtifactConflictError)) throw err;
      }
    }
  } catch (err) {
    result.error = err instanceof Error ? err.message : 'Drive sync failed';
    console.error(`[drive-sync] host ${hostId}:`, result.error);
  }
  return result;
}
