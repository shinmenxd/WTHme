// Email delivery abstraction. Modes:
//   dev    - stores messages in memory and a file under DATA_DIR (local
//            development/test only; never production or staging)
//   resend - sends through the Resend HTTP API (RESEND_API_KEY, MAIL_FROM)
//   smtp   - sends through SMTP (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_SECURE, MAIL_FROM)
//   none   - production fallback: logs a warning without tokens and reports not delivered
// Reset/verification tokens are never written to logs.

import fs from 'node:fs';
import path from 'node:path';

export function createMailer(env = process.env, dataDir = './data') {
  // The dev outbox holds live reset/verify tokens, so it exists only in
  // plainly-local environments. A staging deploy (NODE_ENV=staging, or any
  // other non-development value) must not silently collect tokens just
  // because it is not literally "production".
  const isLocalEnv = !env.NODE_ENV || env.NODE_ENV === 'development' || env.NODE_ENV === 'test';
  const requested = String(env.MAIL_PROVIDER || '').toLowerCase();
  const mode = requested === 'dev' && !isLocalEnv ? 'none' : requested || (isLocalEnv ? 'dev' : 'none');
  const from = env.MAIL_FROM || 'Wthme <no-reply@wthme.local>';
  const outbox = [];
  const outboxFile = path.join(dataDir, 'mail-outbox.json');

  function recordDev(message) {
    // Only dev/test mode stores full message content. Production never stores tokens here.
    outbox.push({ ...message, at: new Date().toISOString() });
    if (outbox.length > 50) outbox.shift();
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(outboxFile, JSON.stringify(outbox.slice(-20), null, 2));
    } catch {
      // Dev outbox is best-effort.
    }
  }

  async function sendViaResend(message) {
    const apiKey = env.RESEND_API_KEY;
    if (!apiKey) throw new Error('RESEND_API_KEY is not set.');
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: env.MAIL_FROM || 'Wthme <onboarding@resend.dev>',
        to: [message.to],
        subject: message.subject,
        text: message.text,
        html: message.html,
      }),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`Resend returned ${response.status}: ${detail.slice(0, 200)}`);
    }
  }

  async function sendViaSmtp(message) {
    if (!env.SMTP_HOST) throw new Error('SMTP_HOST is not set.');
    const nodemailer = await import('nodemailer');
    const port = Number(env.SMTP_PORT) || 587;
    const transport = nodemailer.default.createTransport({
      host: env.SMTP_HOST,
      port,
      secure: env.SMTP_SECURE === '1' || env.SMTP_SECURE === 'true' || port === 465,
      auth:
        env.SMTP_USER || env.SMTP_PASS
          ? { user: env.SMTP_USER || '', pass: env.SMTP_PASS || '' }
          : undefined,
    });
    await transport.sendMail({
      from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
  }

  return {
    mode,
    from,
    isDev: mode === 'dev' && isLocalEnv,
    async send(message) {
      const payload = {
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html || undefined,
      };
      if (mode === 'dev' && isLocalEnv) {
        recordDev(payload);
        return { delivered: true, mode: 'dev' };
      }
      if (mode === 'resend') {
        await sendViaResend(payload);
        return { delivered: true, mode: 'resend' };
      }
      if (mode === 'smtp') {
        await sendViaSmtp(payload);
        return { delivered: true, mode: 'smtp' };
      }
      // Production with no provider configured: never log the token or body.
      return { delivered: false, mode: 'none' };
    },
    /** Test/dev only. Returns messages including tokens. Never available in production. */
    getDevOutbox() {
      if (!isLocalEnv || mode !== 'dev') return [];
      return outbox;
    },
  };
}
