import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import DashboardNav from '@/components/dashboard/DashboardNav';
import { getSessionProfile } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Dashboard' };
export const dynamic = 'force-dynamic';

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { user, profile } = await getSessionProfile();
  if (!user) redirect('/login?next=/dashboard');
  if (!profile) {
    return (
      <main className="mx-auto max-w-lg px-4 py-20">
        <p className="alert-error">
          Your account has no profile row. Make sure supabase/migrations/001_init.sql was applied before signing up, then
          sign up again.
        </p>
      </main>
    );
  }

  return (
    <div className="min-h-screen md:flex">
      <DashboardNav name={profile.full_name || profile.email} username={profile.username} />
      <main className="min-w-0 flex-1 px-4 py-6 md:px-8 md:py-8">
        {!profile.google_connected && (
          <p className="alert-warn mb-6">
            Google is not connected, so calendar sync, Meet links, emails and Drive recording are off.{' '}
            <a className="font-medium underline" href="/dashboard/settings">
              Connect Google
            </a>
          </p>
        )}
        {children}
      </main>
    </div>
  );
}
