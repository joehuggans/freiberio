/**
 * @file Read and advance one owner's encrypted workspace. The server validates
 * envelope metadata and file ownership. Content authentication happens in the
 * browser. See docs/encryption.md.
 */

import { z } from "zod";
import { db } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";
import { envelopeSchema, conflictMessage } from "@/lib/vault/format";
import {
  json,
  sameOrigin,
  boundedJson,
  inputFailure,
} from "@/lib/vault/server";

export const dynamic = "force-dynamic";

/**
 * Return a null envelope only for an uninitialised workspace. A stored payload that
 * disagrees with its revision, key or owner is an error.
 */
export async function GET(req: Request) {
  const ctx = await getWorkspace(req.headers);
  if (!ctx) return json({ error: "Please sign in." }, 401);
  const vault = await db.encryptedWorkspace.findUnique({
    where: { workspaceId: ctx.workspaceId },
  });
  if (!vault) return json({ workspaceId: ctx.workspaceId, envelope: null });
  // A damaged record must never look like an account awaiting setup.
  try {
    const envelope = envelopeSchema.parse(JSON.parse(vault.payload));
    if (
      envelope.workspaceId === ctx.workspaceId &&
      envelope.keyId === vault.keyId &&
      envelope.revision === vault.revision
    )
      return json({ workspaceId: ctx.workspaceId, envelope });
  } catch {}
  return json({ error: "Invalid encrypted workspace." }, 500);
}

/**
 * Advance exactly one revision and commit the referenced uploads in one transaction.
 * Recovery may change the key. A 409 requires the client to reload the current state.
 */
export async function PUT(req: Request) {
  if (!sameOrigin(req)) return json({ error: "Invalid request origin." }, 403);
  const ctx = await getWorkspace(req.headers);
  if (!ctx) return json({ error: "Please sign in." }, 401);
  let input;
  try {
    input = z
      .strictObject({
        expectedRevision: z.number().int().positive(),
        recovery: z.boolean().default(false),
        commit: z.array(z.uuid()).max(1000).default([]),
        replaceFiles: z.boolean().default(false),
        invoiceMail: z.strictObject({ id: z.uuid(), objectId: z.uuid() }).optional(),
        envelope: envelopeSchema,
      })
      .parse(await boundedJson(req));
  } catch (error) {
    return inputFailure(error);
  }
  const { envelope, expectedRevision, recovery } = input;
  if (
    envelope.workspaceId !== ctx.workspaceId ||
    envelope.revision !== expectedRevision + 1 ||
    (input.invoiceMail && (recovery || input.replaceFiles || input.commit.length))
  )
    return json({ error: "Invalid encrypted workspace." }, 400);
  try {
    const result = await db.$transaction(async (tx) => {
      const workspaceId = ctx.workspaceId;
      // Put the expected revision in the update itself. Two tabs can
      // read the same revision, but only one can advance it. Recovery
      // may replace the key and still has to win this check.
      const saved = await tx.encryptedWorkspace.updateMany({
        where: {
          workspaceId: ctx.workspaceId,
          revision: expectedRevision,
          ...(recovery ? {} : { keyId: envelope.keyId }),
        },
        data: {
          revision: envelope.revision,
          keyId: envelope.keyId,
          payload: JSON.stringify(envelope),
        },
      });
      if (!saved.count) return saved;
      if (input.invoiceMail) {
        // The successful conditional update serializes reservations for this
        // workspace. No readable document or recipient enters this transaction.
        const file = await tx.vaultObject.findFirst({
          where: {
            id: input.invoiceMail.objectId, workspaceId, keyId: envelope.keyId,
            state: "committed",
          },
          select: { id: true },
        });
        if (!file) throw new Error("Could not attach the original PDF.");
        const since = (hours: number) => tx.invoiceMailAttempt.count({
          where: { workspaceId, createdAt: { gt: new Date(Date.now() - hours * 3_600_000) } },
        });
        if (await since(1) >= 20 || await since(24) >= 50)
          throw new Error("Invoice email limit reached. Try again later.");
        await tx.invoiceMailAttempt.create({
          data: { workspaceId, id: input.invoiceMail.id, state: "ready" },
        });
      }
      // Uploads precede this transaction. Commit their inventory with the
      // envelope so a conflict or quota failure cannot switch just one side.
      if (recovery || input.replaceFiles) {
        await tx.invoiceMailAttempt.updateMany({
          where: { workspaceId, state: "ready" },
          data: { state: "unsent" },
        });
        await tx.vaultObject.updateMany({
          where: { workspaceId, state: "committed" },
          data: { state: "archived" },
        });
      }
      if (input.commit.length) {
        const linked = await tx.vaultObject.updateMany({
          where: {
            workspaceId,
            keyId: envelope.keyId,
            id: { in: input.commit },
            state: "pending",
          },
          data: { state: "committed" },
        });
        const usage = await tx.vaultObject.aggregate({
          where: { workspaceId, state: "committed" },
          _sum: { size: true },
          _count: true,
        });
        if (
          linked.count !== input.commit.length ||
          usage._count > 1000 ||
          (usage._sum.size ?? 0) > 100 * 1024 * 1024
        )
          throw new Error("Private file storage is unavailable.");
      }
      return saved;
    });
    if (!result.count) return json({ error: conflictMessage }, 409);
    return json({ ok: true });
  } catch (error) {
    if (error instanceof Error && error.message === "Invoice email limit reached. Try again later.")
      return json({ error: error.message }, 429);
    return json(
      { error: "Could not save your changes. Please try again." },
      500,
    );
  }
}
