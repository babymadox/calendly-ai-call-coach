export type LocationType = 'google_meet' | 'custom_link' | 'phone';
export type BookingStatus = 'confirmed' | 'rescheduled' | 'cancelled' | 'completed';
export type ProcessingStatus = 'pending' | 'uploading' | 'transcribing' | 'analyzing' | 'completed' | 'failed';
export type ArtifactSource = 'browser_to_drive' | 'drive_auto_discovered' | 'manual_upload' | 'api_ingest';
export type GoalVerdict = 'Achieved' | 'Partially Achieved' | 'Missed';

export const ACTIVE_BOOKING_STATUSES: BookingStatus[] = ['confirmed', 'rescheduled'];
export const DURATIONS = [15, 30, 45, 60] as const;

export interface RoutingRule {
  /** Answer value that triggers the rule (case-insensitive). */
  equals: string;
  action: 'disqualify' | 'redirect';
  message?: string;
  redirect_url?: string;
}

export interface CustomQuestion {
  id: string;
  label: string;
  type: 'text' | 'textarea' | 'select' | 'radio' | 'checkbox';
  required: boolean;
  options?: string[];
  /** Only show this question when another question has the given answer. */
  show_if?: { question_id: string; equals: string } | null;
  /** Qualification / routing rules evaluated against this question's answer. */
  routing?: RoutingRule[];
}

export interface Profile {
  id: string;
  full_name: string;
  email: string;
  username: string;
  timezone: string;
  google_email: string | null;
  google_connected: boolean;
  drive_recordings_folder_id: string | null;
  default_buffer_before: number;
  default_buffer_after: number;
  outbound_webhook_url: string | null;
  outbound_webhook_secret: string | null;
}

/** Columns the `authenticated` role is allowed to read (see 001_init.sql). */
export const PROFILE_COLUMNS =
  'id, full_name, email, username, timezone, google_email, google_connected, drive_recordings_folder_id, default_buffer_before, default_buffer_after, outbound_webhook_url, outbound_webhook_secret';

export interface EventType {
  id: string;
  host_id: string;
  title: string;
  slug: string;
  description: string;
  duration_minutes: number;
  location_type: LocationType;
  custom_location: string | null;
  buffer_before: number | null;
  buffer_after: number | null;
  min_notice_minutes: number;
  max_bookings_per_day: number | null;
  is_active: boolean;
  custom_questions: CustomQuestion[];
  call_goals: string;
  must_ask_questions: string[];
  created_at: string;
}

export interface AvailabilityRule {
  id: string;
  host_id: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
  is_enabled: boolean;
}

export interface DateOverride {
  id: string;
  host_id: string;
  override_date: string;
  is_unavailable: boolean;
  custom_start_time: string | null;
  custom_end_time: string | null;
}

export interface Booking {
  id: string;
  event_type_id: string;
  host_id: string;
  invitee_name: string;
  invitee_email: string;
  invitee_timezone: string;
  start_time_utc: string;
  end_time_utc: string;
  status: BookingStatus;
  google_event_id: string | null;
  meet_link: string | null;
  intake_answers: Record<string, string>;
  cancellation_reason: string | null;
  action_token: string;
  reminder_24h_sent: boolean;
  reminder_15m_sent: boolean;
  created_at: string;
}

export interface ActionPlanStep {
  priority: number;
  action: string;
  owner: string;
  timeline: string;
}

export interface MustAskCoverage {
  question: string;
  asked: boolean;
  evidence: string;
}

export interface MeetingArtifact {
  id: string;
  booking_id: string;
  host_id: string;
  source_type: ArtifactSource;
  drive_file_id: string | null;
  drive_web_view_link: string | null;
  transcript_text: string | null;
  ai_model_used: string | null;
  goal_achievement_score: number | null;
  goal_verdict: GoalVerdict | null;
  executive_summary: string[];
  what_went_well: string[];
  where_you_went_wrong: string[];
  what_to_ask_more: string[];
  how_to_make_it_better: string[];
  next_call_action_plan: ActionPlanStep[];
  must_ask_coverage: MustAskCoverage[];
  mistake_categories: string[];
  draft_followup_subject: string | null;
  draft_followup_body: string | null;
  followup_sent_at: string | null;
  processing_status: ProcessingStatus;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface PollOption {
  id: string;
  start_time_utc: string;
}

export interface Poll {
  id: string;
  host_id: string;
  event_type_id: string;
  title: string;
  description: string;
  options: PollOption[];
  status: 'open' | 'confirmed' | 'closed';
  confirmed_option_id: string | null;
  booking_id: string | null;
  created_at: string;
}

export interface PollVote {
  id: string;
  poll_id: string;
  option_id: string;
  voter_name: string;
  voter_email: string;
  created_at: string;
}

/** PostgREST returns one-to-one embeds as an object, but be tolerant of arrays. */
export function one<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}
