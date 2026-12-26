/**
 * @file Exercise the browser's encrypted transport and write queue with controlled
 * responses, including stale revisions, session loss and timer continuity.
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  generateRecoveryKey,
  importRecoveryKey,
  encryptWorkspace,
  decryptWorkspace,
} from "../../src/lib/vault/crypto";
import {
  openVault,
  lockVault,
  isUnlocked,
  workspaceRequest,
} from "../../src/lib/vault/client";
import { exampleBackup } from "../fixtures/workspace-backup";

test("browser transport only sends ciphertext, serializes writes, rejects stale saves and clears access on lock", async () => {
  const realFetch = globalThis.fetch;
  const secret = generateRecoveryKey(),
    key = await importRecoveryKey(secret),
    owner = "transport-test";
  let backup = exampleBackup();
  const client = backup.clients[0];
  let stored = await encryptWorkspace(key, backup, {
    workspaceId: owner,
    keyId: crypto.randomUUID(),
    revision: 1,
  });
  const bodies: string[] = [];
  globalThis.fetch = async (input, init) => {
    assert.equal(input, "/api/vault");
    if (init?.method === "PUT") {
      bodies.push(String(init.body));
      const body = JSON.parse(String(init.body));
      assert.deepEqual(Object.keys(body).sort(), [
        "envelope",
        "expectedRevision",
      ]);
      if (body.expectedRevision !== stored.revision)
        return Response.json(
          {
            error:
              "Your workspace changed on another device. Reload before trying again.",
          },
          { status: 409 },
        );
      stored = body.envelope;
      return Response.json({ ok: true });
    }
    return Response.json({ workspaceId: owner, envelope: stored });
  };
  try {
    openVault(owner, key, stored, backup);
    const request = (name: string) =>
      workspaceRequest("/api/workspace", {
        method: "POST",
        body: JSON.stringify({ action: "save-client", id: client.id, name }),
      });
    const results = await Promise.all([
      request("Secret client A"),
      request("Secret client B"),
    ]);
    assert.deepEqual(
      results.map((r) => r.status),
      [200, 200],
    );
    assert.equal(stored.revision, 3);
    assert.equal(
      (await decryptWorkspace(key, stored)).clients[0].name,
      "Secret client B",
    );
    assert.equal(
      bodies.some(
        (body) => body.includes("Secret client") || body.includes(secret),
      ),
      false,
    );
    stored = await encryptWorkspace(key, await decryptWorkspace(key, stored), {
      ...stored,
      revision: 4,
    });
    assert.equal((await request("Stale edit")).status, 409);
    const refreshed = await (await workspaceRequest("/api/workspace")).json();
    assert.equal(refreshed.clients[0].name, "Secret client B");
    assert.equal((await request("Refreshed edit")).status, 200);
    lockVault(false);
    assert.equal(isUnlocked(owner), false);
    assert.equal((await request("Locked edit")).status, 423);
  } finally {
    lockVault(false);
    globalThis.fetch = realFetch;
  }
});

test("a saved timer survives session expiry and includes time spent locked", async (t) => {
  const realFetch = globalThis.fetch;
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-14T10:00:00Z") });
  const key = await importRecoveryKey(generateRecoveryKey());
  const owner = "timer-session-test";
  const backup = exampleBackup();
  backup.clients[0].archived = false;
  backup.projects[0].archived = false;
  let stored = await encryptWorkspace(key, backup, {
    workspaceId: owner, keyId: crypto.randomUUID(), revision: 1,
  });
  let expired = false;
  globalThis.fetch = async (_input, init) => {
    if (expired) return Response.json({ error: "Please sign in." }, { status: 401 });
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body));
      assert.equal(body.expectedRevision, stored.revision);
      stored = body.envelope;
      return Response.json({ ok: true });
    }
    return Response.json({ workspaceId: owner, envelope: stored });
  };
  const write = (body: object) => workspaceRequest("/api/workspace", {
    method: "POST", body: JSON.stringify(body),
  });
  try {
    openVault(owner, key, stored, backup);
    assert.equal((await write({
      action: "start", projectId: backup.projects[0].id,
      description: "Across expiry", status: "UNBILLED",
    })).status, 200);
    const running = (await decryptWorkspace(key, stored)).entries.find((e) => !e.endedAt)!;
    assert.ok(running);
    expired = true;
    assert.equal((await write({ action: "stop", id: running.id })).status, 401);
    assert.equal(isUnlocked(owner), false);
    assert.equal((await decryptWorkspace(key, stored)).entries.find((e) => e.id === running.id)!.endedAt, null);
    t.mock.timers.tick(25 * 60 * 60_000);
    expired = false;
    openVault(owner, key, stored, await decryptWorkspace(key, stored));
    assert.equal((await write({ action: "stop", id: running.id })).status, 200);
    const stopped = (await decryptWorkspace(key, stored)).entries.find((e) => e.id === running.id)!;
    assert.equal(stopped.startedAt, running.startedAt);
    assert.equal(stopped.durationSeconds, 25 * 60 * 60);
  } finally {
    lockVault(false);
    globalThis.fetch = realFetch;
    t.mock.timers.reset();
  }
});
