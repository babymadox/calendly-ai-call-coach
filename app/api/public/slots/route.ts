import { NextResponse } from 'next/server';
import { isUuid } from '@/lib/api/auth';
import { loadHost } from '@/lib/bookings/service';
import { getAvailableSlots } from '@/lib/scheduling/availability';
import { createAdminClient } from '@/lib/supabase/admin';
import type { EventType } from '@/lib/types';

export const dynamic = 'force-dynamic';

const MAX_RANGE_MS = 45 * 86_400_000;

/**
 * Public slot feed for the booking page.
 * GET ?event_type_id=…&from=ISO&to=ISO[&reschedule_token=…]
 */
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const eventTypeId = params.get('event_type_id');
  const from = new Date(params.get('from') ?? '');
  const to = new Date(params.get('to') ?? '');
  if (!isUuid(eventTypeId) || Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) {
    return NextResponse.json({ error: 'event_type_id, from and to are required.' }, { status: 400 });
  }
  if (to.getTime() - from.getTime() > MAX_RANGE_MS) {
    return NextResponse.json({ error: 'Range too large (max 45 days).' }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: eventType } = await admin.from('event_types').select('*').eq('id', eventTypeId).maybeSingle();
  if (!eventType || !eventType.is_active) return NextResponse.json({ error: 'Event type not found.' }, { status: 404 });

  let excludeBookingId: string | undefined;
  const token = params.get('reschedule_token');
  if (isUuid(token)) {
    const { data: booking } = await admin
      .from('bookings')
      .select('id')
      .eq('action_token', token)
      .eq('event_type_id', eventTypeId)
      .maybeSingle();
    excludeBookingId = booking?.id;
  }

  try {
    const host = await loadHost(eventType.host_id);
    const slots = await getAvailableSlots(admin, { eventType: eventType as EventType, host, from, to, excludeBookingId });
    return NextResponse.json(
      { slots, duration_minutes: eventType.duration_minutes },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error('[slots]', err);
    return NextResponse.json({ error: 'Could not load availability.' }, { status: 500 });
  }
}
