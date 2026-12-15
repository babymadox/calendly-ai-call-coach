/**
 * The recording → transcript → coaching pipeline for one meeting artifact.
 *
 *   pending ──▶ transcribing ──▶ analyzing ──▶ completed
 *                    └──────────────┴────────▶ failed (error_message set)
 *
 * Idempotent and safe to retry: the row is claimed atomically, so a cron run,
 * a browser retry and a webhook can never analyze the same call twice at once.
 * Server only.
 */
import { coachCall } from '@/lib/ai/gemini-coach';
import { cleanCaptionFile, transcribeAudio } from '@/lib/ai/transcribe';
import { classifyDriveFile, downloadDriveFile, exportGoogleDocText, extensionOf, getDriveFile, UPLOAD_MIME_BY_EXT } from '@/lib/google/drive';
import { labelledAnswers } from '@/lib/scheduling/routing';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Booking, EventType, MeetingArtifact } from '@/lib/types';
import { dispatchWebhook } from '@/lib/webhooks';
import { serializeArtifact } from './artifacts';

/** A run that has not updated its row for this long is considered dead and may be taken over. */
const STALE_AFTER_MS = 6 * 60_000;
const MIN_TRANSCRIPT_CHARS = 40;

export type AnalyzeOutcome =
  | { status: 'completed'; artifact: MeetingArtifact }
  | { status: 'failed'; artifact: MeetingArtifact; error: string }
  | { status: 'in_progress'; artifact: MeetingArtifact }
  | { status: 'not_found' };

async function setStatus(artifactId: string, patch: Record<string, unknown>) {
  const { data, error } = await createAdminClient()
    .from('meeting_artifacts')
    .update(patch)
    .eq('id', artifactId)
    .select('*')
    .single();
  if (error) throw error;
  return data as MeetingArtifact;
}

async function readTranscriptFromDrive(artifact: MeetingArtifact): Promise<string> {
  const file = await getDriveFile(artifact.host_id, artifact.drive_file_id!);
  if (!file || file.trashed) throw new Error('The recording was not found in Google Drive (deleted or moved to trash).');

  const kind = classifyDriveFile(file);
  if (kind === 'gdoc') return (await exportGoogleDocText(artifact.host_id, file.id)).trim();

  if (kind === 'text') {
    const raw = await (await downloadDriveFile(artifact.host_id, file.id)).text();
    return ['vtt', 'srt'].includes(extensionOf(file.name)) ? cleanCaptionFile(raw) : raw.trim();
  }

  if (kind === 'audio') {
    const response = await downloadDriveFile(artifact.host_id, file.id);
    const mimeType = UPLOAD_MIME_BY_EXT[extensionOf(file.name)] ?? file.mimeType;
    const audio = new Blob([await response.arrayBuffer()], { type: mimeType });
    const { text } = await transcribeAudio(audio, file.name, mimeType);
    return text;
  }

  throw new Error(`Unsupported file type "${file.name}". Use .webm, .mp3, .wav, .m4a, .txt, .vtt or a Google Doc transcript.`);
}

export async function analyzeArtifact(
  artifactId: string,
  options: { forceRetranscribe?: boolean } = {},
): Promise<AnalyzeOutcome> {
  const admin = createAdminClient();

  // Atomic claim: only one runner may move the row into "transcribing".
  const staleBefore = new Date(Date.now() - STALE_AFTER_MS).toISOString();
  const { data: claimed, error: claimError } = await admin
    .from('meeting_artifacts')
    .update({ processing_status: 'transcribing', error_message: null })
    .eq('id', artifactId)
    .or(`processing_status.in.(pending,uploading,failed,completed),updated_at.lt."${staleBefore}"`)
    .select('*');
  if (claimError) throw claimError;

  if (!claimed?.length) {
    const { data: existing } = await admin.from('meeting_artifacts').select('*').eq('id', artifactId).maybeSingle();
    return existing ? { status: 'in_progress', artifact: existing as MeetingArtifact } : { status: 'not_found' };
  }
  let artifact = claimed[0] as MeetingArtifact;

  try {
    const [{ data: booking }, { data: host }] = await Promise.all([
      admin.from('bookings').select('*').eq('id', artifact.booking_id).single(),
      admin.from('profiles').select('full_name, email').eq('id', artifact.host_id).single(),
    ]);
    if (!booking) throw new Error('The booking for this recording no longer exists.');
    const { data: eventType } = await admin
      .from('event_types')
      .select('*')
      .eq('id', (booking as Booking).event_type_id)
      .single();
    if (!eventType) throw new Error('The event type for this booking no longer exists.');
    const b = booking as Booking;
    const et = eventType as EventType;

    // ── 1. Transcript ─────────────────────────────────────────────────────
    let transcript = options.forceRetranscribe && artifact.drive_file_id ? '' : (artifact.transcript_text ?? '').trim();
    if (!transcript) {
      if (!artifact.drive_file_id) throw new Error('There is no recording or transcript to analyze.');
      transcript = await readTranscriptFromDrive(artifact);
    }
    if (transcript.length < MIN_TRANSCRIPT_CHARS) {
      throw new Error('The transcript is empty or too short to analyze. Check that the recording captured audio.');
    }
    artifact = await setStatus(artifact.id, { transcript_text: transcript, processing_status: 'analyzing' });

    // ── 2. Coaching ───────────────────────────────────────────────────────
    const { scorecard, model } = await coachCall({
      transcript,
      eventTitle: et.title,
      callGoals: et.call_goals ?? '',
      mustAskQuestions: (et.must_ask_questions ?? []).filter((q) => typeof q === 'string' && q.trim()),
      intakeAnswers: labelledAnswers(et.custom_questions ?? [], b.intake_answers ?? {}),
      hostName: host?.full_name || host?.email || 'Host',
      inviteeName: b.invitee_name,
      durationMinutes: et.duration_minutes,
      callDate: b.start_time_utc.slice(0, 10),
    });

    artifact = await setStatus(artifact.id, {
      ...scorecard,
      ai_model_used: model,
      processing_status: 'completed',
      error_message: null,
    });
    await admin.from('bookings').update({ status: 'completed' }).eq('id', b.id).in('status', ['confirmed', 'rescheduled']);

    await dispatchWebhook(artifact.host_id, 'meeting.analyzed', {
      booking_id: b.id,
      invitee_name: b.invitee_name,
      invitee_email: b.invitee_email,
      event_type_id: et.id,
      scorecard: serializeArtifact(artifact),
    });
    return { status: 'completed', artifact };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Analysis failed';
    console.error(`[analyze] artifact ${artifactId} failed:`, message);
    artifact = await setStatus(artifactId, { processing_status: 'failed', error_message: message.slice(0, 1000) });
    return { status: 'failed', artifact, error: message };
  }
}
