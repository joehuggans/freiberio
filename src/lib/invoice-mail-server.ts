/**
 * @file One SMTP submission per encrypted invoice attempt. The authenticated
 * invoice-mail route supplies the workspace. Keep readable content out of the
 * database, response and logs. See docs/encryption.md.
 */

import addressparser from "nodemailer/lib/addressparser";
import type { PrismaClient } from "@/generated/prisma/client";
import { deliveryEvents, eventSettings } from "./invoice-events";
import { emailResultSchema, type EmailResult, type MailRequest } from "./invoice-send";
import { createSmtpTransport, smtpConfig } from "./smtp";

type Settings = Record<string, string | undefined>;

/** External invoice sending is opt-in for one verified owner of the configured sender. */
export function invoiceMailConfig(
  env: Settings,
  user: { email: string; emailVerified: boolean },
) {
  const config = smtpConfig(env);
  if (!config) return null;
  if (!config.local && (
    !user.emailVerified || !env.INVOICE_MAIL_OWNER ||
    env.INVOICE_MAIL_OWNER.trim().toLowerCase() !== user.email.toLowerCase()
  )) return null;
  const address = addressparser(config.from)[0]?.address;
  if (!address || address.length > 254) return null;
  const events = eventSettings(env);
  if (!config.local && (env.INVOICE_MAIL_CONFIGURATION_SET || env.INVOICE_MAIL_EVENT_SECRET) && !events)
    return null;
  return { config, sender: { address, local: config.local }, ...(events && { configurationSet: events.name }) };
}

type Config = NonNullable<ReturnType<typeof invoiceMailConfig>>;
type Submission = Extract<MailRequest, { action: "send" }>;

/** Require canonical base64url and a bounded PDF, never a path, URL or arbitrary MIME part. */
export function attachmentBytes(value: string) {
  const bytes = Buffer.from(value, "base64url");
  if (bytes.length > 10 * 1024 * 1024 || bytes.toString("base64url") !== value ||
      bytes.subarray(0, 5).toString("latin1") !== "%PDF-") return null;
  return bytes;
}

/**
 * Use the relay's final acknowledgement for the provider ID. Nodemailer's
 * locally generated Message-ID cannot correlate SES events. An ambiguous DATA
 * failure must leave the reservation closed to further submissions.
 */
export async function submitInvoiceMail(
  { config, sender, configurationSet, eventKey }: Config & { eventKey?: string },
  input: Submission,
  bytes: Buffer,
  connect = createSmtpTransport,
): Promise<EmailResult> {
  const transport = connect(config);
  try {
    const info = await transport.sendMail({
      from: config.from,
      to: input.recipient,
      envelope: { from: sender.address, to: [input.recipient] },
      subject: input.subject,
      text: input.message,
      attachments: [{ filename: input.filename, content: bytes, contentType: "application/pdf" }],
      headers: {
        "X-SES-MESSAGE-TAGS": "attempt=" + (eventKey ?? input.id),
        ...(configurationSet && { "X-SES-CONFIGURATION-SET": configurationSet }),
      },
    });
    const id = config.local
      ? info.messageId.replace(/^<|>$/g, "")
      : /^250 Ok\s+([A-Za-z0-9._@-]+)$/i.exec(info.response.trim())?.[1];
    if (info.accepted.length !== 1 || !/^250 /.test(info.response) || !id)
      return { state: "pending" };
    return emailResultSchema.parse({
      state: "accepted", messageId: id, acceptedAt: new Date().toISOString(), local: config.local,
    });
  } catch (error) {
    // Only a failure known to precede message submission is safe to retry.
    const command = (error as { command?: string })?.command;
    return { state: command && /^(CONN|EHLO|HELO|STARTTLS|AUTH(?: .*)?|MAIL FROM|RCPT TO)$/.test(command)
      ? "unsent" : "pending" };
  } finally {
    transport.close();
  }
}

/**
 * Only the worker claiming a ready row may call SMTP. A check atomically
 * retires an unused reservation, even if the original HTTP request arrives
 * later. No SQL transaction is held across the network call.
 */
export async function processInvoiceMail(
  db: PrismaClient,
  input: MailRequest,
  settings: Config | null,
  submit = submitInvoiceMail,
): Promise<EmailResult> {
  const { workspaceId, id } = input;
  const key = { workspaceId, id };
  if (input.action === "send" && settings &&
      input.sender.address === settings.sender.address && input.sender.local === settings.sender.local) {
    const bytes = attachmentBytes(input.pdf);
    if (bytes) {
      const eventKey = settings.configurationSet ? crypto.randomUUID() : undefined;
      const claim = await db.invoiceMailAttempt.updateMany({
        where: { ...key, state: "ready", createdAt: { gte: new Date(Date.now() - 300_000) } },
        data: { state: "sending", local: settings.sender.local, eventKey },
      });
      if (claim.count === 1) {
        const result = await submit({ ...settings, eventKey }, input, bytes);
        if (result.state !== "pending") {
          // A verified event may have resolved the same submission first.
          const saved = await db.invoiceMailAttempt.updateMany({
            where: { ...key, state: "sending" },
            data: result.state === "accepted"
              ? { ...result, acceptedAt: new Date(result.acceptedAt) }
              : { state: "unsent" },
          });
          if (saved.count) return result;
        }
      }
    }
  }
  await db.invoiceMailAttempt.updateMany({
    where: { ...key, state: "ready" }, data: { state: "unsent" },
  });
  const row = await db.invoiceMailAttempt.findUnique({
    where: { workspaceId_id: key }, include: { events: true },
  });
  if (row?.state === "accepted") return emailResultSchema.parse({
    state: row.state, messageId: row.messageId, acceptedAt: row.acceptedAt?.toISOString(), local: row.local,
    ...(row.events.length && { events: deliveryEvents(row.events) }),
  });
  return { state: row?.state === "unsent" ? "unsent" : "pending" };
}
