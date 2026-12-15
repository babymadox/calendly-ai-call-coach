'use client';

import { useState } from 'react';
import CopyButton from './CopyButton';

export interface ApiKeyRow {
  id: string;
  name: string;
  key_prefix: string;
  last_used_at: string | null;
  is_active: boolean;
  created_at: string;
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

export default function ApiKeyManager({ initial }: { initial: ApiKeyRow[] }) {
  const [keys, setKeys] = useState(initial);
  const [name, setName] = useState('');
  const [fresh, setFresh] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setFresh(null);
    try {
      const res = await fetch('/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const body = await res.json();
      if (!res.ok) setError(body.error ?? 'Could not create the key.');
      else {
        setKeys((prev) => [body.key, ...prev]);
        setFresh(body.token);
        setName('');
      }
    } catch {
      setError('Network error.');
    }
    setBusy(false);
  }

  async function revoke(key: ApiKeyRow) {
    if (!window.confirm(`Revoke "${key.name}"? Anything using this key stops working immediately.`)) return;
    const res = await fetch(`/api/keys?id=${key.id}`, { method: 'DELETE' });
    if (!res.ok) return setError('Could not revoke the key.');
    setKeys((prev) => prev.map((k) => (k.id === key.id ? { ...k, is_active: false } : k)));
  }

  return (
    <div className="space-y-4">
      <form onSubmit={create} className="flex flex-wrap items-end gap-3">
        <div className="min-w-[14rem] flex-1">
          <label className="label" htmlFor="key-name">
            Key name
          </label>
          <input id="key-name" className="input" required maxLength={80} placeholder="e.g. CRM integration" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <button className="btn-primary" disabled={busy}>
          {busy ? 'Generating…' : 'Generate key'}
        </button>
      </form>

      {fresh && (
        <div className="alert-warn space-y-2">
          <p className="font-medium">Copy this key now. It will not be shown again.</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="break-all rounded bg-white px-2 py-1 text-xs">{fresh}</code>
            <CopyButton text={fresh} />
          </div>
        </div>
      )}
      {error && <p className="alert-error">{error}</p>}

      {keys.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-slate-500">
              <tr>
                <th className="py-2 pr-4 font-medium">Name</th>
                <th className="py-2 pr-4 font-medium">Key</th>
                <th className="py-2 pr-4 font-medium">Created</th>
                <th className="py-2 pr-4 font-medium">Last used</th>
                <th className="py-2 font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {keys.map((key) => (
                <tr key={key.id} className={key.is_active ? '' : 'text-slate-400'}>
                  <td className="py-2 pr-4">{key.name}</td>
                  <td className="py-2 pr-4 font-mono text-xs">{key.key_prefix}…</td>
                  <td className="py-2 pr-4">{day(key.created_at)}</td>
                  <td className="py-2 pr-4">{key.last_used_at ? day(key.last_used_at) : 'Never'}</td>
                  <td className="py-2 text-right">
                    {key.is_active ? (
                      <button type="button" className="btn-danger btn-sm" onClick={() => revoke(key)}>
                        Revoke
                      </button>
                    ) : (
                      'Revoked'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
