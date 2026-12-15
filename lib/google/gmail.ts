/** Gmail sender: builds a MIME message (optional .ics attachment) and sends it as the host. */
import { createAdminClient } from '@/lib/supabase/admin';
import { googleJson } from './oauth';

export interface OutgoingEmail {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  ics?: { filename: string; content: string; method: 'REQUEST' | 'CANCEL' };
}

const CRLF = '\r\n';

/** RFC 2047 encoded-word for non-ASCII header values. */
function encodeHeader(value: string): string {
  const clean = value.replace(/[\r\n]+/g, ' ');
  return /^[\x20-\x7e]*$/.test(clean) ? clean : `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

function base64Lines(content: string): string {
  return (Buffer.from(content, 'utf8').toString('base64').match(/.{1,76}/g) ?? []).join(CRLF);
}

function sanitizeAddress(address: string): string {
  return address.replace(/[\r\n<>,;"]/g, '').trim();
}

export function buildMimeMessage(email: OutgoingEmail, from: { name: string; address: string | null }): string {
  const mixed = `mixed_${crypto.randomUUID()}`;
  const alt = `alt_${crypto.randomUUID()}`;
  const recipients = (Array.isArray(email.to) ? email.to : [email.to]).map(sanitizeAddress).filter(Boolean);

  const headers = [
    from.address ? `From: ${encodeHeader(from.name || from.address)} <${sanitizeAddress(from.address)}>` : null,
    `To: ${recipients.join(', ')}`,
    email.replyTo ? `Reply-To: ${sanitizeAddress(email.replyTo)}` : null,
    `Subject: ${encodeHeader(email.subject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${mixed}"`,
  ].filter(Boolean);

  const parts = [
    `--${mixed}`,
    `Content-Type: multipart/alternative; boundary="${alt}"`,
    '',
    `--${alt}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(email.text),
    `--${alt}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(email.html),
    `--${alt}--`,
  ];

  if (email.ics) {
    parts.push(
      `--${mixed}`,
      `Content-Type: text/calendar; charset=UTF-8; method=${email.ics.method}; name="${email.ics.filename}"`,
      `Content-Disposition: attachment; filename="${email.ics.filename}"`,
      'Content-Transfer-Encoding: base64',
      '',
      base64Lines(email.ics.content),
    );
  }
  parts.push(`--${mixed}--`, '');

  return [...headers, '', ...parts].join(CRLF);
}

/** Send through the Gmail API as the connected host. Throws when Google is not connected. */
export async function sendEmail(hostId: string, email: OutgoingEmail): Promise<void> {
  const { data: profile } = await createAdminClient()
    .from('profiles')
    .select('full_name, google_email')
    .eq('id', hostId)
    .single();

  const mime = buildMimeMessage(email, {
    name: profile?.full_name ?? '',
    address: profile?.google_email ?? null,
  });
  await googleJson(hostId, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    body: JSON.stringify({ raw: Buffer.from(mime, 'utf8').toString('base64url') }),
  });
}
