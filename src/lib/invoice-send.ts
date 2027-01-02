/**
 * @file Provider attempts for one numbered invoice PDF. The unlocked workspace
 * saves a pending attempt before sending. Only an acceptance identifies a sent
 * message. Provider evidence and manually recorded replies belong to that
 * attempt. External sends live separately in invoice-delivery.ts.
 */

import { z } from "zod";
import { berlinDay } from "./invoice-number";

export const senderSchema = z.strictObject({
  address: z.email().max(254),
  local: z.boolean(),
});

export type MailSender = z.infer<typeof senderSchema>;

const request = z.strictObject({
  id: z.uuid(),
  workspaceId: z.string().min(1).max(100),
});

/** Only this explicitly confirmed operation carries a readable document. */
export const sendRequestSchema = request.extend({
  action: z.literal("send"),
  confirmed: z.literal(true),
  sender: senderSchema,
  recipient: z.email().max(254),
  subject: z.string().max(200).regex(/^[^\x00-\x1f\x7f]+$/).refine((value) => !!value.trim()),
  message: z.string().max(20_000),
  filename: z.string().regex(/^[A-Z0-9-]{1,40}\.pdf$/),
  pdf: z.string().min(1).max(14_000_000),
});

export const mailRequestSchema = z.discriminatedUnion("action", [
  sendRequestSchema,
  request.extend({ action: z.literal("check") }),
]);

export type MailRequest = z.infer<typeof mailRequestSchema>;

export const historyBatchSize = 100;
export const historyRequestSchema = z.strictObject({
  action: z.literal("history"),
  workspaceId: request.shape.workspaceId,
  ids: z.array(z.uuid()).min(1).max(historyBatchSize),
});

export const messageIdSchema = z.string().regex(/^[A-Za-z0-9._@-]{1,254}$/);
const kinds = ["delayed", "delivered", "bounced"] as const;
export const deliveryKindSchema = z.enum(kinds);
const eventSchema = z.strictObject({
  kind: deliveryKindSchema,
  at: z.iso.datetime({ precision: 3 }),
});

export type DeliveryEvent = z.infer<typeof eventSchema>;

/** Repeated notifications of the same kind at the same instant are one event. */
export function mergeEvents(saved: DeliveryEvent[], incoming: DeliveryEvent[]) {
  const events = new Map([...saved, ...incoming].map((item) => [item.at + item.kind, item]));
  return [...events.values()].sort((a, b) =>
    a.at.localeCompare(b.at) || kinds.indexOf(a.kind) - kinds.indexOf(b.kind),
  );
}

const eventsSchema = z.array(eventSchema).min(1).refine((events) => {
  const sorted = mergeEvents([], events);
  return sorted.length === events.length && sorted.every((item, index) => item === events[index]);
});

export const historyResponseSchema = z.strictObject({
  updates: z.array(z.strictObject({
    id: z.uuid(),
    messageId: messageIdSchema,
    events: eventsSchema,
  })).max(historyBatchSize),
});

export const emailResultSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("pending") }),
  z.strictObject({ state: z.literal("unsent") }),
  z.strictObject({
    state: z.literal("accepted"),
    messageId: messageIdSchema,
    acceptedAt: z.iso.datetime(),
    local: z.boolean(),
    events: eventsSchema.optional(),
  }),
]);

export const replyEditSchema = z.strictObject({
  action: z.literal("acknowledge"),
  invoiceId: z.string().min(1).max(100),
  number: z.string().min(1).max(40),
  attemptId: z.uuid(),
  previousId: z.uuid().nullable(),
  receivedOn: z.iso.date().nullable(),
});

const replySchema = replyEditSchema.pick({ receivedOn: true, previousId: true }).extend({
  id: z.uuid(),
  recordedAt: z.iso.datetime(),
});

export type ReplyEdit = z.infer<typeof replyEditSchema>;
type Reply = z.infer<typeof replySchema>;

/** Replay the sender's corrections against the Berlin day when each was recorded. */
export function validReply(reply: Reply, previous: Reply | undefined, acceptedAt: string) {
  if (reply.previousId !== (previous?.id ?? null)) return false;
  if (reply.receivedOn === null) return !!previous?.receivedOn;
  return reply.receivedOn !== previous?.receivedOn &&
    reply.receivedOn >= berlinDay(new Date(acceptedAt)) &&
    reply.receivedOn <= berlinDay(new Date(reply.recordedAt));
}

export const emailAttemptSchema = z.strictObject({
  id: z.uuid(),
  previousId: z.uuid().nullable(),
  invoiceId: z.string().min(1).max(100),
  number: z.string().min(1).max(40),
  digest: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  sender: senderSchema,
  recipient: z.email().max(254),
  startedAt: z.iso.datetime(),
  result: emailResultSchema,
  requestedReply: z.literal(true).optional(),
  replies: z.array(replySchema).min(1).optional(),
}).refine(({ result, replies }) => {
  if (result.state !== "accepted") return !replies;
  if (result.local) return !result.events && !replies;
  return !replies || (
    new Set(replies.map((reply) => reply.id)).size === replies.length &&
    replies.every((reply, index) => validReply(reply, replies[index - 1], result.acceptedAt))
  );
});

export type EmailAttempt = z.infer<typeof emailAttemptSchema>;
export type EmailResult = z.infer<typeof emailResultSchema>;

/** A delay never overrides a terminal outcome. Later terminal evidence wins. */
export function deliveryState(result: EmailResult) {
  if (result.state !== "accepted") return;
  const events = result.events;
  return events?.findLast((item) => item.kind !== "delayed")?.kind ?? events?.at(-1)?.kind;
}

/** Restore can add evidence, resolve an uncertain send or append a correction. */
export function preservesAttempt(saved: EmailAttempt, restored: EmailAttempt) {
  const { result, replies = [], ...fixed } = saved;
  const { result: next, replies: history = [], ...fields } = restored;
  if (JSON.stringify(fixed) !== JSON.stringify(fields) ||
      JSON.stringify(replies) !== JSON.stringify(history.slice(0, replies.length))) return false;
  if (result.state === "pending") return true;
  if (result.state !== "accepted" || next.state !== "accepted") return result.state === next.state;
  const { events = [], ...receipt } = result;
  const { events: updates = [], ...other } = next;
  return JSON.stringify(receipt) === JSON.stringify(other) &&
    mergeEvents(events, updates).length === updates.length;
}

/** Reordered attempts or a second dispatch during an uncertain send are unsafe. */
export function followsAttempt(attempt: EmailAttempt, previous?: EmailAttempt) {
  return attempt.previousId === (previous?.id ?? null) && previous?.result.state !== "pending";
}

/** An unsuccessful or uncertain resend cannot erase a previous acceptance. */
export function emailStatus(attempts: readonly EmailAttempt[]) {
  const latest = attempts.at(-1);
  const sent = attempts.findLast((item) => item.result.state === "accepted");
  return { latest, sent };
}
