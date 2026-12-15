import { apiError, apiOk, authenticateApiKey } from '@/lib/api/auth';
import { getAppUrl } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

/** GET /api/v1/event-types — active event types with goals and intake schema. */
export async function GET(req: Request) {
  const auth = await authenticateApiKey(req);
  if (!auth.ok) return auth.response;

  const admin = createAdminClient();
  const [{ data: profile }, { data, error }] = await Promise.all([
    admin.from('profiles').select('username').eq('id', auth.hostId).single(),
    admin
      .from('event_types')
      .select(
        'id, title, slug, description, duration_minutes, location_type, custom_location, buffer_before, buffer_after, min_notice_minutes, max_bookings_per_day, custom_questions, call_goals, must_ask_questions, created_at',
      )
      .eq('host_id', auth.hostId)
      .eq('is_active', true)
      .order('created_at'),
  ]);
  if (error) return apiError(500, 'internal_error', 'Could not load event types.');

  return apiOk({
    data: (data ?? []).map((eventType) => ({
      ...eventType,
      booking_url: profile ? `${getAppUrl(req)}/${profile.username}/${eventType.slug}` : null,
    })),
  });
}
