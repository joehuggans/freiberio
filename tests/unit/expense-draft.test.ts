/**
 * @file Exercise the expense drawer without React. The opening draft may
 * already contain a proposed link, so use a separate saved record in tests.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addExpenseItem,
  changeExpenseCurrency,
  expenseItemChange,
  patchExpense,
  removeExpenseItem,
  startingExpenseDraft,
  updateExpenseAsset,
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
  type Item,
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

/** Follow the editor's two steps so a line's asset choice survives the bill update. */
function editLine(
  data: Finance,
  draft: Draft,
  index: number,
  patch: Partial<Item>,
) {
  const review = expenseReview(data, draft, { pendingFiles: false });
  const { update, assets } = expenseItemChange(
    draft,
    draft.expense.items[index],
    patch,
    {
      fee: false,
      created: true,
      domestic: review.domestic,
    },
  );
  return patchExpense(
    draft,
    data,
    update,
    review,
    {
      created: true,
      manualStatus: false,
      manualPeriod: false,
      sameDates: false,
    },
    assets,
  );
}

test("the preview sums rounded line amounts and keeps each tax treatment independent", () => {
  const { data, draft } = purchase();
  const first = draft.expense.items[0];
  // Three cents gross cannot be reproduced by reversing a rounded net display.
  Object.assign(first, { amount: 3, inclusive: true });
  draft.expense.items.push({
    ...newItem(1000),
    category: "office",
    vat: "reduced",
    inclusive: false,
  });
  draft.expense.total = 1073;
  const before = structuredClone(draft);
  const { preview, totals } = expenseReview(data, draft, {
    pendingFiles: false,
  });
  assert.deepEqual(
    preview.items.map(({ gross, net, vat }) => [gross, net, vat]),
    [
      [3, 3, 0],
      [1070, 1000, 70],
    ],
  );
  assert.equal(totals.input, 70);
  assert.equal(totals.income, 1003);
  const edited = editLine(data, draft, 1, { amount: 1100 });
  assert.equal(edited.expense.total, 1073);
  assert.equal(edited.expense.items[0], first);
  assert.equal(
    expenseReview(data, edited, { pendingFiles: false }).preview.total.gross,
    1180,
  );
  assert.deepEqual(draft, before);
});

test("VAT fields follow all items and keep inapplicable values when hidden", () => {
  const { data, draft } = purchase();
  draft.expense.items.push({
    ...newItem(1200),
    category: "office",
    vat: "foreign",
    foreignRate: 2000,
  });
  const review = (d: Draft) => expenseReview(data, d, { pendingFiles: false });
  assert.equal(review(draft).needsDates, true);
  const hidden = editLine(data, draft, 0, { vat: "exempt" });
  assert.equal(review(hidden).needsDates, false);
  assert.equal(hidden.expense.vatDate, day);
  const standard = editLine(data, hidden, 1, { vat: "standard" });
  assert.equal(review(standard).needsDates, true);
  assert.equal(review(standard).totals.input, 192);
  const foreign = editLine(data, standard, 1, { vat: "foreign" });
  assert.equal(foreign.expense.items[1].foreignRate, 2000);
  assert.equal(review(foreign).totals.input, 0);
  assert.equal(review(foreign).preview.items[1].vat, 200);
});

