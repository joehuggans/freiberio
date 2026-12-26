/**
 * @file Create revision one for the session's workspace. Subsequent writes, including
 * recovery, go through the revision checks in the parent vault route.
 */

import { z } from "zod";
import { db } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";
import { Prisma } from "@/generated/prisma/client";
import { envelopeSchema, conflictMessage } from "@/lib/vault/format";
import { json, sameOrigin, boundedJson, inputFailure } from "@/lib/vault/server";

export const dynamic = "force-dynamic";

/**
 * Mandatory initialization only. The browser creates and encrypts the empty
 * workspace. A unique workspaceId makes competing/repeated setup fail closed.
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ error: "Invalid request origin." }, 403);
  const ctx = await getWorkspace(req.headers);
  if (!ctx) return json({ error: "Please sign in." }, 401);
  let input;
  try {
    input = z
      .strictObject({ envelope: envelopeSchema })
      .parse(await boundedJson(req));
  } catch (error) {
    return inputFailure(error);
  }
  if (
    input.envelope.workspaceId !== ctx.workspaceId ||
    input.envelope.revision !== 1
  )
    return json({ error: "Invalid encrypted workspace." }, 400);
  try {
    await db.encryptedWorkspace.create({
      data: {
        workspaceId: ctx.workspaceId,
        keyId: input.envelope.keyId,
        revision: 1,
        payload: JSON.stringify(input.envelope),
      },
    });
    return json({ ok: true });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    )
      return json({ error: conflictMessage }, 409);
    return json(
      {
        error:
          "Could not enable encryption. Reload and check before trying again.",
      },
      500,
    );
  }
}
