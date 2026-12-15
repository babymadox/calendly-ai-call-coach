'use client';

import { useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import CopyButton from './CopyButton';

function generateSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return 'whsec_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

interface Props {
  hostId: string;
  initialUrl: string | null;
  initialSecret: string | null;
}

export default function WebhookSettings({ hostId, initialUrl, initialSecret }: Props) {
  const [url, setUrl] = useState(initialUrl ?? '');
  const [secret, setSecret] = useState(initialSecret ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setSaved(false);
    const cleanUrl = url.trim();
    if (cleanUrl && !/^https:\/\/.+/i.test(cleanUrl)) return setError('The webhook URL must start with https://');
    const nextSecret = cleanUrl ? secret || generateSecret() : '';

    setBusy(true);
    const { error: updateError } = await createClient()
      .from('profiles')
      .update({ outbound_webhook_url: cleanUrl || null, outbound_webhook_secret: nextSecret || null })
      .eq('id', hostId);
    setBusy(false);
    if (updateError) return setError(updateError.message);
    setSecret(nextSecret);
    setSaved(true);
  }

  return (
    <form onSubmit={save} className="card space-y-4">
      <div>
        <h2 className="section-title">Outbound webhook</h2>
        <p className="hint">
          Receives a signed POST on <code>booking.created</code>, <code>booking.rescheduled</code>,{' '}
          <code>booking.cancelled</code> and <code>meeting.analyzed</code>.
        </p>
      </div>
      <div>
        <label className="label" htmlFor="wh-url">
          Endpoint URL
        </label>
        <input id="wh-url" type="url" className="input" placeholder="https://example.com/webhooks/call-coach" value={url} onChange={(e) => setUrl(e.target.value)} />
        <p className="hint">Leave empty to turn webhooks off.</p>
      </div>
      {secret && (
        <div>
          <div className="label">Signing secret</div>
          <div className="flex flex-wrap items-center gap-2">
            <code className="break-all rounded bg-slate-100 px-2 py-1 text-xs">{secret}</code>
            <CopyButton text={secret} />
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setSecret(generateSecret());
                setSaved(false);
              }}
            >
              Rotate
            </button>
          </div>
          <p className="hint">
            Verify <code>X-Webhook-Signature</code> = <code>sha256=HMAC_SHA256(secret, timestamp + &quot;.&quot; + rawBody)</code> using the{' '}
            <code>X-Webhook-Timestamp</code> header. Save after rotating.
          </p>
        </div>
      )}
      {error && <p className="alert-error">{error}</p>}
      {saved && <p className="alert-ok">Webhook settings saved.</p>}
      <button className="btn-primary" disabled={busy}>
        {busy ? 'Saving…' : 'Save webhook'}
      </button>
    </form>
  );
}
