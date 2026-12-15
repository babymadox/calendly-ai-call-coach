import Link from 'next/link';
import ApiKeyManager, { type ApiKeyRow } from '@/components/dashboard/ApiKeyManager';
import GoogleConnection from '@/components/dashboard/GoogleConnection';
import ProfileSettings from '@/components/dashboard/ProfileSettings';
import WebhookSettings from '@/components/dashboard/WebhookSettings';
import { getAppUrl } from '@/lib/env';
import { getSessionProfile } from '@/lib/supabase/server';

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ google?: string; google_error?: string }>;
}) {
  const query = await searchParams;
  const { supabase, profile } = await getSessionProfile();
  if (!profile) return null;
  const { data: keys } = await supabase
    .from('api_keys')
    .select('id, name, key_prefix, last_used_at, is_active, created_at')
    .order('created_at', { ascending: false });

  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="page-title">Settings</h1>

      {query.google === 'connected' && !query.google_error && (
        <p className="alert-ok">Google connected. Your Calendly_Coach_Recordings folder is ready in Drive.</p>
      )}
      {query.google_error && <p className="alert-error">{query.google_error}</p>}

      <GoogleConnection
        connected={profile.google_connected}
        googleEmail={profile.google_email}
        folderId={profile.drive_recordings_folder_id}
      />
      <ProfileSettings profile={profile} appUrl={getAppUrl()} />

      <section className="card space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="section-title">API keys</h2>
            <p className="hint">Bearer tokens for the REST API. The full key is shown once, when you create it.</p>
          </div>
          <Link href="/dashboard/settings/api" className="btn btn-sm shrink-0">
            API docs and playground
          </Link>
        </div>
        <ApiKeyManager initial={(keys ?? []) as ApiKeyRow[]} />
      </section>

      <WebhookSettings hostId={profile.id} initialUrl={profile.outbound_webhook_url} initialSecret={profile.outbound_webhook_secret} />
    </div>
  );
}
