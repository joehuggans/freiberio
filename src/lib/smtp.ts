/**
 * @file Parse relay settings for account links, confirmed invoice emails and the standalone check.
 * Keep development delivery isolated. See docs/smtp.md.
 */

import { isIP } from "node:net";
import nodemailer from "nodemailer";
import addressparser from "nodemailer/lib/addressparser";
import { z } from "zod";

type SmtpConfig = {
  local: boolean;
  from: string;
  host: string;
  port: number;
  secure: boolean;
  auth?: { user: string; pass: string };
};

export function smtpEnabled(env: Record<string, string | undefined>) {
  return env.SMTP_ENABLED === undefined || env.SMTP_ENABLED === "true";
}

/**
 * Return a usable relay configuration or null when disabled or invalid. Local DDEV
 * delivery takes precedence over external credentials.
 */
export function smtpConfig(env: Record<string, string | undefined>): SmtpConfig | null {
  if (!smtpEnabled(env)) return null;
  // Never fall through to a real relay in DDEV, even with a custom project URL.
  if (env.IS_DDEV_PROJECT === "true") {
    return {
      local: true,
      from: "Freiberio <noreply@freiberio.ddev.site>",
      host: "127.0.0.1",
      port: 1025,
      secure: false,
    };
  }

  const host = env.SMTP_HOST?.trim();
  const from = env.MAIL_FROM?.trim();
  if (!host || (!z.hostname().safeParse(host).success && !isIP(host))) return null;
  if (!from || /[\r\n]/.test(from)) return null;
  const senders = addressparser(from);
  if (senders.length !== 1 || !z.email().safeParse(senders[0].address).success) return null;

  if (env.SMTP_SECURE && !["true", "false"].includes(env.SMTP_SECURE)) return null;
  const secure = env.SMTP_SECURE === "true";
  const portText = env.SMTP_PORT || (secure ? "465" : "587");
  const port = Number(portText);
  if (!/^\d+$/.test(portText) || port < 1 || port > 65535) return null;
  if ((port === 465 && !secure) || (port === 587 && secure)) return null;

  const user = env.SMTP_USER?.trim();
  const pass = env.SMTP_PASSWORD;
  if (!!user !== !!pass || (pass && !pass.trim())) return null;
  // Private relays can allow unauthenticated delivery. SES requires credentials.
  const ses = /^email-smtp(-fips)?\.[\w-]+\.(amazonaws\.com|api\.aws)$/i.test(host);
  const mailManager = /\.mail-manager-smtp(?:\.[\w-]+)?\.amazonaws\.com$/i.test(host);
  if (!user && (ses || mailManager)) return null;
  // Mail Manager accepts STARTTLS only. An invalid relay must not enable recovery.
  if (mailManager && (secure || (port !== 587 && port !== 25))) return null;
  return { local: false, from, host, port, secure, auth: user && pass ? { user, pass } : undefined };
}

/**
 * Create a transport with bounded timeouts and remote TLS requirements. The caller
 * owns the connection and closes it after use.
 */
export function createSmtpTransport(config: SmtpConfig) {
  const { local, from, ...connection } = config;
  return nodemailer.createTransport({
    ...connection,
    requireTLS: !local && !connection.secure,
    forceAuth: !!connection.auth,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 10_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  }, { from });
}
