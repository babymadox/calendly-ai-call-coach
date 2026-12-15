import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getPublicEventTypes, getPublicHost } from '@/lib/public-data';

export const dynamic = 'force-dynamic';

type Params = Promise<{ username: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const host = await getPublicHost((await params).username);
  return { title: host ? `Book time with ${host.full_name || host.username}` : 'Not found' };
}

export default async function HostPage({ params }: { params: Params }) {
  const host = await getPublicHost((await params).username);
  if (!host) notFound();
  const eventTypes = await getPublicEventTypes(host.id);

  return (
    <main className="mx-auto max-w-2xl px-4 py-12">
      <h1 className="text-2xl font-semibold">{host.full_name || host.username}</h1>
      <p className="mt-1 text-sm text-slate-600">Pick a meeting type to see available times.</p>
      <ul className="mt-6 space-y-3">
        {eventTypes.map((eventType) => (
          <li key={eventType.id}>
            <Link href={`/${host.username}/${eventType.slug}`} className="card block transition hover:border-brand-500">
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold">{eventType.title}</span>
                <span className="text-sm text-slate-500">{eventType.duration_minutes} min</span>
              </div>
              {eventType.description && <p className="mt-1 line-clamp-2 text-sm text-slate-600">{eventType.description}</p>}
            </Link>
          </li>
        ))}
        {!eventTypes.length && <li className="card text-sm text-slate-600">No meeting types are available right now.</li>}
      </ul>
    </main>
  );
}
