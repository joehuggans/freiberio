/**
 * @file Check which source records appear in the report and review queue. Include
 * transaction-specific views and unresolved items spanning reporting years.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { taxOverview, annualBalance, transactionReviewItems } from "../../src/lib/tax-overview";
import { finance } from "../../src/lib/ledger-validation";
import {
  newExpense,
  type Classification,
  type Finance,
} from "../../src/lib/ledger";
import { rules2026 } from "../../src/lib/rules-2026";
import { exampleBackup } from "../fixtures/workspace-backup";
import { issuedWorkspace } from "../fixtures/issued-workspace";

import { categorisationWorkspace } from "../fixtures/bank-categorisation";

test("transaction review includes only the selected row, its bills and conversion fee", () => {
  const data = finance(categorisationWorkspace());
  for (const expense of data.ledger.expenses) expense.confirmed = false;
  data.ledger.conversions[0].confirmed = false;
  const { pending } = taxOverview(data, "Q4");
  const forRow = (index: number) => transactionReviewItems(data, pending, data.rows[index].id);
  assert.deepEqual(new Set(forRow(0).map((item) => item.id)),
    new Set(data.ledger.expenses.filter((e) => e.supplier === "Wolkenpost").map((expense) => expense.id)));
  assert.deepEqual(new Set(forRow(4).map((item) => item.id)),
    new Set([data.rows[4].id, data.ledger.conversions[0].feeExpense]));
  assert.deepEqual(transactionReviewItems(data, pending, "missing"), []);
});

const day = "2026-03-19";

test("unclassified bank amounts alone prevent final totals only for their own year", () => {
  const data = finance(exampleBackup());
  direct(data, 11900, "standard", 1900, day);
  const bank = direct(data, -1000, "personal");
  data.ledger.classifications.pop();
  const report = taxOverview(data, "Q1");
  assert.deepEqual(report.toClassify.map((row) => row.id), [bank.bankId]);
  assert.deepEqual(report.pending, []);
  assert.ok(report.incomplete);
  assert.equal(annualBalance(report, "0").balance, null);
  data.rows.at(-1)!.date = "2025-11-03";
  const prior = taxOverview(data, "Q1");
  assert.equal(prior.incomplete, false);
  assert.equal(annualBalance(prior, "0").balance, 1900);
});

function direct(
  data: Finance,
  amount: number,
  kind: Classification["kind"],
  tax: number | null = null,
  vatDate: string | null = null,
) {
  const bankId = crypto.randomUUID();
  data.rows.push({
    id: bankId,
    account: "Demo",
    description: kind,
    date: day,
    amountMinor: amount,
    currencyCode: "EUR",
    version: 1,
    externalId: "",
  });
  const entry: Classification = {
    id: crypto.randomUUID(),
    bankId,
    kind,
    amount: Math.abs(amount),
    status: data.status,
    vatMinor: tax,
    vatDate,
    confirmed: true,
    reference: "Demo statement",
  };
  data.ledger.classifications.push(entry);
  return entry;
}

function purchase(data: Finance, amount: number, treatment: "eu" | "standard") {
  const e = newExpense(data.status, day, amount);
  Object.assign(e, {
    supplier: "Example",
    serviceDate: day,
    received: day,
    vatDate: day,
    external: true,
    reference: "Demo",
    invoiceChecked: true,
    confirmed: true,
    rule: rules2026.id,
  });
  Object.assign(e.items[0], { category: "office", vat: treatment });
  data.ledger.expenses.push(e);
  return e;
}

test("profit includes cash VAT and tax office flows once, excluding transfers and owner movements", () => {
  const data = finance(exampleBackup());
  direct(data, 11900, "standard", 1900, "2026-02-15");
  direct(data, 10700, "reduced", 700, "2026-02-17");
  direct(data, 3000, "export", null, day);
  direct(data, -500, "tax");
  direct(data, 250, "tax");
  direct(data, 20000, "personal");
  direct(data, -4300, "personal");
  direct(data, -1500, "personalTax");
  direct(data, 85000, "transfer");
  purchase(data, 5950, "standard"); // Unpaid. Input VAT only.
  const before = structuredClone(data);
  const a = taxOverview(data, "02"),
    b = taxOverview(data, "03"),
    q = taxOverview(data, "Q1");
  assert.deepEqual(a.income.totals, {
    income: 25850,
    expenses: 500,
    profit: 25350,
  });
  assert.equal(a.period?.collected, 0);
  assert.equal(a.period?.totals?.net, 2600);
  assert.equal(b.period?.collected, 2600);
  assert.equal(b.period?.totals?.net, -950);
  assert.deepEqual(q.period?.totals, {
    sales: 2600,
    reverse: 0,
    input: 950,
    net: 1650,
  });
  assert.deepEqual(q.annual?.totals, q.period?.totals);
  assert.deepEqual(a.annual, b.annual);
  assert.deepEqual(a.income, q.income);
  assert.equal(taxOverview(data, "Q2").period?.totals, null);
  assert.deepEqual(data, before);
});

test("period and annual sales bases retain cents and yield separate whole-euro estimates per rate", () => {
  const data = finance(exampleBackup());
  direct(data, 1261, "standard", 201, "2026-02-19"); // 10.60
  direct(data, 1261, "standard", 201, day);
  direct(data, 106, "reduced", 7, day); // 0.99
  const report = taxOverview(data, "03");
  assert.equal(report.period?.collected, 409);
  assert.equal(report.period?.totals?.sales, 190);
  assert.equal(report.annual?.totals?.sales, 399);
  assert.equal(
    report.annual?.fields.find((f) => f.field === 177)?.amount,
    2120,
  );
  assert.equal(taxOverview(data, "Q1").period?.totals?.sales, 399);
});

test("annual VAT uses an explicit signed declaration total and leaves unknown or incomplete balances blank", () => {
  const data = finance(exampleBackup());
  direct(data, 11900, "standard", 1900, day);
  direct(data, -1900, "tax");
  const report = taxOverview(data, "Q1");
  for (const text of ["", " ", "invalid", "1,222", "-"])
    assert.deepEqual(annualBalance(report, text), {
      declared: null,
      balance: null,
    });
  assert.equal(annualBalance(report, "0").balance, 1900);
  assert.equal(annualBalance(report, "-1,234.56").balance, 125356);
  assert.equal(annualBalance(report, "1.234,56").balance, -121556);
  assert.equal(annualBalance(report, "-1.234,56 EUR").balance, 125356);
  assert.equal(annualBalance(report, "1,,234.56").balance, null);
  assert.equal(annualBalance(report, "19").balance, 0);
  assert.equal(annualBalance(report, "20,51").balance, -151);
  assert.equal(annualBalance(report, "-4.50").balance, 2350);
  const unresolved = direct(data, 500, "personal");
  unresolved.confirmed = false;
  unresolved.amount = 300;
  const open = taxOverview(data, "Q1");
  assert.equal(open.pending.length, 1);
  assert.deepEqual(open.pending[0].reasons, ["Awaiting confirmation"]);
  assert.deepEqual(open.toClassify.map((row) => row.id), [unresolved.bankId]);
  assert.equal(annualBalance(open, "19").balance, null);
  const unpaid = finance(issuedWorkspace());
  direct(unpaid, 11900, "standard", 1900, day);
  const outstanding = taxOverview(unpaid, "Q1");
  assert.equal(outstanding.unmatchedSales, true);
  assert.equal(annualBalance(outstanding, "0").balance, null);
});

test("invoice checks remain separate from pending records even without bank transactions", () => {
  const empty = taxOverview(finance(exampleBackup()), "Q4");
  assert.equal(empty.invoiceChecks, 0);
  assert.equal(empty.incomplete, false);
  for (const count of [1, 3]) {
    const data = finance(issuedWorkspace(Array(count).fill("GBP")));
    assert.equal(data.rows.length, 0);
    const report = taxOverview(data, "Q4");
    assert.equal(report.invoiceChecks, count);
    assert.equal(report.pending.length, 0);
    assert.equal(report.incomplete, true);
    for (const invoice of data.invoices) invoice.status = "SMALL_BUSINESS";
    assert.equal(taxOverview(data, "Q4").invoiceChecks, 0);
  }
});

test("reverse charge liability explains the difference between cash VAT and a refund", () => {
  const data = finance(exampleBackup());
  direct(data, 80920, "standard", 12920, day);
  purchase(data, 473933, "standard");
  purchase(data, 70000, "eu");
  const report = taxOverview(data, "Q1");
  assert.equal(report.period?.collected, 12920);
  assert.deepEqual(report.period?.totals, {
    sales: 12920,
    reverse: 13300,
    input: 88970,
    net: -62750,
  });
  assert.deepEqual(report.annual?.totals, report.period?.totals);
});

test("VAT relevance respects annual-only filing, small business status and reverse charge exceptions", () => {
  const data = finance(exampleBackup());
  assert.equal(data.vatFrequency, "QUARTERLY");
  assert.equal(taxOverview(data, "Q1").income.totals, null);
  assert.equal(taxOverview(data, "Q1").annual?.totals, null);
  assert.equal(annualBalance(taxOverview(data, "Q1"), "0").balance, null);
  data.status = "SMALL_BUSINESS";
  direct(data, 14000, "small");
  const small = taxOverview(data, "03");
  assert.equal(small.income.totals?.income, 14000);
  assert.equal(small.period, null);
  assert.equal(small.annual, null);
  purchase(data, 10000, "eu");
  const reverse = taxOverview(data, "Q1");
  assert.deepEqual(reverse.period?.totals, {
    sales: 0,
    reverse: 1900,
    input: 0,
    net: 1900,
  });
  data.vatFrequency = "YEARLY";
  assert.equal(taxOverview(data, "03").period, null);
  assert.equal(taxOverview(data, "03").annual?.totals?.net, 1900);
  const ordinary = finance(exampleBackup());
  purchase(ordinary, 10000, "eu");
  assert.deepEqual(taxOverview(ordinary, "Q1").period?.totals, {
    sales: 0,
    reverse: 1900,
    input: 1900,
    net: 0,
  });
});

test("review retains missing evidence, unsupported treatment and cross-year dates without leaking amounts into totals", () => {
  const data = finance(exampleBackup());
  const e = purchase(data, 11900, "standard");
  e.confirmed = false;
  e.external = false;
  e.currency = "GBP";
  e.date = "2025-12-20";
  const report = taxOverview(data, "Q1");
  assert.deepEqual(report.years, [2026, 2025]);
  assert.equal(report.pending.length, 1);
  const [item] = report.pending;
  assert.equal(item.id, e.id);
  assert.deepEqual(item.years, [2025, 2026]);
  assert.ok(item.reasons.includes("Missing evidence"));
  assert.ok(item.reasons.some((r) => r.includes("reconciliation only")));
  assert.equal(report.incomplete, true);
  assert.equal(report.annual?.totals, null);
  assert.equal(report.income.totals, null);
});
