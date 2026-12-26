/**
 * @file Test the rate and fee evidence behind a bank settlement. A balanced payment
 * can still require a separate fee review. See docs/business-rules.md.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { finance } from "../../src/lib/ledger-validation";
import { summary } from "../../src/lib/accounting";
import { draftOf } from "../../src/lib/ledger";
import { rateFromAmounts, settlement, suggestedSaleRates, euros, unitsForOneEuro, valuationRateInput } from "../../src/lib/exchange";
import { bankWrite } from "../../src/lib/vault/bank";
import { parseWorkspaceBackup } from "../../src/lib/workspace-backup";
import { issuedWorkspace } from "../fixtures/issued-workspace";

test("the bank rate accounts for the side of the fee and the currency precision", () => {
  const cases = [
    [100000, "GBP", 115420, "EUR", 500, "GBP", "1.16"],
    [100000, "GBP", 115420, "EUR", 580, "EUR", "1.16"],
    [10000, "USD", 9234, "EUR", 0, "USD", "0.9234"],
    [2000, "JPY", 1180, "EUR", 0, "JPY", "0.0059"],
    [12500, "KWD", 3875, "EUR", 0, "EUR", "3.1"],
    [15000, "EUR", 22500, "JPY", 0, "JPY", "150"],
    [10000, "EUR", 30000, "BHD", 0, "EUR", "0.3"],
    [300, "GBP", 100, "EUR", 0, "GBP", "0.333333333333"],
    [300, "GBP", 200, "EUR", 0, "GBP", "0.666666666667"],
  ] as const;
  for (const [gross, from, received, to, fee, unit, expected] of cases) {
    const rate = rateFromAmounts(gross, from, received, to, fee, unit);
    assert.equal(rate, expected);
    assert.equal(settlement(gross, from, to, rate, fee, unit).net, received);
  }
});

test("inconsistent amounts and unrepresentable rates cannot become payment matches", () => {
  for (const args of [
    [100, "EUR", 100, "EUR", 0, "EUR"],
    [100, "GBP", 100, "EUR", 1, "USD"],
    [100, "GBP", 100, "EUR", 100, "GBP"],
    [100, "GBP", 100, "EUR", -1, "GBP"],
    [100, "GBP", 0, "EUR", 0, "GBP"],
    [100.5, "GBP", 100, "EUR", 0, "GBP"],
    [1, "KWD", 5000000, "JPY", 0, "KWD"],
    [90000000000, "JPY", 1, "KWD", 0, "KWD"],
  ] as const) {
    const [gross, from, received, to, fee, currency] = args;
    assert.equal(rateFromAmounts(gross, from, received, to, fee, currency), null);
  }
});

test("a statement rate keeps its precision and a manual reference never becomes a supplier", () => {
  const day = "2026-03-16";
  const data = bankWrite(issuedWorkspace(), {
    action: "import", expectedIndices: [0],
    rows: [{ account: "Example bank", description: "Converted funds", externalId: "credit",
      currencyCode: "EUR", date: day, amountMinor: 115420, rate: "1.160000",
      fee: { currency: "GBP", amount: 500 } }],
  }).backup;
  const request = {
    action: "receipt", date: day, conversionDate: day, revision: data.ledger!.revision,
    invoiceId: data.invoices[0].id, bankId: data.transactions![0].id,
    fee: 500, feeCurrency: "GBP", rate: "1.160000", rateMethod: "statement",
    source: "Example bank", valuations: [],
  };
  const saved = bankWrite(data, request).backup;
  assert.equal(saved.ledger!.conversions[0].rate, "1.160000");
  assert.deepEqual(parseWorkspaceBackup(JSON.parse(JSON.stringify(saved))), saved);
  assert.throws(() => bankWrite(data, { ...request, rate: "1.16" }));
  assert.throws(() => bankWrite(data, { ...request, rateMethod: "calculated", rate: "1.160001" }));
  const manual = bankWrite(data, { ...request, rateMethod: "manual", rate: "1.16", source: "Receipt 42" }).backup;
  assert.equal(manual.ledger!.expenses[0].supplier, "Example bank");
  assert.equal(manual.ledger!.conversions[0].source, "Receipt 42");
  assert.deepEqual(manual.ledger!.conversions[0].valuations, []);
  assert.equal(manual.ledger!.conversions[0].confirmed, false);
});

function pendingReceipt(day = "2026-01-05", fee: number | null = null) {
  const b = bankWrite(issuedWorkspace(), {
    action: "import", expectedIndices: [0],
    rows: [{ date: day, description: "Euro credit", externalId: "credit",
      account: "Example EUR", amountMinor: 115420, currencyCode: "EUR", fee: { amount: 0, currency: "EUR" } }],
  }).backup;
  return bankWrite(b, {
    action: "receipt", revision: b.ledger!.revision, bankId: b.transactions![0].id,
    external: { number: "EX-2026-99", client: "Example", date: day, serviceDate: day,
      currency: "GBP", total: 100000, kind: "export", status: "REGULAR", vatMinor: null },
    date: day, conversionDate: day, feeCurrency: "EUR", fee, rate: "1.1542",
    rateMethod: fee === null ? "net" : "calculated", source: "Example EUR", valuations: [],
  }).backup;
}

test("unresolved fees survive backup and stay out of tax totals until explicitly resolved", () => {
  const b = pendingReceipt();
  const c = b.ledger!.conversions[0];
  assert.equal(c.fee, null);
  assert.equal(c.feeExpense, null);
  assert.equal(b.ledger!.expenses.length, 0);
  assert.deepEqual(parseWorkspaceBackup(JSON.parse(JSON.stringify(b))), b);
  const report = summary(finance(b), "");
  assert.equal(report.fields.length, 0);
  assert.ok(report.pending[0].reasons.includes("Check the conversion fee before completing tax review."));
  for (const patch of [{fee: 0}, {rateMethod: "calculated"}, {confirmed: true}, {fxReviewed: true}]) {
    const edited = structuredClone(b);
    Object.assign(edited.ledger!.conversions[0], patch);
    assert.throws(() => parseWorkspaceBackup(edited));
  }
  const realFee = structuredClone(b);
  realFee.transactions![0].fee = { currency: "GBP", amount: 500 };
  assert.throws(() => parseWorkspaceBackup(realFee));
  const review = {
    action: "reviewSale", revision: b.ledger!.revision, id: c.id, vatDate: c.date,
    confirmed: true, fxReviewed: true, oneOff: true,
    valuations: suggestedSaleRates({ "2026-01-GBP": "0.8" }, c.date, c.date, c.date, "1.16", c.source),
  };
  assert.throws(() => bankWrite(b, review));
  const correction = { fee: 500, feeCurrency: "GBP", rate: "1.16", rateMethod: "calculated", source: c.source };
  assert.throws(() => bankWrite(b, { ...review, correction, oneOff: undefined }));
  assert.throws(() => bankWrite(b, { ...review, correction: { ...correction, rate: "1.17" } }));
  const resolved = bankWrite(b, { ...review, correction });
  const result = resolved.backup.ledger!;
  assert.equal(result.conversions.length, 1);
  assert.equal(result.conversions[0].id, c.id);
  assert.equal(result.conversions[0].paymentId, c.paymentId);
  assert.equal(result.matches[0].rate, "1.16");
  assert.equal(result.matches.length, 1);
  assert.deepEqual(result.conversions[0].external, c.external);
  assert.equal(result.expenses.length, 1);
  assert.equal(result.expenses[0].confirmed, false);
  assert.equal(result.expenses[0].total, 500);
  assert.equal(result.expenses[0].currency, "GBP");
  assert.deepEqual(resolved.backup.entries, b.entries);
  assert.equal(summary(finance(resolved.backup), "").fields.find((f) => f.field === 103)?.amount, 116000);
  assert.throws(() => bankWrite(resolved.backup, { ...review, revision: result.revision, correction }));
  const undone = bankWrite(resolved.backup, resolved.result.undo).backup;
  assert.deepEqual(undone.ledger!.conversions, b.ledger!.conversions);
  assert.deepEqual(undone.ledger!.matches, b.ledger!.matches);
  assert.deepEqual(undone.ledger!.expenses, b.ledger!.expenses);
});

test("zero and unknown are distinct choices on an unconfirmed conversion", () => {
  const b = pendingReceipt("2026-03-16", 0);
  const c = b.ledger!.conversions[0];
  const base = {
    action: "reviewSale", id: c.id, vatDate: c.date, confirmed: false, valuations: [],
  };
  const terms = { feeCurrency: "EUR", source: c.source, rate: c.rate };
  const pending = bankWrite(b, {
    ...base, revision: b.ledger!.revision, correction: { ...terms, fee: null, rateMethod: "net" },
  }).backup;
  assert.equal(pending.ledger!.conversions[0].fee, null);
  const noFee = bankWrite(pending, {
    ...base, revision: pending.ledger!.revision,
    correction: { ...terms, fee: 0, rateMethod: "calculated" },
  }).backup;
  assert.equal(noFee.ledger!.conversions[0].fee, 0);
  assert.deepEqual(noFee.ledger!.expenses, []);
  const withFee = bankWrite(b, {
    ...base, revision: b.ledger!.revision,
    correction: { ...terms, fee: 580, rateMethod: "calculated", rate: "1.16" },
  }).backup;
  assert.equal(withFee.ledger!.expenses[0].total, 580);
  assert.equal(withFee.ledger!.expenses[0].currency, "EUR");
  assert.deepEqual(withFee.ledger!.conversions[0].external, c.external);
});

test("VAT suggestions follow the reporting month and income requires same-day conversion", () => {
  const rates = { "2026-02-GBP": "0.8", "2026-03-GBP": "0.81" };
  const day = "2026-03-04";
  const values = suggestedSaleRates(rates, "2026-02-28", day, day, "1.16", "Example statement");
  assert.deepEqual(values.map((v) => [v.purpose, v.date, v.source, euros(100000, v)]), [
    ["vat", "2026-02-28", "BMF 2026-02", 125000],
    ["income", day, "Example statement", 116000],
  ]);
  assert.equal(suggestedSaleRates(rates, day, day, "2026-03-05", "1.16", "Bank")[0].rate, "0.81");
  assert.equal(suggestedSaleRates(rates, day, day, "2026-03-05", "1.16", "Bank").length, 1);
  assert.deepEqual(suggestedSaleRates({}, day, day, "2026-03-05", "1.16", "Bank"), []);
  assert.deepEqual(suggestedSaleRates({}, day, day, day, "", "Bank"), []);
  assert.equal(unitsForOneEuro(values[0], "en-GB"), "0.8");
  assert.equal(unitsForOneEuro(values[1], "en-GB"), "0.862069");
  assert.equal(unitsForOneEuro(values[1], "de-DE"), "0,862069");
  assert.equal(valuationRateInput(values[0], "eurPerUnit", "en-GB"), "1.25");
  assert.equal(valuationRateInput(values[1], "unitsPerEur", "en-GB"), "0.862069");
  assert.equal(valuationRateInput(values[1], "unitsPerEur", "de-DE"), "0,862069");
  assert.equal(valuationRateInput({ ...values[1], rate: "1.160000" }, "eurPerUnit", "de-DE"), "1,160000");
  assert.equal(valuationRateInput(undefined, "eurPerUnit", "en-GB"), "");
  assert.equal(values[1].rate, "1.16");
  assert.equal(values[1].direction, "eurPerUnit");
  assert.equal(euros(100000, values[1]), 116000);
});

test("year-end fee review is independent of the invoice and requires evidence and a per-conversion charge", () => {
  for (const [date, currency, fee] of [
    ["2026-01-02", "GBP", 500], ["2026-01-10", "EUR", 580],
    ["2026-12-22", "GBP", 500], ["2026-12-31", "EUR", 580],
  ] as const) {
    const b = pendingReceipt(date);
    const c = b.ledger!.conversions[0];
    const linked = bankWrite(b, {
      action: "reviewSale", revision: b.ledger!.revision, id: c.id, vatDate: date,
      confirmed: true, oneOff: true, fxReviewed: true,
      correction: { fee, feeCurrency: currency, rate: "1.16", rateMethod: "calculated", source: c.source },
      valuations: suggestedSaleRates({ [date.slice(0, 7) + "-GBP"]: "0.8" }, date, date, date, "1.16", c.source),
    }).backup;
    const ledger = linked.ledger!;
    const draft = structuredClone(draftOf(ledger, ledger.expenses[0]));
    const pending = summary(finance(linked), "").pending;
    assert.equal(pending.length, 1);
    assert.ok(pending[0].reasons.includes("Check whether this fee was charged for just this conversion."));
    assert.ok(!pending[0].reasons.includes("Review the year-end allocation for recurring payments."));
    const request = { ...draft, action: "expense", documents: [], revision: ledger.revision, confirm: "confirm" };
    draft.expense.oneOffConversionFee = true;
    assert.throws(() => bankWrite(linked, request));
    draft.expense.feeStatementKept = true;
    delete draft.expense.oneOffConversionFee;
    assert.throws(() => bankWrite(linked, request));
    const waiting = bankWrite(linked, { ...request, confirm: "review" }).backup;
    assert.throws(() => bankWrite(waiting, {
      action: "confirm", ids: [draft.expense.id], revision: waiting.ledger!.revision,
    }));
    draft.expense.oneOffConversionFee = true;
    const done = bankWrite(linked, request).backup;
    const report = summary(finance(done), "");
    assert.deepEqual(report.pending, []);
    assert.deepEqual(report.fields.filter((f) => f.field === 183).map((f) => [f.date, f.amount]), [[date, 580]]);
    assert.deepEqual(done.ledger!.conversions, ledger.conversions);
    const restored = parseWorkspaceBackup(JSON.parse(JSON.stringify(done)));
    assert.ok(restored.ledger!.expenses[0].oneOffConversionFee);
    delete restored.ledger!.expenses[0].oneOffConversionFee;
    assert.throws(() => parseWorkspaceBackup(restored));
    const reopen = bankWrite(done, {
      ...request, revision: done.ledger!.revision, confirm: "review",
      expense: { ...draft.expense, oneOffConversionFee: undefined },
    }).backup;
    assert.equal(reopen.ledger!.expenses[0].confirmed, false);
    assert.equal(reopen.ledger!.conversions[0].confirmed, true);
    assert.ok(!summary(finance(reopen), "").fields.some((f) => f.field === 183));
  }
});
