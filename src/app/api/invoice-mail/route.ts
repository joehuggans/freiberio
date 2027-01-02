/**
 * @file Authenticated, explicit exception for sending one confirmed email.
 * Status checks and read-only history queries carry opaque IDs only.
 * Never log the body or SMTP errors.
 * See docs/encryption.md and src/lib/invoice-mail-server.ts.
 */

import { db } from "@/lib/db";
import { deliveryEvents } from "@/lib/invoice-events";
import { invoiceMailConfig, processInvoiceMail } from "@/lib/invoice-mail-server";
import { historyRequestSchema, historyResponseSchema, mailRequestSchema } from "@/lib/invoice-send";
import { boundedJson, json, sameOrigin } from "@/lib/vault/server";
import { getWorkspace } from "@/lib/workspace";

async function settings(userId: string) {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { email: true, emailVerified: true },
  });
  return invoiceMailConfig(process.env, user);
}

/** Expose only the configured From address and local capture indicator to its owner. */
export async function GET(req: Request) {
  const owner = await getWorkspace(req.headers);
  if (!owner) return json({ error: "Please sign in." }, 401);
  return json({ sender: (await settings(owner.userId))?.sender ?? null });
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ error: "Invalid request origin." }, 403);
  const owner = await getWorkspace(req.headers);
  if (!owner) return json({ error: "Please sign in." }, 401);
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json")
    return json({ error: "Invalid request." }, 415);
  let input;
  try {
    // 10 MiB PDF in base64url, plus the bounded plain-text message.
    input = mailRequestSchema.or(historyRequestSchema).parse(await boundedJson(req, 14_200_000));
  } catch {
    return json({ error: "Invalid request." }, 400);
  }
  if (input.workspaceId !== owner.workspaceId)
    return json({ error: "Invalid request." }, 403);
  try {
    if (input.action === "history") {
      // Unlike an explicit check, a refresh must never close a ready reservation.
      const attempts = await db.invoiceMailAttempt.findMany({
        where: {
          workspaceId: owner.workspaceId, id: { in: input.ids }, local: false,
          state: "accepted", events: { some: {} },
        },
        select: { id: true, messageId: true, events: true },
      });
      return json(historyResponseSchema.parse({
        updates: attempts.map(({ id, messageId, events }) => ({
          id, messageId, events: deliveryEvents(events),
        })),
      }));
    }
    const config = input.action === "send" ? await settings(owner.userId) : null;
    const result = await processInvoiceMail(db, input, config);
    return json({ id: input.id, result });
  } catch {
    return json({ error: "Reload and check the send status before trying again." }, 503);
  }
}
