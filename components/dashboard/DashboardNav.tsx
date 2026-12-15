'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const LINKS = [
  { href: '/dashboard', label: 'Overview', exact: true },
  { href: '/dashboard/meetings', label: 'Meetings' },
  { href: '/dashboard/insights', label: 'Insights' },
  { href: '/dashboard/event-types', label: 'Event types' },
  { href: '/dashboard/availability', label: 'Availability' },
  { href: '/dashboard/polls', label: 'Polls' },
  { href: '/dashboard/settings', label: 'Settings' },
];

export default function DashboardNav({ name, username }: { name: string; username: string }) {
  const pathname = usePathname();
  return (
    <aside className="border-b border-slate-200 bg-white md:sticky md:top-0 md:h-screen md:w-56 md:shrink-0 md:border-b-0 md:border-r">
      <div className="flex h-full flex-col px-4 py-4">
        <Link href="/dashboard" className="text-base font-semibold">
          Calendly Coach
        </Link>
        <nav className="mt-4 flex gap-1 overflow-x-auto md:flex-col md:overflow-visible" aria-label="Dashboard">
          {LINKS.map((link) => {
            const active = link.exact ? pathname === link.href : pathname.startsWith(link.href);
            return (
              <Link
                key={link.href}
                href={link.href}
                aria-current={active ? 'page' : undefined}
                className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm ${
                  active ? 'bg-brand-50 font-semibold text-brand-700' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {link.label}
              </Link>
            );
          })}
        </nav>
        <div className="mt-4 hidden border-t border-slate-200 pt-4 text-sm md:mt-auto md:block">
          <div className="truncate font-medium">{name}</div>
          <Link href={`/${username}`} target="_blank" className="block truncate text-xs text-brand-600 hover:underline">
            /{username}
          </Link>
          <form action="/auth/signout" method="post" className="mt-3">
            <button className="btn btn-sm w-full">Sign out</button>
          </form>
        </div>
      </div>
    </aside>
  );
}
