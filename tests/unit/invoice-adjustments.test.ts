/**
 * @file Check correction history and reversal constraints across backup versions.
 * Preserve the issued original and account separately for any credit still held.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import {
  prepareAdjustment,
  type Adjustment,
} from "../../src/lib/invoice-adjustment";
import { renderInvoice } from "../../src/lib/invoice-pdf";
import { type DraftInvoice } from "../../src/lib/invoices";
import { bundle, unpack, sealFile, inspect } from "../../src/lib/vault/receipts";
import { initialReview, prepareDocument } from "../../src/lib/invoice-issue";
import { invoiceBalances, newExpense } from "../../src/lib/ledger";
import { writeData } from "../../src/lib/vault/data";
import {
  parseWorkspaceBackup,
  type WorkspaceBackup,
} from "../../src/lib/workspace-backup";
import {
  encryptWorkspace,
  encode,
  generateRecoveryKey,
  importRecoveryKey,
} from "../../src/lib/vault/crypto";
import { receivables, allocate } from "../fixtures/receivables";

const post = (data: WorkspaceBackup, request: object) =>
  writeData(data, "/api/invoices", request).backup;

const balance = (d: WorkspaceBackup) =>
  invoiceBalances(d.ledger).balance(d.invoices[0].id, 59500);

function change(data: WorkspaceBackup, kind: Adjustment["kind"]) {
  const i = data.invoices[0];
  return {
    action: "adjust",
    id: i.id,
    format: "pdf",
    confirmed: true,
    reuse: true,
    received: balance(data).received,
    document: prepareAdjustment(
      i,
      data.businessProfile!.numbering!,
      data.ledger?.adjustments ?? [],
      {
        id: crypto.randomUUID(),
        kind,
        reason: "Change of order",
        address: "Example Street 2",
      },
    ),
  };
}

test("a reversal cannot be duplicated, issued from a stale counter or replace the original", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-20") });
  const d = receivables([50000], []);
  const req = change(d, "cancel");
  for (const patch of [
    { confirmed: false },
    { format: "xml" },
    { document: { ...req.document, version: 0 } },
  ])
    assert.throws(() => post(d, { ...req, ...patch }));
  const cancelled = post(d, req);
  assert.equal(balance(cancelled).outstanding, 0);
  assert.deepEqual(cancelled.invoices, d.invoices);
  assert.deepEqual(cancelled.entries, d.entries);
  assert.throws(() => post(cancelled, req));
  assert.throws(() => post(post(d, change(d, "details")), req));
  const replace = change(d, "replace");
  assert.throws(() => post(d, { ...replace, reuse: false }));
  const linked = post(d, replace);
  const replacement = linked.invoices[1];
  assert.equal(replacement.replacementOf, d.invoices[0].id);
  assert.deepEqual(
    replacement.lines[0].sourceEntries,
    d.invoices[0].lines[0].sourceEntries,
  );
  const profile = linked.businessProfile!;
  const review = initialReview(replacement as DraftInvoice, profile, "en");
  const issued = post(linked, {
    action: "issue",
    id: replacement.id,
    version: replacement.version,
    review,
    document: prepareDocument(
      replacement,
      { profile, customer: linked.clients[0] },
      review,
    ),
    confirmed: true,
  });
  assert.deepEqual(issued.entries, d.entries);
  assert.equal(issued.invoices[1].replacementOf, d.invoices[0].id);
  assert.ok(issued.invoices[1].issued);
  const deleted = post(linked, {
    action: "delete",
    id: replacement.id,
    version: 1,
  });
  assert.deepEqual(deleted.entries, d.entries);
  assert.equal(balance(deleted).cancelled, true);
});
test("v5 encrypted restore, correction, €357 unresolved credit and v7 round trip", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-20") });
  const data = receivables([50000], [35700]);
  const legacy: WorkspaceBackup = {
    ...data,
    version: 5,
    bankAccounts: undefined,
    transactions: data.transactions!.map(({ accountId, ...row }) => row),
  };
  const key = await importRecoveryKey(generateRecoveryKey());
  const meta = {
    workspaceId: "fixture",
    keyId: crypto.randomUUID(),
    revision: 1,
  };
  const bytes = new TextEncoder().encode("%PDF-1.6\nFictional receipt");
  const objectId = crypto.randomUUID(),
    id = crypto.randomUUID();
  const { body, ...params } = await sealFile(key, meta, objectId, bytes);
  legacy.ledger!.documents.push({
    ...(await inspect("sample.pdf", bytes)),
    ...params,
    id,
    objectId,
  });
  legacy.ledger!.expenses.push({
    ...newExpense("REGULAR", "2026-12-01", 1200),
    supplier: "Paper",
    documents: [id],
  });
  async function roundTrip(d: WorkspaceBackup, revision: number) {
    const snapshot = await encryptWorkspace(key, d, { ...meta, revision });
    const result = await unpack(
      JSON.stringify(bundle(snapshot, { [objectId]: encode(body) })),
      key,
    );
    assert.deepEqual(result.objects, { [objectId]: encode(bytes) });
    return result.backup;
  }
  const restored = await roundTrip(legacy, 1);
  const partial = allocate(restored, 0, 35700);
  const corrected = post(partial, change(partial, "details"));
  assert.deepEqual(balance(corrected), balance(partial));
  const reversed = post(corrected, change(corrected, "cancel"));
  assert.equal(balance(reversed).credit, 35700);
  assert.equal(balance(reversed).outstanding, 0);
  assert.deepEqual(reversed.ledger!.matches, partial.ledger!.matches);
  assert.throws(() => allocate(reversed, 0, 1));
  const copy = await roundTrip(reversed, 2);
  assert.deepEqual(copy, reversed);
  assert.deepEqual(copy.invoices, data.invoices);
  const fonts = Promise.all(
    ["DejaVuSans", "DejaVuSans-Bold"].map(
      async (n) =>
        new Uint8Array(await readFile("public/fonts/" + n + ".ttf")).buffer,
    ),
  );
  const i = copy.invoices[0] as DraftInvoice;
  assert.deepEqual(
    await renderInvoice(i, i.issued!, false, fonts),
    await renderInvoice(
      data.invoices[0] as DraftInvoice,
      data.invoices[0].issued!,
      false,
      fonts,
    ),
  );
  for (const a of [undefined, ...copy.ledger!.adjustments!]) {
    const pdf = await PDFDocument.load(
      await renderInvoice(i, i.issued!, false, fonts, a),
    );
    assert.ok(pdf.getTitle()?.includes(a?.number ?? i.issued!.number));
  }
  copy.ledger!.adjustments![0].originalNumber = "wrong";
  assert.throws(() => parseWorkspaceBackup(copy));
});
