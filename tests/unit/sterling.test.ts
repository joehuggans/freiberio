/**
 * @file Trace GBP invoice settlement in EUR through fees, valuation dates, reversal
 * and rematching. See docs/accounting.md#confirming-a-gbp-receipt-in-2026.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { issuedWorkspace } from "../fixtures/issued-workspace";
import { summary } from "../../src/lib/accounting";
import { taxOverview } from "../../src/lib/tax-overview";
import { draftOf } from "../../src/lib/ledger";
import { finance } from "../../src/lib/ledger-validation";
import { writeData } from "../../src/lib/vault/data";
import {
  parseWorkspaceBackup,
  type WorkspaceBackup,
} from "../../src/lib/workspace-backup";

const paid = "2026-12-05",
  exchanged = "2026-12-10";

const post = (b: WorkspaceBackup, request: object) =>
  writeData(b, "/api/bank", {
    ...(b.ledger ? { revision: b.ledger.revision } : {}),
    ...request,
  }).backup;

function match(
  unit: string,
  fee = unit === "GBP" ? 500 : 580,
  credit = 115420,
) {
  const b = issuedWorkspace();
  const imported = post(b, {
    action: "import",
    rows: [
      {
        account: "Bank",
        date: "2026-12-12",
        description: "FX settlement",
        currencyCode: "EUR",
        amountMinor: credit,
        externalId: "A",
      },
    ],
    expectedIndices: [0],
  });
  const request = {
    action: "receipt",
    invoiceId: b.invoices[0].id,
    bankId: imported.transactions![0].id,
    date: paid,
    conversionDate: exchanged,
    source: "Example FX statement",
    rate: "1.16",
    fee,
    feeCurrency: unit,
    valuations: [],
  };
  const matched = post(imported, request);
  assert.deepEqual(matched.invoices, b.invoices);
  assert.deepEqual(matched.entries, b.entries);
  assert.throws(() => post(matched, request));
  return matched;
}

const review = (b: WorkspaceBackup, rate = "1.16") => ({
  action: "reviewSale",
  id: b.ledger!.conversions[0].id,
  fxReviewed: true,
  confirmed: true,
  vatDate: "2026-12-01",
  valuations: [
    {
      currency: "GBP",
      date: paid,
      rate,
      direction: "eurPerUnit",
      purpose: "income",
      source: "Receipt evidence",
    },
    {
      currency: "GBP",
      date: "2026-12-01",
      rate: "0.8",
      direction: "unitsPerEur",
      purpose: "vat",
      source: "Fictional rate",
    },
  ],
});

const fields = (b: WorkspaceBackup) => summary(finance(b), "").fields;

test("the EUR credit proves a GBP conversion charge only with matching fee details", () => {
  const b = match("GBP");
  const e = b.ledger!.expenses[0];
  const confirm = { action: "confirm", ids: [e.id] };
  assert.throws(() => post(b, confirm));
  for (const fee of [
    { currency: "EUR", amount: 0 },
    { currency: "EUR", amount: 500 },
    { currency: "GBP", amount: 501 },
  ] as const) {
    b.transactions![0].fee = fee;
    assert.throws(() => post(b, confirm));
  }
  b.transactions![0].fee = { currency: "GBP", amount: 500 };
  const done = post(b, confirm);
  assert.equal(fields(done).find((f) => f.field === 183)?.amount, 580);
  assert.ok(parseWorkspaceBackup(JSON.parse(JSON.stringify(done))));
  const changed = structuredClone(done);
  delete changed.transactions![0].fee;
  assert.throws(() => parseWorkspaceBackup(changed));
  e.feeStatementKept = true;
  delete b.transactions![0].fee;
  assert.equal(fields(post(b, confirm)).find((f) => f.field === 183)?.amount, 580);
});

test("reopening a reviewed sale keeps its payment, fee and issued invoice intact", () => {
  const matched = match("GBP");
  const done = post(matched, review(matched));
  const request = {
    action: "reopen",
    kind: "sale",
    id: done.ledger!.conversions[0].id,
  };
  const held = post(done, request);
  assert.equal(held.ledger!.conversions[0].confirmed, false);
  assert.equal(held.ledger!.conversions[0].fxReviewed, false);
  assert.deepEqual(held.invoices, done.invoices);
  assert.deepEqual(held.ledger!.payments, done.ledger!.payments);
  assert.deepEqual(held.ledger!.expenses, done.ledger!.expenses);
  assert.deepEqual(held.ledger!.matches, done.ledger!.matches);
  assert.deepEqual(fields(held), []);
  assert.throws(() => post(held, request), /changed/);
  assert.deepEqual(fields(post(held, review(held))), fields(done));
});

for (const unit of ["GBP", "EUR"])
  test(
    "one GBP receipt with a separately confirmed " + unit + " fee and no debit",
    () => {
      const matched = match(unit);
      assert.deepEqual(fields(matched), []);
      const sale = post(matched, review(matched));
      assert.deepEqual(
        fields(sale).map((f) => [f.field, f.amount]),
        [
          [103, 116000],
          [45, 125000],
          [205, 125000],
        ],
      );
      const ledger = sale.ledger!;
      const fee = structuredClone(draftOf(ledger, ledger.expenses[0]));
      assert.equal(fee.payments[0].date, exchanged);
      assert.equal(fee.expense.items[0].vat, "exempt");
      const req = {
        action: "expense",
        ...fee,
        documents: [],
        confirm: "confirm",
      };
      assert.throws(() => post(sale, req));
      fee.expense.external = true;
      fee.expense.reference = "Example FX fee statement";
      const done = post(sale, req);
      assert.equal(done.transactions!.length, 1);
      assert.equal(done.ledger!.payments.length, 2);
      assert.equal(fields(done).find((f) => f.field === 183)?.amount, 580);
      assert.deepEqual(
        parseWorkspaceBackup(JSON.parse(JSON.stringify(done))),
        done,
      );
      const changed = post(done, { ...review(done), confirmed: false });
      assert.deepEqual(
        fields(changed).map((f) => f.field),
        [183],
      );
      const reversed = post(done, {
        action: "reverse",
        bankId: done.transactions![0].id,
      });
      assert.deepEqual(fields(reversed), []);
      assert.deepEqual(reversed.invoices, matched.invoices);
    },
  );
test("sterling profit reconciles to the single net credit across fee and valuation changes", () => {
  for (const [unit, charge, credit] of [
    ["GBP", 500, 115420],
    ["EUR", 580, 115420],
    ["GBP", 0, 116000],
    ["GBP", 333, 115614],
  ] as const) {
    const matched = match(unit, charge, credit);
    const originals = structuredClone([matched.invoices, matched.entries]);
    for (const rate of ["1.15", "1.16", "1.17"]) {
      let done = post(matched, review(matched, rate));
      const ledger = done.ledger!;
      assert.equal(ledger.expenses.length, charge ? 1 : 0);
      if (charge) {
        const fee = structuredClone(draftOf(ledger, ledger.expenses[0]));
        fee.expense.items[0].vat = "exempt";
        fee.expense.external = true;
        fee.expense.reference = "Demo fee statement";
        done = post(done, {
          action: "expense",
          ...fee,
          documents: [],
          confirm: "confirm",
        });
      }
      const report = taxOverview(finance(done), "Q4");
      assert.equal(report.income.totals?.profit, credit);
      assert.deepEqual(report.pending, []);
      assert.equal(report.invoiceChecks, 0);
      assert.deepEqual([done.invoices, done.entries], originals);
      const reversed = post(done, {
        action: "reverse",
        bankId: done.transactions![0].id,
      });
      assert.deepEqual(fields(reversed), []);
      assert.deepEqual([reversed.invoices, reversed.entries], originals);
    }
  }
});

test("GBP review checks valuation dates, attribution, currency and realized differences independently from VAT", () => {
  const matched = match("GBP");
  const req = review(matched);
  for (const bad of [
    { valuations: [] },
    { fxReviewed: false },
    { vatDate: null },
    { vatDate: "2026-10-10" },
    {
      valuations: [
        { ...req.valuations[0], date: exchanged },
        req.valuations[1],
      ],
    },
    {
      valuations: [
        req.valuations[0],
        { ...req.valuations[1], date: "2026-09-11" },
      ],
    },
    {
      valuations: [
        { ...req.valuations[0], currency: "USD" },
        req.valuations[1],
      ],
    },
  ])
    assert.throws(() => post(matched, { ...req, ...bad }));
  const gain = post(matched, review(matched, "1.15"));
  const loss = post(matched, review(matched, "1.17"));
  assert.equal(fields(gain).find((f) => f.field === 103)?.amount, 116000);
  assert.equal(fields(loss).find((f) => f.field === 103)?.amount, 117000);
  assert.equal(fields(loss).find((f) => f.field === 183)?.amount, 1000);
  assert.equal(fields(loss).find((f) => f.field === 183)?.date, exchanged);
  for (const b of [gain, loss])
    assert.equal(fields(b).find((f) => f.field === 45)?.amount, 125000);
});

test("GBP source account receipt, principal and fee reconcile without additional postings", () => {
  const matched = match("GBP");
  const sale = post(matched, review(matched));
  const ledger = sale.ledger!;
  const fee = structuredClone(draftOf(ledger, ledger.expenses[0]));
  fee.expense.items[0].vat = "exempt";
  fee.expense.external = true;
  const done = post(sale, {
    action: "expense",
    ...fee,
    documents: [],
    confirm: "confirm",
  });
  const imported = writeData(done, "/api/bank", {
    action: "import",
    rows: [100000, -99500, -500].map((amountMinor, k) => ({
      amountMinor,
      account: "GBP business",
      currencyCode: "GBP",
      date: k ? exchanged : paid,
      description: "GBP statement " + k,
      externalId: "B" + k,
    })),
    expectedIndices: [0, 1, 2],
  }).backup;
  let b = imported;
  for (const row of imported.transactions!.slice(1))
    b = post(b, {
      action: "classify",
      bankId: row.id,
      entry: {
        id: crypto.randomUUID(),
        bankId: row.id,
        amount: Math.abs(row.amountMinor),
        reference: "",
        kind: "transfer",
        conversionId: ledger.conversions[0].id,
        status: "REGULAR",
        vatDate: null,
        vatMinor: null,
        confirmed: true,
      },
    });
  assert.deepEqual(fields(b), fields(done));
  assert.equal(b.ledger!.payments.length, 2);
  assert.equal(b.ledger!.expenses.length, 1);
  assert.deepEqual(summary(finance(b), "").pending, []);

  // The newly linked GBP fee debit can be the sole evidence. Removing it
  // reopens only the fee, unless another proof was recorded.
  const feeRow = b.transactions!.find((row) => row.amountMinor === -500)!;
  const clear = { action: "classify", bankId: feeRow.id, entry: null };
  assert.deepEqual(fields(post(b, clear)), fields(done));
  const linkedOnly = post(b, {
    action: "expense", ...fee, expense: { ...fee.expense, external: false },
    documents: [], confirm: "confirm",
  });
  assert.deepEqual(fields(linkedOnly), fields(done));
  const unlinked = post(linkedOnly, clear);
  const history = unlinked.ledger!.history.slice(linkedOnly.ledger!.history.length);
  assert.deepEqual(
    history.map((h) => [h.action, h.record, h.revision]),
    [
      ["classify", feeRow.id, unlinked.ledger!.revision],
      ["reopen", fee.expense.id, unlinked.ledger!.revision],
    ],
  );
  assert.deepEqual(JSON.parse(history[1].before), linkedOnly.ledger!.expenses[0]);
  assert.equal(unlinked.ledger!.expenses[0].confirmed, false);
  assert.equal(unlinked.ledger!.conversions[0].confirmed, true);
  assert.deepEqual(fields(unlinked), fields(sale));
  const report = summary(finance(unlinked), "");
  assert.deepEqual(report.toClassify.map((r) => r.id), [feeRow.id]);
  assert.deepEqual(report.pending.map((p) => p.id), [fee.expense.id]);
  assert.ok(parseWorkspaceBackup(JSON.parse(JSON.stringify(unlinked))));
  const withdrawn = post(b, {
    action: "reverse",
    bankId: b.transactions![0].id,
  });
  assert.equal(withdrawn.ledger!.classifications.length, 0);
  const reversal = withdrawn.ledger!.history.at(-1)!;
  assert.equal(reversal.action, "reverse");
  assert.deepEqual(JSON.parse(reversal.before), {
    conversion: b.ledger!.conversions[0],
    transfers: b.ledger!.classifications,
    link: b.ledger!.matches[0],
    allocations: b.ledger!.allocations.filter((a) => a.kind === "invoice"),
    payment: b.ledger!.payments.find((p) => p.method === "bank"),
    fee: draftOf(b.ledger!, b.ledger!.expenses[0]),
  });
  assert.deepEqual(withdrawn.transactions, b.transactions);
  assert.deepEqual(fields(withdrawn), []);
});

test("changing rates cannot reuse an earlier GBP confirmation", () => {
  const matched = match("GBP");
  const confirmed = post(matched, review(matched));
  const { fxReviewed, ...changed } = review(confirmed, "1.17");
  assert.throws(() => post(confirmed, changed));
  const pending = post(confirmed, { ...changed, confirmed: false });
  assert.equal(pending.ledger!.conversions[0].fxReviewed, false);
  assert.deepEqual(fields(pending), []);
  assert.equal(
    fields(post(pending, { ...changed, fxReviewed })).find(
      (f) => f.field === 183,
    )?.amount,
    1000,
  );
});

test("reversing a reviewed foreign-currency settlement and rematching posts the income, difference and fee once", () => {
  const base = match("GBP");
  const bankId = base.transactions![0].id;
  function confirm(b: WorkspaceBackup) {
    const sale = post(b, review(b, "1.15"));
    const fee = structuredClone(
      draftOf(sale.ledger!, sale.ledger!.expenses[0]),
    );
    fee.expense.items[0].vat = "exempt";
    fee.expense.external = true;
    return post(sale, {
      action: "expense",
      ...fee,
      documents: [],
      confirm: "confirm",
    });
  }
  const done = confirm(base);
  const reversed = writeData(done, "/api/bank", {
    action: "reverse",
    bankId,
    revision: done.ledger!.revision,
  });
  assert.deepEqual(fields(reversed.backup), []);
  assert.equal(reversed.backup.ledger!.allocations.length, 0);
  const undo = writeData(
    reversed.backup,
    "/api/bank",
    (reversed.result as { undo: unknown }).undo,
  ).backup;
  assert.deepEqual(fields(undo), fields(done));
  assert.deepEqual(undo.ledger!.conversions, done.ledger!.conversions);
  const request = {
    action: "receipt",
    invoiceId: done.invoices[0].id,
    bankId,
    date: paid,
    conversionDate: exchanged,
    source: "Example FX statement",
    rate: "1.16",
    fee: 500,
    feeCurrency: "GBP",
    valuations: [],
  };
  const rematch = confirm(post(reversed.backup, request));
  assert.throws(() => post(rematch, request));
  assert.deepEqual(rematch.invoices, base.invoices);
  assert.deepEqual(rematch.entries, base.entries);
  assert.equal(rematch.ledger!.expenses.length, 1);
  assert.equal(rematch.ledger!.allocations.length, 2);
  assert.equal(rematch.ledger!.matches.length, 1);
  const amounts = (b: WorkspaceBackup) =>
    fields(b).map((f) => [f.field, f.amount]);
  assert.deepEqual(amounts(rematch), amounts(done));
  assert.equal(fields(rematch).find((f) => f.field === 103)?.amount, 116000);
  assert.equal(fields(rematch).find((f) => f.field === 183)?.amount, 580);
});
