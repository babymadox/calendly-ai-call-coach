import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import BookingFlow from '@/components/booking/BookingFlow';
import { getPublicEvent } from '@/lib/public-data';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Book a meeting', robots: { index: false } };

type Params = Promise<{ username: string; 'event-slug': string }>;

/** Chrome-free booking view, loaded in an iframe by public/embed.js. */
export default async function EmbedBookingPage({ params }: { params: Params }) {
  const p = await params;
  const found = await getPublicEvent(p.username, p['event-slug']);
  if (!found) notFound();

  return (
    <BookingFlow
      embed
      eventType={found.eventType}
      hostName={found.host.full_name || found.host.username}
      hostTimezone={found.host.timezone}
    />
  );
}
