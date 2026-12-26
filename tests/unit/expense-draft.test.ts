/**
 * @file Exercise the expense drawer without React. The opening draft may
 * already contain a proposed link, so use a separate saved record in tests.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  changeExpenseCurrency,
  expenseItemChange,
  patchExpense,
  startingExpenseDraft,
} from "../../src/lib/expense-draft";
import {
  expenseFromDebit,
  makePayment,
  proposeExpenseLink,
  rankExpenseMatches,
} from "../../src/lib/expense-links";
import {
  expenseChanges,
  expenseCommand,
  expenseLinks,
  expenseReview,
} from "../../src/lib/expense-review";
import {
  emptyLedger,
  expenseAllocations,
  newExpense,
  newItem,
  taxFacts,
  type Draft,
  type Finance,
} from "../../src/lib/ledger";
import { rules2026 } from "../../src/lib/rules-2026";

const day = "2026-03-20";

function purchase() {
  const data: Finance = {
    ledger: emptyLedger(),
    invoices: [],
    status: "REGULAR",
    vatFrequency: "QUARTERLY",
    rows: [
      {
        id: crypto.randomUUID(),
        account: "Studio",
        version: 1,
        date: day,
        currencyCode: "EUR",
        amountMinor: -11900,
        description: "Office",
        externalId: "debit",
      },
    ],
  };
  const expense = newExpense("REGULAR", day, 11900);
  Object.assign(expense, {
    supplier: "Office",
    serviceDate: day,
    received: day,
    vatDate: day,
    invoiceChecked: true,
    reference: "A-1",
  });
  Object.assign(expense.items[0], { category: "office", vat: "standard" });
  const draft: Draft = {
    expense,
    assets: [],
    payments: [makePayment(expense, expense.total)],
  };
  return { data, draft, row: data.rows[0] };
}

test("queued evidence can complete a preview without leaking a marker into the command", () => {
  const { data, draft } = purchase();
  const review = (pendingFiles: boolean) =>
    expenseReview(data, draft, { pendingFiles });
  assert.ok(review(false).preview.reasons.includes("Missing evidence"));
  const ready = review(true);
  assert.deepEqual(ready.preview.reasons, []);
  assert.equal(ready.totals.income, 10000);
  assert.equal(ready.totals.input, 1900);
  const submit = (blocked: boolean, pending: boolean, confirm = true) =>
    expenseCommand(draft, data.ledger.revision, undefined, review(pending), {
      blocked,
      unchanged: false,
      confirm,
    });
  assert.equal(submit(true, true), undefined);
  assert.equal(submit(false, false), undefined);
  assert.equal(submit(false, false, false)?.confirm, "review");
  const command = submit(false, true);
  assert.equal(command?.confirm, "confirm");
  assert.deepEqual(command.documents, []);
  assert.deepEqual(command.expense.documents, []);
  assert.deepEqual(draft.expense.documents, []);
  assert.equal(
    expenseChanges(draft, {
      startingDraft: draft,
      initial: draft,
      pendingFiles: false,
      checking: true,
    }).dirty,
    true,
  );
});

test("a proposed link needs saving even when tax facts and confirmation survive", () => {
  const { data, draft: saved, row } = purchase();
  Object.assign(saved.expense, {
    confirmed: true,
    rule: rules2026.id,
    external: true,
  });
  const draft = proposeExpenseLink(saved, row, 11900, saved.payments[0].id);
  assert.equal(saved.payments[0].links.length, 0);
  assert.deepEqual(
    expenseChanges(draft, {
      startingDraft: draft,
      initial: draft,
      saved,
      pendingFiles: false,
      checking: false,
    }),
    {
      dirty: false,
      unchanged: false,
    },
  );
  assert.deepEqual(
    expenseChanges(saved, {
      startingDraft: saved,
      initial: saved,
      saved,
      pendingFiles: false,
      checking: false,
    }),
    {
      dirty: false,
      unchanged: true,
    },
  );
  draft.expense = { ...draft.expense, notes: "Updated" };
  const review = () =>
    expenseReview(data, draft, { pendingFiles: false, saved });
  assert.equal(review().stillConfirmed, true);
  const submit = (unchanged: boolean) =>
    expenseCommand(draft, data.ledger.revision, row.id, review(), {
      blocked: false,
      unchanged,
      confirm: false,
    });
  assert.equal(submit(true), undefined);
  assert.equal(submit(false)?.confirm, "keep");
  draft.expense.external = false;
  assert.equal(taxFacts(saved), taxFacts(draft));
  assert.equal(review().needsReview, true);
  draft.expense.external = true;
  draft.expense.items = [{ ...draft.expense.items[0], business: 5000 }];
  assert.equal(submit(false)?.confirm, "review");
});

test("tax facts omit evidence and absent optional values but observe property and item order", () => {
  const { draft } = purchase();
  draft.expense.items.push(newItem(100));
  const copy = structuredClone(draft);
  copy.expense.oneOffConversionFee = undefined;
  copy.expense.documents.push(crypto.randomUUID());
  copy.expense.feeStatementKept = true;
  assert.equal(taxFacts(copy), taxFacts(draft));
  copy.expense.oneOffConversionFee = true;
  assert.notEqual(taxFacts(copy), taxFacts(draft));
  delete copy.expense.oneOffConversionFee;
  copy.expense.items.reverse();
  assert.notEqual(taxFacts(copy), taxFacts(draft));
  copy.expense.items.reverse();
  const { id, ...fields } = copy.expense;
  copy.expense = { ...fields, id };
  assert.notEqual(taxFacts(copy), taxFacts(draft));
});

test("only an untouched debit can provide the full original foreign amount", () => {
  const { data, row } = purchase();
  row.original = { amount: 10000, currency: "GBP" };
  row.rate = "1.19";
  const draft = expenseFromDebit(row, 11900, data.status);
  assert.equal(draft.expense.currency, "GBP");
  assert.equal(draft.payments[0].links[0].amount, 10000);
  assert.equal(draft.payments[0].links[0].bankAmount, 11900);
  const euro = changeExpenseCurrency(draft, data, "EUR", true, row);
  assert.equal(euro.expense.total, 11900);
  assert.equal(
    changeExpenseCurrency(euro, data, "GBP", true, row).expense.total,
    10000,
  );
  data.ledger.matches.push({ ...draft.payments[0].links[0], bankAmount: 1900 });
  assert.equal(
    expenseFromDebit(row, 10000, data.status).expense.currency,
    "EUR",
  );
  const cleared = changeExpenseCurrency(euro, data, "GBP", true, row);
  assert.equal(cleared.expense.total, 0);
  assert.deepEqual(cleared.payments, []);
  assert.deepEqual(cleared.expense.valuations, []);
});

test("an automatic share tracks the total until edited separately, with limits on both sides", () => {
  const { data, row } = purchase();
  const draft = expenseFromDebit(row, 11900, data.status);
  const update = (d: Draft, total: number) =>
    patchExpense(
      d,
      data,
      { total },
      expenseReview(data, d, { pendingFiles: false }),
      {
        preferred: row,
        created: true,
        manualStatus: false,
        manualPeriod: false,
        sameDates: false,
      },
    );
  const split = update(draft, 8000);
  const payment = split.payments[0];
  assert.equal(payment.links[0].bankAmount, 8000);
  assert.equal(payment.amount, 8000);
  assert.equal(draft.payments[0].amount, 11900);
  const allocations = expenseAllocations(data, split);
  assert.equal(allocations.balance(row), 3900);
  assert.equal(expenseLinks(data, split, allocations).splitContext, true);
  payment.amount = payment.links[0].amount = payment.links[0].bankAmount = 7000;
  assert.equal(update(split, 9000).payments[0].amount, 7000);
  assert.equal(expenseAllocations(data, update(split, 5000)).invalid, true);
  assert.equal(update(draft, 12000).payments[0].amount, 11900);
});

test("fee and period suggestions stay local and manual VAT dates survive a receipt date change", () => {
  const { data, draft } = purchase();
  draft.expense.vatDate = null;
  const start = startingExpenseDraft(draft);
  assert.equal(draft.expense.vatDate, null);
  assert.equal(start.expense.vatDate, day);
  const changeDate = (manualPeriod: boolean) =>
    patchExpense(
      start,
      data,
      { received: "2026-04-04" },
      expenseReview(data, start, { pendingFiles: false }),
      { manualPeriod, created: false, manualStatus: false, sameDates: false },
    );
  assert.equal(changeDate(false).expense.vatDate, "2026-04-04");
  assert.equal(changeDate(true).expense.vatDate, day);
  assert.equal(changeDate(true).expense.invoiceChecked, false);
  Object.assign(draft.expense.items[0], { category: "bank", vat: "pending" });
  assert.equal(startingExpenseDraft(draft).expense.items[0].vat, "exempt");
  assert.equal(draft.expense.items[0].vat, "pending");
});

test("single items can set a total, mixed bills keep it and fully matched payments disappear from suggestions", () => {
  const { draft, row } = purchase();
  const change = () =>
    expenseItemChange(
      draft,
      draft.expense.items[0],
      { amount: 10000, inclusive: false },
      { fee: false, created: true, domestic: true },
    );
  assert.equal(change().update.total, 11900);
  draft.expense.items.push(newItem(100));
  assert.equal(change().update.total, undefined);
  assert.equal(rankExpenseMatches([draft], row, false).length, 1);
  const linked = proposeExpenseLink(draft, row, 11900, draft.payments[0].id);
  assert.deepEqual(rankExpenseMatches([linked], row, false), []);
});
