/**
 * @file Follow numbered PDFs through the unlocked vault, portable backups and
 * restore. Use fictional invoices, real PDF rendering and an in-memory server.
 */

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { type TestContext } from "node:test";
import { prepareAdjustment } from "../../src/lib/invoice-adjustment";
import { initialReview, prepareDocument } from "../../src/lib/invoice-issue";
import type { DraftInvoice } from "../../src/lib/invoices";
import { emptyLedger } from "../../src/lib/ledger";
import { parseWorkspaceBackup, type WorkspaceBackup } from "../../src/lib/workspace-backup";
import {
  encryptedBackup, lockVault, openVault, readReceipt, sendInvoiceEmail, workspaceRequest,
} from "../../src/lib/vault/client";
import {
  decryptWorkspace, encode, encryptWorkspace, generateRecoveryKey, importRecoveryKey,
} from "../../src/lib/vault/crypto";
import { bundle, unpack } from "../../src/lib/vault/receipts";
import { exampleBackup } from "../fixtures/workspace-backup";
import { vaultObjects } from "../fixtures/vault-objects";

/** Issue an existing draft, including a replacement that reuses billed work. */
function approval(data: WorkspaceBackup) {
  const invoice = data.invoices.at(-1)!;
  const profile = data.businessProfile!;
  const review = initialReview(invoice as DraftInvoice, profile, "en");
  return {
    action: "issue", id: invoice.id, version: invoice.version, review, confirmed: true,
    document: prepareDocument(invoice, { profile, customer: data.clients[0] }, review),
  };
}

async function setup(t: TestContext, data = exampleBackup()) {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-20") });
  data.businessProfile!.taxNumber = "123/456/78901";
  const key = await importRecoveryKey(generateRecoveryKey());
  let envelope = await encryptWorkspace(key, data, {
    workspaceId: "pdf-test", keyId: crypto.randomUUID(), revision: 1,
  });
  const objects = vaultObjects();
  const attachments: { filename: string; pdf: string }[] = [];
  const commits: string[][] = [];
  const failures = { fonts: false, upload: false, readBack: false };
  openVault("pdf-test", key, envelope, data);
  t.after(() => lockVault(false));
  t.mock.method(globalThis, "fetch", async (path: string, init?: RequestInit) => {
    if (path === "/fonts/DejaVuSans.ttf" || path === "/fonts/DejaVuSans-Bold.ttf")
      return failures.fonts
        ? new Response(null, { status: 503 })
        : new Response(new Uint8Array(await readFile("public" + path)));
    if (path.startsWith("/api/vault/objects")) {
      if (failures.upload && init?.method === "PUT") return new Response(null, { status: 503 });
      if (failures.readBack && !init?.method) return new Response(new Uint8Array(32));
      return objects.request(path, init);
    }
    if (path === "/api/invoice-mail") {
      const { id, filename, pdf, sender } = JSON.parse(String(init?.body));
      attachments.push({ filename, pdf });
      return Response.json({
        id,
        result: {
          state: "accepted", messageId: id, acceptedAt: new Date().toISOString(), local: sender.local,
          ...(!sender.local && { events: [{ kind: "delivered", at: new Date().toISOString() }] }),
        },
      });
    }
    assert.equal(path, "/api/vault");
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body));
      assert.equal(body.expectedRevision, envelope.revision);
      commits.push(body.commit);
      envelope = body.envelope;
    }
    return Response.json({ envelope });
  });
  const post = (body: object, path = "/api/invoices") =>
    workspaceRequest(path, { method: "POST", body: JSON.stringify(body) });
  const saved = () => decryptWorkspace(key, envelope);
  return { data, key, failures, objects, commits, post, saved, attachments };
}

test("render, upload and verification failures cannot publish an invoice or bill time", async (t) => {
  const { data, failures, commits, post, saved } = await setup(t);
  const issue = approval(data);
  for (const step of ["fonts", "upload", "readBack"] as const) {
    failures[step] = true;
    assert.equal((await post(issue)).ok, false);
    failures[step] = false;
    assert.deepEqual(await saved(), data);
    assert.deepEqual(commits, []);
  }
  assert.ok((await post(issue)).ok);
  const result = await saved();
  assert.equal(result.entries[0].status, "BILLED");
  assert.equal(result.businessProfile!.numbering!.next, 2);
  assert.deepEqual(commits, [[result.invoicePdfs![0].file.objectId]]);
});

