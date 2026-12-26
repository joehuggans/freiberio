/**
 * @file Exercise the handoff from two-bill suggestions to a single reversible ledger
 * command, including reuse of existing payments.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { billPairs } from "../../src/lib/bill-pairs";
import { bankBalances, indexLedger, newExpense } from "../../src/lib/ledger";
import { writeData } from "../../src/lib/vault/data";
import { receivables } from "../fixtures/receivables";

test("pair review is local, reuses recorded payments and supports atomic undo", () => {
  const data = receivables([50000], [-9520]);
  const b = data.ledger!,
    row = data.transactions![0];
  row.counterparty = "Wolkenpost";
  row.reference = "WP-4310 WP-4311 WP-4312";
  const bills = [7140, 2380, 2380].map((n, k) => ({
    ...newExpense("REGULAR", "2026-12-01", n),
    supplier: "Wolkenpost",
    reference: "WP-" + (4310 + k),
    external: true,
  }));
  b.expenses = bills;
  const id = crypto.randomUUID();
  b.payments.push({
    id,
    date: row.date,
    amount: 7140,
    method: "bank",
    currency: "EUR",
  });
  b.allocations.push({
    id: crypto.randomUUID(),
    target: bills[0].id,
    kind: "expense",
    amount: 7140,
    paymentId: id,
  });
  const drafts = bills.map(indexLedger(b).draft);
  const pairs = billPairs(drafts, row);
  assert.equal(pairs.length, 2);
  assert.equal(pairs[0][0].paymentId, id);
  assert.equal(
    billPairs(drafts, { ...row, reference: "WP-4310 WP-43110" }).length,
    0,
  );
  assert.equal(billPairs(drafts, { ...row, date: "2027-05-01" }).length, 0);
  assert.equal(b.matches.length, 0);
  const req = {
    action: "bills",
    revision: b.revision,
    bankId: row.id,
    parts: pairs[0],
  };
  // The same total does not authorize replacing an existing payment.
  assert.throws(
    () => writeData(data, "/api/bank", {
      ...req,
      parts: [{ ...pairs[0][0], paymentId: null }, pairs[0][1]],
    }),
    { status: 409 },
  );
  assert.deepEqual(b.matches, []);
  assert.equal(b.payments.length, 1);
  const { backup, result } = writeData(data, "/api/bank", req);
  assert.equal(bankBalances(backup.ledger!).get(row.id), 9520);
  assert.equal(backup.ledger!.payments.length, 2);
  assert.deepEqual(backup.ledger!.allocations[0], b.allocations[0]);
  assert.equal(backup.ledger!.matches[0].paymentId, id);
  assert.equal(backup.ledger!.matches[0].created, undefined);
  assert.equal(backup.ledger!.matches[1].created, "payment");
  assert.deepEqual(backup.ledger!.expenses, bills);
  assert.throws(() => writeData(backup, "/api/bank", req));
  const undone = writeData(
    backup,
    "/api/bank",
    (result as { undo: object }).undo,
  ).backup.ledger!;
  assert.deepEqual(undone.matches, []);
  assert.deepEqual(undone.payments, b.payments);
  assert.deepEqual(undone.expenses, bills);
  b.payments[0].method = "cash";
  assert.throws(() => writeData(data, "/api/bank", req));
});