test("a split starts at the gross remainder and returns to the last line's gross", () => {
  const { data, draft } = purchase();
  const expense = draft.expense;
  Object.assign(expense.items[0], { amount: 9000, inclusive: false });
  const { preview } = expenseReview(data, draft, { pendingFiles: false });
  const addition = addExpenseItem(expense, preview.total.gross);
  assert.equal(addition.items[1].amount, 1190);
  assert.equal(addition.items[1].inclusive, true);
  assert.equal(addExpenseItem(expense, expense.total + 1).items[1].amount, 0);
  assert.equal(expense.items.length, 1);
  const split = { ...draft, expense: { ...expense, ...addition } };
  const withAsset = editLine(data, split, 1, {
    category: "furniture",
    vat: "standard",
  });
  const second = withAsset.expense.items[1];
  assert.equal(withAsset.assets[0].itemId, second.id);
  const { update, assets } = removeExpenseItem(withAsset, second);
  assert.deepEqual(assets, []);
  assert.equal(update.total, 10710);
  assert.deepEqual(update.items, expense.items);
  assert.equal(withAsset.assets.length, 1);
  const three = {
    ...withAsset,
    expense: {
      ...withAsset.expense,
      ...addExpenseItem(withAsset.expense, 11900),
    },
  };
  const stillSplit = removeExpenseItem(three, three.expense.items[0]);
  assert.equal(stillSplit.update.total, undefined);
  assert.deepEqual(stillSplit.assets, withAsset.assets);
});

function furniturePurchase() {
  const { data, draft } = purchase();
  const original = editLine(data, draft, 0, { category: "furniture" });
  const asset = original.assets[0];
  const desk = updateExpenseAsset(original, asset, {
    name: "Desk",
    method: "linear",
    years: 8,
    basis: "Example schedule",
  });
  return { data, asset, desk };
}

test("asset fields survive method switches and deductions use the new schedule", () => {
  const { data, asset, desk } = furniturePurchase();
  const hidden = updateExpenseAsset(desk, desk.assets[0], { method: "review" });
  const restored = updateExpenseAsset(hidden, hidden.assets[0], {
    method: "linear",
  });
  assert.deepEqual(restored, desk);
  assert.equal(asset.method, "gwg");
  assert.equal(asset.name, "");
  const reduced = editLine(data, restored, 0, { deduction: 5000 });
  assert.deepEqual(reduced.assets, desk.assets);
  // March acquisition gives ten months of an eight-year schedule, in cents.
  const review = (d: Draft) => expenseReview(data, d, { pendingFiles: false });
  assert.equal(review(hidden).totals.depreciation, 0);
  assert.equal(review(restored).totals.depreciation, 1042);
  assert.equal(review(reduced).totals.depreciation, 521);
  assert.equal(review(reduced).totals.income, 521);
});

test("editing only the bill date currently replaces a manual depreciation choice", () => {
  // Existing behaviour under review in docs/codebase-review.md. This is
  // the editor's estimate before the user checks and saves the bill.
  const { data, desk } = furniturePurchase();
  const before = expenseReview(data, desk, { pendingFiles: false });
  const moved = patchExpense(desk, data, { date: "2026-03-21" }, before, {
    created: false,
    manualStatus: false,
    manualPeriod: false,
    sameDates: false,
  });
  const [asset] = moved.assets;
  assert.equal(asset.date, day);
  assert.equal(asset.method, "gwg");
  assert.equal(asset.basis, undefined);
  assert.equal(before.totals.depreciation, 1042);
  const after = expenseReview(data, moved, { pendingFiles: false });
  assert.equal(after.totals.depreciation, 10000);
});

test("linking the dates moves them together while explicit receipt and period choices stay put", () => {
  const { data, draft } = purchase();
  draft.expense.received = "2026-03-22";
  draft.expense.vatDate = "2026-03-31";
  const review = expenseReview(data, draft, { pendingFiles: false });
  const move = (sameDates: boolean) =>
    patchExpense(draft, data, { date: "2026-04-04" }, review, {
      created: false,
      manualStatus: false,
      manualPeriod: false,
      sameDates,
    }).expense;
  const linked = move(true);
  assert.equal(linked.vatDate, "2026-04-04");
  assert.equal(linked.serviceDate, linked.date);
  assert.equal(linked.received, linked.date);
  const separate = move(false);
  assert.equal(separate.received, "2026-03-22");
  assert.equal(separate.serviceDate, day);
  assert.equal(separate.vatDate, "2026-03-31");
});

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
