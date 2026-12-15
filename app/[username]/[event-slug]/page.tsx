import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import BookingFlow from '@/components/booking/BookingFlow';
import { getPublicEvent } from '@/lib/public-data';

export const dynamic = 'force-dynamic';

type Params = Promise<{ username: string; 'event-slug': string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const p = await params;
  const found = await getPublicEvent(p.username, p['event-slug']);
  return { title: found ? `${found.eventType.title} with ${found.host.full_name || found.host.username}` : 'Not found' };
}

export default async function PublicBookingPage({ params }: { params: Params }) {
  const p = await params;
  const found = await getPublicEvent(p.username, p['event-slug']);
  if (!found) notFound();

  return (
    <main className="px-4 py-10">
      <BookingFlow
        eventType={found.eventType}
        hostName={found.host.full_name || found.host.username}
        hostTimezone={found.host.timezone}
      />
    </main>
  );
}
