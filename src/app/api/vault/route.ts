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

export async function GET(req: Request) {
  const ctx = await getWorkspace(req.headers);
  if (!ctx) return json({ error: "Please sign in." }, 401);
  const vault = await db.encryptedWorkspace.findUnique({
    where: { workspaceId: ctx.workspaceId },
  });
  return json({
    workspaceId: ctx.workspaceId,
    envelope: vault ? JSON.parse(vault.payload) : null,
  });
}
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
        envelope: envelopeSchema,
      })
      .parse(await boundedJson(req));
  } catch (error) {
    return inputFailure(error);
  }
  const { envelope, expectedRevision, recovery } = input;
  if (
    envelope.workspaceId !== ctx.workspaceId ||
    envelope.revision !== expectedRevision + 1
  )
    return json({ error: "Invalid encrypted workspace." }, 400);
  try {
    const result = await db.encryptedWorkspace.updateMany({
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
    if (!result.count) return json({ error: conflictMessage }, 409);
    return json({ ok: true });
  } catch {
    return json(
      { error: "Could not save your changes. Please try again." },
      500,
    );
  }
}
