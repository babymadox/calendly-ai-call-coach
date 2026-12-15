/** Server-side loaders for public (unauthenticated) pages. Only safe columns leave this module. */
import type { PublicEventType } from '@/components/booking/BookingFlow';
import { createAdminClient } from '@/lib/supabase/admin';

export interface PublicHost {
  id: string;
  full_name: string;
  username: string;
  timezone: string;
}

const USERNAME_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;

export async function getPublicHost(username: string): Promise<PublicHost | null> {
  const clean = decodeURIComponent(username).toLowerCase();
  if (!USERNAME_RE.test(clean)) return null;
  const { data } = await createAdminClient()
    .from('profiles')
    .select('id, full_name, username, timezone')
    .eq('username', clean)
    .maybeSingle();
  return data ?? null;
}

const PUBLIC_EVENT_COLUMNS = 'id, title, slug, description, duration_minutes, location_type, custom_questions';

export async function getPublicEventTypes(hostId: string): Promise<Array<PublicEventType & { slug: string }>> {
  const { data } = await createAdminClient()
    .from('event_types')
    .select(PUBLIC_EVENT_COLUMNS)
    .eq('host_id', hostId)
    .eq('is_active', true)
    .order('created_at');
  return (data ?? []) as Array<PublicEventType & { slug: string }>;
}

export async function getPublicEvent(
  username: string,
  slug: string,
): Promise<{ host: PublicHost; eventType: PublicEventType } | null> {
  const host = await getPublicHost(username);
  if (!host) return null;
  const { data } = await createAdminClient()
    .from('event_types')
    .select(PUBLIC_EVENT_COLUMNS)
    .eq('host_id', host.id)
    .eq('slug', decodeURIComponent(slug).toLowerCase())
    .eq('is_active', true)
    .maybeSingle();
  if (!data) return null;
  return { host, eventType: data as PublicEventType };
}
