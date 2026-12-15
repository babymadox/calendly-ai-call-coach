/**
 * Outbound webhooks. Signed POSTs to profiles.outbound_webhook_url:
 *   X-Webhook-Signature: sha256=<hex HMAC-SHA256(secret, `${timestamp}.${rawBody}`)>
 *   X-Webhook-Timestamp: <unix seconds>
 */
import { hmacSha256Hex } from '@/lib/crypto';
import { createAdminClient } from '@/lib/supabase/admin';

export type WebhookEvent = 'booking.created' | 'booking.rescheduled' | 'booking.cancelled' | 'meeting.analyzed';

/** Refuse obviously internal targets so the webhook cannot be used to probe private networks. */
export function isSafeWebhookUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return false;
  }
  if (/^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return false;
  if (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) return false;
  return true;
}

export function signWebhook(secret: string, timestamp: number, body: string): string {
  return `sha256=${hmacSha256Hex(secret, `${timestamp}.${body}`)}`;
}

/** Never throws: webhook delivery must not break the booking or analysis flow. */
export async function dispatchWebhook(hostId: string, event: WebhookEvent, data: unknown): Promise<void> {
  try {
    const { data: profile } = await createAdminClient()
      .from('profiles')
      .select('outbound_webhook_url, outbound_webhook_secret')
      .eq('id', hostId)
      .single();
    const url = profile?.outbound_webhook_url;
    if (!url || !isSafeWebhookUrl(url)) return;

    const timestamp = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({
      id: crypto.randomUUID(),
      event,
      created_at: new Date().toISOString(),
      data,
    });
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': 'CalendlyCoach-Webhooks/1.0',
      'X-Webhook-Event': event,
      'X-Webhook-Timestamp': String(timestamp),
    };
    if (profile.outbound_webhook_secret) {
      headers['X-Webhook-Signature'] = signWebhook(profile.outbound_webhook_secret, timestamp, body);
    }

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) console.error(`[webhook] ${event} → ${res.status}`);
  } catch (err) {
    console.error(`[webhook] ${event} delivery failed`, err);
  }
}
