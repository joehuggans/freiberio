// Real HTTP and local DDEV database only; never reads or changes the owner's data.
import "dotenv/config";
import assert from "node:assert/strict";
import { createFictionalSession } from "./fixtures/auth-session";
import { db } from "../src/lib/db";
import {
  importRecoveryKey,
  generateRecoveryKey,
  encryptWorkspace,
  decryptWorkspace,
} from "../src/lib/vault/crypto";
import { createEmptyWorkspace } from "../src/lib/vault/setup";
import { exampleBackup } from "./fixtures/workspace-backup";

async function main() {
  const origin = process.env.BETTER_AUTH_URL!;
  if (
    new URL(process.env.DATABASE_URL!).hostname !== "db" ||
    !new URL(origin).hostname.endsWith(".ddev.site")
  )
    throw new Error("Local DDEV only");
  const owners = [crypto.randomUUID(), crypto.randomUUID()];
  const request = (
    path: string,
    cookie = "",
    method = "GET",
    body?: unknown,
    requestOrigin = origin,
  ) =>
    fetch("http://127.0.0.1:3000" + path, {
      method,
      headers: {
        Host: new URL(origin).host,
        Origin: requestOrigin,
        "Content-Type": "application/json",
        ...(cookie ? { Cookie: cookie } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const cookies: string[] = [];
  try {
    for (const id of owners) {
      await db.user.create({
        data: {
          id,
          name: "Encryption fictional test",
          email: `${id}@example.test`,
          workspace: { create: { id } },
        },
      });
      cookies.push(await createFictionalSession(id));
    }
    assert.equal((await request("/api/vault")).status, 401);
    assert.equal((await request("/api/vault/setup")).status, 405);
    assert.equal(
      (await request("/api/vault/setup", "", "POST", {})).status,
      401,
    );
    assert.equal(
      (await request("/api/vault/setup", cookies[0], "POST", {}, "https://foreign.invalid")).status,
      403,
    );
    assert.equal(
      (
        await request(
          "/api/vault",
          cookies[0],
          "PUT",
          {},
          "https://foreign.invalid",
        )
      ).status,
      403,
    );
    // Setup has no plaintext reader; new snapshots are created in the browser.
    assert.equal((await request("/api/vault/setup", cookies[0])).status, 405);
    const backup = createEmptyWorkspace();
    const secret = generateRecoveryKey(),
      key = await importRecoveryKey(secret);
    const envelope = await encryptWorkspace(key, backup, {
      workspaceId: owners[0],
      keyId: crypto.randomUUID(),
      revision: 1,
    });
    for (const invalid of [
      { envelope, legacyRevision: "0".repeat(64) },
      { envelope, backup },
      { envelope: { ...envelope, revision: 2 } },
    ]) {
      assert.equal(
        (await request("/api/vault/setup", cookies[0], "POST", invalid)).status,
        400,
      );
    }
    assert.equal(
      (await request("/api/vault/setup", cookies[1], "POST", { envelope })).status,
      400,
    );
    assert.equal(
      await db.encryptedWorkspace.count({ where: { workspaceId: { in: owners } } }),
      0,
    );
    assert.equal(
      (await request("/api/vault", cookies[0], "PUT", {
        expectedRevision: 1,
        envelope: { ...envelope, revision: 2 },
      })).status,
      409,
    );
    const initialized = await Promise.all([
      request("/api/vault/setup", cookies[0], "POST", { envelope }),
      request("/api/vault/setup", cookies[0], "POST", { envelope }),
    ]);
    assert.deepEqual(initialized.map((r) => r.status).sort(), [200, 409]);
    assert.equal(
      (await request("/api/vault/setup", cookies[0], "POST", {
        envelope: { ...envelope, keyId: crypto.randomUUID() },
      })).status,
      409,
    );
    const stored = await db.encryptedWorkspace.findUniqueOrThrow({
      where: { workspaceId: owners[0] },
    });
    assert.equal(stored.payload, JSON.stringify(envelope));
    assert.equal(stored.payload.includes(secret), false);
    assert.deepEqual(
      await decryptWorkspace(key, JSON.parse(stored.payload)),
      backup,
    );
    const remote = await (
      await request("/api/vault?workspaceId=" + owners[0], cookies[1])
    ).json();
    assert.equal(remote.envelope, null);
    assert.equal(remote.workspaceId, owners[1]);
    for (const route of [
      "workspace",
      "invoices",
      "dashboard",
      "business-profile",
      "backups",
    ]) {
      assert.equal((await request(`/api/${route}`, cookies[0])).status, 410);
      assert.equal(
        (
          await request(`/api/${route}`, cookies[1], "POST", {
            action: "save-client",
            name: "Bypass setup",
          })
        ).status,
        410,
      );
    }
    // A second new account independently initializes its own encrypted workspace.
    const newKey = await importRecoveryKey(generateRecoveryKey());
    const newEnvelope = await encryptWorkspace(newKey, createEmptyWorkspace(), {
      workspaceId: owners[1],
      keyId: crypto.randomUUID(),
      revision: 1,
    });
    assert.equal(
      (await request("/api/vault/setup", cookies[1], "POST", {
        envelope: newEnvelope,
      })).status,
      200,
    );
    const records = exampleBackup();
    const next = await encryptWorkspace(key, records, {
      ...envelope,
      revision: 2,
    });
    const saves = await Promise.all([
      request("/api/vault", cookies[0], "PUT", {
        expectedRevision: 1,
        envelope: next,
      }),
      request("/api/vault", cookies[0], "PUT", {
        expectedRevision: 1,
        envelope: next,
      }),
    ]);
    assert.deepEqual(saves.map((r) => r.status).sort(), [200, 409]);
    assert.equal(
      (
        await request("/api/vault", cookies[1], "PUT", {
          expectedRevision: 1,
          envelope: next,
        })
      ).status,
      400,
    );
    const businessStored = await db.encryptedWorkspace.findUniqueOrThrow({
      where: { workspaceId: owners[0] },
    });
    assert.equal(businessStored.payload.includes(records.clients[0].name), false);
    assert.deepEqual(
      await decryptWorkspace(key, JSON.parse(businessStored.payload)),
      records,
    );
    // Lost-key recovery changes the key only through the explicit recovery operation.
    const recovered = await encryptWorkspace(newKey, records, {
      workspaceId: owners[0],
      keyId: crypto.randomUUID(),
      revision: 3,
    });
    assert.equal(
      (
        await request("/api/vault", cookies[0], "PUT", {
          expectedRevision: 2,
          envelope: recovered,
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await request("/api/vault", cookies[0], "PUT", {
          expectedRevision: 2,
          recovery: true,
          envelope: recovered,
        })
      ).status,
      200,
    );
    await assert.rejects(decryptWorkspace(key, recovered));
    assert.deepEqual(await decryptWorkspace(newKey, recovered), records);
    assert.equal(await db.account.count({ where: { userId: owners[0] } }), 0);
    const session = await (await request("/api/auth/get-session", cookies[0])).json();
    assert.equal(session.user.id, owners[0], "Vault replacement preserves account access");
    console.log(
      "Encryption integration passed: mandatory setup, no legacy reader, isolation, retired APIs, CAS and recovery.",
    );
  } finally {
    for (const id of owners) {
      await db.user.deleteMany({ where: { id } });
    }
    await db.$disconnect();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
