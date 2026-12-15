/** meeting_artifacts persistence helpers. Server only. */
import { createAdminClient } from '@/lib/supabase/admin';
import type { ArtifactSource, MeetingArtifact, ProcessingStatus } from '@/lib/types';

/** Analysis output columns, cleared whenever a booking gets a new recording. */
export const EMPTY_ANALYSIS = {
  ai_model_used: null,
  goal_achievement_score: null,
  goal_verdict: null,
  executive_summary: [],
  what_went_well: [],
  where_you_went_wrong: [],
  what_to_ask_more: [],
  how_to_make_it_better: [],
  next_call_action_plan: [],
  must_ask_coverage: [],
  mistake_categories: [],
  draft_followup_subject: null,
  draft_followup_body: null,
  followup_sent_at: null,
  error_message: null,
};

export class ArtifactConflictError extends Error {}

export interface LinkArtifactInput {
  bookingId: string;
  hostId: string;
  sourceType: ArtifactSource;
  driveFileId?: string | null;
  driveWebViewLink?: string | null;
  transcriptText?: string | null;
  status?: ProcessingStatus;
}

/**
 * Create or replace the single artifact row of a booking (booking_id is unique)
 * and reset any previous analysis so the pipeline starts clean.
 */
export async function linkArtifact(input: LinkArtifactInput): Promise<MeetingArtifact> {
  const { data, error } = await createAdminClient()
    .from('meeting_artifacts')
    .upsert(
      {
        booking_id: input.bookingId,
        host_id: input.hostId,
        source_type: input.sourceType,
        drive_file_id: input.driveFileId ?? null,
        drive_web_view_link: input.driveWebViewLink ?? null,
        transcript_text: input.transcriptText ?? null,
        processing_status: input.status ?? 'pending',
        ...EMPTY_ANALYSIS,
      },
      { onConflict: 'booking_id' },
    )
    .select('*')
    .single();
  if (error) {
    if (error.code === '23505') {
      throw new ArtifactConflictError('This Drive file is already linked to another booking.');
    }
    throw error;
  }
  return data as MeetingArtifact;
}

/** The scorecard portion of an artifact, as exposed by the REST API and webhooks. */
export function serializeArtifact(artifact: MeetingArtifact, includeTranscript = false) {
  return {
    id: artifact.id,
    booking_id: artifact.booking_id,
    source_type: artifact.source_type,
    processing_status: artifact.processing_status,
    error_message: artifact.error_message,
    drive_file_id: artifact.drive_file_id,
    drive_web_view_link: artifact.drive_web_view_link,
    ai_model_used: artifact.ai_model_used,
    goal_achievement_score: artifact.goal_achievement_score,
    goal_verdict: artifact.goal_verdict,
    executive_summary: artifact.executive_summary,
    what_went_well: artifact.what_went_well,
    where_you_went_wrong: artifact.where_you_went_wrong,
    what_to_ask_more: artifact.what_to_ask_more,
    how_to_make_it_better: artifact.how_to_make_it_better,
    next_call_action_plan: artifact.next_call_action_plan,
    must_ask_coverage: artifact.must_ask_coverage,
    mistake_categories: artifact.mistake_categories,
    draft_followup_subject: artifact.draft_followup_subject,
    draft_followup_body: artifact.draft_followup_body,
    followup_sent_at: artifact.followup_sent_at,
    ...(includeTranscript ? { transcript_text: artifact.transcript_text } : {}),
    created_at: artifact.created_at,
    updated_at: artifact.updated_at,
  };
}