test("existing evidence can leave no space to issue an invoice", async (t) => {
  const data = exampleBackup();
  data.version = 5;
  data.transactions = [];
  data.ledger = emptyLedger();
  // Metadata alone fills the quota. No original should be read or staged.
  for (let index = 0; index < 10; index++) {
    data.ledger.documents.push({
      id: crypto.randomUUID(), objectId: crypto.randomUUID(),
      filename: "receipt.pdf", type: "pdf", size: 10 * 1024 * 1024 - 16,
      digest: String(index).repeat(43), salt: "A".repeat(43), iv: "B".repeat(16),
    });
  }
  const { post, commits, objects } = await setup(t, data);
  const response = await post(approval(data));
  assert.match((await response.json()).error, /not enough private storage/);
  assert.equal(objects.files.size, 0);
  assert.equal(commits.length, 0);
});

test("correction, cancellation and replacement each retain their own PDF", async (t) => {
  const { data, post, saved, commits, attachments, failures } = await setup(t);
  assert.ok((await post(approval(data))).ok);
  const first = (await saved()).invoicePdfs![0];
  const bytes = await readReceipt(first.file);
  for (const kind of ["details", "replace"] as const) {
    const snapshot = await saved();
    const invoice = snapshot.invoices[0];
    const document = prepareAdjustment(
      invoice, snapshot.businessProfile!.numbering!, snapshot.ledger?.adjustments ?? [],
      { kind, id: crypto.randomUUID(), reason: "Updated terms", address: "Example Lane 29" },
    );
    const response = await post({
      action: "adjust", id: invoice.id, document, received: 0,
      confirmed: true, reuse: true, format: "pdf",
    });
    assert.ok(response.ok);
    const view = await response.json();
    assert.equal(view.invoice.pdfs.at(-1).number, document.number);
  }
  const linked = await saved();
  assert.equal(linked.invoicePdfs?.length, 3);
  assert.ok((await post(approval(linked))).ok);
  const result = await saved();
  const originals = result.invoicePdfs!;
  assert.deepEqual(originals.map((item) => item.number), [
    first.number, ...result.ledger!.adjustments!.map((doc) => doc.number),
    result.invoices[1].issued!.number,
  ]);
  assert.deepEqual(originals.map((item) => item.invoiceId), [
    first.invoiceId, first.invoiceId, first.invoiceId, result.invoices[1].id,
  ]);
  assert.equal(new Set(originals.map((item) => item.file.digest)).size, 4);
  assert.deepEqual(commits, originals.map((item) => [item.file.objectId]));
  assert.deepEqual(originals[0], first);
  assert.ok(encode(await readReceipt(first.file)) === encode(bytes));

  failures.fonts = true;
  for (const { invoiceId, number, file } of originals) {
    await sendInvoiceEmail({
      action: "send", confirmed: true, invoiceId, number, digest: file.digest, previousId: null,
      sender: { address: "billing@example.test", local: true },
      draft: { recipient: "buyer@example.test", subject: number, message: "" },
    });
    assert.deepEqual(attachments.at(-1), { filename: file.filename, pdf: encode(await readReceipt(file)) });
  }
  const { invoiceEmails, ...unchanged } = await saved();
  assert.deepEqual(unchanged, result);
  assert.deepEqual(invoiceEmails!.map((attempt) => attempt.number), originals.map((pdf) => pdf.number));

  const bad = structuredClone(result);
  bad.invoicePdfs![1].file.objectId = first.file.objectId;
  assert.throws(() => parseWorkspaceBackup(bad));
  const shared = structuredClone(result);
  shared.ledger!.documents.push({ ...first.file, id: crypto.randomUUID() });
  assert.throws(() => parseWorkspaceBackup(shared));
  const wrong = structuredClone(result);
  wrong.invoicePdfs![0].invoiceId = result.invoices[1].id;
  assert.throws(() => parseWorkspaceBackup(wrong));
  const duplicate = structuredClone(result);
  duplicate.invoicePdfs!.push({
    ...first, file: { ...first.file, id: crypto.randomUUID(), objectId: crypto.randomUUID() },
  });
  assert.throws(() => parseWorkspaceBackup(duplicate));
});

