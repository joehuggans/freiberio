/**
 * @file Exercise vault setup, ownership, conflicts and recovery over real HTTP
 * against the local DDEV database. Use fictional accounts only. See
 * docs/encryption.md.
 */

import "dotenv/config";
import { readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import {
  upload,
  readObject,
  exportObjects,
  unpack,
  bundle,
  lockedBundle,
  restoreObjects,
} from "../../src/lib/vault/receipts";
import { emptyLedger } from "../../src/lib/ledger";
import assert from "node:assert/strict";
import { createFictionalSession } from "../fixtures/auth-session";
import { db } from "../../src/lib/db";
import {
  importRecoveryKey,
  generateRecoveryKey,
  encryptWorkspace,
  decryptWorkspace,
} from "../../src/lib/vault/crypto";
import { createEmptyWorkspace } from "../../src/lib/vault/setup";
import { exampleBackup } from "../fixtures/workspace-backup";
import { issuedWorkspace } from "../fixtures/issued-workspace";
import { stageInvoicePdf } from "../../src/lib/vault/invoice-pdfs";
import { checkInvoiceMail } from "./invoice-mail";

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
      (
        await request(
          "/api/vault/setup",
          cookies[0],
          "POST",
          {},
          "https://foreign.invalid",
        )
      ).status,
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
      (await request("/api/vault/setup", cookies[1], "POST", { envelope }))
        .status,
      400,
    );
    assert.equal(
      await db.encryptedWorkspace.count({
        where: { workspaceId: { in: owners } },
      }),
      0,
    );
    assert.equal(
      (
        await request("/api/vault", cookies[0], "PUT", {
          expectedRevision: 1,
          envelope: { ...envelope, revision: 2 },
        })
      ).status,
      409,
    );
    const initialized = await Promise.all([
      request("/api/vault/setup", cookies[0], "POST", { envelope }),
      request("/api/vault/setup", cookies[0], "POST", { envelope }),
    ]);
    assert.deepEqual(initialized.map((r) => r.status).sort(), [200, 409]);
    assert.equal(
      (
        await request("/api/vault/setup", cookies[0], "POST", {
          envelope: { ...envelope, keyId: crypto.randomUUID() },
        })
      ).status,
      409,
    );
    const stored = await db.encryptedWorkspace.findUniqueOrThrow({
      where: { workspaceId: owners[0] },
    });
    assert.equal(stored.payload, JSON.stringify(envelope));
    assert.equal(stored.payload.includes(secret), false);
    const savedStatus = await request("/api/vault", cookies[0]);
    assert.equal(savedStatus.status, 200);
    assert.match(savedStatus.headers.get("cache-control") ?? "", /no-store/);
    assert.deepEqual(await savedStatus.json(), {
      workspaceId: owners[0],
      envelope,
    });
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
      (
        await request("/api/vault/setup", cookies[1], "POST", {
          envelope: newEnvelope,
        })
      ).status,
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
    assert.equal(
      businessStored.payload.includes(records.clients[0].name),
      false,
    );
    assert.deepEqual(
      await decryptWorkspace(key, JSON.parse(businessStored.payload)),
      records,
    );
    // Exercise the real private volume, ciphertext-only object endpoints and portable recovery.
    const realFetch = globalThis.fetch;
    const base = "http://127.0.0.1:3000";
    try {
      globalThis.fetch = async (input, opts = {}) => {
        if (input === "/fonts/DejaVuSans.ttf" || input === "/fonts/DejaVuSans-Bold.ttf")
          return new Response(new Uint8Array(await readFile("public" + input)));
        if (
          typeof input !== "string" ||
          !input.startsWith("/api/vault/objects")
        )
          return realFetch(input, opts);
        const headers = new Headers(opts.headers);
        headers.set("Cookie", cookies[1]);
        headers.set("Origin", origin);
        return realFetch(base + input, { ...opts, headers });
      };
      const bytes = new TextEncoder().encode(
        "%PDF-1.6 fictional receipt ONLY-IN-BROWSER",
      );
      const f = await upload(newKey, newEnvelope, "private.pdf", bytes);
      const object = await readObject(f.objectId);
      assert.ok(!Buffer.from(object).includes("ONLY-IN-BROWSER"));
      assert.equal(
        (await request("/api/vault/objects?id=" + f.objectId, cookies[0])).ok,
        false,
      );
      const ledger = emptyLedger();
      ledger.documents.push(f);
      const snapshot = {
        ...issuedWorkspace(),
        version: 5 as const,
        ledger,
        transactions: [],
      };
      const number = snapshot.invoices[0].issued!.number;
      const pdf = await stageInvoicePdf(
        snapshot, number, newKey, newEnvelope, new AbortController().signal,
      );
      assert.equal(
        (await request("/api/vault/objects?id=" + pdf.file.objectId, cookies[0])).ok,
        false,
      );
      const updated = await encryptWorkspace(newKey, snapshot, {
        ...newEnvelope,
        revision: 2,
      });
      const put = (commit: string[]) =>
        request("/api/vault", cookies[1], "PUT", {
          expectedRevision: 1,
          envelope: updated,
          commit,
        });
      assert.equal((await put([crypto.randomUUID()])).ok, false);
      assert.equal((await put([f.objectId, pdf.file.objectId])).status, 200);
      const encrypted = bundle(
        updated,
        await exportObjects(newKey, updated, snapshot, false),
      );
      assert.equal(JSON.stringify(encrypted).includes("private.pdf"), false);
      assert.equal(JSON.stringify(encrypted).includes(pdf.file.filename), false);
      const restored = await unpack(JSON.stringify(encrypted), newKey);
      const originalPdf = restored.objects[pdf.file.objectId];
      assert.ok(originalPdf);
      assert.deepEqual(await lockedBundle(updated), encrypted);
      await assert.rejects(lockedBundle(newEnvelope));
      const plain = bundle(
        snapshot,
        await exportObjects(newKey, updated, snapshot, true),
        true,
      );
      assert.deepEqual((await unpack(JSON.stringify(plain))).objects, restored.objects);
      const commit = await restoreObjects(restored.backup, restored.objects, newKey, updated);
      assert.equal(commit.length, 2);
      const newPdf = restored.backup.invoicePdfs![0];
      assert.equal(newPdf.file.id, pdf.file.id);
      assert.notEqual(newPdf.file.objectId, pdf.file.objectId);
      assert.notEqual(
        restored.backup.ledger!.documents[0].objectId,
        f.objectId,
      );
      assert.equal(restored.backup.ledger!.documents[0].id, f.id);
      const replacement = await encryptWorkspace(newKey, restored.backup, {
        ...updated,
        revision: 3,
      });
      const replace = async (ids: string[]) =>
        request("/api/vault", cookies[1], "PUT", {
          expectedRevision: 2,
          replaceFiles: true,
          envelope: replacement,
          commit: ids,
        });
      assert.equal((await replace([crypto.randomUUID()])).ok, false);
      assert.deepEqual(await lockedBundle(updated), encrypted);
      assert.equal((await replace(commit)).status, 200);
      await assert.rejects(readObject(f.objectId));
      await assert.rejects(readObject(pdf.file.objectId));
      const portable = await unpack(
        JSON.stringify(await lockedBundle(replacement)),
        newKey,
      );
      assert.equal(portable.objects[restored.backup.ledger!.documents[0].objectId], restored.objects[f.objectId]);
      assert.ok(portable.objects[newPdf.file.objectId] === originalPdf);
      await checkInvoiceMail(request, cookies, replacement, newPdf.file.objectId, async (revision) =>
        encryptWorkspace(newKey, restored.backup, { ...replacement, revision }));
      await assert.rejects(unpack(JSON.stringify(updated), newKey));
      assert.equal(
        (await request("/api/vault/objects?id=" + f.objectId, cookies[0])).ok,
        false,
      );
    } finally {
      globalThis.fetch = realFetch;
    }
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
    const session = await (
      await request("/api/auth/get-session", cookies[0])
    ).json();
    assert.equal(
      session.user.id,
      owners[0],
      "Vault replacement preserves account access",
    );
    // Even a syntactically valid JSON null in an existing record is a failure.
    await db.encryptedWorkspace.update({
      where: { workspaceId: owners[0] },
      data: { payload: "null" },
    });
    const damaged = await request("/api/vault", cookies[0]);
    assert.equal(damaged.status, 500);
    assert.equal("envelope" in (await damaged.json()), false);
    console.log(
      "Encryption integration passed: mandatory setup, no legacy reader, isolation, retired APIs, CAS and recovery.",
    );
  } finally {
    if (process.env.FREIBERIO_OBJECT_DIR) {
      const files = await db.vaultObject.findMany({
        where: { workspaceId: { in: owners } },
      });
      for (const file of files)
        await unlink(join(process.env.FREIBERIO_OBJECT_DIR, file.id)).catch(
          () => {},
        );
    }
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
