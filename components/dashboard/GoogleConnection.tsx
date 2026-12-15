'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

interface Props {
  connected: boolean;
  googleEmail: string | null;
  folderId: string | null;
}

export default function GoogleConnection({ connected, googleEmail, folderId }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function disconnect() {
    if (!window.confirm('Disconnect Google? Calendar sync, emails and Drive recording will stop until you reconnect.')) return;
    setBusy(true);
    await fetch('/api/google/disconnect', { method: 'POST' });
    setBusy(false);
    router.refresh();
  }

  async function sync() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/drive/sync', { method: 'POST' });
      const body = await res.json();
      if (!res.ok) setMessage(body.error ?? 'Sync failed.');
      else if (body.results?.[0]?.error) setMessage(body.results[0].error);
      else setMessage(`Scanned ${body.results?.[0]?.scanned ?? 0} files · ${body.registered} new recording(s) linked · ${body.analyses_started} analysis run(s) started.`);
    } catch {
      setMessage('Network error.');
    }
    setBusy(false);
  }

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="section-title">Google account</h2>
          <p className="hint">
            Calendar (free/busy and events with Meet links), Drive (recording storage) and Gmail (confirmations,
            reminders, follow-ups).
          </p>
        </div>
        {connected ? (
          <span className="badge border-emerald-200 bg-emerald-50 text-emerald-800">Connected</span>
        ) : (
          <span className="badge border-slate-200 bg-slate-100 text-slate-600">Not connected</span>
        )}
      </div>

      {connected ? (
        <>
          <p className="text-sm text-slate-700">
            Signed in as <span className="font-medium">{googleEmail ?? 'your Google account'}</span>.
            {folderId && (
              <>
                {' '}
                Recordings are saved to{' '}
                <a className="text-brand-600 underline" href={`https://drive.google.com/drive/folders/${folderId}`} target="_blank" rel="noreferrer">
                  Calendly_Coach_Recordings
                </a>
                .
              </>
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            <button className="btn" onClick={sync} disabled={busy}>
              Sync Drive now
            </button>
            <a className="btn" href="/api/google/connect">
              Reconnect
            </a>
            <button className="btn-danger" onClick={disconnect} disabled={busy}>
              Disconnect
            </button>
          </div>
          {message && <p className="text-sm text-slate-600">{message}</p>}
        </>
      ) : (
        <a className="btn-primary" href="/api/google/connect">
          Connect Google
        </a>
      )}
    </section>
  );
}
