/** Transactional email bodies. Every template returns matching HTML and plain text. */
import { formatRange } from '@/lib/scheduling/timezone';

export interface EmailContent {
  subject: string;
  html: string;
  text: string;
}

export interface BookingEmailContext {
  eventTitle: string;
  hostName: string;
  inviteeName: string;
  inviteeEmail: string;
  start: string;
  end: string;
  /** Timezone the recipient reads the time in. */
  timezone: string;
  location: string;
  manageUrl: string;
  answers?: Array<{ label: string; answer: string }>;
  reason?: string | null;
}

export const esc = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const linkify = (value: string) =>
  /^https?:\/\//i.test(value) ? `<a href="${esc(value)}" style="color:#2754e0">${esc(value)}</a>` : esc(value);

function layout(heading: string, rows: Array<[string, string]>, bodyHtml: string, cta?: { label: string; url: string }) {
  const table = rows
    .map(
      ([label, value]) =>
        `<tr><td style="padding:6px 16px 6px 0;color:#64748b;vertical-align:top;white-space:nowrap">${esc(label)}</td><td style="padding:6px 0;color:#0f172a">${value}</td></tr>`,
    )
    .join('');
  return `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
<div style="max-width:560px;margin:0 auto;padding:24px">
  <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:28px">
    <h1 style="margin:0 0 16px;font-size:20px;color:#0f172a">${esc(heading)}</h1>
    ${bodyHtml}
    <table style="border-collapse:collapse;font-size:14px;margin:16px 0">${table}</table>
    ${cta ? `<p style="margin:20px 0 0"><a href="${esc(cta.url)}" style="display:inline-block;background:#2754e0;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-size:14px">${esc(cta.label)}</a></p>` : ''}
  </div>
</div></body></html>`;
}

function detailRows(ctx: BookingEmailContext, counterpart: 'host' | 'invitee'): Array<[string, string]> {
  const rows: Array<[string, string]> = [
    ['What', esc(ctx.eventTitle)],
    ['When', esc(formatRange(ctx.start, ctx.end, ctx.timezone))],
    ['Where', linkify(ctx.location)],
    counterpart === 'host'
      ? ['With', esc(ctx.hostName)]
      : ['Invitee', `${esc(ctx.inviteeName)} &lt;${esc(ctx.inviteeEmail)}&gt;`],
  ];
  return rows;
}

function detailText(ctx: BookingEmailContext, counterpart: 'host' | 'invitee'): string {
  return [
    `What:  ${ctx.eventTitle}`,
    `When:  ${formatRange(ctx.start, ctx.end, ctx.timezone)}`,
    `Where: ${ctx.location}`,
    counterpart === 'host' ? `With:  ${ctx.hostName}` : `Invitee: ${ctx.inviteeName} <${ctx.inviteeEmail}>`,
  ].join('\n');
}

export function inviteeConfirmationEmail(ctx: BookingEmailContext, rescheduled = false): EmailContent {
  const heading = rescheduled ? 'Your meeting was rescheduled' : 'Your meeting is confirmed';
  return {
    subject: `${rescheduled ? 'Rescheduled' : 'Confirmed'}: ${ctx.eventTitle} with ${ctx.hostName}`,
    html: layout(
      heading,
      detailRows(ctx, 'host'),
      `<p style="margin:0;font-size:14px;color:#334155">Hi ${esc(ctx.inviteeName)}, a calendar invite is attached.</p>`,
      { label: 'Reschedule or cancel', url: ctx.manageUrl },
    ),
    text: `${heading}\n\nHi ${ctx.inviteeName}, a calendar invite is attached.\n\n${detailText(ctx, 'host')}\n\nReschedule or cancel: ${ctx.manageUrl}\n`,
  };
}

export function hostNotificationEmail(ctx: BookingEmailContext, dashboardUrl: string, rescheduled = false): EmailContent {
  const heading = rescheduled ? 'A meeting was rescheduled' : 'New booking';
  const answers = ctx.answers ?? [];
  const answersHtml = answers.length
    ? `<div style="margin-top:8px;font-size:14px;color:#334155"><strong>Intake answers</strong><ul style="margin:6px 0 0;padding-left:18px">${answers
        .map((a) => `<li><em>${esc(a.label)}</em> — ${esc(a.answer)}</li>`)
        .join('')}</ul></div>`
    : '';
  const answersText = answers.length
    ? `\n\nIntake answers:\n${answers.map((a) => `- ${a.label}: ${a.answer}`).join('\n')}`
    : '';
  return {
    subject: `${heading}: ${ctx.inviteeName} — ${ctx.eventTitle}`,
    html: layout(heading, detailRows(ctx, 'invitee'), answersHtml, { label: 'Open in dashboard', url: dashboardUrl }),
    text: `${heading}\n\n${detailText(ctx, 'invitee')}${answersText}\n\nDashboard: ${dashboardUrl}\n`,
  };
}

export function cancellationEmail(ctx: BookingEmailContext, recipient: 'host' | 'invitee'): EmailContent {
  const reason = ctx.reason ? ctx.reason : 'No reason given';
  const rows = detailRows(ctx, recipient === 'invitee' ? 'host' : 'invitee');
  rows.push(['Reason', esc(reason)]);
  return {
    subject: `Cancelled: ${ctx.eventTitle} (${recipient === 'host' ? ctx.inviteeName : ctx.hostName})`,
    html: layout('Meeting cancelled', rows, ''),
    text: `Meeting cancelled\n\n${detailText(ctx, recipient === 'invitee' ? 'host' : 'invitee')}\nReason: ${reason}\n`,
  };
}

export function reminderEmail(ctx: BookingEmailContext, kind: '24h' | '15m'): EmailContent {
  const lead = kind === '24h' ? 'is coming up tomorrow' : 'starts in about 15 minutes';
  return {
    subject: `Reminder: ${ctx.eventTitle} ${kind === '24h' ? 'tomorrow' : 'in 15 minutes'}`,
    html: layout(
      'Meeting reminder',
      detailRows(ctx, 'host'),
      `<p style="margin:0;font-size:14px;color:#334155">Hi ${esc(ctx.inviteeName)}, your meeting with ${esc(ctx.hostName)} ${lead}.</p>`,
      { label: 'Reschedule or cancel', url: ctx.manageUrl },
    ),
    text: `Hi ${ctx.inviteeName}, your meeting with ${ctx.hostName} ${lead}.\n\n${detailText(ctx, 'host')}\n\nReschedule or cancel: ${ctx.manageUrl}\n`,
  };
}

/** Wrap a plain-text body written in the follow-up composer as simple HTML. */
export function plainTextToHtml(body: string): string {
  return `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.55;color:#0f172a">${esc(
    body,
  )
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${p.replace(/\n/g, '<br>')}</p>`)
    .join('')}</div>`;
}
