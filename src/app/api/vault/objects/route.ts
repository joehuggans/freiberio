/**
 * @file Stage and read encrypted files for the signed-in workspace. MySQL tracks
 * ownership and state, while object-store.ts holds bytes. Only the envelope save
 * commits staged objects. See docs/encryption.md.
 */

import { z } from "zod";
import { getWorkspace } from "@/lib/workspace";
import { db } from "@/lib/db";
import { store } from "@/lib/vault/object-store";
import { sameOrigin, json, vaultHeaders } from "@/lib/vault/server";

const unavailable = () =>
  json({ error: "Private file storage is unavailable." }, 409);

const max = 10 * 1024 * 1024 + 16;

/**
 * Dispatch by HTTP method. POST reserves capacity and cleans up old attempts, PUT
 * writes exactly the reserved byte count and GET reads one object or lists committed
 * IDs.
 */
async function handle(req: Request) {
  if (req.method !== "GET" && !sameOrigin(req))
    return json({ error: "Invalid request origin." }, 403);
  const ctx = await getWorkspace(req.headers);
  if (!ctx) return json({ error: "Please sign in." }, 401);
  const workspaceId = ctx.workspaceId;
  const vault = await db.encryptedWorkspace.findUnique({
    where: { workspaceId },
    select: { keyId: true, revision: true },
  });
  if (!vault) return unavailable();
  const params = new URL(req.url).searchParams;
  if (req.method === "POST") {
    const keyId = z.uuid().parse(req.headers.get("x-vault-key"));
    const size = z
      .int()
      .min(17)
      .max(max)
      .parse(Number(req.headers.get("x-object-size")));
    const expiry = new Date(Date.now() - 24 * 3600000);
    // A conditional state transition excludes any simultaneous commit.
    const abandoned = await db.vaultObject.findMany({
      where: {
        workspaceId,
        state: { in: ["reserved", "writing", "pending", "discard"] },
        createdAt: { lt: expiry },
      },
      take: 30,
    });
    for (const { id } of abandoned) {
      const result = await db.vaultObject.updateMany({
        where: { id, workspaceId, state: { notIn: ["committed", "archived"] } },
        data: { state: "discard" },
      });
      if (result.count) {
        await store.remove(id);
        await db.vaultObject.deleteMany({
          where: { id, workspaceId, state: "discard" },
        });
      }
    }
    const id = crypto.randomUUID();
    const ok = await db.$transaction(
      async (tx) => {
        const used = await tx.vaultObject.aggregate({
          where: {
            workspaceId,
            state: { in: ["pending", "reserved", "writing"] },
          },
          _sum: { size: true },
          _count: true,
        });
        if (
          used._count >= 1000 ||
          (used._sum.size ?? 0) + size > 100 * 1024 * 1024
        )
          return false;
        await tx.vaultObject.create({
          data: { id, workspaceId, keyId, size, state: "reserved" },
        });
        return true;
      },
      { isolationLevel: "Serializable" },
    );
    return ok ? json({ id }) : unavailable();
  }
  if (!params.has("id") && req.method === "GET") {
    const ids = await db.vaultObject.findMany({
      where: { workspaceId, keyId: vault.keyId, state: "committed" },
      select: { id: true },
    });
    return json({ ids: ids.map((x) => x.id), revision: vault.revision });
  }
  const id = z.uuid().parse(params.get("id"));
  const obj = await db.vaultObject.findFirst({ where: { id, workspaceId } });
  if (!obj) return unavailable();
  if (req.method === "GET") {
    // A pending upload can be read back before the envelope commits. Published files
    // must belong to the current key.
    if (
      obj.state !== "pending" &&
      (obj.state !== "committed" || obj.keyId !== vault.keyId)
    )
      return unavailable();
    const bytes = await store.read(id);
    if (bytes.length !== obj.size) return unavailable();
    return new Response(new Uint8Array(bytes), {
      headers: { ...vaultHeaders, "Content-Type": "application/octet-stream" },
    });
  }
  const reader = req.body?.getReader();
  if (
    !reader ||
    req.headers.get("content-type") !== "application/octet-stream" ||
    obj.state !== "reserved"
  )
    return unavailable();
  const body = new Uint8Array(obj.size);
  let offset = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (offset + value.length > obj.size) {
      await reader.cancel();
      return unavailable();
    }
    body.set(value, offset);
    offset += value.length;
  }
  if (offset !== obj.size) return unavailable();
  // Claim the reservation before writing outside MySQL. Keep the object
  // ineligible for a workspace commit until the file write has finished.
  const claimed = await db.vaultObject.updateMany({
    where: { id, workspaceId, state: "reserved" },
    data: { state: "writing" },
  });
  if (!claimed.count) return unavailable();
  await store.put(id, body);
  const done = await db.vaultObject.updateMany({
    where: { id, workspaceId, state: "writing" },
    data: { state: "pending" },
  });
  return done.count ? json({ ok: true }) : unavailable();
}

/**
 * Share one error boundary across all three verbs. Avoid exposing storage paths or
 * database diagnostics to the caller.
 */
export async function GET(req: Request) {
  try {
    return await handle(req);
  } catch {
    return unavailable();
  }
}

export const POST = GET;
export const PUT = GET;
