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
import { readLocal, saveBankCommand, writeLocal } from "../../src/lib/vault/local";
import { newExpense } from "../../src/lib/ledger";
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

test("typed local bank saves preserve command errors and send only encrypted writes", async (t) => {
  const key = await importRecoveryKey(generateRecoveryKey());
  const data = exampleBackup();
  const envelope = await encryptWorkspace(key, data, {
    workspaceId: "bank-command",
    keyId: crypto.randomUUID(),
    revision: 1,
  });
  openVault("bank-command", key, envelope, data);
  t.after(() => lockVault(false));
  const description = "Private bank statement";
  const bodies: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      assert.equal(path, "/api/vault");
      assert.equal(init.method, "PUT");
      bodies.push(String(init.body));
      return Response.json({ ok: true });
    },
  );
  const result = await saveBankCommand({
    action: "import",
    expectedIndices: [0],
    rows: [
      {
        date: "2026-03-20",
        description,
        externalId: "one",
        currencyCode: "EUR",
        account: "Studio",
        amountMinor: 11900,
      },
    ],
  });
  assert.equal(result.ok, true);
  assert.equal(result.result.imported, 1);
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].includes(description), false);
  const saved = await decryptWorkspace(key, JSON.parse(bodies[0]).envelope);
  assert.equal(saved.transactions![0].description, description);

  const undo = {
    action: "undo",
    revision: 0,
    token: crypto.randomUUID(),
  } as const;
  const stale = await saveBankCommand(undo);
  assert.equal(stale.ok, false);
  assert.equal(stale.status, 409);
  assert.match(stale.error, /Undo/);
  lockVault(false);
  const locked = await saveBankCommand(undo);
  assert.equal(locked.ok, false);
  assert.equal(locked.status, 423);
  assert.equal(bodies.length, 1);
});

test("local reads refresh, copy queued inputs and respect a cancelled read", async (t) => {
  const key = await importRecoveryKey(generateRecoveryKey());
  const data = exampleBackup();
  let envelope = await encryptWorkspace(key, data, {
    workspaceId: "local",
    keyId: crypto.randomUUID(),
    revision: 1,
  });
  openVault("local", key, envelope, data);
  t.after(() => lockVault(false));
  const requests: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      assert.equal(path, "/api/vault");
      requests.push(init.method ?? "GET");
      if (init.method === "PUT")
        envelope = JSON.parse(String(init.body)).envelope;
      return Response.json({ envelope });
    },
  );
  const draft = {
    action: "save-client" as const,
    id: data.clients[0].id,
    name: "Sent",
  };
  const pending = writeLocal("workspace", draft);
  draft.name = "Next";
  assert.equal((await pending).ok, true);
  const clients = await (await readLocal("workspace")).json();
  assert.equal(clients.clients[0].name, "Sent");
  const invoice = await readLocal(
    "invoices",
    new URLSearchParams({ id: data.invoices[0].id }),
  );
  assert.equal((await invoice.json()).invoice.id, data.invoices[0].id);
  const csv = await readLocal("workspace", "export=csv");
  assert.match(csv.headers.get("content-type")!, /text\/csv/);
  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(readLocal("business-profile", "", cancelled.signal), {
    name: "AbortError",
  });
  assert.deepEqual(requests, ["PUT", "GET", "GET", "GET"]);
});

test("expense staging reuses identical originals and only edits the request copy", async (t) => {
  const key = await importRecoveryKey(generateRecoveryKey());
  const data = exampleBackup();
  const envelope = await encryptWorkspace(key, data, {
    workspaceId: "originals",
    keyId: crypto.randomUUID(),
    revision: 1,
  });
  openVault("originals", key, envelope, data);
  t.after(() => lockVault(false));
  const objectId = crypto.randomUUID();
  const objectPath = "/api/vault/objects";
  let ciphertext: ArrayBuffer;
  let reservations = 0;
  let commits = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      if (path === objectPath) {
        assert.equal(init.method, "POST");
        reservations++;
        return Response.json({ id: objectId });
      }
      if (path === objectPath + "?id=" + objectId) {
        if (init.method === "PUT") {
          ciphertext = await new Response(init.body).arrayBuffer();
          return Response.json({ ok: true });
        }
        return new Response(ciphertext);
      }
      assert.equal(path, "/api/vault");
      assert.equal(init.method, "PUT");
      const body = JSON.parse(String(init.body));
      assert.deepEqual(body.commit, commits ? undefined : [objectId]);
      const { ledger } = await decryptWorkspace(key, body.envelope);
      assert.equal(ledger!.documents.length, 1);
      assert.deepEqual(ledger!.expenses.at(-1)!.documents, [
        ledger!.documents[0].id,
      ]);
      commits++;
      return Response.json({ ok: true });
    },
  );

  const file = new File(["%PDF-1.6\nFictional attachment\n"], "fictional.pdf");
  for (const revision of [0, 1]) {
    const expense = newExpense("REGULAR", "2026-03-20", 10000);
    expense.supplier = "Studio";
    const saved = await saveBankCommand(
      {
        action: "expense",
        revision,
        expense,
        assets: [],
        payments: [],
        confirm: "review",
        documents: [],
      },
      [file, file],
    );
    assert.equal(saved.ok, true, saved.ok ? undefined : saved.error);
    assert.deepEqual(expense.documents, []);
  }
  assert.equal(reservations, 1);
  assert.equal(commits, 2);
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
