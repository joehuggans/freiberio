/**
 * @file Exercise evidence for a sale issued outside the local sequence. Check VAT,
 * totals and references before accepting a payment.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { includedVat, type ExternalInvoice } from "../../src/lib/external-invoice";
import { finance } from "../../src/lib/ledger-validation";
import { summary } from "../../src/lib/accounting";
import { invoiceChecks } from "../../src/lib/tax-overview";
import { bankWrite } from "../../src/lib/vault/bank";
import { parseWorkspaceBackup, type WorkspaceBackup } from "../../src/lib/workspace-backup";
import { issuedWorkspace } from "../fixtures/issued-workspace";
import { directTypes } from "../../src/lib/ledger";
import { fieldDescription } from "../../src/lib/rules-2026";
import { vatReasonOptions } from "../../src/lib/vat";

test("non-EU export wording agrees on invoices, bank income and VAT previews", () => {
  const reason = vatReasonOptions().find((r) => r.value === "OUTSIDE_GERMANY")!;
  assert.equal(directTypes.export, reason.label);
  assert.equal(fieldDescription({ form: "UStVA", field: 45 }), reason.label);
  assert.equal(fieldDescription({ form: "USt 2 A", field: 205 }), reason.label);
});

const day = "2026-03-16";
const example: ExternalInvoice = {
  number: "EXT-101", client: "Example", date: day, serviceDate: day,
  currency: "EUR", total: 11900, kind: "standard", status: "REGULAR", vatMinor: 1900,
};

const statement = (amountMinor = 11900) => bankWrite(issuedWorkspace(), {
  action: "import", expectedIndices: [0, 1],
  rows: ["A", "B"].map((externalId) => ({
    account: "Example", description: "Test credit", currencyCode: "EUR",
    date: day, amountMinor, externalId,
  })),
}).backup;

const payment = (b: WorkspaceBackup, index = 0) => ({
  action: "receipt", external: example,
  revision: b.ledger!.revision, bankId: b.transactions![index].id,
  date: day, conversionDate: day, source: "Example", rate: "1",
  fee: 0, feeCurrency: "EUR", valuations: [],
});

const review = (b: WorkspaceBackup) => ({
  action: "reviewSale", revision: b.ledger!.revision,
  id: b.ledger!.conversions[0].id, vatDate: day, confirmed: true, valuations: [],
});

test("gross VAT rounds once in minor units and only applies to taxable sales", () => {
  assert.equal(includedVat(11900, "standard"), 1900);
  assert.equal(includedVat(10700, "reduced"), 700);
  assert.equal(includedVat(56525, "reduced"), 3698);
  assert.equal(includedVat(3, "standard"), 0);
  assert.equal(includedVat(4, "standard"), 1);
  for (const kind of ["export", "eu", "domestic", "personal", "small", "transfer"])
    assert.equal(includedVat(11900, kind), null);
});

test("external income is recorded once, never issued, and only posts after review", () => {
  const b = statement();
  const linked = bankWrite(b, payment(b)).backup;
  assert.deepEqual(linked.invoices, b.invoices);
  assert.deepEqual(linked.entries, b.entries);
  assert.deepEqual(linked.businessProfile, b.businessProfile);
  assert.deepEqual(invoiceChecks(finance(linked)), invoiceChecks(finance(b)));
  assert.equal(summary(finance(linked), "").fields.length, 0);
  assert.throws(() => bankWrite(linked, payment(linked, 1)), /already recorded/);
  const done = bankWrite(linked, review(linked)).backup;
  const report = summary(finance(done), "");
  assert.deepEqual(report.pending, []);
  assert.deepEqual(report.toClassify.map((r) => r.id), [b.transactions![1].id]);
  assert.deepEqual(report.fields.filter((f) => f.form === "EÜR").map((f) => f.amount), [10000, 1900]);
  assert.deepEqual(parseWorkspaceBackup(JSON.parse(JSON.stringify(done))), done);
  const reversed = bankWrite(done, {
    action: "reverse", revision: done.ledger!.revision, bankId: done.transactions![0].id,
  });
  assert.equal(finance(reversed.backup).invoices.length, 1);
  assert.deepEqual(reversed.backup.invoices, b.invoices);
  const restored = bankWrite(reversed.backup, reversed.result.undo).backup;
  assert.deepEqual(restored.ledger!.conversions, done.ledger!.conversions);
});

test("an external receipt binds its PDF to the sale and reversal keeps the original", () => {
  const data = statement();
  const pdf = {
    id: crypto.randomUUID(), objectId: crypto.randomUUID(), filename: "EXT-101.pdf",
    type: "pdf", size: 1024, digest: "A".repeat(43), salt: "B".repeat(43), iv: "C".repeat(16),
  };
  const request = {
    ...payment(data), external: { ...example, documentId: pdf.id }, documents: [pdf],
  };
  assert.throws(() => bankWrite(data, { ...request, fee: 1 }), /net payment must equal/);
  assert.deepEqual(data.ledger!.documents, []);
  const { backup, result } = bankWrite(data, request);
  const sale = backup.ledger!.conversions[0];
  assert.equal(result.continueBank, request.bankId);
  assert.equal(backup.ledger!.allocations[0].target, "external:" + sale.id);
  assert.deepEqual(backup.ledger!.documents, [pdf]);
  const reloaded = parseWorkspaceBackup(structuredClone(backup));
  assert.deepEqual(finance(reloaded).invoices.at(-1)!.external, request.external);
  const reversed = bankWrite(reloaded, {
    action: "reverse", revision: reloaded.ledger!.revision, bankId: request.bankId,
  });
  assert.deepEqual(reversed.backup.ledger!.documents, [pdf]);
  assert.deepEqual(finance(reversed.backup).invoices, finance(data).invoices);
  const undone = bankWrite(reversed.backup, reversed.result.undo).backup;
  assert.deepEqual(undone.ledger!.conversions, [sale]);
  assert.deepEqual(undone.ledger!.documents, [pdf]);
});

test("external GBP income reuses exchange, fee and separate VAT valuation checks", () => {
  const b = statement(115420);
  const request = {
    ...payment(b), external: { ...example, currency: "GBP", total: 100000, kind: "export", vatMinor: null },
    rate: "1.16", fee: 500, feeCurrency: "GBP",
  };
  assert.throws(() => bankWrite(b, { ...request, rate: "1.15" }));
  const linked = bankWrite(b, request).backup;
  assert.equal(linked.ledger!.expenses.length, 1);
  assert.equal(linked.ledger!.expenses[0].total, 500);
  assert.throws(() => bankWrite(linked, review(linked)));
  const done = bankWrite(linked, {
    ...review(linked), fxReviewed: true,
    valuations: ["income", "vat"].map((purpose) => ({
      purpose, date: day, currency: "GBP", source: "Fictional",
      direction: "eurPerUnit", rate: purpose === "income" ? "1.15" : "1.17",
    })),
  }).backup;
  const report = summary(finance(done), "");
  assert.equal(report.fields.find((f) => f.form === "EÜR" && f.field === 103)?.amount, 116000);
  assert.equal(report.fields.find((f) => f.form === "UStVA" && f.field === 45)?.amount, 117000);
  assert.deepEqual(report.pending.map((p) => p.id), [linked.ledger!.expenses[0].id]);
  assert.deepEqual(report.toClassify.map((r) => r.id), [b.transactions![1].id]);
  const undone = bankWrite(done, {
    action: "reverse", revision: done.ledger!.revision, bankId: done.transactions![0].id,
  }).backup;
  assert.equal(undone.ledger!.expenses.length, 0);
  assert.equal(undone.ledger!.conversions.length, 0);
});

test("rejects duplicate numbers, mismatched totals, VAT, document references and tampered links", () => {
  const b = statement();
  const req = payment(b);
  for (const patch of [
    { number: b.invoices[0].issued!.number },
    { documentId: crypto.randomUUID() }, { total: 11700 }, { vatMinor: 950 },
    { kind: "export" }, { status: "SMALL_BUSINESS" }, { number: "  " },
  ]) assert.throws(() => bankWrite(b, { ...req, external: { ...example, ...patch } }));
  assert.throws(() => bankWrite(b, { ...req, invoiceId: b.invoices[0].id }));
  const linked = bankWrite(b, req).backup;
  const next = bankWrite(linked, {
    ...payment(linked, 1), external: { ...example, number: "EXT-102" },
  }).backup;
  const [a, c] = next.ledger!.allocations;
  [a.target, c.target] = [c.target, a.target];
  assert.throws(() => parseWorkspaceBackup(next));
});