test("both portable backups retain delivery reports and reply history on the original PDF", async (t) => {
  const { data, key, post, saved, attachments } = await setup(t);
  assert.ok((await post(approval(data))).ok);
  const { invoiceId, number, file } = (await saved()).invoicePdfs![0];
  await sendInvoiceEmail({
    action: "send", confirmed: true, invoiceId, number, digest: file.digest, previousId: null,
    sender: { address: "billing@example.test", local: false }, requestedReply: true,
    draft: { recipient: "buyer@example.test", subject: number, message: "Please reply." },
  });
  const before = await saved();
  const attemptId = before.invoiceEmails![0].id;
  assert.ok((await post({
    action: "acknowledge", invoiceId, number, attemptId, previousId: null, receivedOn: "2026-12-20",
  })).ok);
  const snapshot = await saved();
  const encrypted = await encryptedBackup();
  const plain = await (await workspaceRequest("/api/backups")).json();
  const restore = (backup: WorkspaceBackup, revision: string) =>
    post({ backup, objects: plain.objects, revision }, "/api/backups");
  assert.match((await (await restore(before, plain.revision)).json()).error, /invoice send records/);
  for (const [payload, files, readable] of [
    [encrypted.envelope, encrypted.objects, false],
    [plain.backup, plain.objects, true],
  ] as const) {
    const restored = await unpack(JSON.stringify(bundle(payload, files, readable)), key);
    assert.deepEqual(restored.backup.invoiceEmails, snapshot.invoiceEmails);
    assert.ok(restored.objects[file.objectId] === encode(await readReceipt(file)));
  }
  assert.ok((await restore(snapshot, plain.revision)).ok);
  assert.deepEqual((await saved()).invoiceEmails, snapshot.invoiceEmails);
  assert.equal(attachments.length, 1);
});

test("a standalone invoice PDF survives both backup formats and cannot be lost or replaced on restore", async (t) => {
  const { data, key, post, saved, commits, objects } = await setup(t);
  assert.ok((await post(approval(data))).ok);
  const snapshot = await saved();
  assert.equal(snapshot.ledger, undefined);
  const { file } = snapshot.invoicePdfs![0];
  const bytes = await readReceipt(file);
  const encrypted = await encryptedBackup();
  const plain = await (await workspaceRequest("/api/backups")).json();
  for (const [payload, files, readable] of [
    [encrypted.envelope, encrypted.objects, false],
    [plain.backup, plain.objects, true],
  ] as const) {
    const result = await unpack(JSON.stringify(bundle(payload, files, readable)), key);
    assert.ok(result.objects[file.objectId] === encode(bytes));
    await assert.rejects(unpack(JSON.stringify(payload), key));
    const broken = bundle(payload, { [file.objectId]: "AQID" }, readable);
    await assert.rejects(unpack(JSON.stringify(broken), key));
  }

  const restore = (backup: WorkspaceBackup, revision: string) =>
    post({ backup, objects: plain.objects, revision }, "/api/backups");
  const changed = structuredClone(snapshot);
  changed.invoicePdfs![0].file.digest = "A".repeat(43);
  for (const backup of [changed, { ...snapshot, invoicePdfs: undefined }]) {
    const refused = await restore(backup, "2");
    assert.match((await refused.json()).error, /original invoice PDF/);
  }
  assert.equal(objects.files.size, 1);
  // A second restore from the same backup has different physical storage IDs.
  for (const revision of ["2", "3"]) {
    assert.ok((await restore(snapshot, revision)).ok);
    const copy = (await saved()).invoicePdfs![0].file;
    assert.equal(copy.id, file.id);
    assert.notEqual(copy.objectId, file.objectId);
    assert.deepEqual(commits.at(-1), [copy.objectId]);
    assert.ok(encode(await readReceipt(copy)) === encode(bytes));
  }
});
