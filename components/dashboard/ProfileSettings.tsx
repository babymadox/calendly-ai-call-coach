'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import TimezoneSelect from '@/components/booking/TimezoneSelect';
import { createClient } from '@/lib/supabase/client';
import type { Profile } from '@/lib/types';

const USERNAME_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;
const RESERVED = ['dashboard', 'login', 'signup', 'api', 'auth', 'booking', 'embed', 'poll', 'settings', 'admin', 'www'];

export default function ProfileSettings({ profile, appUrl }: { profile: Profile; appUrl: string }) {
  const router = useRouter();
  const [fullName, setFullName] = useState(profile.full_name);
  const [username, setUsername] = useState(profile.username);
  const [timezone, setTimezone] = useState(profile.timezone);
  const [before, setBefore] = useState(String(profile.default_buffer_before));
  const [after, setAfter] = useState(String(profile.default_buffer_after));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setSaved(false);
    const slug = username.trim().toLowerCase();
    if (!USERNAME_RE.test(slug) || RESERVED.includes(slug)) {
      return setError('Username must be 3–40 characters: lowercase letters, numbers and dashes, and not a reserved word.');
    }
    const clamp = (value: string) => Math.max(0, Math.min(240, Math.floor(Number(value) || 0)));

    setBusy(true);
    const { error: updateError } = await createClient()
      .from('profiles')
      .update({
        full_name: fullName.trim(),
        username: slug,
        timezone,
        default_buffer_before: clamp(before),
        default_buffer_after: clamp(after),
      })
      .eq('id', profile.id);
    setBusy(false);
    if (updateError) return setError(updateError.code === '23505' ? 'That username is taken.' : updateError.message);
    setUsername(slug);
    setSaved(true);
    router.refresh();
  }

  return (
    <form onSubmit={save} className="card space-y-4">
      <h2 className="section-title">Profile and defaults</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="pf-name">
            Full name
          </label>
          <input id="pf-name" className="input" required maxLength={120} value={fullName} onChange={(e) => setFullName(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="pf-username">
            Username
          </label>
          <input id="pf-username" className="input" required value={username} onChange={(e) => setUsername(e.target.value.toLowerCase())} />
          <p className="hint break-all">
            {appUrl}/{username}
          </p>
        </div>
      </div>
      <div>
        <div className="label">Timezone</div>
        <TimezoneSelect value={timezone} onChange={setTimezone} />
        <p className="hint">Your weekly hours and date overrides are interpreted in this timezone.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="pf-before">
            Default buffer before meetings (min)
          </label>
          <input id="pf-before" type="number" min={0} max={240} className="input" value={before} onChange={(e) => setBefore(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="pf-after">
            Default buffer after meetings (min)
          </label>
          <input id="pf-after" type="number" min={0} max={240} className="input" value={after} onChange={(e) => setAfter(e.target.value)} />
        </div>
      </div>
      {error && <p className="alert-error">{error}</p>}
      {saved && <p className="alert-ok">Saved.</p>}
      <button className="btn-primary" disabled={busy}>
        {busy ? 'Saving…' : 'Save profile'}
      </button>
    </form>
  );
}
