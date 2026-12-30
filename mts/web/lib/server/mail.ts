import 'server-only';
import nodemailer from 'nodemailer';
import { db } from './db';

/**
 * Sending email: invitations, password resets and alerts. Through the Gmail
 * sender for now (EMAIL_MAILER / EMAIL_PASSWORD, as the iot-apps backend);
 * swapping to an MTS address later changes only those settings.
 *
 * MAIL_TRANSPORT=log keeps mail in the database instead of sending it — used by
 * the tests, so they never email made-up addresses. Every message, sent or not,
 * leaves a line in the `outbox` collection; a real one without its body, so no
 * link or code is ever stored there.
 */

export interface Mail {
  to: string;
  subject: string;
  text: string;
  /** Optional HTML version; the plain text stays for mail apps that show only text. */
  html?: string;
  /** What the email is for, for the outbox: invite, reset, alert, test… */
  kind: string;
}

const mode = () =>
  process.env.MAIL_TRANSPORT === 'log' || !process.env.EMAIL_MAILER || !process.env.EMAIL_PASSWORD
    ? 'log'
    : 'smtp';

let transport: nodemailer.Transporter | undefined;
function smtp(): nodemailer.Transporter {
  transport ??= nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: {
      user: process.env.EMAIL_MAILER,
      // Gmail app passwords are shown in groups of four; spaces pasted with them must go.
      pass: process.env.EMAIL_PASSWORD?.replace(/\s+/g, ''),
    },
    // Serverless can stall on outbound SMTP: fail fast instead of hanging the request.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  return transport;
}

/** Sends one email. Never throws: a failure is logged and returned as false. */
export async function sendMail(mail: Mail): Promise<boolean> {
  const outbox = (await db()).collection('outbox');
  const how = mode();
  if (how === 'log') {
    await outbox.insertOne({ ...mail, at: new Date(), transport: 'log', ok: true });
    return true;
  }
  try {
    await smtp().sendMail({
      from: process.env.EMAIL_FROM || `MTS Weather Portal <${process.env.EMAIL_MAILER}>`,
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
      ...(mail.html ? { html: mail.html } : {}),
    });
    await outbox.insertOne({
      to: mail.to,
      subject: mail.subject,
      kind: mail.kind,
      at: new Date(),
      transport: 'smtp',
      ok: true,
    });
    return true;
  } catch (e) {
    console.error('[mts mail]', e);
    await outbox.insertOne({
      to: mail.to,
      subject: mail.subject,
      kind: mail.kind,
      at: new Date(),
      transport: 'smtp',
      ok: false,
      error: e instanceof Error ? e.message.slice(0, 300) : 'send failed',
    });
    return false;
  }
}

/** The portal's address, for links in emails. */
export function appUrl(): string {
  return (process.env.APP_URL || 'http://localhost:3012').replace(/\/+$/, '');
}

const esc = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * A simple branded HTML email with one button. Tables and inline styles only,
 * so it shows the same in Gmail, Outlook and phone mail apps.
 */
export function buttonEmail(o: {
  greeting: string;
  lines: string[];
  button: string;
  url: string;
  footer: string[];
}): string {
  const p = (t: string) =>
    `<p style="margin:0 0 14px;font-size:15px;line-height:22px;color:#1f2937">${esc(t)}</p>`;
  const small = (t: string) =>
    `<p style="margin:0 0 6px;font-size:13px;line-height:19px;color:#6b7280">${esc(t)}</p>`;
  return `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f3f4f6">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:8px;font-family:Arial,Helvetica,sans-serif">
<tr><td style="background:#0b2545;border-radius:8px 8px 0 0;padding:16px 24px;color:#ffffff;font-size:16px;font-weight:bold">MTS Weather Monitoring Portal</td></tr>
<tr><td style="padding:24px">
${p(o.greeting)}
${o.lines.map(p).join('\n')}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 20px"><tr><td style="background:#1d4ed8;border-radius:6px">
<a href="${esc(o.url)}" style="display:inline-block;padding:12px 28px;font-size:15px;font-weight:bold;color:#ffffff;text-decoration:none">${esc(o.button)}</a>
</td></tr></table>
${o.footer.map(small).join('\n')}
</td></tr></table>
</td></tr></table></body></html>`;
}
