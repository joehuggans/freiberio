/**
 * @file Test invoice balances across partial receipts, overpayment attempts and
 * outstanding VAT checks. See tests/fixtures/receivables.ts for units and ordering.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { allocate, receivables } from "../fixtures/receivables";
import { bankBalances, invoiceBalances, orderInstalments } from "../../src/lib/ledger";
import { bankWrite } from "../../src/lib/vault/bank";
import { writeData } from "../../src/lib/vault/data";
import { summary } from "../../src/lib/accounting";
import { finance } from "../../src/lib/ledger-validation";
import { invoicesRead } from "../../src/lib/vault/invoices";
import { invoiceCredits } from "../../src/lib/ledger";
import { taxOverview, invoiceCheckCount } from "../../src/lib/tax-overview";

const due = (d: ReturnType<typeof receivables>) =>
  d.invoices.map(
    (i) => invoiceBalances(d.ledger).balance(i.id, i.totalMinor!).outstanding,
  );

test("instalments, excess and invalid amounts", () => {
  const data = receivables([50000], [23800, 35700]);
  for (const n of [0, -1, 23801]) assert.throws(() => allocate(data, 0, n));
  const partial = allocate(data, 0, 23800);
  assert.deepEqual(due(partial), [35700]);
  assert.equal(invoiceCheckCount(finance(partial)), 1);
  const full = allocate(partial, 1, 35700);
  assert.deepEqual(due(full), [0]);
  assert.equal(invoiceCheckCount(finance(full)), 0);
  const extra = receivables([50000], [60000]);
  assert.throws(() => allocate(extra, 0, 59501));
  const paid = allocate(extra, 0, 59500);
  assert.equal(
    60000 - bankBalances(paid.ledger!).get(paid.transactions![0].id)!,
    500,
  );
});
test("grouped credit reopens only the selected allocation", () => {
  const data = allocate(receivables([50000, 10000], [71400]), 0, 59500, 11900);
  assert.deepEqual(due(data), [0, 0]);
  const bankId = data.transactions![0].id;
  const request = { action: "reverse", revision: 2, bankId };
  assert.throws(() => writeData(data, "/api/bank", request));
  const { backup } = writeData(data, "/api/bank", {
    ...request,
    paymentId: data.ledger!.payments[1].id,
  });
  assert.deepEqual(due(backup), [0, 11900]);
  assert.equal(bankBalances(backup.ledger!).get(bankId), 59500);
});
test("inserting and reversing an earlier instalment leaves the other invoice on the credit reviewed", () => {
  const grouped = allocate(receivables([1679, 10000], [12899, 999]), 0, 999, 11900);
  const [instalment, other] = grouped.ledger!.conversions;
  const confirm = (data: typeof grouped, id: string) => bankWrite(data, {
    action: "reviewSale", revision: data.ledger!.revision, id, confirmed: true,
    vatDate: "2026-12-02", valuations: [],
  }).backup;
  const reviewed = confirm(confirm(grouped, instalment.id), other.id);
  const [groupedRow, earlierRow] = reviewed.transactions!;
  const { backup } = bankWrite(reviewed, {
    action: "allocate", revision: reviewed.ledger!.revision,
    bankId: earlierRow.id, date: "2026-12-09",
    parts: [{ invoiceId: reviewed.invoices[0].id, amount: 999 }],
  });
  const ledger = backup.ledger!;
  assert.deepEqual(due(backup), [0, 0]);
  assert.equal(invoiceBalances(ledger).before(instalment.paymentId), 999);
  assert.equal(ledger.conversions[0].confirmed, false);
  assert.deepEqual(ledger.conversions[1], reviewed.ledger!.conversions[1]);
  assert.deepEqual(JSON.parse(ledger.history.at(-1)!.before), reviewed.ledger!.conversions[0]);

  const paid = confirm(backup, instalment.id);
  const reverse = { action: "reverse", revision: paid.ledger!.revision, bankId: earlierRow.id };
  assert.throws(() => bankWrite(paid, { ...reverse, paymentId: other.paymentId }), /Invalid request/);
  const reversed = bankWrite(paid, reverse);
  const after = reversed.backup.ledger!;
  assert.deepEqual(due(reversed.backup), [999, 0]);
  assert.equal(bankBalances(after).get(groupedRow.id), 12899);
  assert.deepEqual(after.conversions, ledger.conversions.slice(0, 2));
  assert.equal(invoiceBalances(after).before(instalment.paymentId), 0);
  const undone = bankWrite(reversed.backup, reversed.result.undo).backup.ledger!;
  assert.deepEqual(undone.conversions, paid.ledger!.conversions);
  assert.deepEqual(undone.allocations, paid.ledger!.allocations);
});

test("two 9.99 receipts conserve net and VAT after explicit review", () => {
  let data = allocate(
    allocate(receivables([1679], [999, 999]), 0, 999),
    1,
    999,
  );
  assert.deepEqual(summary(finance(data), "").fields, []);
  for (const c of data.ledger!.conversions)
    data = writeData(data, "/api/bank", {
      action: "reviewSale",
      revision: data.ledger!.revision,
      id: c.id,
      vatDate: "2026-12-02",
      confirmed: true,
      valuations: [],
    }).backup;
  assert.deepEqual(
    summary(finance(data), "")
      .fields.filter((f) => f.form === "EÜR")
      .map((f) => f.amount),
    [1679, 319],
  );
});
test("editing a receipt date previews the saved order and reopens only affected instalments", () => {
  let data = allocate(allocate(allocate(receivables([50000, 10000], [10000, 31900, 29500]),
    0, 10000), 1, 20000, 11900), 2, 29500);
  for (const c of data.ledger!.conversions) {
    data = writeData(data, "/api/bank", {
      action: "reviewSale", revision: data.ledger!.revision, id: c.id, confirmed: true,
      vatDate: "2026-12-10", valuations: [],
    }).backup;
  }
  const before = data.ledger!;
  const payment = before.payments.at(-1)!;
  const date = "2026-12-09";
  const preview = orderInstalments(before, new Set([data.invoices[0].id]), { id: payment.id, date });
  assert.equal(invoiceBalances(before).before(payment.id), 30000);
  assert.equal(invoiceBalances(preview).before(payment.id), 0);
  const { backup } = writeData(data, "/api/bank", {
    action: "reviewSale", revision: before.revision, id: before.conversions.at(-1)!.id,
    payment: { date, conversionDate: date, source: "Studio" }, confirmed: true, vatDate: date, valuations: [],
  });
  const after = backup.ledger!;
  assert.deepEqual(after.allocations, preview.allocations);
  assert.deepEqual(after.allocations.map((a) => a.amount), [29500, 10000, 11900, 20000]);
  assert.deepEqual(after.conversions.map((c) => c.confirmed), [false, false, true, true]);
  assert.equal(after.history.filter((h) => h.action === "reopen").length, 2);
  assert.ok(before.conversions.every((c) => c.confirmed));
  assert.deepEqual(due(backup), [0, 0]);
});
test("VAT checks target only outstanding invoices and missing records fail locally", () => {
  const data = receivables([47500, 50000, 10000], [56525, 59500]);
  const invoice = data.invoices[0];
  const row = data.transactions![0];
  row.counterparty = invoice.issued!.buyer.name;
  row.reference = invoice.issued!.number + "9";
  assert.equal(invoiceCredits(finance(data), invoice.id)[0].suggested, false);
  row.reference = invoice.issued!.number;
  assert.equal(invoiceCredits(finance(data), invoice.id)[0].suggested, true);
  assert.equal(data.ledger!.matches.length, 0);
  const paid = allocate(data, 0, 56525);
  const report = taxOverview(finance(paid), "Q2");
  assert.equal(report.invoiceHref, "/invoices#invoice-checks");
  const list = invoicesRead(paid, new URLSearchParams("status=tax"));
  assert.deepEqual(
    list.invoices!.map((i) => i.id).sort(),
    paid.invoices
      .slice(1)
      .map((i) => i.id)
      .sort(),
  );
  paid.invoices.splice(1, 1);
  assert.equal(
    taxOverview(finance(paid), "Q2").invoiceHref,
    "/invoices/" + paid.invoices[1].id,
  );
  assert.throws(
    () => invoicesRead(paid, new URLSearchParams("id=missing")),
    /not found/,
  );
});
