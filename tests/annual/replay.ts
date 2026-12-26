/**
 * @file Node driver for run-scenario.ts. Check monthly and annual results, saved
 * review items and the reporting boundary in the next January.
 */

import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { draftOf } from "../../src/lib/ledger";
import { writeData } from "../../src/lib/vault/data";
import { finance } from "../../src/lib/ledger-validation";
import { taxOverview } from "../../src/lib/tax-overview";
import { rulesForYear } from "../../src/lib/tax-rules";
import type { WorkspaceBackup } from "../../src/lib/workspace-backup";
import { periodsFor } from "./calendar";
import { checkPurchases, yearChecks } from "./checks";
import type { Practice } from "./practice";
import { runScenario } from "./run-scenario";
import { withReviewPurchases, type AnnualCase } from "./scenario";

/**
 * Distinguish a supported empty year with zero amounts from a year without a
 * calculator, where figures must be unavailable.
 */
function checkAdjacentYear(data: WorkspaceBackup, period: string, year: number) {
  const report = taxOverview(finance(data), period, year);
  assert.deepEqual(report.income.fields, []);
  if (!rulesForYear(year)) {
    assert.equal(report.period, null);
    assert.equal(report.annual, null);
    assert.equal(report.income.totals, null);
    assert.ok(report.incomplete);
  } else {
    assert.deepEqual(report.income.totals, { income: 0, expenses: 0, profit: 0 });
    assert.deepEqual(report.period?.fields ?? [], []);
    assert.deepEqual(report.annual?.fields ?? [], []);
  }
  return report;
}

/**
 * Run a validated case on the test clock and compare the resulting workspace to its
 * journal at reporting checkpoints.
 */
export async function replay(t: TestContext, item: AnnualCase, restore = false) {
  const { scenario } = item;
  const checks = yearChecks(item);
  const closed: number[] = [];
  const book = await runScenario(scenario, {
    advance: (utc) => t.mock.timers.setTime(utc),
    closeMonth(data, month) {
      closed.push(month);
      if (month <= 12) checks.checkMonth(data, month);
      if (month >= 12) checks.checkYear(data);
    },
  }, restore);
  assert.deepEqual(closed, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  const first = periodsFor(scenario.business.vatFrequency)[0]?.id ?? "";
  for (const year of [scenario.year - 1, scenario.year + 1]) checkAdjacentYear(book.data, first, year);
  return book;
}

/**
 * Replay the same year with additional documented bills saved for review. A review
 * earns coverage only if the real confirmation path also rejects it.
 */
export async function replayReviews(t: TestContext, item: AnnualCase) {
  const { expected } = item;
  const calendar = withReviewPurchases(item.scenario);
  const { data } = await runScenario(calendar, { advance: (utc) => t.mock.timers.setTime(utc) });
  checkPurchases(data, calendar);
  const ledger = data.ledger!;
  const report = taxOverview(finance(data), Object.keys(expected.periods)[0] ?? "", expected.year);
  assert.equal(report.pending.length, expected.reviews.length);
  assert.equal(report.toClassify.length, 0);
  assert.equal(report.invoiceChecks, 0);
  const categories = expected.reviews.map(({ source, category, reason }) => {
    const expense = ledger.expenses.find((e) => e.reference === source);
    assert.ok(expense && !expense.confirmed, source);
    assert.equal(expense.documents.length, 1, source);
    assert.equal(expense.items[0].category, category, source);
    const pending = report.pending.find((p) => p.kind === "expense" && p.id === expense.id);
    assert.deepEqual(pending?.reasons, [reason], source);
    assert.throws(() => writeData(data, "/api/bank", {
      action: "expense", ...draftOf(ledger, expense), revision: ledger.revision, documents: [], confirm: "confirm",
    }), { message: reason }, source);
    return expense.items[0].category;
  });
  yearChecks(item).checkYear(data, true);
  return { review: categories };
}

/** Keep this extra import separate from the independently balanced calendar. */
export async function checkRollover(book: Practice, item: AnnualCase) {
  const { year, business } = item.scenario;
  const next = year + 1;
  const date = next + "-01-01";
  const ref = "january-" + next;
  const csv = "Date;Description;Amount;Currency;Transaction ID\n" + date + ";January credit;12.34;EUR;" + ref;
  await book.at(Date.now() + 60000, "import-statement", () => { book.importCsv(csv, business.bankAccount, 0); });
  await book.restore();
  const report = checkAdjacentYear(book.data, periodsFor(business.vatFrequency)[0]?.id ?? "", next);
  assert.ok(report.years.includes(next));
  assert.ok(report.incomplete);
  assert.deepEqual(report.toClassify.map((r) => [r.date, r.externalId, r.amountMinor]), [[date, ref, 1234]]);
  yearChecks(item).checkYear(book.data);
}
