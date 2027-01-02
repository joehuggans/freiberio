/**
 * @file Receive the small EventBridge projection described in docs/smtp.md.
 * Correlate SES evidence with one external submission, independently of any
 * signed-in browser. Never accept or persist a raw provider payload.
 */

import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { deliveryKindSchema, mergeEvents } from "./invoice-send";

type Settings = Record<string, string | undefined>;

/** Both halves of the integration are optional and disabled inside DDEV. */
export function eventSettings(env: Settings) {
  const name = env.INVOICE_MAIL_CONFIGURATION_SET;
  const secret = env.INVOICE_MAIL_EVENT_SECRET;
  if (env.IS_DDEV_PROJECT === "true" || !name || !/^[a-zA-Z0-9_-]{1,64}$/.test(name) ||
      !secret || !/^[a-f0-9]{64}$/.test(secret)) return null;
  return { name, secret };
}

/** Only the dedicated HTTPS connection key authorises delivery updates. */
export function authorizedEvent(env: Settings, supplied: string | null) {
  const settings = eventSettings(env);
  if (!settings || !supplied || !/^[a-f0-9]{64}$/.test(supplied)) return false;
  return timingSafeEqual(Buffer.from(settings.secret), Buffer.from(supplied));
}

const eventKinds = {
  "Email Sent": "sent",
  "Email Delivery Delayed": "delayed",
  "Email Delivered": "delivered",
  "Email Bounced": "bounced",
} as const;

const instant = z.iso.datetime().refine((value) => Number(value.slice(0, 4)) >= 2000);
export const providerEventSchema = z.strictObject({
  eventKey: z.uuidv4().lowercase(),
  messageId: z.string().regex(/^[A-Za-z0-9-]{1,254}$/),
  type: z.enum(Object.keys(eventKinds) as (keyof typeof eventKinds)[]),
  sentAt: instant,
  at: instant,
});

/**
 * A trusted event can arrive before SMTP returns or after a worker crash.
 * Only the first acceptance can bind the tag to a provider ID. Never reuse
 * that tag for a resend, or trust a client-supplied attempt ID as a tag.
 */
export async function recordProviderEvent(db: PrismaClient, event: z.infer<typeof providerEventSchema>) {
  const { eventKey, messageId } = event;
  const kind = eventKinds[event.type];
  await db.$transaction(async (tx) => {
    await tx.invoiceMailAttempt.updateMany({
      where: { eventKey, state: "sending", local: false, messageId: null },
      data: { state: "accepted", messageId, acceptedAt: new Date(event.sentAt) },
    });
    if (kind === "sent") return;
    const attempt = await tx.invoiceMailAttempt.findUnique({ where: { eventKey } });
    // MySQL string comparisons can ignore case. Compare the exact provider ID.
    if (!attempt || attempt.state !== "accepted" || attempt.local !== false ||
        attempt.messageId !== messageId || attempt.eventKey !== eventKey) return;
    await tx.invoiceMailEvent.createMany({
      data: [{ eventKey, kind, occurredAt: new Date(event.at) }],
      skipDuplicates: true,
    });
  });
}

/** Convert database rows to the same chronological order used by backups. */
export function deliveryEvents(rows: { kind: string; occurredAt: Date }[]) {
  return mergeEvents([], rows.map((row) => ({
    kind: deliveryKindSchema.parse(row.kind),
    at: row.occurredAt.toISOString(),
  })));
}
